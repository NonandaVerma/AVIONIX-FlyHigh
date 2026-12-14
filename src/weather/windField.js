/**
 * WindFieldEngine — the one place in the project where wind direction becomes
 * a wind vector, and the one place where JSBSim's NED convention is applied.
 *
 * ── THE TWO CONVENTIONS, STATED ONCE ──
 *
 * METEOROLOGICAL DIRECTION ("wind from"): the compass bearing the air is
 *   coming FROM. A "270 at 10" is a wind out of the west. This is what METARs,
 *   TAFs, windsocks and pilots use, and it is what `dirFromDeg` means
 *   everywhere in this codebase.
 *
 * WIND VECTOR ("wind toward"): the velocity of the air mass. A 270/10 wind is
 *   a vector pointing EAST at 10 kt. This is what JSBSim's
 *   `atmosphere/wind-*-fps` properties hold — verified against JSBSim source:
 *   FGAuxiliary.cpp line 158 computes `vAeroUVW = vUVW - Tl2b * TotalWindNED`,
 *   so TotalWindNED is subtracted from the aircraft's velocity, which is only
 *   correct if it is the air mass's own velocity.
 *
 * The U/V naming follows meteorological usage: **u = eastward component,
 * v = northward component** — both in the "toward" sense, both m/s.
 *
 * Interpolating a compass direction directly is wrong (350 deg and 10 deg
 * average to 180 deg, the exact opposite of the truth). Everything in this
 * module therefore works in u/v and converts back only at the display
 * boundary. See interpolateWind().
 */
import { DEG_TO_RAD, RAD_TO_DEG, wrap360 } from '../utils/units.js';
import { MS_TO_FPS } from './constants.js';

/**
 * Meteorological "wind from" direction + speed -> u/v vector (m/s, toward).
 * @param {number} dirFromDeg compass bearing the wind blows FROM, degrees true
 * @param {number} speedMs    wind speed, m/s
 */
export function windFromToVector(dirFromDeg, speedMs) {
  const rad = dirFromDeg * DEG_TO_RAD;
  // Air moves toward (dirFrom + 180). Expanding the trig identities:
  //   toward-north = -speed*cos(from),  toward-east = -speed*sin(from)
  return {
    u: -speedMs * Math.sin(rad), // eastward
    v: -speedMs * Math.cos(rad), // northward
  };
}

/** u/v vector (m/s, toward) -> meteorological "wind from" direction + speed. */
export function vectorToWindFrom(u, v) {
  const speedMs = Math.hypot(u, v);
  // atan2(-u, -v) gives the bearing of the reversed (i.e. "from") vector.
  const dirFromDeg = speedMs < 1e-6 ? 0 : wrap360(Math.atan2(-u, -v) * RAD_TO_DEG);
  return { dirFromDeg, speedMs };
}

/**
 * Linear interpolation of a wind field between two samples, done in u/v.
 * `w` is 0 at a, 1 at b.
 */
export function interpolateWind(a, b, w) {
  return {
    u: a.u + (b.u - a.u) * w,
    v: a.v + (b.v - a.v) * w,
    w: (a.w ?? 0) + ((b.w ?? 0) - (a.w ?? 0)) * w,
  };
}

/** Weighted sum of wind samples. Weights need not sum to 1; they are normalised. */
export function blendWinds(samples) {
  let u = 0; let v = 0; let vert = 0; let wsum = 0;
  for (const { wind, weight } of samples) {
    if (!wind || !(weight > 0)) continue;
    u += wind.u * weight;
    v += wind.v * weight;
    vert += (wind.w ?? 0) * weight;
    wsum += weight;
  }
  if (wsum === 0) return null;
  return { u: u / wsum, v: v / wsum, w: vert / wsum };
}

/**
 * Wind components relative to a reference direction — a runway heading for a
 * crosswind check, or the aircraft's track for a headwind check.
 *
 * Returns, all in m/s:
 *   headwind  positive = a headwind, negative = a tailwind
 *   crosswind signed, positive = blowing from the LEFT toward the right
 *   crossAbs  magnitude, the number a crosswind limit is compared against
 *   fromLeft  true when the crosswind comes from the left
 *
 * Derivation: with wind FROM `dirFromDeg` and a course `courseDeg`, the angle
 * between them is `theta`. Headwind = speed*cos(theta) — maximal when the wind
 * comes straight down the course, which is the definition of a headwind.
 */
export function windComponents(dirFromDeg, speedMs, courseDeg) {
  const thetaDeg = ((dirFromDeg - courseDeg + 540) % 360) - 180; // [-180, 180)
  const theta = thetaDeg * DEG_TO_RAD;
  const headwind = speedMs * Math.cos(theta);
  const crosswind = speedMs * Math.sin(theta);
  return {
    headwind,
    tailwind: -headwind,
    crosswind,
    crossAbs: Math.abs(crosswind),
    fromLeft: crosswind < 0,
    angleOffDeg: thetaDeg,
  };
}

/**
 * Wind shear between two levels: the magnitude of the vector difference,
 * normalised to kt per 1000 ft — the unit shear is actually briefed in.
 *
 * Note this is the full VECTOR difference, so a 180 degree direction change at
 * constant speed registers as severe shear, which it is. A scalar
 * speed-difference would score it as zero.
 */
export function windShear(lowerWind, upperWind, deltaAltM) {
  if (!lowerWind || !upperWind || !(deltaAltM > 0)) return 0;
  const du = upperWind.u - lowerWind.u;
  const dv = upperWind.v - lowerWind.v;
  const diffMs = Math.hypot(du, dv);
  const per1000ft = (diffMs / deltaAltM) * 304.8;
  return per1000ft * 1.943844492; // kt per 1000 ft
}

/**
 * The NED triple JSBSim wants, in ft/s.
 *
 * NED = North, East, Down. Our vertical component `w` is positive UP (the
 * meteorological convention for an updraught), so it is NEGATED here — the one
 * place that sign flip happens.
 */
export function windToJsbsimNED(wind) {
  return {
    northFps: wind.v * MS_TO_FPS,
    eastFps: wind.u * MS_TO_FPS,
    downFps: -(wind.w ?? 0) * MS_TO_FPS,
  };
}

/**
 * Surface-wind profile below the lowest model level.
 *
 * Open-Meteo reports wind at 10 m AGL and the lowest pressure level is
 * typically ~1000 hPa, several hundred metres up. Between them lies the
 * boundary layer, where wind both backs toward the surface and slows against
 * friction. Rather than interpolate linearly through it — which would put a
 * cruise-strength wind on the runway — this applies the standard logarithmic
 * wind profile with a documented roughness length.
 *
 * MODEL, NOT OBSERVATION: the result is labelled SIMULATED when it is used.
 * z0 = 0.03 m is the textbook value for open flat terrain with low grass,
 * which is what an airfield is.
 */
export const SURFACE_ROUGHNESS_M = 0.03;
export const REFERENCE_HEIGHT_M = 10;

export function logWindProfileFactor(heightAglM, z0 = SURFACE_ROUGHNESS_M) {
  const h = Math.max(z0 * 1.5, heightAglM);
  return Math.log(h / z0) / Math.log(REFERENCE_HEIGHT_M / z0);
}

/**
 * Scale a 10 m reference wind to an arbitrary height AGL, and back it toward
 * the surface. Ekman backing in the northern hemisphere turns the surface wind
 * ANTICLOCKWISE relative to the gradient wind (so a surface wind is backed
 * ~20-30 degrees from the 2000 ft wind over land, less over water); the sign
 * reverses in the southern hemisphere. `latDeg` selects the sign.
 */
export function surfaceWindAt(heightAglM, refWind, latDeg = 0) {
  const factor = logWindProfileFactor(heightAglM);
  const { dirFromDeg, speedMs } = vectorToWindFrom(refWind.u, refWind.v);
  // Veering back to the free-stream direction with height, capped at the
  // ~15 degrees typical of the top of a neutral boundary layer.
  const hemisphere = latDeg >= 0 ? 1 : -1;
  const veerDeg = hemisphere * 15 * Math.min(1, Math.max(0, (heightAglM - REFERENCE_HEIGHT_M) / 600));
  return windFromToVector(wrap360(dirFromDeg + veerDeg), speedMs * factor);
}
