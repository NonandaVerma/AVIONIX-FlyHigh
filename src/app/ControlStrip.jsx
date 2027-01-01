/**
 * Temporary 2D control strip.
 *
 * This is scaffolding so the aircraft is flyable and testable NOW — it is the
 * "simple external control panel for testing" the brief allows. The real 3D
 * cockpit (Phase 1, System 8) will drive the exact same control channel, so
 * these controls get deleted rather than migrated.
 *
 * Every control here writes a COMMANDED value and then reads back the ACTUAL
 * value from telemetry, which is why the throttle bar can lag the lever.
 */
import { useEffect, useRef } from 'react';
import { useSimStore } from '../store/useSimStore.js';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { CAMERA_MODES } from '../store/useSimStore.js';
import { AxisControl } from './AxisControl.jsx';

const FLAP_DETENTS = [0, 1 / 3, 2 / 3, 1];

import { usePanelCollapse } from './usePanelCollapse.js';
import { setControl as writeControl } from '../controls/aircraftControls.js';
import { IconControls, IconSliders, IconPower, IconLight, IconCamera } from './hudIcons.jsx';

/**
 * The light switches, in the order a pilot works through them.
 *
 * Beacon before start, nav and strobe entering the runway, landing light on
 * the roll — the sequence is the reason for the order, so the row reads the
 * way the checklist does.
 */
const LIGHT_SWITCHES = [
  { key: 'beacon', label: 'BCN', title: 'Anti-collision beacon (Y) — on before the engine starts' },
  { key: 'navLights', label: 'NAV', title: 'Position lights (0) — red port, green starboard, white tail' },
  { key: 'strobe', label: 'STRB', title: 'Wingtip strobes (\) — on entering a runway' },
  { key: 'taxiLight', label: 'TAXI', title: 'Taxi light (`) — wide beam ahead of the nosewheel' },
  { key: 'landingLight', label: 'LAND', title: 'Landing light (/) — narrow beam down the runway' },
  { key: 'panelLights', label: 'PNL', title: 'Panel and instrument lighting (L)' },
];

export function ControlStrip({ onStartEngine, onStopEngine }) {
  const [open, toggle] = usePanelCollapse('controls', true);
  const controls = useSimStore((s) => s.controls);
  /*
    Is there power behind the switches? Used only to DIM a selected light,
    never to refuse the click — the authoritative gate is the electrical
    model, and a UI that second-guessed it would be a second place to be
    wrong about the same thing.
  */
  const busLive = !!controls.master;
  const setControl = useSimStore((s) => s.setControl);
  const engineRunning = useSimStore((s) => s.engineRunning);
  const cameraMode = useSimStore((s) => s.cameraMode);
  const setCameraMode = useSimStore((s) => s.setCameraMode);
  const paused = useSimStore((s) => s.paused);

  const throttleActual = useRef();

  useEffect(() => {
    let raf;
    const tick = () => {
      if (simulation.ready) {
        const t = simulation.current;
        if (throttleActual.current) {
          throttleActual.current.style.width = `${t[T.THROTTLE_POS] * 100}%`;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  /*
    THE SINGLE WRITER.

    This used to call the store's `setControl` and `simulation.setControls`
    separately — a hand-rolled copy of what `aircraftControls.setControls`
    already does, and one that would silently diverge the moment the real
    writer gained a step the copy did not have (axis ownership, mirrored-key
    filtering, clamping).

    `aircraftControls` is the only thing that may change an aircraft control
    anywhere in the application. This panel is not an exception to that.
  */
  const push = (key, value) => writeControl(key, value);

  /**
   * Hand keyboard focus back to the document after using a panel control.
   * Without this the slider keeps focus, and the flight-control key handler
   * (which deliberately ignores keystrokes aimed at inputs) stays deaf until
   * you click the background.
   */
  const release = (e) => e.currentTarget.blur();

  return (
    <div className={`panel controls${open ? '' : ' collapsed'}`}>
      <div className="panel-head">
        <span className="panel-title-icon"><IconControls className="hud-inline-icon" />CONTROLS</span>
        <button className="tiny-btn" onClick={toggle} data-testid="toggle-controls">
          {open ? 'hide' : 'show'}
        </button>
      </div>

      <label className="row">
        <span className="dim panel-row-label"><IconSliders className="hud-inline-icon" />Throttle</span>
        <input
          type="range" min="0" max="1" step="0.01"
          value={controls.throttle}
          onChange={(e) => push('throttle', Number(e.target.value))}
          onPointerUp={release}
          onKeyUp={release}
        />
        <span className="val">{(controls.throttle * 100).toFixed(0)}%</span>
      </label>
      <div className="bar"><div className="bar-fill" ref={throttleActual} /></div>
      <div className="dim tiny">commanded · bar shows actual</div>

      <label className="row">
        <span className="dim">Mixture</span>
        <input
          type="range" min="0" max="1" step="0.01"
          value={controls.mixture}
          onChange={(e) => push('mixture', Number(e.target.value))}
          onPointerUp={release}
          onKeyUp={release}
        />
        <span className="val">{(controls.mixture * 100).toFixed(0)}%</span>
      </label>

      <div className="row">
        <span className="dim">Flaps</span>
        <div className="seg">
          {FLAP_DETENTS.map((d, i) => (
            <button
              key={d}
              className={Math.abs(controls.flap - d) < 0.01 ? 'on' : ''}
              onClick={() => push('flap', d)}
            >{i * 10}°</button>
          ))}
        </div>
      </div>

      <div className="row">
        <span className="dim">Brake</span>
        <button
          className={controls.parkingBrake ? 'on' : ''}
          onClick={() => push('parkingBrake', controls.parkingBrake ? 0 : 1)}
        >{controls.parkingBrake ? 'PARK SET' : 'RELEASED'}</button>
      </div>

      <div className="row">
        <span className="dim panel-row-label"><IconPower className="hud-inline-icon" />Engine</span>
        {engineRunning ? (
          <button className="on run" onClick={onStopEngine}>SHUT DOWN</button>
        ) : (
          <button onClick={onStartEngine}>START</button>
        )}
      </div>

      {/*
        ── LIGHTS ──
        Five exterior switches and the panel dimmer, on the control path like
        every other switch. They were added with key bindings and no UI at
        all, which made them effectively invisible — a pilot cannot flip a
        switch they cannot find, and "press backslash for strobes" is not
        something anyone guesses.

        Each shows DIMMED when it is selected but the bus is dead, because
        the switch really is on and really is doing nothing: that is the
        state a pilot needs to see rather than a button that silently
        refuses.
      */}
      <div className="row lights-row">
        <span className="dim panel-row-label"><IconLight className="hud-inline-icon" />Lights</span>
        <div className="seg lights-seg">
          {LIGHT_SWITCHES.map(({ key, label, title }) => {
            const on = key === 'panelLights'
              ? (controls.panelLights ?? 0) > 0.02
              : !!controls[key];
            return (
              <button
                key={key}
                title={title}
                data-testid={`light-${key}`}
                data-on={on ? '1' : '0'}
                className={`${on ? 'on' : ''}${on && !busLive ? ' unpowered' : ''}`}
                onClick={() => push(key, on ? 0 : 1)}
              >
                {label}
              </button>
            );
          })}
        </div>
      </div>

      <div className="row">
        <span className="dim panel-row-label"><IconCamera className="hud-inline-icon" />Camera</span>
        <div className="seg">
          {CAMERA_MODES.map((m) => (
            <button key={m} className={cameraMode === m ? 'on' : ''} onClick={() => setCameraMode(m)}>
              {m}
            </button>
          ))}
        </div>
      </div>

      {/*
        Real, draggable flight-control axes. These were previously read-only
        indicator bars with no pointer handler, which is why they could not be
        moved. Each now shows the COMMANDED value (the knob you drag) over the
        ACTUAL surface position JSBSim reports.
      */}
      <div className="surfaces">
        {['elevator', 'aileron', 'rudder'].map((k) => (
          <AxisControl key={k} axis={k} />
        ))}
      </div>

      {/* The keyboard reference used to live here as a <details>. It is now
          its own card (KeyboardPanel) directly below, so expanding it cannot
          shove the controls around. */}
    </div>
  );
}
