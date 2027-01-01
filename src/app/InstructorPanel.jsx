/**
 * Live Flight Instructor (CFI) HUD card & windshield callout banner.
 *
 * Strictly advisory: reads live telemetry and controls, displays instant
 * prioritized key cues in the top banner and right-rail panel, optionally plays
 * a short chime on target arrivals, and loads the active airport's visual
 * pattern onto the G1000 MFD map. Never moves any control itself.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { createInstructorEngine } from '../instructor/instructorEngine.js';
import { clearPatternFromMfd, loadPatternOnMfd } from '../instructor/patternRoute.js';
import { navigation } from '../navigation/navigationState.js';
import { createWeatherAdvisor } from '../weather/weatherAdvisor.js';
import { weather } from '../weather/weatherRuntime.js';
import { T } from '../simulation/telemetry.js';
import { DEFAULT_AIRPORT } from '../environment/airports.js';
import { getAirport } from '../environment/airportCatalogue.js';
import { useSimStore } from '../store/useSimStore.js';
import { IconInstructor, IconWeather } from './hudIcons.jsx';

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

export function InstructorPanel({ airport = null, loadGeneration = 0, onGuidanceChange }) {
  const confirmedAirportIcao = useSimStore((s) => s.confirmedAirportIcao);
  const activeAirport = useMemo(
    () => airport ?? (confirmedAirportIcao ? getAirport(confirmedAirportIcao) : null) ?? DEFAULT_AIRPORT,
    [airport, confirmedAirportIcao],
  );
  const [active, setActive] = useState(false);
  const [chimeOn, setChimeOn] = useState(true);
  const [mfdRoute, setMfdRoute] = useState(true);
  const [guidance, setGuidance] = useState(null);

  const engineRef = useRef(null);
  const engineKeyRef = useRef(null);
  const advisorRef = useRef(null);
  const [wx, setWx] = useState({ advisories: [], status: null });
  const chimeOnRef = useRef(chimeOn);
  chimeOnRef.current = chimeOn;

  const instanceKey = `${activeAirport.icao}:${loadGeneration}`;
  if (!engineRef.current || engineKeyRef.current !== instanceKey) {
    engineRef.current = createInstructorEngine(activeAirport);
    engineKeyRef.current = instanceKey;
  }
  if (!advisorRef.current) advisorRef.current = createWeatherAdvisor();

  // Reset weather advisor latches/timers and instructor cues whenever the
  // airport or session load generation changes.
  useEffect(() => {
    advisorRef.current?.reset();
    setActive(false);
    setGuidance(null);
    setWx({ advisories: [], status: null });
    onGuidanceChange?.(null);
    clearPatternFromMfd();
  }, [instanceKey, onGuidanceChange]);

  useEffect(() => {
    const engine = engineRef.current;
    if (import.meta.env.DEV) {
      window.__instructor = {
        get active() { return active; },
        get stage() { return engine.stage; },
        get chimeOn() { return chimeOnRef.current; },
        get plan() { return navigation.plan.map((w) => ({ ...w })); },
        engine,
      };
    }
  }, [chimeOn, active, instanceKey]);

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
    if (mfdRoute && engine.route.supported) loadPatternOnMfd(engine.route);
    else clearPatternFromMfd();

    let lastKey = '';
    let lastWxKey = '';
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

      /*
        Weather advisories, evaluated on the same tick but kept in their OWN
        slot. They never replace a flight cue: the instructor's stage guidance
        ("rotate", "flaps 10") is time-critical and a crosswind note must not
        be able to displace it. The advisor applies its own hysteresis and
        repeat-suppression, so this runs at 150 ms without the panel flashing.
      */
      const t = simulation.current;
      const report = advisorRef.current.evaluate(weather.snapshot, {
        onGround: t[T.ON_GROUND] > 0.5,
        altAglFt: t[T.ALT_AGL] * 3.280839895,
      });
      /*
        Render what is CURRENTLY true. The advisor already deduplicates by
        family and applies hysteresis, so this just mirrors its output —
        no merging forward, which is what previously allowed a superseded
        crosswind advisory to sit beside its replacement.
      */
      const sigWx = report.advisories.map((a) => `${a.id}:${a.severity}`).join(',')
        + `|${report.status?.label ?? ''}`;
      if (sigWx !== lastWxKey) {
        lastWxKey = sigWx;
        setWx({ advisories: report.advisories.slice(0, 4), status: report.status });
      }
    };

    tick();
    const id = setInterval(tick, 150);
    return () => clearInterval(id);
  }, [active, mfdRoute, onGuidanceChange]);

  // Clear banner state if the component ever unmounts (e.g., exiting Screen 3).
  useEffect(() => () => {
    onGuidanceChange?.(null);
  }, [onGuidanceChange]);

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
          <span className="panel-title-icon"><IconInstructor className="hud-inline-icon" />INSTRUCTOR</span>
          <button className="tiny-btn" onClick={toggleActive}>start</button>
        </div>
      </div>
    );
  }

  return (
    <div className="panel instructor-panel open">
      <div className="panel-head">
        <span className="panel-title-icon"><IconInstructor className="hud-inline-icon" />INSTRUCTOR · FLIGHT COACH</span>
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

      {/*
        Weather guidance. A separate block from the flight cue above, with
        every item tagged by how it was derived — ISSUED (a real SIGMET/AIRMET
        from a meteorologist), MODELLED (inferred by a documented rule here),
        or DERIVED (arithmetic on known values, e.g. a crosswind component).
        Collapsing those three into one voice would be the easiest way for this
        panel to mislead.
      */}
      <div className="inst-wx">
        <div className="inst-wx-head"><span className="panel-title-icon"><IconWeather className="hud-inline-icon" />WEATHER</span></div>
        {wx.status && !wx.status.ok && (
          <div className="inst-wx-nodata">{wx.status.label}{wx.status.detail ? ` — ${wx.status.detail}` : ''}</div>
        )}
        {wx.advisories.length === 0 && wx.status?.ok && (
          <div className="tiny dim">
            No advisories from the available data. This is not a statement that no hazards exist.
          </div>
        )}
        {wx.advisories.map((a) => (
          <div key={a.id} className="inst-wx-item">
            <span className={`wx-sev wx-sev-${a.severity}`}>{a.severity.toUpperCase()}</span>
            <span>
              <span className="inst-wx-text">{a.label}</span>
              {a.detail && <div className="inst-wx-detail">{a.detail}</div>}
              <div className="inst-wx-deriv">{a.derivation}</div>
            </span>
          </div>
        ))}
      </div>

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
          disabled={!engineRef.current?.route?.supported}
          title={
            engineRef.current?.route?.supported
              ? `Show ${activeAirport.icao} pattern route on MFD map`
              : `No usable runway pattern route for ${activeAirport.icao}`
          }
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
