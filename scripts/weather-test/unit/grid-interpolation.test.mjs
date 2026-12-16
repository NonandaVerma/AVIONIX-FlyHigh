/**
 * UNIT TESTS — the grid, the interpolator and the time manager.
 *
 * This is the "position-aware" claim of the whole engine. If these are wrong,
 * the simulator shows confident weather for the wrong place, altitude or hour,
 * and nothing downstream can detect it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  cellCorners, normaliseLon, lonSpan, nodeKey, GlobalWeatherGrid, MAX_ABS_LAT,
} from '../../../src/weather/globalWeatherGrid.js';
import { WeatherCache } from '../../../src/weather/weatherCache.js';
import {
  WeatherTimeManager, WEATHER_MODE, timeBracket,
} from '../../../src/weather/weatherTimeManager.js';
import {
  profileAtTime, sampleProfile, evaluate, standardAtmosphereFallback, lclHeightM,
  cloudBaseFromLevels, SIGNIFICANT_COVER_THRESHOLD,
} from '../../../src/weather/weatherInterpolator.js';
import { windFromToVector, vectorToWindFrom } from '../../../src/weather/windField.js';
import { QUALITY } from '../../../src/weather/constants.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol,
  `${msg ?? ''} expected ${b}, got ${a} (tol ${tol})`);

const HOUR = 3600000;
const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);

/**
 * A synthetic weather column with known values, so an interpolated result can
 * be checked against arithmetic rather than against another part of the code.
 */
function makeColumn({
  latDeg = 37.5, lonDeg = -122.5, elevationM = 20,
  times = [T0, T0 + HOUR, T0 + 2 * HOUR],
  surfaceWind = [270, 5],          // [dirFrom, speed m/s]
  surfaceTempK = 288,
  levelWinds = [[270, 10], [270, 20], [270, 30]], // at 1000/850/700 hPa
  levelAlts = [100, 1500, 3000],
  levelTemps = [287, 278, 268],
  pressureMslPa = 101325,
  visibilityM = 20000,
  cloudTotal = 0.2,
} = {}) {
  const surface = times.map(() => ({
    wind: windFromToVector(surfaceWind[0], surfaceWind[1]),
    gustMs: null,
    tempK: surfaceTempK,
    dewPointK: surfaceTempK - 8,
    rh: 60,
    surfacePressurePa: 101000,
    pressureMslPa,
    cloud: { total: cloudTotal, low: cloudTotal, mid: 0, high: 0 },
    visibilityM,
    precipMm: 0,
    capeJkg: 0,
    freezingLevelM: 3000,
    weatherCode: 0,
  }));

  const hPa = [1000, 850, 700];
  const levels = hPa.map((p, i) => ({
    pressurePa: p * 100,
    hPa: p,
    series: times.map(() => ({
      altM: levelAlts[i],
      tempK: levelTemps[i],
      rh: 50,
      wind: windFromToVector(levelWinds[i][0], levelWinds[i][1]),
    })),
  }));

  return {
    latDeg, lonDeg, nodeLatDeg: latDeg, nodeLonDeg: lonDeg,
    elevationM, timesMs: times, surface, levels,
    quality: QUALITY.FORECAST, fetchedAtMs: T0, model: 'test',
  };
}

// ── Longitude and the lattice ──────────────────────────────────────────────

test('longitudes normalise into [-180, 180) with no -0 and no +180', () => {
  assert.equal(normaliseLon(0), 0);
  assert.equal(normaliseLon(-0), 0, 'negative zero would split a node key in two');
  assert.equal(normaliseLon(180), -180);
  assert.equal(normaliseLon(190), -170);
  assert.equal(normaliseLon(-190), 170);
  assert.equal(normaliseLon(540), -180);
  assert.equal(normaliseLon(-122.5), -122.5);
});

test('lonSpan takes the SHORT way round the globe', () => {
  assert.equal(lonSpan(179, -179), 2, 'crossing the date line eastward is 2 degrees, not -358');
  assert.equal(lonSpan(-179, 179), -2);
  assert.equal(lonSpan(10, 20), 10);
  assert.equal(lonSpan(-170, 170), -20);
});

test('bilinear weights always sum to 1', () => {
  for (const [lat, lon] of [[37.5, -122.5], [37.6, -122.3], [0, 0], [-45.2, 13.7], [37.9999, -122.0001]]) {
    const sum = cellCorners(lat, lon).reduce((s, c) => s + c.weight, 0);
    near(sum, 1, 1e-9, `weights at ${lat},${lon}`);
  }
});

test('exactly ON a lattice node, that node carries all the weight', () => {
  const corners = cellCorners(37.5, -122.5);
  const sw = corners.find((c) => c.corner === 'SW');
  near(sw.weight, 1, 1e-9, 'the node itself gets weight 1');
  for (const c of corners.filter((c) => c !== sw)) near(c.weight, 0, 1e-9);
  // This is what makes a cell crossing continuous: both adjacent cells agree
  // on the value along their shared edge.
});

test('at the exact centre of a cell all four corners weigh a quarter', () => {
  for (const c of cellCorners(37.75, -122.25)) near(c.weight, 0.25, 1e-9, c.corner);
});

test('a cell straddling the antimeridian still interpolates correctly', () => {
  const corners = cellCorners(10, 179.8);
  const lons = corners.map((c) => c.lonDeg).sort((a, b) => a - b);
  assert.deepEqual([...new Set(lons)], [-180, 179.5],
    'the cell spans 179.5 and -180 — the date line is a seam, not a wall');

  // 179.8 is 60% of the way from 179.5 to 180.0.
  const east = corners.filter((c) => c.lonDeg === -180).reduce((s, c) => s + c.weight, 0);
  near(east, 0.6, 1e-9, 'the weight is based on the SHORT span across the seam');
});

test('latitude is clamped short of the poles, where longitude is degenerate', () => {
  for (const c of cellCorners(89.9, 20)) {
    assert.ok(Math.abs(c.latDeg) <= MAX_ABS_LAT, `corner at ${c.latDeg} is inside the clamp`);
  }
  for (const c of cellCorners(-89.9, 20)) {
    assert.ok(Math.abs(c.latDeg) <= MAX_ABS_LAT);
  }
});

test('node keys are stable against floating-point noise', () => {
  assert.equal(nodeKey(37.5, -122.5), nodeKey(37.5 + 1e-12, -122.5 - 1e-12),
    'two keys a picometre apart must not become two different cache entries');
});

// ── Grid fetching ──────────────────────────────────────────────────────────

test('four corners cost ONE batched request, and a second call costs none', async () => {
  let calls = 0;
  let pointsRequested = 0;
  const cache = new WeatherCache({ now: () => T0 });
  const grid = new GlobalWeatherGrid({
    cache,
    now: () => T0,
    fetchColumnsImpl: async (points) => {
      calls++;
      pointsRequested += points.length;
      return points.map((p) => makeColumn({ latDeg: p.latDeg, lonDeg: p.lonDeg }));
    },
  });

  await grid.ensure(37.6, -122.3);
  assert.equal(calls, 1, 'one HTTP request, not four');
  assert.equal(pointsRequested, 4, 'carrying all four corner coordinates');

  await grid.ensure(37.6, -122.3);
  assert.equal(calls, 1, 'a second evaluation inside the same cell fetches nothing at all');

  await grid.ensure(37.62, -122.28);
  assert.equal(calls, 1, 'moving WITHIN the cell still fetches nothing');
});

test('concurrent calls for the same cell are deduplicated into one request', async () => {
  let calls = 0;
  const cache = new WeatherCache({ now: () => T0 });
  const grid = new GlobalWeatherGrid({
    cache,
    now: () => T0,
    fetchColumnsImpl: async (points) => {
      calls++;
      await new Promise((r) => setTimeout(r, 20));
      return points.map((p) => makeColumn({ latDeg: p.latDeg, lonDeg: p.lonDeg }));
    },
  });

  await Promise.all([
    grid.ensure(37.6, -122.3),
    grid.ensure(37.6, -122.3),
    grid.ensure(37.61, -122.31),
  ]);
  assert.equal(calls, 1, 'three overlapping evaluations share a single in-flight request');
});

test('a provider failure leaves the engine with no data rather than bad data', async () => {
  const cache = new WeatherCache({ now: () => T0 });
  const grid = new GlobalWeatherGrid({
    cache,
    now: () => T0,
    fetchColumnsImpl: async () => { throw new Error('network down'); },
  });

  await grid.ensure(37.6, -122.3);
  assert.equal(grid.resolve(37.6, -122.3), null, 'resolve reports nothing, it does not invent');
  assert.match(grid.lastError, /network down/, 'and the reason is recorded');
});

test('missing corners renormalise over whichever corners did arrive', async () => {
  const cache = new WeatherCache({ now: () => T0 });
  const grid = new GlobalWeatherGrid({
    cache,
    now: () => T0,
    fetchColumnsImpl: async (points) => points.map((p) => makeColumn({ latDeg: p.latDeg, lonDeg: p.lonDeg })),
  });
  await grid.ensure(37.75, -122.25);

  // Evict one corner and re-resolve.
  cache._entries.delete(`grid:best:${nodeKey(37.5, -122.5)}`);
  const r = grid.resolve(37.75, -122.25);
  assert.equal(r.corners.length, 3, 'three corners remain');
  assert.equal(r.complete, false, 'and the result is flagged incomplete');
  near(r.corners.reduce((s, c) => s + c.weight, 0), 1, 1e-9, 'weights still sum to 1');
  assert.equal(r.quality, QUALITY.INTERPOLATED);
});

test('with no corners at all, a nearby cached node substitutes — and says how far away it is', async () => {
  const cache = new WeatherCache({ now: () => T0 });
  const grid = new GlobalWeatherGrid({
    cache,
    now: () => T0,
    fetchColumnsImpl: async (points) => points.map((p) => makeColumn({ latDeg: p.latDeg, lonDeg: p.lonDeg })),
  });
  await grid.ensure(37.6, -122.3);

  // Somewhere whose OWN four corners are uncached. 38.7 sits in the cell
  // bounded by 38.5/39.0, none of which was fetched; the nearest cached node
  // is 38.0,-122.5, about 80 km away. (38.2 would NOT do: its southern
  // corners at 38.0 were fetched above, so it resolves normally.)
  const r = grid.resolve(38.7, -122.3);
  assert.ok(r, 'a substitute is offered');
  assert.equal(r.substituted, true, 'and it is explicitly flagged as a substitute');
  assert.ok(r.substituteDistanceM > 0 && r.substituteDistanceM < 150000,
    `with its distance stated (${(r.substituteDistanceM / 1000).toFixed(0)} km)`);

  // Far beyond the documented substitution radius: nothing, not a guess.
  assert.equal(grid.resolve(10, 70), null,
    'beyond the documented radius the grid returns null so the caller falls back to ISA');
});

// ── Time ───────────────────────────────────────────────────────────────────

test('timeBracket finds the surrounding hours and reports clamping honestly', () => {
  const times = [T0, T0 + HOUR, T0 + 2 * HOUR, T0 + 3 * HOUR];

  const exact = timeBracket(times, T0 + HOUR);
  assert.equal(exact.i0, 1);
  near(exact.w, 0, 1e-9, 'landing exactly on a sample needs no interpolation');

  const mid = timeBracket(times, T0 + HOUR + HOUR / 2);
  assert.equal(mid.i0, 1);
  assert.equal(mid.i1, 2);
  near(mid.w, 0.5, 1e-9);

  const quarter = timeBracket(times, T0 + HOUR / 4);
  near(quarter.w, 0.25, 1e-9);

  assert.equal(timeBracket(times, T0 - HOUR).clamped, 'before',
    'a time before the series is clamped AND flagged');
  assert.equal(timeBracket(times, T0 + 99 * HOUR).clamped, 'after',
    'and so is a time past the end — extrapolating a forecast is not an option');
  assert.equal(timeBracket(times, T0).clamped, 'none', 'the first sample itself is not "clamped"');
  assert.equal(timeBracket([], T0), null);
});

test('live mode anchors weather time to the wall clock', () => {
  let now = T0;
  const tm = new WeatherTimeManager({ now: () => now });
  tm.anchor(T0, 0);
  assert.equal(tm.validTimeMs(0), T0);
  assert.equal(tm.validTimeMs(600), T0 + 600000, '600 sim-seconds later is 10 minutes later');
  assert.equal(tm.observationsApply(0), true, 'a METAR applies in live mode');
});

test('historical mode is REFUSED rather than silently served with current data', () => {
  const tm = new WeatherTimeManager({ now: () => T0 });
  const res = tm.setMode(WEATHER_MODE.HISTORICAL);
  assert.equal(res.ok, false);
  assert.match(res.reason, /not implemented/i);
  assert.equal(tm.mode, WEATHER_MODE.LIVE, 'and the mode is left untouched');
});

test('forecast mode moves the weather clock and stops observations being applied', () => {
  const tm = new WeatherTimeManager({ now: () => T0 });
  const target = T0 + 8 * HOUR;
  assert.equal(tm.setMode(WEATHER_MODE.FORECAST, { targetEpochMs: target, simTimeSec: 0 }).ok, true);
  assert.equal(tm.validTimeMs(0), target, 'sim time zero now maps to the chosen hour');
  assert.equal(tm.observationsApply(0), false,
    'a METAR observed now says nothing about 8 hours from now, so it is NOT applied');

  assert.equal(tm.setMode(WEATHER_MODE.FORECAST, { targetEpochMs: T0 - 5 * HOUR }).ok, false,
    'asking for a past time is historical weather, which is refused');
  assert.equal(tm.setMode(WEATHER_MODE.FORECAST, {}).ok, false, 'forecast mode needs a target time');
});

test('accelerated simulation advances weather with SIM time, not wall-clock time', () => {
  let now = T0;
  const tm = new WeatherTimeManager({ now: () => now });
  tm.anchor(T0, 0);
  tm.setRate(10, 0);

  // 60 sim-seconds at 10x is 600 weather-seconds, regardless of the wall clock.
  assert.equal(tm.validTimeMs(60), T0 + 600000);
  now = T0 + 1000; // wall clock barely moved
  assert.equal(tm.validTimeMs(60), T0 + 600000, 'the wall clock does not enter into it');
  assert.equal(tm.setRate(0).ok, false, 'a non-positive rate is rejected');
});

test('changing the rate does not jump the current weather time', () => {
  const tm = new WeatherTimeManager({ now: () => T0 });
  tm.anchor(T0, 0);
  const before = tm.validTimeMs(120);
  tm.setRate(5, 120);
  assert.equal(tm.validTimeMs(120), before, 'the instant stays put; only the future rate changes');
});

// ── Vertical and temporal profile ──────────────────────────────────────────

test('a profile is interpolated in time between the surrounding hours', () => {
  const col = makeColumn();
  // Make the two hours differ so interpolation is observable.
  col.surface[0].tempK = 280;
  col.surface[1].tempK = 290;
  const p = profileAtTime(col, T0 + HOUR / 2);
  near(p.surface.tempK, 285, 1e-9, 'halfway between the hours is halfway between the values');
});

test('a categorical weather code is never averaged into a code that was not reported', () => {
  const col = makeColumn();
  col.surface[0].weatherCode = 0;   // clear
  col.surface[1].weatherCode = 95;  // thunderstorm
  assert.equal(profileAtTime(col, T0 + HOUR * 0.2).surface.weatherCode, 0,
    'nearer the first hour, take the first hour');
  assert.equal(profileAtTime(col, T0 + HOUR * 0.8).surface.weatherCode, 95,
    'nearer the second, take the second — never 47.5');
});

test('sampling AT a model level returns that level exactly', () => {
  const p = profileAtTime(makeColumn(), T0);
  const s = sampleProfile(p, 1500, 37.5);
  near(s.tempK, 278, 1e-9, 'the 850 hPa temperature');
  const w = vectorToWindFrom(s.wind.u, s.wind.v);
  near(w.speedMs, 20, 1e-9, 'the 850 hPa wind speed');
  near(w.dirFromDeg, 270, 1e-6);
  near(s.pressurePa, 85000, 1, 'and the level pressure');
});

test('sampling between levels interpolates linearly in height, logarithmically in pressure', () => {
  const p = profileAtTime(makeColumn(), T0);
  const s = sampleProfile(p, 2250, 37.5); // midway between 1500 m and 3000 m

  near(s.tempK, 273, 1e-9, 'temperature is linear in height');
  near(vectorToWindFrom(s.wind.u, s.wind.v).speedMs, 25, 1e-9, 'so is wind speed');
  // Pressure is the geometric mean of the bounding levels, not the arithmetic one.
  near(s.pressurePa, Math.sqrt(85000 * 70000), 1,
    'pressure is log-interpolated, which is the hydrostatic companion of linear-in-height');
  assert.ok(s.pressurePa < (85000 + 70000) / 2,
    'and is therefore below the arithmetic mean, as the real atmosphere is');
});

test('above the highest model level the top is HELD and demoted to an approximation', () => {
  const p = profileAtTime(makeColumn(), T0);
  const s = sampleProfile(p, 9000, 37.5);
  near(vectorToWindFrom(s.wind.u, s.wind.v).speedMs, 30, 1e-9,
    'the top level wind is held rather than extrapolated into fiction');
  assert.equal(s.quality, QUALITY.SIMULATED,
    'and the value is labelled a simulated approximation, not a forecast');
});

test('below the lowest level the wind blends into the surface layer and is labelled SIMULATED', () => {
  const p = profileAtTime(makeColumn(), T0);
  const low = sampleProfile(p, 25, 37.5);   // ~5 m AGL over 20 m terrain
  const mid = sampleProfile(p, 60, 37.5);
  const atLevel = sampleProfile(p, 100, 37.5);

  const sLow = vectorToWindFrom(low.wind.u, low.wind.v).speedMs;
  const sMid = vectorToWindFrom(mid.wind.u, mid.wind.v).speedMs;
  const sTop = vectorToWindFrom(atLevel.wind.u, atLevel.wind.v).speedMs;

  assert.ok(sLow < sMid && sMid <= sTop,
    `wind increases monotonically with height through the boundary layer (${sLow.toFixed(1)} < ${sMid.toFixed(1)} <= ${sTop.toFixed(1)} m/s)`);
  assert.equal(low.quality, QUALITY.SIMULATED,
    'the boundary layer is a MODEL, and is labelled as one');
  assert.equal(atLevel.quality, QUALITY.FORECAST, 'at the model level it is forecast data again');
});

// ── Horizontal blending ────────────────────────────────────────────────────

test('evaluate blends corner columns by weight, interpolating wind in u/v', () => {
  // Two corners with opposing winds of equal weight must cancel, not average
  // to a perpendicular direction.
  const west = makeColumn({ levelWinds: [[270, 10], [270, 10], [270, 10]] });
  const east = makeColumn({ levelWinds: [[90, 10], [90, 10], [90, 10]] });

  const resolved = {
    corners: [
      { latDeg: 37.5, lonDeg: -122.5, weight: 0.5, column: west, status: 'fresh', ageMs: 0 },
      { latDeg: 38.0, lonDeg: -122.5, weight: 0.5, column: east, status: 'fresh', ageMs: 0 },
    ],
    complete: true, stale: false, substituted: false, quality: QUALITY.INTERPOLATED,
  };

  const out = evaluate(resolved, { latDeg: 37.75, lonDeg: -122.5, altM: 1500, validTimeMs: T0 });
  near(out.windSpeedMs, 0, 1e-9, 'equal opposing winds cancel to calm');
  assert.equal(out.cornerCount, 2);
  assert.equal(out.quality, QUALITY.INTERPOLATED);
});

test('evaluate reproduces a single corner exactly when that corner has all the weight', () => {
  const col = makeColumn();
  const resolved = {
    corners: [{ latDeg: 37.5, lonDeg: -122.5, weight: 1, column: col, status: 'fresh', ageMs: 0 }],
    complete: true, stale: false, substituted: false, quality: QUALITY.FORECAST,
  };
  const out = evaluate(resolved, { latDeg: 37.5, lonDeg: -122.5, altM: 1500, validTimeMs: T0 });
  near(out.tempK, 278, 1e-9);
  near(out.windSpeedMs, 20, 1e-9);
  near(out.windDirFromDeg, 270, 1e-6);
});

test('stale corner data demotes the whole result to STALE', () => {
  const resolved = {
    corners: [{ latDeg: 37.5, lonDeg: -122.5, weight: 1, column: makeColumn(), status: 'stale', ageMs: 9e6 }],
    complete: true, stale: true, substituted: false, quality: QUALITY.FORECAST,
  };
  const out = evaluate(resolved, { latDeg: 37.5, lonDeg: -122.5, altM: 1500, validTimeMs: T0 });
  assert.equal(out.quality, QUALITY.STALE, 'old data stays usable but must never look current');
});

test('wind shear is computed from the real height span, and rises with the gradient', () => {
  const col = makeColumn({ levelWinds: [[270, 5], [270, 35], [270, 65]] });
  const resolved = {
    corners: [{ latDeg: 37.5, lonDeg: -122.5, weight: 1, column: col, status: 'fresh', ageMs: 0 }],
    complete: true, stale: false, substituted: false, quality: QUALITY.FORECAST,
  };
  const out = evaluate(resolved, { latDeg: 37.5, lonDeg: -122.5, altM: 1500, validTimeMs: T0 });
  assert.ok(out.shearKtPer1000ft > 10,
    `a 30 m/s change over 1400 m is strong shear, got ${out.shearKtPer1000ft.toFixed(1)} kt/1000ft`);
});

test('evaluate returns null when there is nothing to interpolate', () => {
  assert.equal(evaluate(null, { latDeg: 0, lonDeg: 0, altM: 0, validTimeMs: T0 }), null);
  assert.equal(evaluate({ corners: [] }, { latDeg: 0, lonDeg: 0, altM: 0, validTimeMs: T0 }), null);
});

// ── Fallback ───────────────────────────────────────────────────────────────

test('the fallback is the standard atmosphere, dead calm, and labelled FALLBACK throughout', () => {
  const f = standardAtmosphereFallback({ latDeg: 37.5, lonDeg: -122.5, altM: 1000, validTimeMs: T0 });
  assert.equal(f.quality, QUALITY.FALLBACK, 'so no UI can present it as weather');
  assert.equal(f.windSpeedMs, 0);
  assert.equal(f.cloud.baseSource, QUALITY.FALLBACK);
  near(f.tempK, 281.65, 0.2, 'ISA temperature at 1000 m');
  near(f.isaDeviationK, 0, 1e-9, 'by definition the fallback has zero ISA deviation');
});

test('the model cloud base is the lowest level carrying significant cloud', () => {
  const levels = [
    { altM: 188, cloudCover: 0.10 },
    { altM: 846, cloudCover: 0.90 },
    { altM: 1560, cloudCover: 0.95 },
  ];
  const base = cloudBaseFromLevels(levels);
  assert.equal(base.altM, 846, 'the 10% layer is not a ceiling; the 90% one is');
  assert.equal(base.cover, 0.90);
  assert.equal(base.resolutionM, 846 - 188,
    'the bracket width is reported, so the caller cannot imply a sharper base than the model resolved');
});

test('an unordered or partly-null level set is still handled correctly', () => {
  const base = cloudBaseFromLevels([
    { altM: 1560, cloudCover: 0.95 },
    null,
    { altM: 188, cloudCover: null },   // model published no cover here
    { altM: 846, cloudCover: 0.70 },
  ]);
  assert.equal(base.altM, 846, 'levels are sorted by height and null covers skipped');
  assert.equal(base.resolutionM, null,
    'with no usable level beneath it, the bracket width is unknown rather than invented');
});

test('no cloud base is reported when nothing reaches the threshold', () => {
  assert.equal(cloudBaseFromLevels([
    { altM: 188, cloudCover: 0.05 }, { altM: 846, cloudCover: 0.24 },
  ]), null, 'thin wisps at a level are not a cloud layer');
  assert.equal(cloudBaseFromLevels([{ altM: 188, cloudCover: null }]), null,
    'a model that publishes no per-level cover yields null, not a guess');
  assert.equal(cloudBaseFromLevels([]), null);
  assert.equal(cloudBaseFromLevels(null), null);
  assert.ok(SIGNIFICANT_COVER_THRESHOLD > 0 && SIGNIFICANT_COVER_THRESHOLD <= 1);
  // Deliberately BELOW the 5/8 BKN figure: per-level model cloud fraction and
  // a METAR's sky-dome coverage are different quantities on different scales.
  assert.ok(SIGNIFICANT_COVER_THRESHOLD < 0.625,
    'using the BKN threshold here would report a clear sky on an overcast day');
});

/**
 * REGRESSION. The surface-parcel LCL used to supply the cloud base and was
 * wrong by ~3x in a marine layer: measured at KHAF on 2026-12-14 it produced a
 * 428 ft ceiling against an observed 1,300 ft, which also dragged the flight
 * category from MVFR to LIFR. The rule is retained as a diagnostic ONLY.
 */
test('a saturated surface no longer drags the cloud base to the ground', () => {
  // T == Td: the real KHAF observation on 2026-12-15 (12/12), where the true
  // base was 1,100 ft. The old rule would have put cloud at zero feet.
  assert.equal(lclHeightM(285.15, 285.15), 0, 'the LCL rule still says ground level...');
  const base = cloudBaseFromLevels([
    { altM: 188, cloudCover: 0.0 }, { altM: 846, cloudCover: 0.85 },
  ]);
  assert.equal(base.altM, 846, '...but the cloud base now comes from where the MODEL put its cloud');
});

test('the LCL remains available as a diagnostic, and is no longer the cloud base', () => {
  near(lclHeightM(293.15, 293.15), 0, 1e-9, 'saturated air has its cloud base on the ground');
  near(lclHeightM(293.15, 283.15), 1250, 1e-9, 'a 10 K spread puts the base at ~1250 m (125 m per K)');
  assert.equal(lclHeightM(null, 283.15), null, 'missing inputs produce null, not a number');
});
