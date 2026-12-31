/**
 * The live ATC link — what the controller is saying, and whether you can
 * hear them.
 *
 * Holds the controller, decides when the light gun comes out, and owns the
 * transcript. The DECISIONS come from `atcEngine.js`, which is pure and
 * tested; this file owns the radio, the clock and the speech synthesiser.
 *
 * ── WHEN THE RADIO DIES, THE CONTROLLER DOES NOT GO AWAY ──
 * That is the whole point of the light gun, and it is the reason this
 * runtime tracks two separate things: whether a controller EXISTS, and
 * whether you can currently talk to them.
 *
 *   Avionics off, or COM tuned away from the tower, at a TOWERED field
 *   -> the controller is still there, still watching, and switches to the
 *      signal lamp. You have lost the radio, not the clearance.
 *
 *   At a NON-TOWERED field the same failure means something quite
 *   different: there was never anybody to call, so losing the radio costs
 *   you the ability to ANNOUNCE rather than the ability to ask. There is no
 *   light gun, because there is no tower holding one.
 *
 * ── STOP BARS ARE LIT BY DEFAULT ──
 * A stop bar's resting state is RED. It is extinguished only by a clearance,
 * and the rule it carries is absolute: a lit stop bar is never crossed,
 * whatever was said on the radio. That inversion — default-deny rather than
 * default-allow — is why it had to wait for a controller to exist.
 */
import {
  createAtc, atcService, ATC_SERVICE, CLEARANCE, REQUEST, LIGHT_GUN_MEANING,
} from './atcEngine.js';
import { trafficRuntime } from './trafficRuntime.js';
import { getOsmAirportScenery } from './osmScenery.js';

/** A tuned frequency within this of the published one is "on frequency". */
export const FREQ_TOLERANCE_MHZ = 0.006;

const state = {
  icao: null,
  designator: null,
  airport: null,
  taxiways: [],
  atc: null,
  service: null,
  /** Can the aeroplane currently talk to the controller? */
  radioUp: false,
  /** The signal the tower is showing, when the radio is down. */
  lightGun: null,
  transcript: [],
  speechEnabled: true,
  lastSpoken: null,
};

const listeners = new Set();

function emit(entry) {
  for (const fn of listeners) {
    // Guarded — a throwing subscriber must not take the controller down.
    try { fn(entry, state.transcript); } catch { /* ignore */ }
  }
}

function log(from, text, meta = {}) {
  if (!text) return null;
  const entry = { from, text, seq: state.transcript.length + 1, ...meta };
  state.transcript.push(entry);
  if (state.transcript.length > 40) state.transcript.shift();
  emit(entry);
  return entry;
}

function synth() {
  return (typeof globalThis !== 'undefined' && globalThis.speechSynthesis) || null;
}

export const atcRuntime = {
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  /** Point the runtime at a field. Idempotent. */
  setAirport(airport, runway, callsign = 'N172SP') {
    const designator = runway?.designator ?? null;
    if (state.icao === airport?.icao && state.designator === designator) return;
    state.icao = airport?.icao ?? null;
    state.designator = designator;
    state.airport = airport ?? null;
    /*
      Cached here so the key handler can resolve ground position without
      reaching for the scenery store on every press.
    */
    state.taxiways = getOsmAirportScenery(airport?.icao)?.taxiways ?? [];
    state.service = atcService(state.icao);
    state.atc = createAtc({ airport, runway: designator, callsign });
    state.transcript = [];
    state.lightGun = null;
    state.lastSpoken = null;
  },

  get atc() { return state.atc; },
  get airport() { return state.airport; },
  get taxiways() { return state.taxiways; },
  get service() { return state.service; },
  get towered() { return state.service?.service === ATC_SERVICE.TOWERED; },
  get clearance() { return state.atc?.clearance ?? CLEARANCE.NONE; },
  get transcript() { return state.transcript; },
  get radioUp() { return state.radioUp; },
  get lightGun() { return state.lightGun; },
  get canSpeak() {
    return Boolean(synth())
      && typeof globalThis.SpeechSynthesisUtterance === 'function';
  },

  setSpeechEnabled(on) {
    state.speechEnabled = Boolean(on);
    if (!on) this.stopSpeaking();
  },

  /**
   * STOP BAR state.
   *
   * Lit unless a clearance explicitly permits entering or crossing. Towered
   * fields only — a stop bar at an uncontrolled airport would be a red bar
   * nobody can switch off.
   */
  get stopBarLit() {
    if (!this.towered) return false;
    const c = this.clearance;
    return !(c === CLEARANCE.CROSS
      || c === CLEARANCE.LINE_UP_AND_WAIT
      || c === CLEARANCE.TAKEOFF);
  },

  /**
   * What this aeroplane should be asking for, from where it is.
   *
   * ── WHY ONE KEY AND NOT FIVE ──
   * A pilot does not choose from a menu of clearances; they ask for the one
   * thing that comes next. Holding short, you ask to line up. Lined up, you
   * ask for take-off. On final, you ask to land. The sequence is almost
   * never ambiguous, and binding five separate keys to it would make the
   * pilot do bookkeeping the situation already answers.
   *
   * At an uncontrolled field the same progression produces position
   * REPORTS rather than requests — the words differ, the sequence does not.
   *
   * @param {object} ctx `{ onGround, onRunway, altAglFt, nearHoldShort }`
   */
  nextRequest(ctx = {}) {
    const { onGround = true, onRunway = false, nearHoldShort = false } = ctx;

    if (!onGround) return REQUEST.LANDING;

    // On the pavement: the only thing left to ask for is to leave it.
    if (onRunway) return REQUEST.TAKEOFF;

    /*
      At the holding position, what you want depends on whether the runway
      is your destination or merely in the way. Holding a taxi clearance
      with the runway ahead means you are going somewhere past it, so you
      ask to CROSS; otherwise you are departing and ask to line up.
    */
    if (nearHoldShort) {
      return this.clearance === CLEARANCE.TAXI ? REQUEST.CROSS : REQUEST.LINE_UP;
    }

    return REQUEST.TAXI;
  },

  /** Ask for whatever comes next from here. */
  callAtc(ctx = {}) {
    return this.request(this.nextRequest(ctx), ctx);
  },

  /**
   * Make a request of the controller.
   *
   * @param {string} request  one of `REQUEST`
   * @param {object} context  `{ altAglFt, onGround, onRunway }`
   */
  request(request, context = {}) {
    if (!state.atc) return null;

    /*
      You cannot ask for anything you cannot transmit. At a towered field
      that is the moment the light gun becomes the conversation; at an
      uncontrolled one it simply means nobody heard your announcement.
    */
    if (!state.radioUp) {
      log('SYSTEM', this.towered
        ? 'No radio contact — watch the tower for light signals.'
        : 'No radio — your position report was not transmitted.');
      return { granted: false, reason: 'NO_RADIO' };
    }

    const occupancy = trafficRuntime.occupancy;
    const result = state.atc.request(request, { ...context, occupancy });

    if (result.pilot) log('PILOT', result.pilot);
    if (result.controller) {
      log('ATC', result.controller, { granted: result.granted });
      this.speak(result.controller);
    }
    return result;
  },

  /**
   * Advance the link: resolve radio reachability, re-examine clearances,
   * and show a light signal if that is all that is left.
   *
   * @param {object} opts `{ comMHz, avionicsOn, onGround, onRunway, altAglFt }`
   */
  tick({ comMHz, avionicsOn, onGround = true, onRunway = false, altAglFt = 0 } = {}) {
    if (!state.atc || !state.service) return;

    const freq = this.towered ? state.service.towerMHz : state.service.towerMHz;
    const tuned = Number.isFinite(comMHz)
      && Math.abs(comMHz - freq) < FREQ_TOLERANCE_MHZ;
    state.radioUp = Boolean(avionicsOn) && tuned;

    const occupancy = trafficRuntime.occupancy;

    /*
      A clearance already issued is re-examined every tick. Controllers do
      not grant permission and stop watching, and a simulator that did would
      teach that a clearance, once given, is a guarantee.
    */
    if (state.radioUp) {
      const review = state.atc.review({ occupancy });
      if (review?.controller) {
        log('ATC', review.controller, { urgent: true });
        this.speak(review.controller);
      }
      state.lightGun = null;
      return;
    }

    /*
      Radio down. At a towered field the controller reaches for the lamp —
      and the signal is logged as well as shown, because a headless or muted
      user must still see every instruction they are being given.
    */
    if (!this.towered) { state.lightGun = null; return; }

    const signal = state.atc.lightGunFor({ occupancy, onGround, onRunway });
    if (signal !== state.lightGun) {
      state.lightGun = signal;
      const meaning = LIGHT_GUN_MEANING[signal];
      const text = onGround ? meaning?.ground : meaning?.air;
      log('LIGHT_GUN', `${describeSignal(signal)} — ${text ?? 'no meaning in flight'}`,
        { signal, urgent: true });
    }
  },

  /** Say something, where the browser can. Text is always logged regardless. */
  speak(text) {
    const s = synth();
    if (!s || !text || !state.speechEnabled || !this.canSpeak) return false;
    if (text === state.lastSpoken) return false;
    try {
      const u = new globalThis.SpeechSynthesisUtterance(text);
      /*
        Faster and flatter than the ATIS voice. A controller is terse and
        slightly clipped; a recorded weather broadcast is measured because
        it is being copied down. They should not sound the same.
      */
      u.rate = 1.05;
      u.pitch = 0.95;
      s.speak(u);
      state.lastSpoken = text;
      return true;
    } catch {
      return false;
    }
  },

  stopSpeaking() {
    const s = synth();
    if (s) { try { s.cancel(); } catch { /* ignore */ } }
  },

  reset() {
    state.atc?.reset();
    state.transcript = [];
    state.lightGun = null;
    state.lastSpoken = null;
    this.stopSpeaking();
  },
};

/** "Flashing green", "steady red" — the signal as a pilot would describe it. */
export function describeSignal(signal) {
  if (!signal) return 'No signal';
  return signal
    .toLowerCase()
    .replace(/_/g, ' ')
    .replace(/^./, (c) => c.toUpperCase());
}

/* Dev handle for the headless verification. Never read by anything that renders. */
if (typeof globalThis !== 'undefined' && import.meta.env?.DEV) {
  globalThis.__atcRuntime = atcRuntime;
}
