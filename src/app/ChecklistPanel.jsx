/**
 * Checklist panel.
 *
 * Shows the active procedure, what each item requires, what the aircraft
 * ACTUALLY is, and — when they disagree — which cockpit control to use.
 *
 * ── What it deliberately does not offer ──
 * There is no "mark complete" on an automatically verified item. If the
 * parking brake is off, the only way to make that line go green is to set the
 * parking brake. The acknowledge button appears only on items the simulation
 * genuinely cannot observe, and those items say why.
 */
import { useEffect, useRef, useState } from 'react';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { createChecklistEngine, STATUS } from '../checklists/checklistEngine.js';
import { makeContext } from '../checklists/definitions.js';
import { IconChecklist } from './hudIcons.jsx';

const DOT = {
  [STATUS.PASS]: { c: '#55d98b', t: '✓' },
  [STATUS.FAIL]: { c: '#ff6b6b', t: '✗' },
  [STATUS.PENDING]: { c: '#ffb74d', t: '•' },
  [STATUS.NOT_SIMULATED]: { c: '#5a6b7c', t: '–' },
};

export function ChecklistPanel() {
  const engineRef = useRef(null);
  if (!engineRef.current) engineRef.current = createChecklistEngine();
  const engine = engineRef.current;

  const [open, setOpen] = useState(true);
  const [view, setView] = useState(null);
  const [showWhy, setShowWhy] = useState(false);
  const [refusal, setRefusal] = useState(null);

  // Re-evaluate against live state. Telemetry never enters React state — only
  // the evaluated result does, and that is plain strings.
  useEffect(() => {
    if (!open) return undefined;
    const id = setInterval(() => {
      if (!simulation.ready) return;
      setView(engine.evaluate(engine.activeId,
        makeContext(simulation.current, simulation.controls)));
    }, 350);
    return () => clearInterval(id);
  }, [open, engine]);

  if (!open) {
    return (
      <div className="panel checklist-panel">
        <div className="panel-head">
          <span className="panel-title-icon"><IconChecklist className="hud-inline-icon" />CHECKLIST</span>
          <button className="tiny-btn" onClick={() => setOpen(true)}>show</button>
        </div>
      </div>
    );
  }

  const lists = engine.lists;

  return (
    <div className="panel checklist-panel open">
      <div className="panel-head">
        <span className="panel-title-icon"><IconChecklist className="hud-inline-icon" />CHECKLIST</span>
        <button className="tiny-btn" onClick={() => setOpen(false)}>hide</button>
      </div>

      <div className="row">
        <button className="tiny-btn" onClick={() => { engine.previous(); setRefusal(null); }}>◀</button>
        <select
          value={engine.activeId}
          onChange={(e) => { engine.setActive(e.target.value); setRefusal(null); }}
          className="checklist-select"
        >
          {lists.map((l) => <option key={l.id} value={l.id}>{l.title}</option>)}
        </select>
        <button className="tiny-btn" onClick={() => { engine.next(); setRefusal(null); }}>▶</button>
      </div>

      {view && (
        <>
          <div className="checklist-progress">
            <span className={view.complete ? 'ok' : 'dim'}>
              {view.passed}/{view.total} {view.complete ? 'COMPLETE' : ''}
            </span>
            {view.failed > 0 && <span className="bad">{view.failed} not set</span>}
            {view.notSimulated > 0 && (
              <span className="dim tiny">{view.notSimulated} not simulated</span>
            )}
          </div>

          <ol className="checklist-items">
            {view.items.map((it) => {
              const d = DOT[it.status];
              return (
                <li key={it.id} className={`cl-${it.status.toLowerCase()}`}>
                  <div className="cl-line">
                    <span className="cl-dot" style={{ color: d.c }}>{d.t}</span>
                    <span className="cl-label">{it.label}</span>
                    <span className="cl-req">{it.required}</span>
                  </div>
                  {it.status === STATUS.FAIL && (
                    <div className="cl-detail bad">
                      now <b>{it.actual}</b>{it.hint ? ` — ${it.hint}` : ''}
                    </div>
                  )}
                  {it.status === STATUS.PENDING && it.manual && (
                    <div className="cl-detail">
                      <button
                        className="tiny-btn"
                        onClick={() => {
                          const r = engine.acknowledge(view.id, it.id);
                          setRefusal(r.ok ? null : r.reason);
                        }}
                      >acknowledge</button>
                      <span className="dim tiny"> manual check</span>
                    </div>
                  )}
                  {it.status === STATUS.NOT_SIMULATED && it.note && (
                    <div className="cl-detail dim tiny">{it.note}</div>
                  )}
                  {showWhy && it.why && <div className="cl-detail dim tiny">{it.why}</div>}
                </li>
              );
            })}
          </ol>

          {refusal && <div className="cl-detail bad">{refusal}</div>}

          <div className="row">
            <button className="tiny-btn" onClick={() => setShowWhy((w) => !w)}>
              {showWhy ? 'hide why' : 'why'}
            </button>
            <button className="tiny-btn" onClick={() => engine.reset(view.id)}>restart</button>
          </div>
          <div className="dim tiny cl-source">{view.source}</div>
          <div className="dim tiny cl-disclaimer">
            Familiarisation aid only. Not a certified flight training device, and
            not a substitute for the aircraft POH/AFM or an instructor.
          </div>
        </>
      )}
    </div>
  );
}
