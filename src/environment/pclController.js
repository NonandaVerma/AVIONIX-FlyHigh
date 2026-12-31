/**
 * Pilot-controlled lighting — the pilot keys the microphone, the field
 * answers.
 *
 * Pure logic. No three.js, no React, no radio stack: it takes mic keyings and
 * a clock and reports what the airport's lights are doing. That separation is
 * what lets the *meaning* of the thing be unit-tested, because the meaning is
 * the part that matters.
 *
 * ── WHAT THIS ACTUALLY IS ──
 * A non-towered airport has nobody in it at night. There is no controller, no
 * lineman, nobody to walk over and throw a switch. So the lighting is wired to
 * a radio receiver on the field's published frequency, and the pilot switches
 * it on from the aeroplane by keying the mic:
 *
 *     7 clicks within 5 seconds  ->  HIGH intensity
 *     5 clicks within 5 seconds  ->  MEDIUM
 *     3 clicks within 5 seconds  ->  LOW
 *
 * Fifteen minutes later it switches itself off.
 *
 * This is the only two-way lighting conversation in civil aviation that does
 * not involve a controller — the pilot asks, the field answers, and the answer
 * is visible from ten miles out.
 *
 * ── WHY IT IS NOT A CONVENIENCE FEATURE ──
 * At Half Moon Bay at night the runway lights DO NOT EXIST until somebody
 * keys them on. A pilot who does not know this arrives overhead a black hole
 * where the airport should be. Simulating the lights as permanently lit does
 * not make the sim easier — it removes the single most important piece of
 * airmanship the field demands.
 *
 * ── THE SEVEN-CLICK CONVENTION ──
 * Always key seven on arrival, even if you want low intensity. Seven is the
 * only count that is guaranteed to reach a system whose state you cannot see
 * — if somebody left it on low, three more clicks tell you nothing, and
 * stepping DOWN from high is a deliberate act once you can see the field.
 * Seven also re-arms the fifteen-minute timer from whatever it had left.
 */
import {
  PCL_TYPE, PCL_CLICKS, PCL_WINDOW_SEC, PCL_DURATION_SEC,
  INTENSITY_CLASS, INTENSITY_STEPS, INTENSITY_FRACTION,
} from './runwayLighting.js';

/** Tolerance when matching the keyed frequency, MHz. */
export const FREQ_TOLERANCE_MHZ = 0.001;

/** What the system is doing. */
export const PCL_STATE = {
  /** No pilot-controlled lighting installed here. */
  ABSENT: 'ABSENT',
  /** Installed, dark, waiting to be keyed. */
  OFF: 'OFF',
  /** Lit, counting down. */
  ON: 'ON',
};

/**
 * Why the lights are at the level they are.
 *
 * Reported so the instructor layer can explain the field's behaviour rather
 * than merely observe it — "your fifteen minutes ran out" is a different
 * lesson from "you keyed the wrong frequency".
 */
export const PCL_EVENT = {
  KEYED_LOW: 'KEYED_LOW',
  KEYED_MEDIUM: 'KEYED_MEDIUM',
  KEYED_HIGH: 'KEYED_HIGH',
  /** Keyed, but this field has only one intensity to give. */
  KEYED_ON: 'KEYED_ON',
  /** The fifteen minutes expired. */
  TIMED_OUT: 'TIMED_OUT',
  /** Keyed on a frequency this field does not listen to. */
  WRONG_FREQUENCY: 'WRONG_FREQUENCY',
  /** Keyed, but not enough clicks inside the window to mean anything. */
  INCOMPLETE: 'INCOMPLETE',
};

/**
 * Create a PCL system for one runway.
 *
 * @param {object} spec from `lightingFor()` — `pcl`, `pclFrequencyMHz`, `intensity`
 */
export function createPcl(spec = {}) {
  const type = spec.pcl ?? PCL_TYPE.NONE;
  const frequencyMHz = spec.pclFrequencyMHz ?? null;
  const intensityClass = spec.intensity ?? INTENSITY_CLASS.MIRL;
  const stepCount = INTENSITY_STEPS[intensityClass] ?? 1;
  const fractions = INTENSITY_FRACTION[intensityClass] ?? [1];

  /** Timestamps of recent keyings, seconds. Pruned to the 5 s window. */
  let keyings = [];
  /** When the lights go out, seconds. `null` when dark. */
  let expiresAtSec = null;
  /** 1-based step, or 0 when dark. */
  let step = 0;
  let lastEvent = null;

  /**
   * Map a click count to a step on THIS system.
   *
   * A three-step keying on a LIRL field cannot select "low" — there is only
   * one intensity installed, so any valid keying turns it on. Pretending
   * otherwise would invent equipment the field does not have.
   */
  function stepForClicks(clicks) {
    if (type === PCL_TYPE.ONE_STEP) return clicks >= PCL_CLICKS.LOW ? 1 : 0;
    if (clicks >= PCL_CLICKS.HIGH) return stepCount;
    if (clicks >= PCL_CLICKS.MEDIUM) return Math.min(stepCount, Math.max(1, Math.ceil(stepCount / 2)));
    if (clicks >= PCL_CLICKS.LOW) return 1;
    return 0;
  }

  function eventForClicks(clicks) {
    if (type === PCL_TYPE.ONE_STEP) return PCL_EVENT.KEYED_ON;
    if (clicks >= PCL_CLICKS.HIGH) return PCL_EVENT.KEYED_HIGH;
    if (clicks >= PCL_CLICKS.MEDIUM) return PCL_EVENT.KEYED_MEDIUM;
    return PCL_EVENT.KEYED_LOW;
  }

  return {
    type,
    frequencyMHz,
    intensityClass,
    stepCount,

    /**
     * Register one mic keying.
     *
     * @param {number} nowSec       monotonic clock
     * @param {number} onFrequency  the frequency keyed, MHz
     * @returns {string} the resulting `PCL_EVENT`
     */
    key(nowSec, onFrequency) {
      if (type === PCL_TYPE.NONE) return (lastEvent = null);

      /*
        The field only listens on its own frequency. Keying the wrong one is
        one of the commonest reasons a pilot reports "the lights are out" at
        an airport whose lights are perfectly serviceable — so it is a
        distinct, reportable outcome rather than a silent no-op.
      */
      if (frequencyMHz !== null && Number.isFinite(onFrequency)
        && Math.abs(onFrequency - frequencyMHz) > FREQ_TOLERANCE_MHZ) {
        return (lastEvent = PCL_EVENT.WRONG_FREQUENCY);
      }

      keyings = keyings.filter((t) => nowSec - t <= PCL_WINDOW_SEC);
      keyings.push(nowSec);

      const requested = stepForClicks(keyings.length);
      if (requested === 0) return (lastEvent = PCL_EVENT.INCOMPLETE);

      /*
        The system steps UP through low and medium on the way to high, exactly
        as a real one does — the pilot keying seven sees the field come alive
        at three and brighten twice more. It never steps DOWN mid-sequence,
        which is why a 7-click keying cannot be spoiled by passing 5.
      */
      if (requested >= step) step = requested;
      expiresAtSec = nowSec + PCL_DURATION_SEC;
      return (lastEvent = eventForClicks(keyings.length));
    },

    /**
     * Advance the clock and report the field's state.
     *
     * @param {number} nowSec
     */
    update(nowSec) {
      if (type === PCL_TYPE.NONE) {
        return {
          state: PCL_STATE.ABSENT,
          step: 0,
          /*
            A field without PCL is not a dark field — its lights are on a
            timer or a tower switch. Full brightness is the right answer, and
            conflating "no pilot control" with "no lights" would black out
            every towered airport in the catalogue.
          */
          fraction: 1,
          secondsRemaining: 0,
          lastEvent: null,
        };
      }

      if (expiresAtSec !== null && nowSec >= expiresAtSec) {
        expiresAtSec = null;
        step = 0;
        keyings = [];
        lastEvent = PCL_EVENT.TIMED_OUT;
      }

      const on = step > 0;
      return {
        state: on ? PCL_STATE.ON : PCL_STATE.OFF,
        step,
        fraction: on ? (fractions[Math.min(step, fractions.length) - 1] ?? 1) : 0,
        secondsRemaining: on ? Math.max(0, expiresAtSec - nowSec) : 0,
        lastEvent,
      };
    },

    /**
     * How many keyings are still inside the five-second window.
     *
     * Exposed so the interface can show the pilot their progress toward
     * three, five or seven. On a real aeroplane you count your own clicks
     * and hear them in the headset; on a keyboard there is no such feedback,
     * and without it a user who keys six times has no way to know why
     * nothing happened.
     */
    clicksInWindow(nowSec) {
      return keyings.filter((t) => nowSec - t <= PCL_WINDOW_SEC).length;
    },

    /** Force a state, for instructor scenarios and tests. */
    reset() {
      keyings = [];
      expiresAtSec = null;
      step = 0;
      lastEvent = null;
    },
  };
}

/**
 * Plain-language description of what the field just did.
 *
 * For the instructor layer and the radio log. Deliberately describes the
 * FIELD's behaviour, never the pilot's obligations — this system reports
 * what the lights are doing and is not in the business of issuing
 * instructions.
 */
export function describePcl(status, freqMHz) {
  const freq = Number.isFinite(freqMHz) ? freqMHz.toFixed(3) : 'the CTAF';
  switch (status.lastEvent) {
    case PCL_EVENT.KEYED_HIGH: return 'Runway lighting to high intensity.';
    case PCL_EVENT.KEYED_MEDIUM: return 'Runway lighting to medium intensity.';
    case PCL_EVENT.KEYED_LOW: return 'Runway lighting to low intensity.';
    case PCL_EVENT.KEYED_ON: return 'Runway lighting on.';
    case PCL_EVENT.TIMED_OUT: return 'Runway lighting timed out — key again to restore it.';
    case PCL_EVENT.WRONG_FREQUENCY:
      return `No response — this field's lighting answers on ${freq}.`;
    case PCL_EVENT.INCOMPLETE: return null;
    default: return null;
  }
}
