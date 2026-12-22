/**
 * Live telemetry readout.
 *
 * Reads SimulationClient.current directly on an rAF loop and writes to DOM
 * nodes through refs. It does NOT subscribe to React state for these values —
 * at 120 Hz that would re-render the tree continuously. This is the pattern
 * every instrument will use (docs/architecture/simulation-data-flow.md §2).
 *
 * Every number here is JSBSim output. Nothing is computed for display except
 * unit conversion, which happens here at the display boundary and nowhere else.
 */
import { useEffect, useRef } from 'react';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { usePanelCollapse } from '../app/usePanelCollapse.js';
import { msToKt, mToFt, msToFpm, radToDeg, wrap360 } from '../utils/units.js';
import { useSimStore } from '../store/useSimStore.js';

const ROWS = [
  ['IAS', (t) => msToKt(t[T.IAS]).toFixed(1), 'kt'],
  ['TAS', (t) => msToKt(t[T.TAS]).toFixed(1), 'kt'],
  ['Altitude MSL', (t) => mToFt(t[T.ALT_MSL]).toFixed(0), 'ft'],
  ['Altitude AGL', (t) => mToFt(t[T.ALT_AGL]).toFixed(0), 'ft'],
  ['Vertical speed', (t) => msToFpm(t[T.VERTICAL_SPEED]).toFixed(0), 'fpm'],
  ['Heading', (t) => wrap360(radToDeg(t[T.HEADING])).toFixed(0), '°T'],
  ['Pitch', (t) => radToDeg(t[T.PITCH]).toFixed(1), '°'],
  ['Bank', (t) => radToDeg(t[T.BANK]).toFixed(1), '°'],
  ['Alpha', (t) => radToDeg(t[T.ALPHA]).toFixed(1), '°'],
  ['Load factor', (t) => t[T.LOAD_FACTOR].toFixed(2), 'g'],
  ['Engine RPM', (t) => t[T.RPM].toFixed(0), ''],
  ['Throttle', (t) => (t[T.THROTTLE_POS] * 100).toFixed(0), '%'],
  ['Flaps', (t) => (t[T.FLAP_POS] * 30).toFixed(0), '°'],
  ['Ground speed', (t) => msToKt(t[T.GROUND_SPEED]).toFixed(1), 'kt'],
];

export function TelemetryPanel() {
  const refs = useRef([]);
  const statusRef = useRef();
  const perfRef = useRef();
  const showDebug = useSimStore((s) => s.showDebug);
  const engineRunning = useSimStore((s) => s.engineRunning);
  const onGround = useSimStore((s) => s.onGround);
  const stallWarning = useSimStore((s) => s.stallWarning);

  useEffect(() => {
    let raf;
    const tick = () => {
      if (simulation.ready) {
        const t = simulation.current;
        for (let i = 0; i < ROWS.length; i++) {
          const el = refs.current[i];
          if (el) el.textContent = ROWS[i][1](t);
        }
        if (statusRef.current) statusRef.current.textContent = t[T.SIM_TIME].toFixed(1) + ' s';
        if (perfRef.current) {
          perfRef.current.textContent =
            `${simulation.stepCount} steps · worst ${simulation.worstStepMs.toFixed(3)} ms/step · ` +
            `${simulation.telemetryRate.toFixed(0)} batch/s`;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const [open, toggle] = usePanelCollapse('telemetry', true);

  return (
    <div className={`panel telemetry${open ? '' : ' collapsed'}`}>
      <div className="panel-head">
        <span>TELEMETRY</span>
        <span className="head-right">
          <span className="dim" ref={statusRef}>—</span>
          <button className="tiny-btn" onClick={toggle} data-testid="toggle-telemetry">
            {open ? 'hide' : 'show'}
          </button>
        </span>
      </div>

      <div className="flags">
        <span className={onGround ? 'flag on' : 'flag'}>GND</span>
        <span className={engineRunning ? 'flag on run' : 'flag'}>ENG</span>
        <span className={stallWarning ? 'flag on warn' : 'flag'}>STALL</span>
      </div>

      <table>
        <tbody>
          {ROWS.map(([label, , unit], i) => (
            <tr key={label}>
              <td className="dim">{label}</td>
              <td className="val" ref={(el) => (refs.current[i] = el)}>—</td>
              <td className="unit">{unit}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {showDebug && <div className="perf dim" ref={perfRef} />}
    </div>
  );
}
