/**
 * Instrument panel — renders the six-pack as canvases driven by telemetry.
 *
 * Deliberately outside React's render cycle: one rAF loop redraws the needles
 * on every gauge, reading SimulationClient.current. React renders the <canvas>
 * elements once and never again.
 *
 * `useInstrumentCanvases` is shared with the 3D cockpit, which maps the very
 * same canvases onto meshes as CanvasTextures — so the 2D panel and the 3D
 * panel can never disagree, because they are literally the same pixels.
 */
import { useEffect, useRef, useState } from 'react';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import {
  ALL_INSTRUMENTS, SIX_PACK, setPhosphor, getPhosphor, withGlow,
} from './sixPack.js';
import { DIAL_HZ, makeRateLimiter } from './redrawRate.js';
import { T } from '../simulation/telemetry.js';
import { weather } from '../weather/weatherRuntime.js';
import { solarPosition } from '../environment/solarPosition.js';
import { daylight } from '../environment/daylightModel.js';
import { cockpitLighting, panelFilter } from '../environment/cockpitLighting.js';

/**
 * Panel lighting state, polled at 2 Hz.
 *
 * Slow on purpose: this drives a CSS filter, and the three inputs — how dark
 * it is, where the knob is, whether the bus is live — all change on human
 * timescales. Re-rendering the panel at frame rate to track a dimmer nobody
 * is touching would be pure waste.
 */
function usePanelLighting() {
  const [state, setState] = useState(() => cockpitLighting({}));
  useEffect(() => {
    const read = () => {
      const snap = weather.snapshot;
      const lat = snap?.position?.latDeg;
      const lon = snap?.position?.lonDeg;
      const ms = snap?.time?.validTimeMs;
      const nightness = Number.isFinite(lat) && Number.isFinite(lon) && Number.isFinite(ms)
        ? daylight(solarPosition(lat, lon, ms).elevationDeg).nightness
        : 0;
      const t = simulation.current;
      setState(cockpitLighting({
        nightness,
        panelLights: simulation.controls?.panelLights ?? 0,
        // The bus, not the switch: a master that is on but a battery that is
        // flat lights nothing.
        powered: !!t && t[T.MASTER_ON] > 0.5 && t[T.BUS_VOLTS] > 18,
      }));
    };
    read();
    const id = setInterval(read, 500);
    return () => clearInterval(id);
  }, []);
  return state;
}

/**
 * Creates a canvas per instrument and keeps the needles updated.
 * @param {Array} instruments
 * @param {number} size pixel resolution per dial
 * @returns {{canvases: Map<string, HTMLCanvasElement>, version: {current:number}}}
 */
export function useInstrumentCanvases(instruments = ALL_INSTRUMENTS, size = 256) {
  const store = useRef(null);

  if (store.current === null) {
    const canvases = new Map();
    const faces = new Map();
    for (const inst of instruments) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = size;
      canvases.set(inst.id, canvas);

      // Static face, drawn exactly once.
      const face = document.createElement('canvas');
      face.width = face.height = size;
      inst.drawFace(face.getContext('2d'), size);
      faces.set(inst.id, face);
    }
    store.current = { canvases, faces, size, dirty: { current: 0 } };
  }

  useEffect(() => {
    const { canvases, faces } = store.current;
    let raf;
    /**
     * Repaint at DIAL_HZ rather than every frame. Measured cost of painting
     * these every frame was a material share of the cockpit's frame budget,
     * and a needle at 15 Hz is indistinguishable from one at 60. The values
     * drawn are still the live telemetry at the moment of painting — nothing
     * is smoothed or held.
     */
    const shouldRedraw = makeRateLimiter(DIAL_HZ);
    const tick = () => {
      if (simulation.ready && shouldRedraw()) {
        const t = simulation.current;
        for (const inst of instruments) {
          const ctx = canvases.get(inst.id).getContext('2d');
          ctx.clearRect(0, 0, size, size);
          /*
            The FACE is dimmed, the MARKINGS are not.

            A dial at night goes dark behind its own luminous paint. Drawing
            the cached face at reduced alpha and then glowing the needles over
            it reproduces that, where dimming the finished image as a whole
            darkened the pointers too — and turned the attitude indicator into
            a black circle.
          */
          const faceAlpha = 1 - getPhosphor() * 0.55;
          ctx.save();
          ctx.globalAlpha = faceAlpha;
          ctx.drawImage(faces.get(inst.id), 0, 0);
          ctx.restore();
          withGlow(ctx, size, () => inst.drawNeedles(ctx, size, t));
        }
        store.current.dirty.current++;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [instruments, size]);

  return store.current;
}

/**
 * 2D overlay. A compact horizontal strip rather than a square block: the
 * square 3x2 arrangement sat in the middle of the viewport and covered the
 * aircraft and the runway, which is exactly what it must not do.
 */
export function InstrumentPanel() {
  const { canvases } = useInstrumentCanvases(SIX_PACK, 160);
  const hostRefs = useRef({});
  const lighting = usePanelLighting();
  /*
    Published to the module rather than held in a ref.

    `useInstrumentCanvases` owns the redraw loop and is shared with the 3D
    cockpit panel texture, so a ref scoped to this component was invisible to
    it — and would have left the 3D panel brightly lit at midnight even if it
    had been visible.
  */
  useEffect(() => { setPhosphor(lighting.phosphor ?? 0); }, [lighting.phosphor]);

  useEffect(() => {
    for (const inst of SIX_PACK) {
      const host = hostRefs.current[inst.id];
      const canvas = canvases.get(inst.id);
      if (host && canvas && canvas.parentElement !== host) host.appendChild(canvas);
    }
  }, [canvases]);

  /*
    The panel is lit, or it is not.

    Instruments drawn to a canvas are equally legible at midnight and at midday
    unless something says otherwise — the single most unrealistic thing about
    night flying in a simulator. A CSS filter dims the whole panel together,
    exactly as an absence of light does, and costs nothing per frame.
  */
  return (
    <div
      className="panel instruments"
      style={{ filter: panelFilter(lighting) }}
      data-lit={lighting.lit ? '1' : '0'}
      data-testid="instrument-panel"
    >
      {/* Said out loud. The alternative is a pilot staring at a panel they
          cannot read and concluding the simulator is broken. */}
      {lighting.unreadable && (
        <div className="panel-dark-hint" data-testid="panel-dark-hint">
          {lighting.blockedBy === 'POWER'
            ? 'no power — master switch (M), then lights (L)'
            : 'panel lights off — press L'}
        </div>
      )}
      <div className="sixpack">
        {SIX_PACK.map((inst) => (
          <figure key={inst.id} className="gauge-cell">
            <div
              className="gauge"
              ref={(el) => (hostRefs.current[inst.id] = el)}
              title={inst.title}
            />
            <figcaption>{inst.title}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
