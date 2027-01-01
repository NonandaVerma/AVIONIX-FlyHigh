/**
 * The airfield lighting panel — what the field is doing, and what it said.
 *
 * ── WHY THIS PANEL EXISTS AT ALL ──
 * At a non-towered field the runway lights are a CONVERSATION, and a
 * conversation you cannot hear is indistinguishable from a broken simulator.
 * A pilot who arrives over Half Moon Bay at night and finds it black has two
 * possible explanations — "I have not keyed the mic" and "this thing is
 * broken" — and without somewhere to look, the second one wins every time.
 *
 * So this shows three things:
 *
 *   WHAT THE FIELD HAS   pilot-controlled or not, and on what frequency
 *   WHAT IT IS DOING     lit or dark, at which step, with how long left
 *   WHAT IT SAID         the last few responses, newest first
 *
 * ── IT REPORTS, IT DOES NOT INSTRUCT ──
 * Every line here describes the FIELD's behaviour. None of it tells the pilot
 * what to do, and none of it is a clearance. "Runway lighting timed out" is a
 * fact about some lamps; "you are cleared to land" is a thing only a
 * controller may say, and this panel is not a controller.
 */
import { useEffect, useRef, useState } from 'react';
import { fieldLighting } from '../environment/fieldLighting.js';
import { PCL_STATE } from '../environment/pclController.js';
import { PCL_TYPE, PCL_CLICKS } from '../environment/runwayLighting.js';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { radios } from '../navigation/radioState.js';
import { T } from '../simulation/telemetry.js';
import { nightnessNow, LIGHTING_MATTERS_NIGHTNESS } from '../environment/nightness.js';
import { usePanelCollapse } from './usePanelCollapse.js';
import { IconLight } from './hudIcons.jsx';

/** How many past responses to keep. Enough to see a keying, not a history. */
const LOG_LIMIT = 6;

/** Step names, by how many steps the installed system actually has. */
function stepLabel(step, stepCount) {
  if (step <= 0) return 'OFF';
  if (stepCount <= 1) return 'ON';
  if (stepCount === 3) return ['LOW', 'MED', 'HIGH'][step - 1] ?? `STEP ${step}`;
  // A five-step HIRL system is named by its step number, as the AIP does.
  return `STEP ${step}/${stepCount}`;
}

function mmss(seconds) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function FieldLightingPanel({ embedded = false }) {
  /*
    Closed by default, like the ATIS and ATC cards beside it.

    The discoverability this panel was built for does NOT depend on being
    open: the header badge goes red and reads DARK at night, and the
    instructor fires "RUNWAY IS DARK — Key the Mic · ENTER x7 · COM 122.800"
    in the pattern and on final. One click opens the detail.

    Three open cards here pushed the left rail past the viewport at
    1366x768 and 1600x900 — measured, not assumed — burying the telemetry a
    pilot is actually flying on.
  */
  const [open, toggle] = usePanelCollapse('field-lighting', embedded);
  const [log, setLog] = useState([]);
  const [status, setStatus] = useState(() => fieldLighting.status);
  const [spec, setSpec] = useState(() => fieldLighting.spec);
  const seq = useRef(0);

  /*
    The log is event-driven; the status is polled.

    Polling at 2 Hz rather than subscribing per frame: the countdown only
    needs to be right to the second, and re-rendering a React panel sixty
    times a second to animate a clock would cost more than the whole lighting
    system does.
  */
  useEffect(() => {
    const off = fieldLighting.subscribe((message) => {
      seq.current += 1;
      setLog((prev) => [{ id: seq.current, message }, ...prev].slice(0, LOG_LIMIT));
    });
    const id = setInterval(() => {
      setStatus(fieldLighting.status);
      setSpec(fieldLighting.spec);
      // Clicks age out of the five-second window whether or not anyone presses.
      setClicks(fieldLighting.clicksInWindow(performance.now() / 1000));

      /*
        From the shared helper, not a local copy. An unlit field in daylight
        is entirely normal — flagging it would cry wolf every afternoon.
      */
      setNight(nightnessNow());
    }, 500);
    return () => { off(); clearInterval(id); };
  }, []);

  const [clicks, setClicks] = useState(0);
  const [night, setNight] = useState(0);

  /*
    The avionics bus, from telemetry. A mic key does nothing with the radio
    dead, and a button that silently refuses is worse than one that says why.
  */
  const powered = simulation.ready && simulation.current?.[T.AVIONICS_ON] > 0.5;

  /**
   * Key the mic once — the same single keying the Enter key sends.
   *
   * Deliberately ONE click per press rather than a "turn the lights on"
   * button. The seven-click convention is the thing being learned, and a
   * button that did it in one would teach that the lights come on by magic.
   * What the interface owes the pilot is FEEDBACK, not a shortcut: on a real
   * aeroplane you hear each click in the headset, and here you can see them.
   */
  const keyMic = () => {
    if (!powered) return;
    const now = performance.now() / 1000;
    fieldLighting.key(now, radios.com.active);
    setClicks(fieldLighting.clicksInWindow(now));
  };

  const pilotControlled = (spec?.pcl ?? PCL_TYPE.NONE) !== PCL_TYPE.NONE;
  const freq = spec?.pclFrequencyMHz;
  const lit = status.state === PCL_STATE.ON;

  /*
    A field with no pilot control is not "off" — somebody else switched it on.
    Showing OFF there would read as a fault at every towered airport.
  */
  /** Dark enough that unlit lighting is a problem rather than a non-event. */
  const matters = night >= LIGHTING_MATTERS_NIGHTNESS;

  const headline = !pilotControlled ? 'FIELD LIT'
    : lit ? stepLabel(status.step, spec?.intensity === 'HIRL' ? 5 : 3)
      : matters ? 'DARK' : 'OFF (DAY)';

  return (
    <div className={`${embedded ? 'subpanel' : 'panel'}${open ? '' : ' collapsed'}`}>
      <div className={embedded ? 'subpanel-head' : 'panel-head'}>
        <span className="panel-title-icon"><IconLight className="hud-inline-icon" />AIRFIELD LIGHTING</span>
        <span className="hw-head-right">
          <span
            className={`ap-status${pilotControlled && !lit && matters ? ' fail' : ''}`}
            data-testid="field-lighting-state"
          >
            {headline}
          </span>
          <button
            className="tiny-btn"
            onClick={toggle}
            data-testid="toggle-field-lighting"
          >
            {open ? 'hide' : 'show'}
          </button>
        </span>
      </div>

        {!pilotControlled && (
          <div className="tiny dim" data-testid="field-lighting-mode">
            Lighting is switched by the tower or a timer. Nothing to key here.
          </div>
        )}

        {pilotControlled && (
          <>
            <div className="row">
              <span className="dim">Keys on</span>
              <span className="val" data-testid="field-lighting-freq">
                {Number.isFinite(freq) ? freq.toFixed(3) : '—'}
              </span>
            </div>
            <div className="row">
              <span className="dim">{lit ? 'Remaining' : 'Status'}</span>
              <span className="val" data-testid="field-lighting-remaining">
                {lit ? mmss(status.secondsRemaining) : 'Not keyed'}
              </span>
            </div>

            {/*
              WHY THE FIELD IS DARK, stated outright.

              A pilot cannot deduce the seven-click convention from a black
              runway, and a simulator that withholds it is not being realistic
              — a real pilot would have read it in the Chart Supplement during
              planning. This is that briefing.
            */}
            {!lit && (
              <div className="tiny dim" data-testid="field-lighting-hint">
                {matters
                  ? 'This field is unattended — nobody is here to switch the '
                    + 'lights on, so arriving pilots do it themselves by radio.'
                  : 'Unattended field. The lighting is pilot-controlled by '
                    + 'radio; you will need it after dark.'}
              </div>
            )}

            {/*
              The mic itself. One click per press, exactly like the Enter key,
              with the count shown — on a real aeroplane you hear each click
              in the headset, and without that feedback a user who keys six
              times has no way to know why nothing happened.
            */}
            <div className="hw-actions">
              <button
                className="tiny-btn"
                onClick={keyMic}
                disabled={!powered}
                data-testid="field-lighting-key"
                title={powered
                  ? 'Key the microphone once (same as the Enter key)'
                  : 'Avionics bus is off — the radio cannot transmit'}
              >
                KEY MIC
              </button>
              <span className="tiny dim" data-testid="field-lighting-clicks">
                {!powered ? 'avionics off'
                  : clicks > 0
                    ? `${clicks} click${clicks === 1 ? '' : 's'} · ${
                      clicks >= PCL_CLICKS.HIGH ? 'high'
                        : clicks >= PCL_CLICKS.MEDIUM ? 'medium — 7 for high'
                          : clicks >= PCL_CLICKS.LOW ? 'low — 5 med, 7 high'
                            : `${PCL_CLICKS.LOW - clicks} more for low`}`
                    : 'or press Enter · 3 low / 5 med / 7 high'}
              </span>
            </div>
          </>
        )}

        {log.length > 0 && (
          <div className="field-lighting-log" data-testid="field-lighting-log">
            {log.map((entry) => (
              <div key={entry.id} className="field-lighting-log-line">{entry.message}</div>
            ))}
          </div>
        )}
    </div>
  );
}
