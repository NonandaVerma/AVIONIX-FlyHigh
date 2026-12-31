/**
 * The airport's lighting, as a live runtime.
 *
 * One module-level singleton, in the same spirit as `weather` and
 * `simulation`: the renderer asks it how bright the field is, the radio tells
 * it when the mic was keyed, and the instructor asks it what the pilot is
 * being shown. None of them need to know about each other.
 *
 * ── WHY A RUNTIME AND NOT REACT STATE ──
 * The lights are read every frame from inside `useFrame`, sixty times a
 * second, and a React state update per frame would re-render the whole scene
 * graph to change a brightness float. This holds the value; React subscribes
 * only when it wants to display something to a human.
 *
 * ── LAMP INERTIA ──
 * Real airfield lighting is incandescent or halogen. It does not snap on: the
 * filament takes roughly a second to come up and rather longer to fade out,
 * and that slow swell is a large part of why keying the mic at a dark field
 * feels like waking something up rather than flicking a switch.
 *
 * So the displayed brightness CHASES the commanded brightness instead of
 * jumping to it, and it chases asymmetrically — faster up than down, which is
 * how a hot filament actually behaves.
 */
import { createPcl, PCL_STATE, describePcl } from './pclController.js';
import { lightingFor } from './airportLighting.js';
import { PCL_TYPE } from './runwayLighting.js';

/** Seconds for a lamp to reach full brightness from cold. */
export const LAMP_RISE_SEC = 1.1;

/** Seconds to fade out. Longer than the rise — the filament holds its heat. */
export const LAMP_FALL_SEC = 2.4;

/** Below this the lamps are treated as fully dark, to avoid a lingering glow. */
export const LAMP_CUTOFF = 0.004;

const state = {
  icao: null,
  designator: null,
  spec: null,
  pcl: null,
  /** What the system commands, 0..1. */
  commanded: 0,
  /** What the lamps are actually showing, 0..1, lagging `commanded`. */
  actual: 0,
  status: { state: PCL_STATE.ABSENT, step: 0, fraction: 1, secondsRemaining: 0, lastEvent: null },
  lastTickSec: null,
};

/** Listeners for human-facing events — the radio log, the instructor. */
const listeners = new Set();

/**
 * The last thing announced, so the field does not repeat itself.
 *
 * Without this, every click past a threshold re-announces the step it already
 * reached: a seven-click keying reads as "low, low, medium, medium, high" and
 * a mistuned one says "no response" seven times over. The field changes state
 * three times during that keying and should say so exactly three times.
 */
let lastAnnounced = null;

function emit(message) {
  if (!message || message === lastAnnounced) return;
  lastAnnounced = message;
  for (const fn of listeners) {
    /*
      Guarded. These run from inside the render loop and a throwing
      subscriber would otherwise take down the frame — the same lesson the
      MQTT adapter learned the hard way.
    */
    try { fn(message); } catch { /* a bad listener must not stop the lights */ }
  }
}

export const fieldLighting = {
  /** Subscribe to plain-language lighting events. Returns an unsubscribe. */
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  /**
   * Point the runtime at an airport's lighting.
   *
   * ── KEYED BY AIRPORT, NOT BY RUNWAY ──
   * Pilot-controlled lighting is ONE radio receiver on the field, wired to
   * the field's lighting circuit. Keying the mic lights the aerodrome, not a
   * single strip of it — so a two-runway airport has one PCL system, not two.
   *
   * This matters because the renderer mounts one component PER RUNWAY. The
   * first version keyed off the designator, so at Innsbruck and Dubai the two
   * instances re-registered on top of each other every frame, wiping the
   * keying each time: the lights could never have stayed on at either field.
   *
   * Re-registering the same airport is a no-op, which is what makes this safe
   * to call from a render path sixty times a second.
   *
   * @param {string} icao
   * @param {string} designator  the runway asking; used to find a spec
   */
  setRunway(icao, designator) {
    if (state.icao === icao) {
      /*
        Same field, another runway reporting in. Keep what we have — unless
        this runway has pilot-controlled lighting and the one we registered
        did not, which can happen when an unlit grass strip registers first.
      */
      if (state.spec && (state.spec.pcl ?? PCL_TYPE.NONE) !== PCL_TYPE.NONE) return;
      const candidate = lightingFor(icao, designator);
      if ((candidate.pcl ?? PCL_TYPE.NONE) === PCL_TYPE.NONE) return;
      state.spec = candidate;
      state.pcl = createPcl(candidate);
      state.status = state.pcl.update(state.lastTickSec ?? 0);
      return;
    }

    state.icao = icao;
    state.designator = designator;
    state.spec = lightingFor(icao, designator);
    state.pcl = createPcl(state.spec);
    state.commanded = 0;
    state.actual = 0;
    state.lastTickSec = null;
    lastAnnounced = null;
    state.status = state.pcl.update(0);
  },

  /** The runway's lighting config, or `null` before one is selected. */
  get spec() { return state.spec; },

  /** Live PCL status — state, step, seconds remaining. */
  get status() { return state.status; },

  /** `true` when this field's lights wait on the pilot. */
  get isPilotControlled() {
    return (state.spec?.pcl ?? PCL_TYPE.NONE) !== PCL_TYPE.NONE;
  },

  /** The frequency this field's lighting listens on, or `null`. */
  get frequencyMHz() { return state.spec?.pclFrequencyMHz ?? null; },

  /**
   * Brightness the lamps are actually showing, 0..1.
   *
   * This is the number the renderer wants. It lags the commanded value by the
   * filament time constants above.
   */
  get brightness() { return state.actual; },

  /**
   * Key the microphone once.
   *
   * @param {number} nowSec       monotonic seconds
   * @param {number} frequencyMHz what the COM radio is tuned to
   */
  key(nowSec, frequencyMHz) {
    if (!state.pcl) return null;
    const event = state.pcl.key(nowSec, frequencyMHz);
    state.status = state.pcl.update(nowSec);
    const message = describePcl(state.status, state.spec?.pclFrequencyMHz);
    emit(message);
    return event;
  },

  /**
   * Advance the lamps.
   *
   * @param {number} nowSec monotonic seconds
   * @returns {number} the displayed brightness
   */
  tick(nowSec) {
    if (!state.pcl) return state.actual;

    /*
      One advance per frame, however many runways ask.

      Each runway mounts its own renderer and each calls this, so at a
      two-runway field the filament would otherwise warm at twice the rate
      and the clock would run double. Returning the cached value for a
      repeated timestamp makes the extra callers free.
    */
    if (nowSec === state.lastTickSec) return state.actual;

    const previous = state.status.state;
    state.status = state.pcl.update(nowSec);

    /*
      A field with no pilot control is LIT, not dark — the tower or a timer
      switches it. Treating "nobody can key it" as "nobody did" would black
      out every towered airport in the catalogue.
    */
    state.commanded = state.status.state === PCL_STATE.ABSENT
      ? 1
      : state.status.fraction;

    // Announce a timeout, which is the one transition the pilot did not cause.
    if (previous === PCL_STATE.ON && state.status.state === PCL_STATE.OFF) {
      emit(describePcl(state.status, state.spec?.pclFrequencyMHz));
      /*
        The field is dark again, so the NEXT keying must be allowed to repeat
        words it has used before — otherwise a pilot who lights the field,
        times out, and re-keys hears nothing the second time.
      */
      lastAnnounced = null;
    }

    const dt = state.lastTickSec === null
      ? 0
      : Math.min(0.25, Math.max(0, nowSec - state.lastTickSec));
    state.lastTickSec = nowSec;

    /*
      Exponential approach rather than a linear ramp, because a filament
      heats toward equilibrium rather than at a constant rate. The asymmetry
      is deliberate: the fall is slower than the rise.
    */
    const rising = state.commanded > state.actual;
    const tau = rising ? LAMP_RISE_SEC : LAMP_FALL_SEC;
    if (dt > 0 && tau > 0) {
      const alpha = 1 - Math.exp(-dt / tau);
      state.actual += (state.commanded - state.actual) * alpha;
    } else if (dt === 0) {
      state.actual = state.commanded;
    }

    if (state.actual < LAMP_CUTOFF && !rising) state.actual = 0;
    return state.actual;
  },

  /** Keyings still inside the five-second window, for progress feedback. */
  clicksInWindow(nowSec) {
    return state.pcl?.clicksInWindow(nowSec) ?? 0;
  },

  /** Reset, for scenario setup and tests. */
  reset() {
    lastAnnounced = null;
    state.pcl?.reset();
    state.commanded = 0;
    state.actual = 0;
    state.lastTickSec = null;
    if (state.pcl) state.status = state.pcl.update(0);
  },
};
