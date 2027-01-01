/**
 * The ATC panel — what the controller said, and whether anyone is listening.
 *
 * ── WHY THE TRANSCRIPT IS THE PRIMARY OUTPUT ──
 * A clearance is heard once. Real pilots write them down, read them back, and
 * are expected to comply with something that existed for four seconds as
 * sound. Speech that vanishes the instant it is spoken reproduces the hardest
 * part of that without any of the tools a cockpit gives you for it — and
 * `speechSynthesis` is absent headless, varies by browser and is sometimes
 * disabled outright.
 *
 * So every exchange stays on screen. Audio is an enhancement.
 *
 * ── IT SHOWS WHICH SERVICE THIS FIELD HAS ──
 * Towered and non-towered are different services, not different settings. At
 * Dubai somebody clears you; at Half Moon Bay there is nobody to ask and you
 * announce instead. The panel says which, because a pilot waiting for a
 * clearance that is never coming has misunderstood the airspace rather than
 * the simulator.
 *
 * ── AND WHY YOU CANNOT HEAR THEM ──
 * Silence has several causes — avionics off, tuned away, no service here —
 * and they need different actions. Showing nothing at all would make them
 * indistinguishable, which is the mistake the dark runway made before it
 * learned to explain itself.
 */
import { useEffect, useState } from 'react';
import { atcRuntime, describeSignal } from '../environment/atcRuntime.js';
import { LIGHT_GUN_MEANING } from '../environment/atcEngine.js';
import { groundAwareness, SURFACE, HOLD } from '../environment/groundAwareness.js';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { usePanelCollapse } from './usePanelCollapse.js';
import { IconAirfield } from './hudIcons.jsx';

/** How much of the exchange to keep on screen. */
const LOG_LIMIT = 6;

const RAD_TO_DEG = 180 / Math.PI;
const FT_PER_M = 1 / 0.3048;

/** Who said it, as a short tag. */
const SPEAKER = {
  PILOT: 'YOU',
  ATC: 'ATC',
  LIGHT_GUN: 'LAMP',
  SYSTEM: '—',
};

export function AtcPanel({ embedded = false }) {
  /*
    Closed by default. The header badge still reports the state that matters
    — CTAF / TOWER / NO RADIO — and a left rail of six open cards buries the
    telemetry a pilot is actually flying on. Opened when you want to read the
    exchange.
  */
  const [open, toggle] = usePanelCollapse('atc', embedded);
  const [log, setLog] = useState(() => atcRuntime.transcript.slice(-LOG_LIMIT).reverse());
  const [, force] = useState(0);

  useEffect(() => {
    const off = atcRuntime.subscribe((_entry, transcript) => {
      setLog(transcript.slice(-LOG_LIMIT).reverse());
    });

    /*
      Polled at 2 Hz for the things that change without anyone speaking —
      radio reachability, the light-gun signal, the held clearance. A React
      re-render per frame to animate those would cost more than the whole
      ATC layer does.
    */
    const id = setInterval(() => force((n) => n + 1), 500);
    return () => { off(); clearInterval(id); };
  }, []);

  const service = atcRuntime.service;
  const towered = atcRuntime.towered;
  const radioUp = atcRuntime.radioUp;
  const signal = atcRuntime.lightGun;
  const powered = simulation.ready && simulation.current?.[T.AVIONICS_ON] > 0.5;

  /** The same contextual request the key makes, so the button matches it. */
  const callAtc = () => {
    if (!simulation.ready) return;
    const t = simulation.current;
    const ground = groundAwareness({
      latDeg: t[T.LAT] * RAD_TO_DEG,
      lonDeg: t[T.LON] * RAD_TO_DEG,
      altAglFt: t[T.ALT_AGL] * FT_PER_M,
      headingDeg: t[T.HEADING] * RAD_TO_DEG,
      groundSpeedKt: t[T.GROUND_SPEED] * 1.943844,
    }, atcRuntime.airport, atcRuntime.taxiways);

    atcRuntime.callAtc({
      onGround: t[T.ON_GROUND] > 0.5,
      onRunway: ground.surface === SURFACE.RUNWAY,
      nearHoldShort: ground.hold.state !== HOLD.CLEAR,
      altAglFt: t[T.ALT_AGL] * FT_PER_M,
    });
  };

  const headline = !service ? '—'
    : !towered ? 'CTAF'
      : radioUp ? 'TOWER'
        : 'NO RADIO';

  return (
    <div className={`${embedded ? 'subpanel' : 'panel'}${open ? '' : ' collapsed'}`}>
      <div className={embedded ? 'subpanel-head' : 'panel-head'}>
        <span className="panel-title-icon"><IconAirfield className="hud-inline-icon" />{towered ? 'ATC' : 'CTAF'}</span>
        <span className="hw-head-right">
          <span
            className={`ap-status${towered && !radioUp ? ' fail' : ''}`}
            data-testid="atc-state"
          >
            {headline}
          </span>
          <button className="tiny-btn" onClick={toggle} data-testid="toggle-atc">
            {open ? 'hide' : 'show'}
          </button>
        </span>
      </div>

      {service && (
        <>
          <div className="row">
            <span className="dim">{towered ? 'Tower' : 'Frequency'}</span>
            <span className="val" data-testid="atc-freq">
              {service.towerMHz.toFixed(3)}
            </span>
          </div>

          {towered && (
            <div className="row">
              <span className="dim">Clearance</span>
              <span className="val" data-testid="atc-clearance">
                {atcRuntime.clearance.replace(/_/g, ' ')}
              </span>
            </div>
          )}

          {/*
            THE LIGHT GUN.

            Shown as a banner rather than a log line because it is a standing
            instruction, not a thing that was said once — the lamp keeps
            showing it until the situation changes.
          */}
          {signal && (
            <div className="atc-lightgun" data-testid="atc-lightgun">
              <span className="atc-lightgun-dot" style={{
                background: LIGHT_GUN_MEANING[signal]?.colour ?? '#fff',
              }}
              />
              <span>
                <strong>{describeSignal(signal)}</strong>
                {' — '}
                {(simulation.ready && simulation.current?.[T.ON_GROUND] > 0.5
                  ? LIGHT_GUN_MEANING[signal]?.ground
                  : LIGHT_GUN_MEANING[signal]?.air) ?? 'no meaning in flight'}
              </span>
            </div>
          )}

          {/*
            Why you cannot hear anybody. Three different causes, three
            different actions — and at an uncontrolled field, no cause at all,
            because there was never anybody to call.
          */}
          {towered && !radioUp && (
            <div className="tiny dim" data-testid="atc-hint">
              {!powered
                ? 'Avionics bus is off — the radio cannot transmit. Watch the tower for light signals.'
                : `Tune COM1 to ${service.towerMHz.toFixed(3)} to reach the tower.`}
            </div>
          )}

          {!towered && (
            <div className="tiny dim" data-testid="atc-ctaf-note">
              Uncontrolled field — nobody issues clearances here. You announce
              your intentions and listen out for everybody else.
            </div>
          )}

          <div className="hw-actions">
            <button
              className="tiny-btn"
              onClick={callAtc}
              disabled={!powered}
              data-testid="atc-call"
              title={powered
                ? 'Request whatever comes next from where you are standing'
                : 'Avionics bus is off — the radio cannot transmit'}
            >
              {towered ? 'CALL ATC' : 'ANNOUNCE'}
            </button>
            <span className="tiny dim">or press Shift + Enter</span>
          </div>

          {log.length > 0 && (
            <div className="atc-log" data-testid="atc-log">
              {log.map((e) => (
                <div key={e.seq} className={`atc-line atc-${e.from.toLowerCase()}`}>
                  <span className="atc-who">{SPEAKER[e.from] ?? e.from}</span>
                  <span className="atc-text">{e.text}</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
