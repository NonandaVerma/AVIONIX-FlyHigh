/**
 * Where the aeroplane is on the airport, and what that means.
 *
 * Pure geometry. No three.js, no React, no telemetry plumbing: it takes a
 * position and an airport and answers "what am I standing on?" — so the
 * answer, which is the part that matters, can be unit-tested.
 *
 * ── WHY THIS IS A SAFETY FEATURE, NOT A READOUT ──
 * Runway incursions are the thing that kills most people on the ground at an
 * airport. The entire yellow-and-black apparatus of holding position signs,
 * surface markings and alternating wig-wag lights exists for one event: an
 * aeroplane crossing onto a runway it was not meant to be on.
 *
 * Those lights are already rendered. Until now nothing knew whether the
 * aeroplane was anywhere near them, so they were scenery — correct scenery,
 * but scenery. This is what turns them into information.
 *
 * ── WHAT IT WILL NOT DO ──
 * It reports geometry. It never says whether the pilot has a clearance,
 * because nothing in this simulator issues one and inventing an authority
 * that does not exist is worse than silence. "You are approaching the
 * holding position for Runway 12/30" is a statement about where the
 * aeroplane is. "You may cross" is not ours to say.
 */

/**
 * Metres per degree of latitude.
 *
 * Derived from the SAME earth radius `geodeticToEnu` uses, not from a
 * rounded textbook figure. The baked taxiway geometry was projected with
 * that function, and a 0.1% disagreement between the two projections would
 * put this module's idea of the aeroplane about a metre off the renderer's
 * — small, but exactly the size of the margins a hold-short test turns on.
 */
const EARTH_RADIUS_M = 6378137;        // WGS-84 equatorial, as `units.js` uses
const M_PER_DEG_LAT = (EARTH_RADIUS_M * Math.PI) / 180;

/**
 * How far the holding position sits from the runway edge, metres.
 *
 * The real distance depends on the runway's category and its instrument
 * approach — 125 ft at a small field, considerably more at a precision
 * runway. 40 m is the value `airfieldSigns.js` already places the signs and
 * guard lights at, and the warning MUST agree with the lights the pilot can
 * see or it is worse than no warning at all.
 */
export const HOLD_SHORT_SETBACK_M = 40;

/** Start warning this far before the holding position, metres. */
export const HOLD_SHORT_WARN_M = 60;

/** Treat the aeroplane as flying above this height, feet AGL. */
export const AIRBORNE_AGL_FT = 8;

/** Extra margin beyond the pavement edge still counted as "on it". */
const EDGE_TOLERANCE_M = 2;

/** What the aeroplane is on. */
export const SURFACE = {
  AIRBORNE: 'AIRBORNE',
  RUNWAY: 'RUNWAY',
  TAXIWAY: 'TAXIWAY',
  /** On the ground, but not on any surface we have geometry for. */
  APRON: 'APRON',
};

/** The aeroplane's relationship to a holding position. */
export const HOLD = {
  /** Nowhere near one. */
  CLEAR: 'CLEAR',
  /** Closing on it and close enough to matter. */
  APPROACHING: 'APPROACHING',
  /** Past the holding position but not yet on the pavement. */
  INSIDE: 'INSIDE',
};

/** Local metres east/north of a reference point. Flat-earth, fine over an airport. */
function toLocal(latDeg, lonDeg, refLatDeg, refLonDeg) {
  return {
    e: (lonDeg - refLonDeg) * M_PER_DEG_LAT * Math.cos((refLatDeg * Math.PI) / 180),
    n: (latDeg - refLatDeg) * M_PER_DEG_LAT,
  };
}

/**
 * Where a point falls relative to a runway, in runway-aligned metres.
 *
 * `along` runs from the `le` threshold toward `he`; `offset` is perpendicular,
 * positive to the left looking down the runway.
 */
function runwayFrame(point, runway) {
  const le = runway.ends.le;
  const he = runway.ends.he;

  const p = toLocal(point.latDeg, point.lonDeg, le.latDeg, le.lonDeg);
  const far = toLocal(he.latDeg, he.lonDeg, le.latDeg, le.lonDeg);

  const len = Math.hypot(far.e, far.n) || 1;
  const ue = far.e / len;
  const un = far.n / len;

  return {
    along: p.e * ue + p.n * un,
    offset: -p.e * un + p.n * ue,
    lengthM: len,
  };
}

/** Shortest distance from a point to a polyline segment, metres. */
function distanceToSegment(p, a, b) {
  const abE = b.e - a.e;
  const abN = b.n - a.n;
  const lenSq = abE * abE + abN * abN;
  if (lenSq === 0) return Math.hypot(p.e - a.e, p.n - a.n);

  let t = ((p.e - a.e) * abE + (p.n - a.n) * abN) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.e - (a.e + abE * t), p.n - (a.n + abN * t));
}

/**
 * Which runway the aeroplane is on, if any, and how much of it is left.
 *
 * ── RUNWAY REMAINING IS DIRECTIONAL ──
 * The same point on the same runway has two different answers depending on
 * which way the aeroplane is rolling, exactly as the distance-remaining signs
 * do. It is computed from the direction of TRAVEL rather than from the
 * runway in use, because an aborted take-off and a landing rollout are the
 * two moments this number matters and they can point either way.
 */
function runwayState(point, runway, headingDeg) {
  const { along, offset, lengthM } = runwayFrame(point, runway);
  const halfWidth = (runway.widthM ?? 30) / 2 + EDGE_TOLERANCE_M;

  const onPavement = Math.abs(offset) <= halfWidth
    && along >= -EDGE_TOLERANCE_M && along <= lengthM + EDGE_TOLERANCE_M;

  /*
    Which end the aeroplane is pointing at. The runway's own bearing is
    derived from its endpoints rather than taken from the published heading,
    so this stays correct whether or not the two agree.
  */
  const le = runway.ends.le;
  const he = runway.ends.he;
  const far = toLocal(he.latDeg, he.lonDeg, le.latDeg, le.lonDeg);
  const rwyBearingDeg = (Math.atan2(far.e, far.n) * 180) / Math.PI;

  let diff = ((headingDeg - rwyBearingDeg) % 360 + 540) % 360 - 180;
  const towardHe = Math.abs(diff) <= 90;

  const distanceRemainingM = towardHe
    ? Math.max(0, lengthM - along)
    : Math.max(0, along);

  return {
    onPavement,
    along,
    offset,
    lengthM,
    towardHe,
    distanceRemainingM,
    designator: runway.designator,
    /* The end being rolled toward, which is the one being departed over. */
    end: towardHe ? 'he' : 'le',
  };
}

/**
 * Evaluate the aeroplane's position on an airport.
 *
 * @param {object} state    `{ latDeg, lonDeg, altAglFt, headingDeg, groundSpeedKt }`
 * @param {object} airport  a catalogue entry — `runways`, `latDeg`, `lonDeg`
 * @param {Array}  taxiways OSM taxiways: `[{ ref, widthM, points: [[e,n],…] }]`
 *                          in scene-local metres relative to the airport
 * @returns {object} ground awareness
 */
export function groundAwareness(state, airport, taxiways = []) {
  const blank = {
    surface: SURFACE.AIRBORNE,
    runway: null,
    taxiway: null,
    hold: { state: HOLD.CLEAR, designator: null, distanceM: null },
  };

  if (!state || !airport?.runways?.length) return blank;
  if (!Number.isFinite(state.latDeg) || !Number.isFinite(state.lonDeg)) return blank;
  if ((state.altAglFt ?? 0) > AIRBORNE_AGL_FT) return blank;

  const headingDeg = Number.isFinite(state.headingDeg) ? state.headingDeg : 0;

  /*
    Every runway is checked, not just the one in use. The aeroplane can be
    standing on a runway it has no business being on, which is precisely the
    case worth detecting.
  */
  let onRunway = null;
  let nearest = null;
  for (const runway of airport.runways) {
    if (!runway?.ends?.le || !runway?.ends?.he) continue;
    const r = runwayState(state, runway, headingDeg);
    if (r.onPavement) { onRunway = r; break; }

    /*
      Only runways the aeroplane is ALONGSIDE count for a holding position.
      Being 500 m off the end of a runway is not approaching its holding
      position, however close the perpendicular distance says you are.
    */
    const beside = r.along >= -HOLD_SHORT_SETBACK_M
      && r.along <= r.lengthM + HOLD_SHORT_SETBACK_M;
    if (!beside) continue;

    const halfWidth = (runway.widthM ?? 30) / 2;
    const toHoldLine = Math.abs(r.offset) - (halfWidth + HOLD_SHORT_SETBACK_M);
    if (!nearest || toHoldLine < nearest.toHoldLine) {
      nearest = { ...r, toHoldLine, halfWidth };
    }
  }

  if (onRunway) {
    return {
      surface: SURFACE.RUNWAY,
      runway: {
        designator: onRunway.designator,
        end: onRunway.end,
        distanceRemainingM: onRunway.distanceRemainingM,
        lengthM: onRunway.lengthM,
        alongM: onRunway.along,
        offsetM: onRunway.offset,
      },
      taxiway: null,
      /* Already on it — the holding position is behind you and moot. */
      hold: { state: HOLD.CLEAR, designator: null, distanceM: null },
    };
  }

  // Which taxiway, if any. Positions are already scene-local metres.
  const local = toLocal(state.latDeg, state.lonDeg, airport.latDeg, airport.lonDeg);
  let taxiway = null;
  for (const tw of taxiways) {
    const pts = tw?.points;
    if (!pts || pts.length < 2) continue;
    const half = (tw.widthM ?? 15) / 2 + EDGE_TOLERANCE_M;

    /*
      Baked taxiway points are scene ENU, `[x, z]`, where three.js puts
      NORTH on NEGATIVE Z. Reading z as north would mirror every taxiway
      about the east-west axis through the airport reference point — which
      at a field with parallel taxiways either side of the runway produces
      confidently wrong answers rather than obviously broken ones.
    */
    for (let i = 1; i < pts.length; i++) {
      const d = distanceToSegment(
        local,
        { e: pts[i - 1][0], n: -pts[i - 1][1] },
        { e: pts[i][0], n: -pts[i][1] },
      );
      if (d <= half && (!taxiway || d < taxiway.distanceM)) {
        taxiway = { ref: tw.ref ?? null, distanceM: d, widthM: tw.widthM ?? 15 };
      }
    }
  }

  /*
    The holding position.

    `INSIDE` means past the line but not yet on the pavement — the few metres
    where an incursion is already happening and has not yet become a
    collision. It is reported separately from `APPROACHING` because the right
    advice is different: one is "be ready to stop", the other is "you are in
    the wrong place".
  */
  let hold = { state: HOLD.CLEAR, designator: null, distanceM: null };
  if (nearest) {
    const closing = nearest.toHoldLine <= HOLD_SHORT_WARN_M;
    if (nearest.toHoldLine <= 0) {
      hold = {
        state: HOLD.INSIDE,
        designator: nearest.designator,
        distanceM: nearest.toHoldLine,
      };
    } else if (closing) {
      hold = {
        state: HOLD.APPROACHING,
        designator: nearest.designator,
        distanceM: nearest.toHoldLine,
      };
    }
  }

  return {
    surface: taxiway ? SURFACE.TAXIWAY : SURFACE.APRON,
    runway: null,
    taxiway,
    hold,
  };
}

/**
 * Plain-language description of where the aeroplane is.
 *
 * Describes POSITION only. Nothing here grants permission to be anywhere.
 */
export function describeGround(g) {
  if (!g) return null;
  switch (g.surface) {
    case SURFACE.RUNWAY:
      return `On runway ${g.runway.designator}`;
    case SURFACE.TAXIWAY:
      return g.taxiway.ref ? `On taxiway ${g.taxiway.ref}` : 'On a taxiway';
    case SURFACE.APRON:
      return 'On the apron';
    default:
      return null;
  }
}
