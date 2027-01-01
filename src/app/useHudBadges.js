/**
 * The dock's status dots.
 *
 * ── WHY A CLOSED DRAWER STILL HAS TO SHOUT ──
 * The rails were visually noisy but honest: a red `RWY DARK` pill was on
 * screen whether you wanted it or not. A dock hides everything by default,
 * which is the whole point — and would be a straight downgrade if the
 * hidden things could no longer get your attention.
 *
 * So each icon carries a dot. Red for something that is actively wrong,
 * amber for something injected or degraded, cyan or green for something
 * engaged and working. Nothing is invented: every dot below is read from
 * the same runtime the drawer would show you.
 *
 * Polled at 2 Hz rather than driven from the render loop. These change when
 * a switch is thrown or the sun goes down, not sixty times a second, and a
 * React re-render per frame to animate a 9 px dot would cost more than the
 * entire dock.
 */
import { useEffect, useState } from 'react';

import { fieldLighting } from '../environment/fieldLighting.js';
import { atcRuntime } from '../environment/atcRuntime.js';
import { PCL_STATE } from '../environment/pclController.js';
import { isDarkEnoughToMatter } from '../environment/nightness.js';
import { weather } from '../weather/weatherRuntime.js';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { autopilot } from '../controls/autopilot.js';
import { hardwareLink, LINK_STATUS } from '../controls/mqttAdapter.js';

const EMPTY = {
  weather: null,
  audio: null,
  airfield: null,
  autopilot: null,
  failures: null,
  hardware: null,
  instructor: null,
};

function read() {
  const out = { ...EMPTY };

  /*
    AIRFIELD — the most urgent thing this dock can report.

    A dark pilot-controlled runway at night outranks a radio you cannot
    reach, which outranks everything being fine. The nightness check is the
    same shared one the badge inside the card uses: without it the dot was
    red at midday, which trains a pilot to ignore it.
  */
  try {
    if (fieldLighting.isPilotControlled
      && fieldLighting.status.state !== PCL_STATE.ON
      && isDarkEnoughToMatter()) {
      out.airfield = 'red';
    } else if (atcRuntime.towered && !atcRuntime.radioUp) {
      out.airfield = 'amber';
    }
  } catch { /* a runtime not yet pointed at an airport reports nothing */ }

  /*
    WEATHER — flight category, not a fault. IFR is not broken weather, it
    is weather that changes what you may legally do, so it is amber rather
    than red and absent in VFR.
  */
  try {
    const cat = weather.snapshot?.flightCategory;
    if (cat === 'LIFR' || cat === 'IFR') out.weather = 'amber';
    else if (cat === 'MVFR') out.weather = 'cyan';
  } catch { /* no snapshot yet */ }

  try {
    if (typeof window !== 'undefined' && window.__audio?.muted) {
      out.audio = 'amber';
    }
  } catch { /* audio not initialised */ }

  try {
    // `snapshot()` is the panel's own accessor; there is no public `state`.
    if (autopilot.snapshot()?.engaged) out.autopilot = 'cyan';
  } catch { /* autopilot not ready */ }

  try {
    const active = Object.values(simulation.failures ?? {}).filter(Boolean).length;
    if (active > 0) out.failures = 'amber';
  } catch { /* worker not up */ }

  /*
    HARDWARE — green when a device is genuinely driving an axis, amber when
    a link is up but nothing is arming it. The distinction matters: a
    connected broker with a silent ESP32 looks identical to a working one
    from the outside, and that was worth a dot of its own.
  */
  try {
    const link = hardwareLink.snapshot().state;
    if (link === LINK_STATUS.CONNECTED) out.hardware = 'green';
    else if (link === LINK_STATUS.STALE) out.hardware = 'amber';
    else if (link === LINK_STATUS.ERROR) out.hardware = 'red';
  } catch { /* adapter not constructed */ }

  return out;
}

export function useHudBadges() {
  const [badges, setBadges] = useState(EMPTY);

  useEffect(() => {
    const tick = () => setBadges(read());
    tick();
    const id = setInterval(tick, 500);
    return () => clearInterval(id);
  }, []);

  return badges;
}
