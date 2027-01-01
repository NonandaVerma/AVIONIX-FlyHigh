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
import { useEffect, useRef, useState } from 'react';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { usePanelCollapse } from '../app/usePanelCollapse.js';
import { msToKt, mToFt, msToFpm, radToDeg, wrap360 } from '../utils/units.js';
import { useSimStore } from '../store/useSimStore.js';
import { avionics, pressurePaToInHg } from './avionicsState.js';
import { weather } from '../weather/weatherRuntime.js';
import { QUALITY } from '../weather/constants.js';
import { IconTelemetry } from '../app/hudIcons.jsx';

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
  const baroRef = useRef();
  const [qnhState, setQnhState] = useState({ pa: null, source: null });
  const showDebug = useSimStore((s) => s.showDebug);
  const engineRunning = useSimStore((s) => s.engineRunning);
  const onGround = useSimStore((s) => s.onGround);
  const stallWarning = useSimStore((s) => s.stallWarning);

  useEffect(() => {
    let raf;
    let lastPa = null;
    let lastSrc = null;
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
      if (baroRef.current) {
        baroRef.current.textContent = `${avionics.baroInHg.toFixed(2)}"`;
      }
      const snap = weather.snapshot;
      const pa = snap?.conditions?.pressureMslPa ?? null;
      const src = snap?.fallback ? QUALITY.FALLBACK : (snap?.conditions?.qnhSource ?? snap?.quality ?? null);
      if (pa !== lastPa || src !== lastSrc) {
        lastPa = pa;
        lastSrc = src;
        setQnhState({ pa, source: src });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const qnhInHg = pressurePaToInHg(qnhState.pa);
  const handleSyncQnh = () => {
    if (qnhState.pa == null) return;
    const next = avionics.syncBaroFromPressurePa(qnhState.pa);
    if (next !== null && baroRef.current) {
      baroRef.current.textContent = `${next.toFixed(2)}"`;
    }
  };

  const [open, toggle] = usePanelCollapse('telemetry', true);

  return (
    <div className={`panel telemetry${open ? '' : ' collapsed'}`}>
      <div className="panel-head">
        <span className="panel-title-icon"><IconTelemetry className="hud-inline-icon" />TELEMETRY</span>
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

      <div className="row qnh-sync-row">
        <span className="dim">Baro</span>
        <span className="val" ref={baroRef} data-testid="telemetry-baro">{avionics.baroInHg.toFixed(2)}"</span>
        <button
          type="button"
          className="tiny-btn qnh-sync-btn"
          data-testid="sync-qnh-btn"
          disabled={qnhInHg === null}
          onClick={handleSyncQnh}
          title={qnhInHg !== null
            ? `Set Kollsman subscale to ${qnhInHg.toFixed(2)}" (${qnhState.source ?? 'live'}) — manual ; / ' still available`
            : 'No live QNH available yet'}
        >
          {qnhInHg !== null ? `Sync ${qnhInHg.toFixed(2)}"` : 'Sync QNH'}
        </button>
      </div>

      {showDebug && <div className="perf dim" ref={perfRef} />}
    </div>
  );
}
