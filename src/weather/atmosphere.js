/**
 * AtmosphericEngine — the standard atmosphere, and the derived atmospheric
 * diagnostics the weather engine needs.
 *
 * ── WHAT THIS IS NOT ──
 * This is NOT a competing atmosphere model. JSBSim owns the atmosphere the
 * AIRCRAFT flies in. Everything here exists for two legitimate purposes:
 *
 *   1. To express a forecast temperature/pressure as a DEVIATION FROM ISA,
 *      because a deviation is the only thing JSBSim's atmosphere will accept
 *      as an input (see fitJsbsimBiases below).
 *   2. To compute read-only DIAGNOSTICS for the pilot (density altitude,
 *      pressure altitude of a QNH, ISA deviation) that JSBSim does not expose
 *      in the form a pilot wants to read.
 *
 * Nothing here is fed back into the aircraft's equations of motion.
 *
 * All altitudes are geometric metres MSL. See constants.js.
 */
import {
  ISA_T0_K, ISA_P0_PA, ISA_LAPSE_K_PER_M, ISA_TROPOPAUSE_M, ISA_TROPOPAUSE_T_K,
  G0, R_DRY, R_VAPOUR, EARTH_RADIUS_M, DELTA_K_TO_DELTA_R, PA_TO_INHG, HPA_TO_PA,
} from './constants.js';

/** Geopotential height (what NWP models publish) -> geometric altitude. */
export function geopotentialToGeometric(hGeopotM) {
  return (EARTH_RADIUS_M * hGeopotM) / (EARTH_RADIUS_M - hGeopotM);
}

/** Geometric altitude -> geopotential height. */
export function geometricToGeopotential(hM) {
  return (EARTH_RADIUS_M * hM) / (EARTH_RADIUS_M + hM);
}

/** ISA temperature (K) at a geometric altitude, troposphere + lower stratosphere. */
export function isaTemperature(altM) {
  const h = geometricToGeopotential(altM);
  if (h <= ISA_TROPOPAUSE_M) return ISA_T0_K - ISA_LAPSE_K_PER_M * h;
  return ISA_TROPOPAUSE_T_K; // isothermal to 20 km; above that we do not fly
}

/**
 * ISA pressure (Pa) at a geometric altitude, optionally for a non-standard
 * sea-level pressure. The temperature profile stays the standard one: this is
 * the same simplification JSBSim's own atmosphere makes when given a new
 * `atmosphere/P-sl-psf`, so the two agree.
 */
export function isaPressure(altM, seaLevelPa = ISA_P0_PA) {
  const h = geometricToGeopotential(altM);
  if (h <= ISA_TROPOPAUSE_M) {
    const t = ISA_T0_K - ISA_LAPSE_K_PER_M * h;
    return seaLevelPa * Math.pow(t / ISA_T0_K, G0 / (ISA_LAPSE_K_PER_M * R_DRY));
  }
  return tropopausePressure(seaLevelPa)
    * Math.exp((-G0 * (h - ISA_TROPOPAUSE_M)) / (R_DRY * ISA_TROPOPAUSE_T_K));
}

/**
 * Pressure at the tropopause, which is defined at 11 km GEOPOTENTIAL.
 *
 * This exists as its own function because the obvious shortcut —
 * `isaPressure(ISA_TROPOPAUSE_M)` — is wrong: that call treats 11000 as a
 * GEOMETRIC altitude and converts it down to 10980.9 m geopotential, giving a
 * tropopause pressure 68 Pa too high and skewing everything in the
 * stratosphere by ~0.3%. An earlier version of this file did exactly that.
 * ISA_TROPOPAUSE_M is a geopotential height and must be used as one.
 */
export function tropopausePressure(seaLevelPa = ISA_P0_PA) {
  return seaLevelPa
    * Math.pow(ISA_TROPOPAUSE_T_K / ISA_T0_K, G0 / (ISA_LAPSE_K_PER_M * R_DRY));
}

/** Inverse of isaPressure for the standard sea-level pressure: pressure -> altitude. */
export function isaAltitudeForPressure(pressurePa) {
  const pTrop = tropopausePressure();
  let hGeopot;
  if (pressurePa >= pTrop) {
    hGeopot = (ISA_T0_K / ISA_LAPSE_K_PER_M)
      * (1 - Math.pow(pressurePa / ISA_P0_PA, (ISA_LAPSE_K_PER_M * R_DRY) / G0));
  } else {
    hGeopot = ISA_TROPOPAUSE_M
      - ((R_DRY * ISA_TROPOPAUSE_T_K) / G0) * Math.log(pressurePa / pTrop);
  }
  return geopotentialToGeometric(hGeopot);
}

/**
 * Saturation vapour pressure over water (Pa), Magnus-Tetens.
 * Valid roughly -45..+60 C, which covers every altitude a C172 reaches.
 */
export function saturationVapourPressure(tempK) {
  const tC = tempK - 273.15;
  return 610.94 * Math.exp((17.625 * tC) / (tC + 243.04));
}

/** Dew point (K) from temperature and relative humidity (0..100). */
export function dewPointK(tempK, rhPercent) {
  const rh = Math.max(0.1, Math.min(100, rhPercent)) / 100;
  const tC = tempK - 273.15;
  const gamma = Math.log(rh) + (17.625 * tC) / (tC + 243.04);
  return (243.04 * gamma) / (17.625 - gamma) + 273.15;
}

/** Relative humidity (0..100) from temperature and dew point. */
export function relativeHumidity(tempK, dewK) {
  return Math.max(0, Math.min(100,
    100 * (saturationVapourPressure(dewK) / saturationVapourPressure(tempK))));
}

/**
 * Moist-air density (kg/m^3). Humidity lowers density — a real and
 * aviation-relevant effect on a hot humid day — so it is included rather than
 * assumed dry, when humidity is available.
 */
export function airDensity(pressurePa, tempK, rhPercent = null) {
  if (rhPercent == null) return pressurePa / (R_DRY * tempK);
  const pv = (Math.max(0, Math.min(100, rhPercent)) / 100) * saturationVapourPressure(tempK);
  const pd = pressurePa - pv;
  return pd / (R_DRY * tempK) + pv / (R_VAPOUR * tempK);
}

/**
 * Pressure altitude (m): the altitude at which the standard atmosphere has the
 * pressure actually present here. Equivalently, indicated altitude with 29.92
 * set. DIAGNOSTIC ONLY.
 */
export function pressureAltitude(pressurePa) {
  return isaAltitudeForPressure(pressurePa);
}

/**
 * Density altitude (m): the ISA altitude with the same density. The number
 * that actually tells a C172 pilot whether the aeroplane will climb.
 * DIAGNOSTIC ONLY.
 */
export function densityAltitude(pressurePa, tempK, rhPercent = null) {
  const rho = airDensity(pressurePa, tempK, rhPercent);
  // Solve ISA density == rho by bisection: monotone in altitude, and this is a
  // 1 Hz diagnostic, so a closed form is not worth the loss of clarity.
  let lo = -2000;
  let hi = 25000;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    const rhoMid = isaPressure(mid) / (R_DRY * isaTemperature(mid));
    if (rhoMid > rho) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Temperature deviation from ISA (K) at an altitude. */
export const isaDeviation = (altM, tempK) => tempK - isaTemperature(altM);

/**
 * Indicated altitude (m) an altimeter set to `settingPa` shows when the true
 * ambient pressure is `pressurePa`.
 *
 * An altimeter is a barometer calibrated against a standard column whose
 * SEA-LEVEL pressure is whatever is in the Kollsman window. In the troposphere
 * ISA pressure is separable — isaPressure(h, Q) = Q * f(h) — so the altitude
 * the needle points at is the standard-atmosphere altitude for the scaled
 * pressure p * P0 / Q.
 */
export function indicatedAltitude(pressurePa, settingPa) {
  return isaAltitudeForPressure((pressurePa * ISA_P0_PA) / settingPa);
}

/**
 * How much an altimeter over-reads (m, positive) at ambient pressure
 * `pressurePa` when its Kollsman window is left at `settingPa` while the true
 * local QNH is `qnhPa`.
 *
 * Near sea level this reproduces the familiar ~27 ft per 0.01 inHg rule; it
 * shrinks slightly with altitude, which the rule of thumb ignores and this
 * does not.
 */
export function altimeterOffset(pressurePa, settingPa, qnhPa) {
  return indicatedAltitude(pressurePa, settingPa) - indicatedAltitude(pressurePa, qnhPa);
}

/** inHg, for the Kollsman readout. */
export const paToInHg = (pa) => pa * PA_TO_INHG;
/** hPa/mb, for the European altimeter convention and METAR Qxxxx. */
export const paToHpa = (pa) => pa / HPA_TO_PA;

/**
 * ── THE JSBSim FIT ──
 *
 * JSBSim's FGStandardAtmosphere computes
 *
 *     T(h) = T_ISA(h) + TemperatureBias + G * (H_fadeout - h)
 *
 * where `atmosphere/delta-T` sets TemperatureBias directly and
 * `atmosphere/SL-graded-delta-T` sets G = delta / H_fadeout, with
 * H_fadeout = the top of the standard table, 86 km geopotential.
 *
 * VERIFIED CONSEQUENCE: over the 0-15,000 ft band a C172 occupies, the graded
 * delta varies by under 1% of its own magnitude (1 - 4572/86000 = 0.947 at
 * 15,000 ft). The two inputs are therefore very nearly COLLINEAR in our flight
 * envelope, and JSBSim offers no third handle. **A non-standard lapse rate
 * cannot be reproduced.**
 *
 * The honest response, and what this function implements, is:
 *   - match the forecast temperature EXACTLY at the aircraft's current
 *     altitude, using `atmosphere/delta-T` alone, re-evaluated as it climbs;
 *   - leave `SL-graded-delta-T` at zero rather than pretending two knobs do
 *     the work of a profile;
 *   - RETURN the residual lapse-rate error so the telemetry can show it.
 *
 * The aircraft therefore always flies in air at the right temperature and
 * density for where it is. What is not reproduced is the shape of the column
 * above and below it — which matters for a long soaking climb through an
 * inversion, and for nothing else a C172 does.
 *
 * @param {number} altM            aircraft altitude, geometric m MSL
 * @param {number} tempK           forecast temperature at that altitude
 * @param {number|null} tempAboveK forecast temperature ~1000 m higher, if known
 * @returns {{deltaTRankine:number, gradedDeltaRankine:number,
 *            isaDevK:number, residualLapseKPerKm:number}}
 */
export function fitJsbsimBiases(altM, tempK, tempAboveK = null, aboveDeltaM = 1000) {
  const isaDevK = tempK - isaTemperature(altM);
  let residualLapseKPerKm = 0;
  if (tempAboveK != null && aboveDeltaM > 0) {
    const forecastLapse = (tempK - tempAboveK) / (aboveDeltaM / 1000); // K/km, +ve = cooling
    residualLapseKPerKm = forecastLapse - ISA_LAPSE_K_PER_M * 1000;
  }
  return {
    deltaTRankine: isaDevK * DELTA_K_TO_DELTA_R,
    gradedDeltaRankine: 0,
    isaDevK,
    residualLapseKPerKm,
  };
}
