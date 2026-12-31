/**
 * Who is using the runway, and what the lights should say about it.
 *
 * Pure logic over positions. This is the layer that was missing when the
 * audit deferred RWSL: the lights were buildable all along, but nothing in
 * the simulator could answer "is anybody on the runway?" — and a runway
 * status light with no traffic model is a red lamp that can never illuminate.
 *
 * ── RWSL IS NOT A CLEARANCE SYSTEM ──
 * Runway Status Lights are fully automatic. No controller operates them, no
 * clearance turns them on or off, and they tell a pilot exactly one thing:
 * THE RUNWAY IS UNSAFE TO ENTER RIGHT NOW. They never say it is safe, and
 * they never grant permission — a dark REL means only that the system sees
 * no conflict, not that anyone has cleared you.
 *
 * That distinction is why RWSL can exist here while stop bars still cannot.
 * A stop bar is switched by a controller and means "wait for me"; this is
 * switched by surveillance and means "something is there".
 *
 *   REL — Runway Entrance Lights. In the taxiway, at the holding position,
 *         facing the aeroplane about to enter. Red when the runway is in use.
 *
 *   THL — Takeoff Hold Lights. In the runway centreline, at the departure
 *         position, facing the aeroplane lined up. Red when the runway AHEAD
 *         is occupied — the case where you are cleared, lined up, and someone
 *         is still rolling out in front of you.
 */

const DEG = Math.PI / 180;
const M_PER_DEG_LAT = (6378137 * Math.PI) / 180;

/** What the runway is doing. */
export const OCCUPANCY = {
  /** Nobody on it, nobody about to be. */
  CLEAR: 'CLEAR',
  /** Someone is physically on the pavement. */
  OCCUPIED: 'OCCUPIED',
  /** Someone is on short final to it. */
  ARRIVING: 'ARRIVING',
  /** Someone is rolling for take-off. */
  DEPARTING: 'DEPARTING',
};

/**
 * How soon an arrival has to reach the threshold to matter, SECONDS.
 *
 * ── WHY TIME AND NOT DISTANCE ──
 * Real runway status lights predict time-to-threshold, and so does this. A
 * fixed distance is wrong in both directions: two miles is twenty seconds
 * for an airliner and nearly two minutes for a light single on final.
 *
 * The first version used a flat 3,700 m and REL was lit seventy per cent of
 * the time at a three-aeroplane circuit — fifty-four per cent of it for
 * arrivals that were still a minute and a half out. A warning light that is
 * on most of the time is wallpaper, and a pilot stops seeing it long before
 * the one occasion it matters.
 */
export const ARRIVAL_THREAT_SEC = 22;

/**
 * Hard distance cap, metres.
 *
 * Backstop for an aircraft with no usable speed — and a floor under the
 * time rule, so a very slow aeroplane close in still counts.
 */
export const ARRIVAL_THREAT_M = 1200;

/** Only count an arrival that is actually low enough to be landing. */
export const ARRIVAL_THREAT_FT = 1200;

/** Half-width tolerance for "on the pavement", metres. */
const EDGE_TOLERANCE_M = 3;

function toLocal(latDeg, lonDeg, refLat, refLon) {
  return {
    e: (lonDeg - refLon) * M_PER_DEG_LAT * Math.cos(refLat * DEG),
    n: (latDeg - refLat) * M_PER_DEG_LAT,
  };
}

/** Runway-relative metres for one aircraft. */
function frameOf(aircraft, runway) {
  const le = runway.ends.le;
  const he = runway.ends.he;
  const far = toLocal(he.latDeg, he.lonDeg, le.latDeg, le.lonDeg);
  const len = Math.hypot(far.e, far.n) || 1;
  const ue = far.e / len;
  const un = far.n / len;

  const p = toLocal(aircraft.latDeg, aircraft.lonDeg, le.latDeg, le.lonDeg);
  return {
    along: p.e * ue + p.n * un,
    offset: -p.e * un + p.n * ue,
    lengthM: len,
  };
}

/**
 * Evaluate who is using a runway.
 *
 * @param {object} runway   catalogue runway with `ends` and `widthM`
 * @param {Array}  traffic  `[{ id, latDeg, lonDeg, altAglFt, onGround, speedKt }]`
 *                          — include the player, who occupies a runway
 *                          exactly as much as anyone else
 * @returns {object} occupancy
 */
export function runwayOccupancy(runway, traffic = []) {
  const blank = {
    state: OCCUPANCY.CLEAR,
    occupants: [],
    arrivals: [],
    /** Metres to the threshold for the nearest arrival, or null. */
    nearestArrivalM: null,
  };
  if (!runway?.ends?.le || !runway?.ends?.he) return blank;

  const halfWidth = (runway.widthM ?? 30) / 2 + EDGE_TOLERANCE_M;
  const occupants = [];
  const arrivals = [];
  let nearestArrivalM = null;
  let departing = false;

  for (const a of traffic) {
    if (!a || !Number.isFinite(a.latDeg) || !Number.isFinite(a.lonDeg)) continue;
    const { along, offset, lengthM } = frameOf(a, runway);

    const onPavement = Boolean(a.onGround)
      && Math.abs(offset) <= halfWidth
      && along >= -EDGE_TOLERANCE_M && along <= lengthM + EDGE_TOLERANCE_M;

    if (onPavement) {
      occupants.push({ id: a.id ?? null, alongM: along, speedKt: a.speedKt ?? 0 });
      // Rolling fast on the pavement is a departure, not merely presence.
      if ((a.speedKt ?? 0) > 25) departing = true;
      continue;
    }

    /*
      An ARRIVAL is airborne, low, lined up, and closing on the threshold.
      All four conditions matter: an aeroplane at circuit height directly
      over the numbers is not landing on this pass, and one three miles out
      on the downwind is not aligned with anything.
    */
    if (a.onGround) continue;
    if ((a.altAglFt ?? 0) > ARRIVAL_THREAT_FT) continue;
    if (Math.abs(offset) > 300) continue;
    if (along > 0) continue;

    const toThresholdM = -along;

    /*
      Time to the threshold at the speed actually being flown, with the
      distance cap as a floor so a slow aeroplane close in still counts.
    */
    const speedMs = Math.max(20, (a.speedKt ?? 0) * 0.514444);
    const threatM = Math.max(ARRIVAL_THREAT_M, speedMs * ARRIVAL_THREAT_SEC);
    if (toThresholdM > threatM) continue;

    arrivals.push({ id: a.id ?? null, distanceM: toThresholdM, altAglFt: a.altAglFt ?? 0 });
    if (nearestArrivalM === null || toThresholdM < nearestArrivalM) {
      nearestArrivalM = toThresholdM;
    }
  }

  /*
    Precedence: something ON the runway outranks something approaching it,
    and a departure outranks a stationary occupant. The most urgent true
    statement wins, because that is the one the lights are reporting.
  */
  const state = occupants.length
    ? (departing ? OCCUPANCY.DEPARTING : OCCUPANCY.OCCUPIED)
    : arrivals.length ? OCCUPANCY.ARRIVING : OCCUPANCY.CLEAR;

  return { state, occupants, arrivals, nearestArrivalM };
}

/**
 * Should Runway Entrance Lights be lit?
 *
 * REL protects the taxiway/runway intersection. It is red whenever the
 * runway is in use by anybody — occupied, departing, or with an arrival
 * close enough to matter.
 */
export function relActive(occupancy) {
  return occupancy?.state !== OCCUPANCY.CLEAR;
}

/**
 * Should Takeoff Hold Lights be lit?
 *
 * THL protects an aeroplane that is ALREADY lined up, so it deliberately
 * ignores that aeroplane's own presence on the runway and asks only whether
 * the pavement AHEAD is occupied. A THL that lit because of the aeroplane
 * sitting on it would be permanently red and instantly ignored.
 *
 * @param {object} occupancy
 * @param {string} selfId  the aircraft lined up, excluded from the check
 */
export function thlActive(occupancy, selfId = null) {
  if (!occupancy) return false;
  const othersOnRunway = occupancy.occupants.some((o) => o.id !== selfId);
  /*
    `arrivals` is already filtered to aircraft inside the time threat window,
    so the presence of any arrival at all is the condition. Re-testing a
    distance here would apply the gate twice and quietly narrow it.
  */
  return othersOnRunway || occupancy.arrivals.length > 0;
}

/** Plain-language status, for the instructor and any readout. */
export function describeOccupancy(occupancy) {
  switch (occupancy?.state) {
    case OCCUPANCY.DEPARTING: return 'Runway in use — aircraft departing';
    case OCCUPANCY.OCCUPIED: return 'Runway occupied';
    case OCCUPANCY.ARRIVING: {
      const m = occupancy.nearestArrivalM;
      return Number.isFinite(m)
        ? `Aircraft on final — ${(m / 1852).toFixed(1)} nm`
        : 'Aircraft on final';
    }
    default: return 'Runway clear';
  }
}
