/**
 * WeatherInterpolator — evaluate the atmosphere at (lat, lon, altitude, time).
 *
 * The order of operations matters and is deliberate:
 *
 *   1. TEMPORAL first, per corner. Each grid node is an hourly time series;
 *      bracketing the valid time and interpolating gives one vertical profile
 *      per corner, all valid at the same instant.
 *   2. VERTICAL second, per corner. Each profile is sampled at the aircraft's
 *      altitude, producing one scalar/vector sample per corner.
 *   3. HORIZONTAL last. The corner samples are blended with the bilinear
 *      weights from GlobalWeatherGrid.
 *
 * Doing horizontal first would average profiles whose pressure levels sit at
 * different altitudes (a 850 hPa surface is not at a fixed height), smearing
 * the vertical structure before it is used. This order never does that.
 *
 * ── VERTICAL INTERPOLATION ──
 * Within a layer bounded by two pressure levels, wind, temperature and
 * humidity are interpolated LINEARLY IN ALTITUDE and pressure
 * LOGARITHMICALLY. Under the hydrostatic approximation with a linear
 * temperature profile these are the same interpolation expressed two ways, so
 * the result is internally consistent: the pressure returned at an altitude is
 * the pressure the interpolated temperature profile actually supports.
 *
 * ── WIND ──
 * Every wind interpolation here operates on u/v COMPONENTS. Compass directions
 * are produced only at the very end, by `vectorToWindFrom`. See windField.js
 * for why this is not optional.
 *
 * All altitudes are geometric metres MSL.
 */
import { timeBracket } from './weatherTimeManager.js';
import {
  QUALITY, worstQuality, R_DRY, G0,
} from './constants.js';
import {
  airDensity, densityAltitude, pressureAltitude, isaTemperature, isaPressure,
  dewPointK, relativeHumidity, geopotentialToGeometric,
} from './atmosphere.js';
import {
  vectorToWindFrom, windFromToVector, surfaceWindAt, windShear, blendWinds,
} from './windField.js';

const lerp = (a, b, t) => a + (b - a) * t;

/** Interpolate two nullable numbers; null if either side is missing. */
function lerpN(a, b, t) {
  if (a == null || b == null) return a ?? b ?? null;
  return lerp(a, b, t);
}

/** Interpolate two nullable wind vectors in u/v. */
function lerpWind(a, b, t) {
  if (!a || !b) return a ?? b ?? null;
  return { u: lerp(a.u, b.u, t), v: lerp(a.v, b.v, t), w: lerp(a.w ?? 0, b.w ?? 0, t) };
}

/**
 * Collapse one grid node's hourly series into a single vertical profile valid
 * at `validTimeMs`.
 *
 * @returns {{surface:object, levels:Array, timeClamped:string, bracket:object}}
 */
export function profileAtTime(column, validTimeMs) {
  const bracket = timeBracket(column.timesMs, validTimeMs);
  if (!bracket) return null;
  const { i0, i1, w } = bracket;

  const s0 = column.surface[i0];
  const s1 = column.surface[i1];
  const surface = {
    wind: lerpWind(s0?.wind, s1?.wind, w),
    gustMs: lerpN(s0?.gustMs, s1?.gustMs, w),
    tempK: lerpN(s0?.tempK, s1?.tempK, w),
    dewPointK: lerpN(s0?.dewPointK, s1?.dewPointK, w),
    rh: lerpN(s0?.rh, s1?.rh, w),
    surfacePressurePa: lerpN(s0?.surfacePressurePa, s1?.surfacePressurePa, w),
    pressureMslPa: lerpN(s0?.pressureMslPa, s1?.pressureMslPa, w),
    cloud: {
      total: lerpN(s0?.cloud?.total, s1?.cloud?.total, w),
      low: lerpN(s0?.cloud?.low, s1?.cloud?.low, w),
      mid: lerpN(s0?.cloud?.mid, s1?.cloud?.mid, w),
      high: lerpN(s0?.cloud?.high, s1?.cloud?.high, w),
    },
    visibilityM: lerpN(s0?.visibilityM, s1?.visibilityM, w),
    precipMm: lerpN(s0?.precipMm, s1?.precipMm, w),
    capeJkg: lerpN(s0?.capeJkg, s1?.capeJkg, w),
    freezingLevelM: lerpN(s0?.freezingLevelM, s1?.freezingLevelM, w),
    // Weather code is CATEGORICAL — interpolating it would invent a weather
    // type that neither hour reports. Take the nearer hour instead.
    weatherCode: (w < 0.5 ? s0 : s1)?.weatherCode ?? null,
  };

  const levels = [];
  for (const lv of column.levels) {
    const a = lv.series[i0];
    const b = lv.series[i1];
    if (!a && !b) continue;
    if (!a || !b) {
      // One hour has the level and the other does not. Use the hour that has
      // it rather than dropping the level entirely.
      const only = a ?? b;
      levels.push({ pressurePa: lv.pressurePa, ...only });
      continue;
    }
    levels.push({
      pressurePa: lv.pressurePa,
      altM: lerp(a.altM, b.altM, w),
      tempK: lerp(a.tempK, b.tempK, w),
      rh: lerpN(a.rh, b.rh, w),
      wind: lerpWind(a.wind, b.wind, w),
    });
  }
  levels.sort((x, y) => x.altM - y.altM);

  return {
    surface,
    levels,
    elevationM: column.elevationM,
    timeClamped: bracket.clamped,
    bracket,
  };
}

/**
 * Sample one vertical profile at an altitude.
 *
 * Below the lowest pressure level the profile is bridged to the 10 m surface
 * wind with the logarithmic boundary-layer model from windField.js. That
 * region is tagged SIMULATED, because it is a model of the surface layer and
 * not data the provider published.
 */
export function sampleProfile(profile, altM, latDeg = 0) {
  const { levels, surface } = profile;
  const groundM = profile.elevationM ?? (levels[0]?.altM ?? 0);
  const refHeightM = groundM + 10;

  let quality = QUALITY.FORECAST;
  let wind = null;
  let tempK = null;
  let rh = null;
  let pressurePa = null;

  const lowest = levels[0];
  const highest = levels[levels.length - 1];

  if (!levels.length) return null;

  if (altM <= refHeightM) {
    // At or below the 10 m reference: pure surface-layer model.
    const base = surface.wind ?? lowest.wind;
    wind = surfaceWindAt(Math.max(0.5, altM - groundM), base, latDeg);
    tempK = surface.tempK ?? lowest.tempK;
    rh = surface.rh ?? lowest.rh;
    pressurePa = surface.surfacePressurePa
      ?? hydrostaticPressure(lowest.pressurePa, lowest.altM, altM, tempK);
    quality = QUALITY.SIMULATED;
  } else if (altM < lowest.altM) {
    // Between 10 m AGL and the lowest model level: blend the surface-layer
    // wind into the model wind so neither end has a discontinuity.
    const t = (altM - refHeightM) / Math.max(1, lowest.altM - refHeightM);
    const sfc = surfaceWindAt(Math.max(0.5, altM - groundM), surface.wind ?? lowest.wind, latDeg);
    wind = lerpWind(sfc, lowest.wind, t);
    tempK = lerpN(surface.tempK ?? lowest.tempK, lowest.tempK, t);
    rh = lerpN(surface.rh ?? lowest.rh, lowest.rh, t);
    pressurePa = hydrostaticPressure(lowest.pressurePa, lowest.altM, altM, tempK);
    quality = QUALITY.SIMULATED;
  } else if (altM >= highest.altM) {
    // Above the highest requested level. Extrapolating a forecast is how you
    // get confident nonsense, so the top level is held and the result is
    // demoted to a simulated approximation above it.
    wind = highest.wind;
    tempK = highest.tempK;
    rh = highest.rh;
    pressurePa = hydrostaticPressure(highest.pressurePa, highest.altM, altM, tempK);
    quality = altM > highest.altM + 10 ? QUALITY.SIMULATED : QUALITY.FORECAST;
  } else {
    let i = 0;
    while (i < levels.length - 2 && levels[i + 1].altM <= altM) i++;
    const a = levels[i];
    const b = levels[i + 1];
    const t = (altM - a.altM) / Math.max(1e-6, b.altM - a.altM);
    wind = lerpWind(a.wind, b.wind, t);
    tempK = lerp(a.tempK, b.tempK, t);
    rh = lerpN(a.rh, b.rh, t);
    // Logarithmic in pressure — the hydrostatic companion of linear-in-height.
    pressurePa = Math.exp(lerp(Math.log(a.pressurePa), Math.log(b.pressurePa), t));
  }

  return {
    wind,
    tempK,
    rh,
    pressurePa,
    quality,
    groundM,
    surface,
    levels,
  };
}

/**
 * Hydrostatic pressure a distance away from a known level, using a mean
 * temperature. Used only for the short extrapolations above and below the
 * model levels, never across a whole column.
 */
export function hydrostaticPressure(pRefPa, altRefM, altM, tempK) {
  const tMean = tempK ?? isaTemperature((altRefM + altM) / 2);
  return pRefPa * Math.exp((-G0 * (altM - altRefM)) / (R_DRY * tMean));
}

/**
 * Lifted condensation level above ground, metres. Espy's approximation:
 * ~125 m per kelvin of spread. A MODEL, not an observation — any cloud base
 * derived from it is tagged SIMULATED.
 */
export function lclHeightM(tempK, dewK) {
  if (tempK == null || dewK == null) return null;
  return Math.max(0, 125 * (tempK - dewK));
}

/**
 * THE evaluation function: horizontal + vertical + temporal, with quality
 * tracking, for a single point in space and time.
 *
 * @param {object} resolved  output of GlobalWeatherGrid.resolve()
 * @param {object} query     {latDeg, lonDeg, altM, validTimeMs}
 * @returns {object} local weather conditions, all SI, every field labelled
 */
export function evaluate(resolved, { latDeg, lonDeg, altM, validTimeMs }) {
  if (!resolved?.corners?.length) return null;

  const samples = [];
  let timeClamped = 'none';

  for (const corner of resolved.corners) {
    const profile = profileAtTime(corner.column, validTimeMs);
    if (!profile) continue;
    if (profile.timeClamped !== 'none') timeClamped = profile.timeClamped;

    const sample = sampleProfile(profile, altM, latDeg);
    if (!sample) continue;

    // The same profile sampled 1000 ft higher — this is what makes wind shear
    // a measured quantity rather than a guess, and it costs one extra lookup.
    const above = sampleProfile(profile, altM + 304.8, latDeg);
    const belowAlt = Math.max((profile.elevationM ?? 0) + 10, altM - 304.8);
    const below = sampleProfile(profile, belowAlt, latDeg);

    samples.push({ corner, profile, sample, above, below, belowAlt });
  }

  if (!samples.length) return null;

  const wsum = samples.reduce((s, x) => s + x.corner.weight, 0) || 1;
  const wOf = (x) => x.corner.weight / wsum;

  const blend = (pick) => {
    let acc = 0; let w = 0;
    for (const x of samples) {
      const v = pick(x);
      if (v == null || !Number.isFinite(v)) continue;
      acc += v * wOf(x); w += wOf(x);
    }
    return w > 0 ? acc / w : null;
  };

  const wind = blendWinds(samples.map((x) => ({ wind: x.sample.wind, weight: wOf(x) })));
  const windAbove = blendWinds(samples.map((x) => ({ wind: x.above?.wind, weight: wOf(x) })));
  const windBelow = blendWinds(samples.map((x) => ({ wind: x.below?.wind, weight: wOf(x) })));
  const surfaceRefWind = blendWinds(
    samples.map((x) => ({ wind: x.profile.surface.wind, weight: wOf(x) })),
  );

  const tempK = blend((x) => x.sample.tempK);
  const rh = blend((x) => x.sample.rh);
  const pressurePa = blend((x) => x.sample.pressurePa);
  const pressureMslPa = blend((x) => x.profile.surface.pressureMslPa);
  const surfaceTempK = blend((x) => x.profile.surface.tempK);
  const surfaceDewK = blend((x) => x.profile.surface.dewPointK);
  const groundM = blend((x) => x.sample.groundM);
  const gustMs = blend((x) => x.profile.surface.gustMs);

  const cloudTotal = blend((x) => x.profile.surface.cloud.total);
  const cloudLow = blend((x) => x.profile.surface.cloud.low);
  const cloudMid = blend((x) => x.profile.surface.cloud.mid);
  const cloudHigh = blend((x) => x.profile.surface.cloud.high);
  const visibilityM = blend((x) => x.profile.surface.visibilityM);
  const precipMm = blend((x) => x.profile.surface.precipMm);
  const capeJkg = blend((x) => x.profile.surface.capeJkg);
  const freezingLevelM = blend((x) => x.profile.surface.freezingLevelM);

  const windFrom = wind ? vectorToWindFrom(wind.u, wind.v) : null;
  const surfaceWindFrom = surfaceRefWind
    ? vectorToWindFrom(surfaceRefWind.u, surfaceRefWind.v)
    : null;

  // Shear is measured over the 1000 ft centred on the aircraft, which is the
  // band an approach actually cares about. The lower sample is clamped at the
  // ground, so the true span is measured rather than assumed to be 1000 ft —
  // otherwise shear would read artificially low on short final.
  const belowAltM = blend((x) => x.belowAlt) ?? altM - 304.8;
  const shearKtPer1000ft = windShear(windBelow, windAbove, Math.max(1, (altM + 304.8) - belowAltM));

  const density = pressurePa != null && tempK != null
    ? airDensity(pressurePa, tempK, rh) : null;

  // Cloud base: the LCL from the surface temperature/dew-point spread. This is
  // a MODEL. METAR layers, when available, override it in weatherEngine.js.
  const lclM = lclHeightM(surfaceTempK, surfaceDewK);

  const sampleQuality = samples.reduce(
    (q, x) => worstQuality(q, x.sample.quality), QUALITY.OBSERVED,
  );
  let quality = worstQuality(sampleQuality, resolved.quality);
  if (resolved.stale) quality = QUALITY.STALE;

  return {
    position: { latDeg, lonDeg, altM },
    validTimeMs,
    groundElevationM: groundM,

    wind,                                   // u/v/w m/s, "toward"
    windDirFromDeg: windFrom?.dirFromDeg ?? null,
    windSpeedMs: windFrom?.speedMs ?? null,
    windAbove,
    windBelow,
    shearKtPer1000ft,

    surfaceWind: surfaceRefWind,            // 10 m AGL reference wind
    surfaceWindDirFromDeg: surfaceWindFrom?.dirFromDeg ?? null,
    surfaceWindSpeedMs: surfaceWindFrom?.speedMs ?? null,
    surfaceGustMs: gustMs,

    tempK,
    rh,
    dewPointK: tempK != null && rh != null ? dewPointK(tempK, rh) : null,
    pressurePa,
    pressureMslPa,
    densityKgM3: density,
    densityAltitudeM: pressurePa != null && tempK != null
      ? densityAltitude(pressurePa, tempK, rh) : null,
    pressureAltitudeM: pressurePa != null ? pressureAltitude(pressurePa) : null,
    isaDeviationK: tempK != null ? tempK - isaTemperature(altM) : null,

    surfaceTempK,
    surfaceDewPointK: surfaceDewK,

    cloud: {
      total: cloudTotal, low: cloudLow, mid: cloudMid, high: cloudHigh,
      /** MSL. Derived from the LCL unless a METAR supplies a real base. */
      baseMslM: lclM != null && groundM != null ? groundM + lclM : null,
      baseSource: QUALITY.SIMULATED,
      ceilingMslM: null,
      ceilingSource: null,
    },
    visibilityM,
    visibilitySource: visibilityM != null ? QUALITY.FORECAST : null,
    precipMm,
    capeJkg,
    freezingLevelMslM: freezingLevelM,

    quality,
    cornerCount: samples.length,
    complete: resolved.complete,
    substituted: !!resolved.substituted,
    substituteDistanceM: resolved.substituteDistanceM ?? null,
    timeClamped,
  };
}

/**
 * The documented FALLBACK: the 1976 standard atmosphere, dead calm.
 *
 * Returned when no weather data is reachable at all. Tagged FALLBACK end to
 * end so no part of the UI can present it as a forecast, let alone an
 * observation.
 */
export function standardAtmosphereFallback({ latDeg, lonDeg, altM, validTimeMs, groundM = 0 }) {
  const tempK = isaTemperature(altM);
  const pressurePa = isaPressure(altM);
  return {
    position: { latDeg, lonDeg, altM },
    validTimeMs,
    groundElevationM: groundM,
    wind: { u: 0, v: 0, w: 0 },
    windDirFromDeg: 0,
    windSpeedMs: 0,
    windAbove: { u: 0, v: 0, w: 0 },
    windBelow: { u: 0, v: 0, w: 0 },
    shearKtPer1000ft: 0,
    surfaceWind: { u: 0, v: 0, w: 0 },
    surfaceWindDirFromDeg: 0,
    surfaceWindSpeedMs: 0,
    surfaceGustMs: null,
    tempK,
    rh: null,
    dewPointK: null,
    pressurePa,
    pressureMslPa: isaPressure(0),
    densityKgM3: airDensity(pressurePa, tempK),
    densityAltitudeM: altM,
    pressureAltitudeM: altM,
    isaDeviationK: 0,
    surfaceTempK: isaTemperature(groundM),
    surfaceDewPointK: null,
    cloud: {
      total: 0, low: 0, mid: 0, high: 0,
      baseMslM: null, baseSource: QUALITY.FALLBACK, ceilingMslM: null, ceilingSource: null,
    },
    visibilityM: null,
    visibilitySource: null,
    precipMm: 0,
    capeJkg: null,
    freezingLevelMslM: null,
    quality: QUALITY.FALLBACK,
    cornerCount: 0,
    complete: false,
    substituted: false,
    substituteDistanceM: null,
    timeClamped: 'none',
  };
}

export { relativeHumidity, windFromToVector, geopotentialToGeometric };
