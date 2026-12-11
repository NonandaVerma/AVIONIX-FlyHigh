/**
 * The single unit-conversion boundary for the whole application.
 *
 * JSBSim is mixed-unit (feet, knots, slugs, pounds, with some SI alongside).
 * Three.js is unitless. The rule for this project:
 *
 *   EVERYTHING past the FDM bridge is SI: metres, m/s, radians, kilograms.
 *   Conversion to aviation units (kt, ft, fpm, °) happens ONLY where a value is
 *   displayed to the pilot — an instrument face or a telemetry readout.
 *
 * One Three.js world unit = one metre.
 *
 * Do not scatter magic numbers like 0.3048 through the codebase. Import from here.
 */

export const FT_TO_M = 0.3048;
export const M_TO_FT = 1 / FT_TO_M;
export const KT_TO_MS = 0.514444;
export const MS_TO_KT = 1 / KT_TO_MS;
export const FPS_TO_MS = FT_TO_M;
export const MS_TO_FPM = M_TO_FT * 60;
export const LBS_TO_N = 4.4482216;
export const LB_TO_KG = 0.45359237;
export const DEG_TO_RAD = Math.PI / 180;
export const RAD_TO_DEG = 180 / Math.PI;

export const ftToM = (ft) => ft * FT_TO_M;
export const mToFt = (m) => m * M_TO_FT;
export const ktToMs = (kt) => kt * KT_TO_MS;
export const msToKt = (ms) => ms * MS_TO_KT;
export const msToFpm = (ms) => ms * MS_TO_FPM;
export const degToRad = (d) => d * DEG_TO_RAD;
export const radToDeg = (r) => r * RAD_TO_DEG;

/** Wrap radians to [0, 2π) — for headings. */
export const wrap2Pi = (r) => ((r % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
/** Wrap degrees to [0, 360). */
export const wrap360 = (d) => ((d % 360) + 360) % 360;
/** Shortest signed difference between two headings in degrees, in [-180, 180). */
export const headingError = (target, actual) => ((target - actual + 540) % 360) - 180;

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a, b, t) => a + (b - a) * t;

const EARTH_RADIUS_M = 6378137;

/**
 * Geodetic → local ENU metres, relative to an origin.
 * Equirectangular approximation: accurate to well under a metre within a few tens
 * of km of the origin, which is the whole MVP operating area. Replace with a
 * proper ECEF→ENU transform (and origin rebasing) in Phase 4 when we roam.
 *
 * Returns Three.js world convention: x = east, y = up, z = SOUTH (so -z is north).
 */
export function geodeticToEnu(latRad, lonRad, altM, origin) {
  const dLat = latRad - origin.latRad;
  const dLon = lonRad - origin.lonRad;
  return {
    x: dLon * EARTH_RADIUS_M * Math.cos(origin.latRad),
    y: altM - origin.altM,
    z: -(dLat * EARTH_RADIUS_M),
  };
}
