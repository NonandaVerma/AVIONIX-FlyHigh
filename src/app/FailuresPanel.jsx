/**
 * Failure injection — the instructor's panel.
 *
 * ── IT RENDERS THE WORKER'S STATE, NOT ITS OWN ──
 * Clicking a failure sends a request; the switch only lights when the worker
 * echoes back that it adopted it. The panel never assumes the request was
 * honoured.
 *
 * That is the whole point. A failures panel that shows what it last *sent* can
 * display a failure the simulation rejected — a failure the instructor
 * believes is active, the student cannot feel, and neither can diagnose. It is
 * the one way a system like this can lie to the person using it, and the
 * one-way data flow is what makes it impossible.
 *
 * ── WHY THE EFFECT TEXT IS NOT DECORATION ──
 * Each failure states what the PILOT will observe, not what the code does. An
 * instructor arming a failure mid-flight has seconds to decide whether it is
 * the exercise they intended, and "the engine stops producing power
 * immediately" is a usable answer where "sets mixture to 0" is not.
 */
import { useEffect, useRef, useState } from 'react';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { FAILURES, FAILURES_BY_SYSTEM, healthyState } from '../simulation/systems/failures.js';
import { usePanelCollapse } from './usePanelCollapse.js';
import { IconFailures } from './hudIcons.jsx';

const SYSTEM_LABEL = {
  powerplant: 'Powerplant',
  electrical: 'Electrical',
  instruments: 'Instruments',
};

export function FailuresPanel() {
  const [active, setActive] = useState(() => simulation.failures ?? healthyState());
  const [rejected, setRejected] = useState([]);
  const [open, toggle] = usePanelCollapse('failures', false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    const off = simulation.onEvent((event, value) => {
      if (!mounted.current || event !== 'failures') return;
      setActive(value.active);
      setRejected(value.rejected ?? []);
    });
    return () => { mounted.current = false; off(); };
  }, []);

  const activeCount = Object.values(active).filter(Boolean).length;

  return (
    <div className={`panel failures-panel${open ? '' : ' collapsed'}`}>
      <div className="panel-head">
        <span className="panel-title-icon"><IconFailures className="hud-inline-icon" />FAILURES</span>
        <span className="hw-head-right">
          <span
            className={`ap-status${activeCount ? ' fail' : ''}`}
            data-testid="failures-count"
          >
            {activeCount ? `${activeCount} ACTIVE` : 'NONE'}
          </span>
          <button className="tiny-btn" onClick={toggle} data-testid="toggle-failures">
            {open ? 'hide' : 'show'}
          </button>
        </span>
      </div>

      <div className="hw-actions">
        <button
          className="tiny-btn"
          onClick={() => simulation.clearFailures()}
          disabled={activeCount === 0}
          data-testid="failures-clear"
        >
          clear all
        </button>
        <span className="tiny dim">injected into the live aircraft</span>
      </div>

      {Object.entries(FAILURES_BY_SYSTEM).map(([system, keys]) => (
        <div key={system} className="fail-group">
          <div className="tiny dim fail-group-head">{SYSTEM_LABEL[system] ?? system}</div>
          {keys.map((key) => {
            const on = active[key] === true;
            return (
              <button
                key={key}
                type="button"
                className={`fail-row${on ? ' on' : ''}`}
                data-testid={`failure-${key}`}
                data-on={on ? '1' : '0'}
                title={FAILURES[key].effect}
                onClick={() => simulation.setFailures({ [key]: !on })}
              >
                <span className="fail-dot" />
                <span className="fail-label">{FAILURES[key].label}</span>
              </button>
            );
          })}
        </div>
      ))}

      {/* The effect of whatever is armed, so the instructor can confirm the
          exercise is the one they meant before the student reacts. */}
      {activeCount > 0 && (
        <div className="fail-effects" data-testid="failure-effects">
          {Object.keys(active).filter((k) => active[k]).map((k) => (
            <div key={k} className="tiny fail-effect">{FAILURES[k].effect}</div>
          ))}
        </div>
      )}

      {/* A rejected key means the UI and the model disagree about what exists.
          Silence here would be the failure-system lie this panel exists to
          prevent, so it is shown as an error rather than swallowed. */}
      {rejected.length > 0 && (
        <div className="hw-error" data-testid="failures-rejected">
          the simulation does not know: {rejected.join(', ')}
        </div>
      )}
    </div>
  );
}
