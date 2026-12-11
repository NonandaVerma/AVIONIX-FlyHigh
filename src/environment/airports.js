/**
 * Airport definitions.
 *
 * MVP FIELD: Half Moon Bay (KHAF), California.
 *
 * Chosen because it meets every criterion in the brief with the least friction:
 *   - A single long runway (12/30, ~5,000 ft) — plenty for a C172 to take off,
 *     circuit and land, with room for mistakes.
 *   - Flat coastal terrain at ~66 ft MSL, with the Pacific immediately west and
 *     hills to the east: enough visual reference to judge attitude and height,
 *     without the terrain complexity of a mountain field.
 *   - Uncontrolled GA field: no ATC modelling needed.
 *   - Inside the US, which is what unlocks the free public-domain datasets we
 *     settled on in docs/research/geospatial-data-sources.md — USGS NAIP 1 m
 *     imagery and USGS 3DEP elevation, both keyless and unrestricted.
 *
 * ── DATA PROVENANCE — read before trusting these numbers ──
 * Position and field elevation are close enough for a Phase 1 prototype but
 * have NOT yet been checked against an authoritative source. Before we claim
 * geographic accuracy, verify against the FAA's public-domain airport data
 * (NASR / Chart Supplement, which is free and requires no key). Runway true
 * heading in particular is derived from the magnetic runway designator plus an
 * approximate local variation, so treat it as ±a few degrees.
 *
 * Nothing in the simulation depends on these being exact — the aircraft flies
 * relative to the runway we draw — but the moment we overlay real imagery or
 * terrain, any error here becomes a visible misalignment.
 */

/**
 * ── VERIFIED 2026-12-08 ──
 * Source: OurAirports `airports.csv` / `runways.csv` (CC0, public domain),
 * which republishes national aviation authority data. Validated numerically by
 * `scripts/validate-coordinates.mjs`:
 *   - endpoint-derived runway length  1525.2 m vs published 1524.0 m (+1.2 m)
 *   - endpoint-derived bearing       137.30°T vs published 137°T   (+0.30°)
 *   - ARP sits 14.1 m from the runway midpoint (expected: the ARP is the
 *     surveyed airport centre, not a runway point)
 *
 * Corrections against the previous ESTIMATED values:
 *   headingDeg  135  →  137    (2° out; would have displaced the far
 *                               threshold by ~53 m)
 *   lonDeg  -122.5011 → -122.500999451   (~9 m east)
 * Field elevation (66 ft) and runway dimensions were already correct.
 */
export const KHAF = {
  icao: 'KHAF',
  name: 'Half Moon Bay',

  // Airport reference point, WGS84. Published to 6+ dp.
  latDeg: 37.513401031499995,
  lonDeg: -122.500999451,
  /** Orthometric (MSL). JSBSim needs ellipsoidal — convert via src/utils/geoid.js. */
  fieldElevationFt: 66,

  runway: {
    designator: '12/30',
    /** True heading of runway 12. Published, not derived. */
    headingDeg: 137,
    lengthM: 1524, // 5,000 ft published
    widthM: 46, // 150 ft published
    surface: 'ASP',
    /**
     * Published runway END coordinates — NOT thresholds. Both ends carry a
     * 763 ft displaced threshold, recorded separately so it is never silently
     * conflated with the usable landing point.
     */
    ends: {
      le: { ident: '12', latDeg: 37.518501, lonDeg: -122.507004, elevFt: 59, headingDegT: 137, displacedFt: 763 },
      he: { ident: '30', latDeg: 37.50842, lonDeg: -122.495278, elevFt: 36, headingDegT: 317, displacedFt: 763 },
    },
    /**
     * The runway SLOPES: 59 ft at the 12 end, 36 ft at the 30 end — a 7.0 m
     * drop over 1525 m, 0.46% downhill on 12. JSBSim currently models a flat
     * field, so this is a known simplification rather than an oversight.
     */
    slopePercent: 0.46,
    // Where the aircraft starts: short of the 12 threshold, lined up.
    thresholdOffsetM: -700,
  },
};

/**
 * The world origin for the local ENU frame. Everything rendered is positioned
 * in metres relative to this point. See src/utils/units.js#geodeticToEnu.
 */
export function originFor(airport) {
  return {
    latRad: (airport.latDeg * Math.PI) / 180,
    lonRad: (airport.lonDeg * Math.PI) / 180,
    altM: airport.fieldElevationFt * 0.3048,
  };
}

/** The payload the FDM worker needs to place the aircraft at the start. */
export function startPositionFor(airport) {
  return {
    latDeg: airport.latDeg,
    lonDeg: airport.lonDeg,
    fieldElevationFt: airport.fieldElevationFt,
    runwayHeadingDeg: airport.runway.headingDeg,
  };
}

export const DEFAULT_AIRPORT = KHAF;
