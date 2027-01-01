/**
 * The live traffic picture — one source of truth for who is on the runway.
 *
 * The renderer draws the aeroplanes, the runway status lights read the
 * occupancy, and the instructor wants to know whether anyone is on final.
 * All three need the same answer at the same instant, and three independent
 * copies of it would eventually disagree — which, for a system whose entire
 * job is to say "something is there", is the one failure that matters.
 *
 * Module singleton, in the same spirit as `weather`, `simulation` and
 * `fieldLighting`.
 */
import { createTraffic, ON_RUNWAY_PHASES } from './trafficEngine.js';
import { runwayOccupancy, relActive, thlActive, OCCUPANCY } from './runwayOccupancy.js';

const state = {
  icao: null,
  designator: null,
  runway: null,
  engine: null,
  enabled: true,
  occupancy: { state: OCCUPANCY.CLEAR, occupants: [], arrivals: [], nearestArrivalM: null },
  lastTickSec: null,
};

export const trafficRuntime = {
  /** Point the runtime at a runway. Idempotent, so a render path may call it. */
  setRunway(airport, runway, { count = 3, seed = 7 } = {}) {
    if (!airport?.icao || !runway?.designator) return;
    if (state.icao === airport.icao && state.designator === runway.designator) return;

    state.icao = airport.icao;
    state.designator = runway.designator;
    state.runway = runway;
    state.engine = createTraffic({ airport, runway, count, seed });
    state.lastTickSec = null;
    state.occupancy = runwayOccupancy(runway, state.engine?.aircraft ?? []);
  },

  get engine() { return state.engine; },
  get aircraft() { return state.engine?.aircraft ?? []; },
  get occupancy() { return state.occupancy; },
  get enabled() { return state.enabled; },

  setEnabled(on) {
    state.enabled = Boolean(on);
    if (!state.enabled) {
      state.occupancy = { state: OCCUPANCY.CLEAR, occupants: [], arrivals: [], nearestArrivalM: null };
    }
  },

  /**
   * Advance the traffic and recompute occupancy.
   *
   * @param {number} nowSec   monotonic seconds
   * @param {object} player   `{ latDeg, lonDeg, altAglFt, onGround, speedKt }`
   *        The player counts as traffic: they occupy a runway exactly as much
   *        as anyone else, and the lights must say so.
   */
  tick(nowSec, player = null) {
    if (!state.engine) return state.occupancy;

    // One advance per frame, however many consumers ask.
    if (nowSec === state.lastTickSec) return state.occupancy;
    const dt = state.lastTickSec === null ? 0 : nowSec - state.lastTickSec;
    state.lastTickSec = nowSec;

    if (!state.enabled) {
      // Player-only occupancy so ATC and RWSL stay truthful when AI traffic is off.
      const only = player ? [{ id: 'PLAYER', ...player }] : [];
      state.occupancy = runwayOccupancy(state.runway, only);
      return state.occupancy;
    }

    /*
      The player's own occupancy is resolved BEFORE the AI moves, so traffic
      holds short for a human sitting on the runway rather than discovering
      them a frame late.
    */
    const playerOnRunway = Boolean(player) && isOnRunway(player, state.runway);
    if (dt > 0) state.engine.update(dt, playerOnRunway);

    const all = player ? [...state.engine.aircraft, { id: 'PLAYER', ...player }]
      : state.engine.aircraft;
    state.occupancy = runwayOccupancy(state.runway, all);
    return state.occupancy;
  },

  /** Should Runway Entrance Lights be red? */
  get relOn() { return state.enabled && relActive(state.occupancy); },

  /** Should Takeoff Hold Lights be red for the player? */
  get thlOn() { return state.enabled && thlActive(state.occupancy, 'PLAYER'); },

  reset() {
    state.engine?.reset();
    state.lastTickSec = null;
  },
};

/*
  Dev handle, so a headless test can watch occupancy and RWSL change in a
  real browser rather than only in a unit test. Never read by anything that
  renders.
*/
if (typeof globalThis !== 'undefined' && import.meta.env?.DEV) {
  globalThis.__trafficRuntime = trafficRuntime;
}

/** Cheap on-pavement test, reusing the occupancy geometry. */
function isOnRunway(aircraft, runway) {
  if (!runway) return false;
  const o = runwayOccupancy(runway, [{ id: '_', ...aircraft }]);
  return o.occupants.length > 0;
}

export { ON_RUNWAY_PHASES };
