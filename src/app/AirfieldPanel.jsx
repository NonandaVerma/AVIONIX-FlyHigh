/**
 * One card for everything the airport is telling the pilot.
 *
 * ── WHY ONE CARD AND NOT THREE ──
 * The weather broadcast, the lighting state and the controller are three
 * systems, but to a pilot they are one question: what is this field saying,
 * and what am I allowed to do about it? Three separate cards fragmented that
 * into three places to look.
 *
 * It is also what the layout can afford. Measured at 1366x768, the left rail
 * has roughly THIRTY PIXELS of headroom once the telemetry and weather cards
 * are in it — so three more headers overflowed it by 283 px, and even one
 * extra card does not fit. One card with three sections costs a single
 * header.
 *
 * Each section keeps its own collapse state, so a pilot copying an ATIS can
 * leave it open without the ATC transcript shoving it off the rail.
 */
import { AtisPanel } from './AtisPanel.jsx';
import { FieldLightingPanel } from './FieldLightingPanel.jsx';
import { AtcPanel } from './AtcPanel.jsx';
import { usePanelCollapse } from './usePanelCollapse.js';
import { atcRuntime } from '../environment/atcRuntime.js';
import { fieldLighting } from '../environment/fieldLighting.js';
import { PCL_STATE } from '../environment/pclController.js';
import { isDarkEnoughToMatter } from '../environment/nightness.js';
import { useEffect, useState } from 'react';

/**
 * The one thing worth saying when the card is shut.
 *
 * A collapsed card must still answer the question a pilot would open it for.
 * Most urgent first: a runway you cannot see outranks a radio you cannot
 * reach, which outranks everything being fine.
 */
function summary() {
  /*
    The nightness check is the whole point of this line.

    Without it the badge read a red `RWY DARK` at MIDDAY at every
    pilot-controlled field — an unlit runway in daylight is entirely normal,
    and a safety badge that cries wolf every afternoon trains a pilot to
    ignore the one occasion it matters.

    It is shared with the instructor and the lighting panel rather than
    recomputed here, because a sixth private copy of "is it night" is
    exactly how this was got wrong in the first place.
  */
  if (isDarkEnoughToMatter()
    && fieldLighting.isPilotControlled
    && fieldLighting.status.state !== PCL_STATE.ON) return { text: 'RWY DARK', bad: true };
  if (atcRuntime.towered && !atcRuntime.radioUp) return { text: 'NO RADIO', bad: true };
  if (atcRuntime.service && !atcRuntime.towered) return { text: 'CTAF', bad: false };
  return { text: 'OK', bad: false };
}

export function AirfieldPanel({ airport }) {
  /*
    Closed by default, and that is a measurement rather than a preference:
    at 1366x768 neither rail has room for an open card of this height. The
    badge below carries what a shut card owes the pilot.
  */
  const [open, toggle] = usePanelCollapse('airfield', false);
  const [state, setState] = useState(summary);

  useEffect(() => {
    const id = setInterval(() => setState(summary()), 700);
    return () => clearInterval(id);
  }, []);

  return (
    <div className={`panel${open ? '' : ' collapsed'}`}>
      <div className="panel-head">
        <span>AIRFIELD</span>
        <span className="hw-head-right">
          <span
            className={`ap-status${state.bad ? ' fail' : ''}`}
            data-testid="airfield-state"
          >
            {state.text}
          </span>
          <button className="tiny-btn" onClick={toggle} data-testid="toggle-airfield">
            {open ? 'hide' : 'show'}
          </button>
        </span>
      </div>

      <AtisPanel airport={airport} embedded />
      <FieldLightingPanel embedded />
      <AtcPanel embedded />
    </div>
  );
}
