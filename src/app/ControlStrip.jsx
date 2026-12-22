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

export function ControlStrip({ onStartEngine, onStopEngine }) {
  const [open, toggle] = usePanelCollapse('controls', true);
  const controls = useSimStore((s) => s.controls);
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

  const push = (key, value) => {
    setControl(key, value);
    simulation.setControls({ [key]: value });
  };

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
        <span>CONTROLS</span>
        <button className="tiny-btn" onClick={toggle} data-testid="toggle-controls">
          {open ? 'hide' : 'show'}
        </button>
      </div>

      <label className="row">
        <span className="dim">Throttle</span>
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
        <span className="dim">Engine</span>
        {engineRunning ? (
          <button className="on run" onClick={onStopEngine}>SHUT DOWN</button>
        ) : (
          <button onClick={onStartEngine}>START</button>
        )}
      </div>

      <div className="row">
        <span className="dim">Camera</span>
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
