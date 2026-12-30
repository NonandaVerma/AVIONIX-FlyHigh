/**
 * Airfield signage, to the published colour code.
 *
 * Pure data and geometry: what a sign says, what colour it is, and where it
 * stands. No three.js — so the colour rules, which are the part that carries
 * meaning, can be asserted in a unit test.
 *
 * ── THE COLOUR CODE IS THE INFORMATION ──
 * FAA AC 150/5340-18 and ICAO Annex 14. A pilot reads these at a glance while
 * taxiing at night, and the colour says what KIND of instruction it is before
 * the legend is even legible:
 *
 *   RED on WHITE legend      MANDATORY. You may not pass without a clearance.
 *                            Runway holding positions and no-entry.
 *
 *   YELLOW on BLACK legend   DIRECTION or DESTINATION. Which way to something.
 *
 *   BLACK on YELLOW legend   LOCATION. Where you are now. Always has a yellow
 *                            border, and never an arrow — a location sign that
 *                            pointed somewhere would be a direction sign.
 *
 *   BLACK on WHITE legend    RUNWAY DISTANCE REMAINING, in thousands of feet.
 *
 * Getting a background colour wrong does not make a sign look slightly off.
 * It changes a "you are here" into "do not cross without clearance", which is
 * why these are table-driven rather than chosen per sign at the call site.
 */

/** Sign classes, by what the pilot must do about them. */
export const SIGN_TYPE = {
  /** Red. Mandatory — holding positions, no entry. */
  MANDATORY: 'MANDATORY',
  /** Yellow background. Which way to go. */
  DIRECTION: 'DIRECTION',
  /** Black background, yellow legend. Where you are. */
  LOCATION: 'LOCATION',
  /** Black background, white legend. Thousands of feet remaining. */
  DISTANCE: 'DISTANCE',
};

/**
 * The palette, as published.
 *
 * `face` is the background, `legend` the characters, `border` the surround
 * where the standard calls for one. A location sign without its yellow border
 * is the commonest way to draw one of these wrongly.
 */
export const SIGN_COLOURS = {
  [SIGN_TYPE.MANDATORY]: { face: '#c1121f', legend: '#ffffff', border: null },
  [SIGN_TYPE.DIRECTION]: { face: '#f2c200', legend: '#000000', border: '#000000' },
  [SIGN_TYPE.LOCATION]: { face: '#000000', legend: '#f2c200', border: '#f2c200' },
  [SIGN_TYPE.DISTANCE]: { face: '#000000', legend: '#ffffff', border: '#ffffff' },
};

/** Signs are internally lit, so they read at night without a floodlight. */
export const SIGN_LUMINANCE = 0.85;

/** Standard sign panel, metres. FAA size 2 is about this. */
export const SIGN_HEIGHT_M = 0.76;
export const SIGN_CHAR_ASPECT = 0.72;

/**
 * Runway guard lights — the "wig-wag".
 *
 * A pair of yellow lights either side of a holding position, flashing
 * ALTERNATELY about once a second. They exist for one reason: runway
 * incursions, which is the thing that kills most people on the ground at an
 * airport. Alternating rather than synchronised is what makes them impossible
 * to mistake for anything else on the field.
 */
export const GUARD_FLASH_HZ = 1.0;

/**
 * Where the signs stand for a runway, in the runway's LOCAL frame.
 *
 * x is across the runway (positive toward the taxiway side), z along it, with
 * the origin at the runway centre — matching `AirportStructures`.
 *
 * @param {object} runway `{ lengthM, widthM, designator }`
 * @param {number} taxiwayX  the parallel taxiway's offset
 */
export function airfieldSigns(runway, taxiwayX) {
  const { lengthM, widthM, designator } = runway;
  const half = lengthM / 2;
  const edge = widthM / 2;
  const signs = [];

  /*
    Both runway designators, from "12/30". The holding position sign shows
    BOTH ends because it guards the whole runway: a pilot holding there could
    be cleared onto either direction, and the sign has to name what they are
    about to enter.
  */
  const ends = String(designator ?? '').split('/');
  const holdLegend = ends.length === 2 ? `${ends[0]}-${ends[1]}` : String(designator ?? '');

  /*
    Holding positions, where the taxiway meets the runway. Set back from the
    pavement edge — the real distance depends on the runway category, and at
    these fields it is of the order of 40 m.
  */
  const HOLD_SETBACK_M = 40;
  for (const z of [-half + 60, 0, half - 60]) {
    signs.push({
      type: SIGN_TYPE.MANDATORY,
      legend: holdLegend,
      x: edge + HOLD_SETBACK_M,
      z,
      // Facing a pilot taxiing IN toward the runway.
      facing: -Math.PI / 2,
      guard: true,
    });
    // The matching location sign, telling the pilot which taxiway they are on.
    signs.push({
      type: SIGN_TYPE.LOCATION,
      legend: 'A',
      x: edge + HOLD_SETBACK_M + 4,
      z,
      facing: -Math.PI / 2,
      guard: false,
    });
  }

  /*
    Runway distance-remaining signs, every 1,000 ft down BOTH sides.

    The numeral is thousands of feet to the end of the runway — and because
    which end counts depends on which way the pilot is rolling, each sign
    carries a legend for each direction, the same way the edge-light caution
    zone does.
  */
  const THOUSAND_FT_M = 304.8;
  const marks = Math.floor(lengthM / THOUSAND_FT_M);
  for (let i = 1; i <= marks; i++) {
    const fromLe = i * THOUSAND_FT_M;
    const remainingLe = Math.round((lengthM - fromLe) / THOUSAND_FT_M);
    const remainingHe = Math.round(fromLe / THOUSAND_FT_M);
    if (remainingLe < 1 && remainingHe < 1) continue;
    signs.push({
      type: SIGN_TYPE.DISTANCE,
      legend: String(remainingLe),
      legendFromHe: String(remainingHe),
      x: edge + 12,
      z: -half + fromLe,
      facing: -Math.PI / 2,
      guard: false,
    });
  }

  // A direction sign at the apron entrance, pointing back to the runway.
  signs.push({
    type: SIGN_TYPE.DIRECTION,
    legend: `A → ${holdLegend}`,
    x: taxiwayX + 26,
    z: -220,
    facing: -Math.PI / 2,
    guard: false,
  });

  return signs;
}

/**
 * Which of the two alternating guard lights is lit, at a given moment.
 *
 * Returns 0 or 1. They are never both on and never both off — that alternation
 * is the whole visual signature, and a synchronised pair would look like an
 * ordinary obstruction light.
 */
export function guardPhase(timeSec) {
  return Math.floor(timeSec * GUARD_FLASH_HZ * 2) % 2;
}

/** Panel width for a legend, metres. Signs are sized to their text. */
export function signWidthM(legend, heightM = SIGN_HEIGHT_M) {
  const chars = Math.max(1, String(legend ?? '').length);
  return heightM * SIGN_CHAR_ASPECT * chars + heightM * 0.5;
}
