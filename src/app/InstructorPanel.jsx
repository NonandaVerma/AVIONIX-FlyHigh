/**
 * Live Flight Instructor (CFI) HUD card & windshield callout banner.
 *
 * Strictly advisory: reads live telemetry and controls, displays instant
 * prioritized key cues in the top banner and right-rail panel, optionally plays
 * a short chime on target arrivals, and loads the KHAF visual pattern onto the
 * G1000 MFD map. Never moves any control itself.
 */
import { useEffect, useRef, useState } from 'react';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { createInstructorEngine } from '../instructor/instructorEngine.js';
import { clearPatternFromMfd, loadPatternOnMfd } from '../instructor/patternRoute.js';

export function InstructorBanner({ guidance }) {
  if (!guidance) return null;
  const urgent = guidance.priority === 'urgent';
  return (
    <div className={`instructor-banner${urgent ? ' urgent' : ''}`}>
      <div className="ib-top">
        <span className="ib-stage">{guidance.stageLabel}</span>
        {guidance.targetInfo && <span className="ib-target">{guidance.targetInfo}</span>}
      </div>
      <div className="ib-main">
        {guidance.keyBadge && <kbd className="ib-key">{guidance.keyBadge}</kbd>}
        <span className="ib-text">{guidance.headline}</span>
      </div>
    </div>
  );
}

export function InstructorPanel({ onGuidanceChange }) {
  const [active, setActive] = useState(false);
  const [chimeOn, setChimeOn] = useState(true);
  const [mfdRoute, setMfdRoute] = useState(true);
  const [guidance, setGuidance] = useState(null);

  const engineRef = useRef(null);
  const chimeOnRef = useRef(chimeOn);
  chimeOnRef.current = chimeOn;

  if (!engineRef.current) engineRef.current = createInstructorEngine();

  useEffect(() => {
    const engine = engineRef.current;
    if (import.meta.env.DEV) {
      window.__instructor = {
        get active() { return active; },
        get stage() { return engine.stage; },
        get chimeOn() { return chimeOnRef.current; },
        engine,
      };
    }
  }, [chimeOn, active]);

  useEffect(() => {
    const engine = engineRef.current;

    if (!active) {
      setGuidance(null);
      onGuidanceChange?.(null);
      return undefined;
    }

    if (simulation.ready) {
      engine.syncFromState(simulation.current, simulation.controls);
    }
    if (mfdRoute) loadPatternOnMfd(engine.route);

    let lastKey = '';
    const tick = () => {
      if (!simulation.ready) return;
      const next = engine.evaluate(simulation.current, simulation.controls);
      if (!next) return;

      if (chimeOnRef.current && next.chime) window.__audio?.chime?.();

      const sig = `${next.stage}|${next.calloutId}|${next.keyBadge}|${next.targetInfo}|${next.priority}`;
      if (sig !== lastKey) {
        lastKey = sig;
        setGuidance(next);
        onGuidanceChange?.(next);
      }
    };

    tick();
    const id = setInterval(tick, 150);
    return () => clearInterval(id);
  }, [active, mfdRoute, onGuidanceChange]);

  const toggleActive = () => {
    window.__audio?.resume?.();
    if (active && mfdRoute) clearPatternFromMfd();
    setActive((a) => !a);
  };

  const toggleMfdRoute = () => {
    setMfdRoute((prev) => {
      const next = !prev;
      if (active) {
        if (next) loadPatternOnMfd(engineRef.current.route);
        else clearPatternFromMfd();
      }
      return next;
    });
  };

  const restartCoach = () => {
    window.__audio?.resume?.();
    engineRef.current.reset();
    if (simulation.ready) {
      engineRef.current.syncFromState(simulation.current, simulation.controls);
      const next = engineRef.current.evaluate(simulation.current, simulation.controls);
      if (next) {
        setGuidance(next);
        onGuidanceChange?.(next);
      }
    }
  };

  if (!active) {
    return (
      <div className="panel instructor-panel">
        <div className="panel-head">
          <span>INSTRUCTOR</span>
          <button className="tiny-btn" onClick={toggleActive}>start</button>
        </div>
      </div>
    );
  }

  return (
    <div className="panel instructor-panel open">
      <div className="panel-head">
        <span>INSTRUCTOR · FLIGHT COACH</span>
        <button className="tiny-btn" onClick={toggleActive}>stop</button>
      </div>

      {guidance && (
        <div className="inst-body">
          <div className="inst-stage">
            <span>{guidance.stageLabel}</span>
            <span className="dim">{guidance.activeWaypoint}</span>
          </div>
          <div className={`inst-callout${guidance.priority === 'urgent' ? ' urgent' : ''}`}>
            {guidance.keyBadge && <kbd className="inst-kbd">{guidance.keyBadge}</kbd>}
            <span>{guidance.headline}</span>
          </div>
          {guidance.targetInfo && (
            <div className="tiny dim inst-target">{guidance.targetInfo}</div>
          )}
        </div>
      )}

      <div className="inst-actions">
        <button
          className={`tiny-btn${chimeOn ? ' on' : ''}`}
          onClick={() => setChimeOn((c) => !c)}
          title="Toggle arrival chime tone"
        >
          {chimeOn ? 'chime on' : 'chime off'}
        </button>
        <button
          className={`tiny-btn${mfdRoute ? ' on' : ''}`}
          onClick={toggleMfdRoute}
          title="Show KHAF pattern route on MFD map"
        >
          {mfdRoute ? 'mfd route' : 'no route'}
        </button>
        <button className="tiny-btn" onClick={restartCoach} title="Re-sync instructor stage">
          sync
        </button>
      </div>
    </div>
  );
}
