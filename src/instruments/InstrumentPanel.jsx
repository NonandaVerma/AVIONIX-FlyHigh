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
import { useEffect, useRef } from 'react';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { ALL_INSTRUMENTS, SIX_PACK } from './sixPack.js';
import { DIAL_HZ, makeRateLimiter } from './redrawRate.js';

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
          ctx.drawImage(faces.get(inst.id), 0, 0);
          inst.drawNeedles(ctx, size, t);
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

  useEffect(() => {
    for (const inst of SIX_PACK) {
      const host = hostRefs.current[inst.id];
      const canvas = canvases.get(inst.id);
      if (host && canvas && canvas.parentElement !== host) host.appendChild(canvas);
    }
  }, [canvases]);

  return (
    <div className="panel instruments">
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
