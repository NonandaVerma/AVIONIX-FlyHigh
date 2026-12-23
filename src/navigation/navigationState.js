/**
 * Navigation: the database, Direct-To, the flight plan, and the guidance those
 * produce.
 *
 * ── Everything here is computed from the aircraft's real coordinates ──
 * Bearing, distance, desired track and cross-track error all come from
 * `src/navigation/geo.js` — the same geodesic maths the autonomous flight
 * controller flies with — applied to the live `T.LAT` / `T.LON` telemetry and
 * published airport coordinates. Nothing is derived from screen positions.
 *
 * ── Waypoint sequencing ──
 * A waypoint is reached when the aircraft is inside the capture radius AND has
 * passed abeam it along the leg. Distance alone is not enough: an aircraft
 * that flies close to a waypoint without passing it has not reached it, and
 * one that passes slightly wide has. Both terms are geodesic.
 *
 * ── Not in the aircraft control state ──
 * Selecting a destination does not move the aeroplane. This is avionics state
 * and lives with the other avionics state, not in `aircraftControls`.
 */
import db from './navDatabase.json' with { type: 'json' };
import { distanceMeters, bearingDeg, legDeviation, wrap360 } from './geo.js';

export const NAV_DB = db;

/** Metres. Inside this AND past abeam, a waypoint counts as reached. */
const CAPTURE_RADIUS_M = 900;

// Back navigation state on globalThis so Vite HMR timestamps (`?t=...`) and dynamic
// test `import('/src/navigation/navigationState.js')` always read the same instance.
const state = (globalThis.__SIM_NAV_STATE ??= {
  /** Active Direct-To waypoint, or null. */
  directTo: null,
  /** Ordered flight-plan waypoints. */
  plan: [],
  /** Index of the active leg's destination within `plan`. */
  activeLeg: 0,
  /** Where the current leg started — the aircraft, or the previous waypoint. */
  legOrigin: null,
});

/* ─────────────────────────── database lookup ──────────────────────────── */

/**
 * Search the database by identifier, name or town.
 *
 * Identifier matches rank first and exact identifier matches rank above
 * those, because a pilot typing "KHAF" means KHAF.
 */
export function searchNav(query, limit = 8) {
  const q = String(query ?? '').trim().toUpperCase();
  if (!q) return [];
  const scored = [];
  for (const a of db.airports) {
    const ident = a.ident.toUpperCase();
    let score = -1;
    if (ident === q) score = 0;
    else if (ident.startsWith(q)) score = 1;
    else if (ident.includes(q)) score = 2;
    else if (a.name.toUpperCase().includes(q)) score = 3;
    else if ((a.municipality ?? '').toUpperCase().includes(q)) score = 4;
    if (score >= 0) scored.push({ score, a });
  }
  scored.sort((x, y) => x.score - y.score || x.a.ident.localeCompare(y.a.ident));
  return scored.slice(0, limit).map((s) => s.a);
}

export const findAirport = (ident) =>
  db.airports.find((a) => a.ident.toUpperCase() === String(ident).toUpperCase()) ?? null;

export const runwaysFor = (ident) =>
  db.runways.filter((r) => r.airport.toUpperCase() === String(ident).toUpperCase());

/* ───────────────────────────── selections ─────────────────────────────── */

export const navigation = {
  get directTo() { return state.directTo; },
  get plan() { return [...state.plan]; },
  get activeLeg() { return state.activeLeg; },

  /**
   * Activate Direct-To. The leg runs from where the aircraft is NOW to the
   * waypoint, which is what Direct-To means — the course is set by your
   * present position, not by anything previously selected.
   */
  activateDirectTo(identOrWaypoint, aircraftPos) {
    const wp = typeof identOrWaypoint === 'string'
      ? findAirport(identOrWaypoint) : identOrWaypoint;
    if (!wp) return null;
    state.directTo = wp;
    state.legOrigin = aircraftPos ? { ...aircraftPos } : null;
    return wp;
  },
  cancelDirectTo() {
    state.directTo = null;
    state.legOrigin = null;
  },

  /* ── flight plan ── */
  addWaypoint(identOrWaypoint, index = null) {
    const wp = typeof identOrWaypoint === 'string'
      ? findAirport(identOrWaypoint) : identOrWaypoint;
    if (!wp) return null;
    if (index === null || index >= state.plan.length) state.plan.push(wp);
    else state.plan.splice(Math.max(0, index), 0, wp);
    return wp;
  },
  removeWaypoint(index) {
    if (index < 0 || index >= state.plan.length) return false;
    state.plan.splice(index, 1);
    if (state.activeLeg >= state.plan.length) state.activeLeg = Math.max(0, state.plan.length - 1);
    return true;
  },
  moveWaypoint(from, to) {
    if (from < 0 || from >= state.plan.length || to < 0 || to >= state.plan.length) return false;
    const [wp] = state.plan.splice(from, 1);
    state.plan.splice(to, 0, wp);
    return true;
  },
  clearPlan() {
    state.plan = [];
    state.activeLeg = 0;
    state.legOrigin = null;
  },
  reset() {
    state.directTo = null;
    state.plan = [];
    state.activeLeg = 0;
    state.legOrigin = null;
  },
  setActiveLeg(i) {
    if (i < 0 || i >= state.plan.length) return false;
    state.activeLeg = i;
    state.legOrigin = null;
    return true;
  },

  /**
   * Advance the plan if the active waypoint has been reached.
   * Returns the waypoint that was sequenced, or null.
   */
  sequence(aircraftPos) {
    const target = state.plan[state.activeLeg];
    if (!target || !aircraftPos) return null;
    const distM = distanceMeters(aircraftPos, target);
    if (distM > CAPTURE_RADIUS_M) return null;

    // Inside the radius — but has it actually passed abeam? Compare against
    // the leg it is flying, so flying NEAR a waypoint without passing it does
    // not sequence the plan.
    const origin = state.legOrigin
      ?? state.plan[state.activeLeg - 1]
      ?? aircraftPos;
    const dev = legDeviation(aircraftPos, origin, target);
    const passed = dev.remainingM <= 0 || distM < CAPTURE_RADIUS_M * 0.35;
    if (!passed) return null;

    const reached = target;
    if (state.activeLeg < state.plan.length - 1) {
      state.activeLeg += 1;
      state.legOrigin = { latDeg: reached.latDeg, lonDeg: reached.lonDeg };
    }
    return reached;
  },
};

/* ───────────────────────────── guidance ───────────────────────────────── */

/**
 * The active guidance, or null when nothing is selected.
 *
 * Direct-To takes priority over the flight plan, as it does on the real unit:
 * activating Direct-To suspends route guidance until it is cancelled.
 *
 * `crossTrackM` is positive when the aircraft is RIGHT of the desired track.
 * Returns null — rather than zeros — when there is no navigation source, so
 * callers draw nothing instead of drawing meaningless guidance.
 */
export function activeGuidance(aircraftPos, groundTrackDeg = null) {
  if (!aircraftPos) return null;

  /*
    ── REJECT A POSITION THIS FUNCTION CANNOT USE ──

    Not defensive tidying. A caller that passed `{lat, lon}` instead of
    `{latDeg, lonDeg}` — or degrees where radians were meant — got back a
    fully-formed guidance object in which every distance and bearing was NaN,
    and NOTHING anywhere said so. The autopilot fed that NaN to JSBSim through
    the roll servo and destroyed the flight model, which does not recover.

    The contract is already documented as `{latDeg, lonDeg}`; this enforces
    it. Returning null is the same answer this function already gives for "no
    usable navigation", so every existing caller handles it — the moving map,
    the CDI and the instructor all draw nothing rather than drawing rubbish.

    Checked HERE rather than only in the autopilot because this function has
    several consumers, and a silent NaN is a hazard to all of them.
  */
  if (!Number.isFinite(aircraftPos.latDeg) || !Number.isFinite(aircraftPos.lonDeg)) {
    return null;
  }

  let target = null;
  let origin = null;
  let source = null;

  if (state.directTo) {
    target = state.directTo;
    origin = state.legOrigin ?? aircraftPos;
    source = 'DIRECT';
  } else if (state.plan.length) {
    target = state.plan[state.activeLeg];
    origin = state.legOrigin ?? state.plan[state.activeLeg - 1] ?? aircraftPos;
    source = 'FPL';
  }
  if (!target) return null;

  const distanceM = distanceMeters(aircraftPos, target);
  const bearing = wrap360(bearingDeg(aircraftPos, target));
  const dev = legDeviation(aircraftPos, origin, target);

  return {
    source,
    waypoint: target,
    legIndex: source === 'FPL' ? state.activeLeg : null,
    legCount: source === 'FPL' ? state.plan.length : null,
    bearingDeg: bearing,
    distanceNm: distanceM / 1852,
    desiredTrackDeg: wrap360(dev.desiredTrackDeg),
    crossTrackNm: dev.crossTrackM / 1852,
    groundTrackDeg: groundTrackDeg === null ? null : wrap360(groundTrackDeg),
    // Signed difference between where you are pointing and where you should be.
    trackErrorDeg: groundTrackDeg === null
      ? null : ((wrap360(dev.desiredTrackDeg) - wrap360(groundTrackDeg) + 540) % 360) - 180,
  };
}
