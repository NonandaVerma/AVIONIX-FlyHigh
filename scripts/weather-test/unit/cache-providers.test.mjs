/**
 * UNIT TESTS — cache, providers, advisories and visual mapping.
 *
 * These cover the paths the live test NEVER exercises, because the live test
 * only ever sees a well-behaved response on a working network: malformed
 * bodies, missing fields, timeouts, expiry, backoff, and the hysteresis that
 * only shows itself over a sequence of values.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { WeatherCache } from '../../../src/weather/weatherCache.js';
import {
  normaliseLocation, buildRequestUrl, fetchColumns, PRESSURE_LEVELS_HPA,
} from '../../../src/weather/providers/openMeteoProvider.js';
import {
  normaliseMetar, parseVisibilitySm, pointInPolygon, COVER_FRACTION,
  AWC_BASE, METAR_ID_TIMEOUT_MS, METAR_BBOX_TIMEOUT_MS, fetchMetarById, fetchMetarsNear,
} from '../../../src/weather/providers/aviationWeatherProvider.js';
import { createWeatherAdvisor, THRESHOLDS } from '../../../src/weather/weatherAdvisor.js';
import {
  visualTargets, fogForVisibility, overcastFactor, mixHex, CLEAR_DAY,
  MIN_RENDER_VISIBILITY_M,
} from '../../../src/weather/weatherVisualModel.js';
import {
  flightCategory, icingAssessment, shearAssessment, convectiveAssessment,
  runwayWindAssessment, DERIVATION, SEVERITY,
} from '../../../src/weather/weatherHazards.js';
import {
  WeatherEngine, severityIndexFor, formatMetarUnreachableDetail,
} from '../../../src/weather/weatherEngine.js';
import {
  QUALITY, worstQuality, DEPARTURE_METAR_RADIUS_M, METAR_MAX_AGE_MS,
} from '../../../src/weather/constants.js';
import { vectorToWindFrom } from '../../../src/weather/windField.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol,
  `${msg ?? ''} expected ${b}, got ${a} (tol ${tol})`);

// ── Cache ──────────────────────────────────────────────────────────────────

test('a value inside its TTL is served without calling the loader', async () => {
  let calls = 0;
  let now = 1000;
  const cache = new WeatherCache({ now: () => now });
  const load = async () => { calls++; return 'data'; };

  await cache.get('k', load, 60000);
  assert.equal(calls, 1);
  now += 30000;
  const hit = await cache.get('k', load, 60000);
  assert.equal(calls, 1, 'still one call — this is what stops a 1 Hz tick becoming a 1 Hz fetch');
  assert.equal(hit.value, 'data');
  assert.equal(hit.status, 'fresh');

  now += 40000; // past the TTL
  await cache.get('k', load, 60000);
  assert.equal(calls, 2, 'past the TTL it refetches');
});

test('concurrent requests for one key share a single loader call', async () => {
  let calls = 0;
  const cache = new WeatherCache({ now: () => 1000 });
  const load = async () => { calls++; await new Promise((r) => setTimeout(r, 15)); return 'x'; };

  const results = await Promise.all([
    cache.get('k', load, 1000), cache.get('k', load, 1000), cache.get('k', load, 1000),
  ]);
  assert.equal(calls, 1, 'four corners asking at once cost one request');
  assert.ok(results.every((r) => r.value === 'x'), 'and all callers get the answer');
  assert.equal(cache.stats.deduped, 2);
});

test('a failed refresh keeps serving the old value, relabelled stale', async () => {
  let now = 1000;
  const cache = new WeatherCache({ now: () => now });
  await cache.get('k', async () => 'good', 1000);

  now += 5000; // past TTL
  const res = await cache.get('k', async () => { throw new Error('boom'); }, 1000);
  assert.equal(res.value, 'good', 'the known-good value survives a failed refresh');
  assert.equal(res.status, 'stale', 'but is no longer presented as current');
  assert.match(res.error, /boom/);
});

test('a key with no value at all reports missing rather than throwing', async () => {
  const cache = new WeatherCache({ now: () => 1000 });
  const res = await cache.get('k', async () => { throw new Error('nope'); }, 1000);
  assert.equal(res.value, null);
  assert.equal(res.status, 'missing');
  assert.match(res.error, /nope/);
});

test('repeated failures back off instead of hammering a dead provider', async () => {
  let now = 1000;
  let calls = 0;
  const cache = new WeatherCache({ now: () => now });
  const fail = async () => { calls++; throw new Error('down'); };

  await cache.get('k', fail, 1000);
  assert.equal(calls, 1);

  // Immediately afterwards, inside the backoff window: no new attempt.
  await cache.get('k', fail, 1000);
  await cache.get('k', fail, 1000);
  assert.equal(calls, 1, 'a 1 Hz tick must not retry a dead provider once a second');

  now += 6000; // past the first 5 s backoff step
  await cache.get('k', fail, 1000);
  assert.equal(calls, 2, 'after the backoff expires it tries again');
});

/**
 * REGRESSION. While backing off, the cache used to report the single word
 * "backoff" and discard the original failure. The weather panel then told a
 * user "Aviation weather unreachable — backoff", which says we gave up but
 * not why — useless at exactly the moment they are trying to diagnose a dead
 * provider.
 */
test('a suppressed retry still reports WHY the provider failed', async () => {
  let now = 1000;
  const cache = new WeatherCache({ now: () => now });
  const fail = async () => { throw new Error('404 from /wx'); };

  const first = await cache.get('k', fail, 1000);
  assert.match(first.error, /404 from \/wx/, 'the first failure reports itself');

  const suppressed = await cache.get('k', fail, 1000);
  assert.match(suppressed.error, /404 from \/wx/,
    'and so does the request that never left, because the reason is remembered');
  assert.match(suppressed.error, /retrying in \d+ s/, 'together with when it will try again');
  assert.match(suppressed.error, /failure\(s\)/, 'and how many times it has failed');
});

test('stale data eventually expires completely rather than being served forever', async () => {
  let now = 1000;
  const cache = new WeatherCache({ now: () => now });
  await cache.get('k', async () => 'old', 1000);

  now += 4 * 3600 * 1000; // 4 h: past STALE_AFTER_MS, inside EXPIRE_AFTER_MS
  assert.equal(cache.getCached('k').status, 'stale');

  now += 10 * 3600 * 1000; // now past EXPIRE_AFTER_MS
  assert.equal(cache.getCached('k'), null, 'genuinely old data is dropped, not shown');
});

test('the cache is LRU-bounded so a long flight cannot grow it without limit', async () => {
  const cache = new WeatherCache({ now: () => 1000, maxEntries: 3 });
  for (const k of ['a', 'b', 'c', 'd']) await cache.get(k, async () => k, 10000);
  assert.equal(cache.size, 3);
  assert.equal(cache.getCached('a'), null, 'the oldest entry was evicted');
  assert.ok(cache.getCached('d'), 'the newest survives');
});

// ── Open-Meteo normalisation ───────────────────────────────────────────────

function omResponse(overrides = {}) {
  const time = [1767268800, 1767272400]; // unix seconds
  const hourly = {
    time,
    temperature_2m: [15, 17],
    relative_humidity_2m: [60, 55],
    dew_point_2m: [7, 8],
    surface_pressure: [1010, 1009],
    pressure_msl: [1013, 1012],
    wind_speed_10m: [5, 6],
    wind_direction_10m: [270, 280],
    wind_gusts_10m: [9, 11],
    cloud_cover: [40, 60],
    cloud_cover_low: [30, 50],
    cloud_cover_mid: [10, 20],
    cloud_cover_high: [0, 5],
    visibility: [24000, 20000],
    precipitation: [0, 0.4],
    weather_code: [1, 61],
    cape: [120, 900],
    freezing_level_height: [3200, 3100],
    ...overrides.hourly,
  };
  for (const p of PRESSURE_LEVELS_HPA) {
    hourly[`temperature_${p}hPa`] = [10, 11];
    hourly[`relative_humidity_${p}hPa`] = [50, 55];
    hourly[`wind_speed_${p}hPa`] = [12, 14];
    hourly[`wind_direction_${p}hPa`] = [250, 255];
    hourly[`geopotential_height_${p}hPa`] = [1500, 1510];
  }
  Object.assign(hourly, overrides.hourly ?? {});
  return { latitude: 37.5, longitude: -122.5, elevation: 20, hourly, ...overrides.top };
}

test('a well-formed response normalises into SI with the right conventions', () => {
  const col = normaliseLocation(omResponse(), { latDeg: 37.5, lonDeg: -122.5 }, 999);

  assert.equal(col.timesMs[0], 1767268800000, 'unix seconds become milliseconds');
  near(col.surface[0].tempK, 288.15, 1e-9, 'celsius becomes kelvin');
  near(col.surface[0].pressureMslPa, 101300, 1e-6, 'hPa becomes Pa');
  near(col.surface[0].cloud.total, 0.4, 1e-9, 'percent becomes a 0-1 fraction');
  assert.equal(col.surface[0].visibilityM, 24000, 'visibility is already metres');

  // A 270 wind must come out as a vector moving EAST.
  near(col.surface[0].wind.u, 5, 1e-9);
  near(col.surface[0].wind.v, 0, 1e-9);

  assert.equal(col.levels.length, PRESSURE_LEVELS_HPA.length);
  assert.ok(col.levels[0].series[0].altM > 1500,
    'geopotential height is converted UP to geometric altitude');
  assert.equal(col.quality, QUALITY.FORECAST, 'model output is forecast, never observation');
  assert.equal(col.fetchedAtMs, 999);
});

test('missing surface values become null rather than zero', () => {
  // A zero temperature and a missing one are completely different claims.
  const body = omResponse({ hourly: { temperature_2m: [null, null], visibility: [null, null] } });
  const col = normaliseLocation(body, { latDeg: 0, lonDeg: 0 }, 1);
  assert.equal(col.surface[0].tempK, null, 'a missing temperature is null, not 0 K or 0 C');
  assert.equal(col.surface[0].visibilityM, null,
    'visibility is not published by every model, and absence is not zero visibility');
});

test('a pressure level with no data is DROPPED, not filled in', () => {
  const nulls = [null, null];
  const body = omResponse({
    hourly: {
      temperature_850hPa: nulls, wind_speed_850hPa: nulls,
      wind_direction_850hPa: nulls, geopotential_height_850hPa: nulls,
    },
  });
  const col = normaliseLocation(body, { latDeg: 0, lonDeg: 0 }, 1);
  assert.equal(col.levels.length, PRESSURE_LEVELS_HPA.length - 1,
    'the empty level is absent, so the interpolator never spans a gap it cannot see');
  assert.ok(!col.levels.some((l) => l.hPa === 850));
});

test('a response with no usable data throws rather than producing an empty column', () => {
  assert.throws(() => normaliseLocation({}, { latDeg: 0, lonDeg: 0 }, 1), /no hourly block/);
  assert.throws(() => normaliseLocation({ hourly: { time: [] } }, { latDeg: 0, lonDeg: 0 }, 1),
    /no hourly block/);

  const noLevels = omResponse();
  for (const p of PRESSURE_LEVELS_HPA) delete noLevels.hourly[`wind_speed_${p}hPa`];
  assert.throws(() => normaliseLocation(noLevels, { latDeg: 0, lonDeg: 0 }, 1),
    /no usable pressure levels/);
});

test('the request asks for SI units explicitly and batches all points into one URL', () => {
  const url = buildRequestUrl([{ latDeg: 37.5, lonDeg: -122.5 }, { latDeg: 38, lonDeg: -122 }]);
  assert.match(url, /wind_speed_unit=ms/, 'ask for m/s rather than converting a guess');
  assert.match(url, /timeformat=unixtime/);
  assert.match(url, /timezone=UTC/, 'UTC, so no local-time ambiguity can enter');
  assert.match(url, /latitude=37\.5000%2C38\.0000/, 'both points in one request');
});

test('an HTTP error surfaces the provider reason instead of a bare status', async () => {
  const fetchImpl = async () => ({
    ok: false, status: 400,
    json: async () => ({ reason: 'Cannot initialize WeatherVariable from invalid String value' }),
  });
  await assert.rejects(
    () => fetchColumns([{ latDeg: 0, lonDeg: 0 }], { fetchImpl }),
    /400.*invalid String value/s,
    'a mistyped variable name should be a five-second fix, not a mystery',
  );
});

test('a provider timeout is reported as a timeout', async () => {
  const fetchImpl = (url, { signal }) => new Promise((_, reject) => {
    signal.addEventListener('abort', () => {
      const e = new Error('aborted'); e.name = 'AbortError'; reject(e);
    });
  });
  await assert.rejects(
    () => fetchColumns([{ latDeg: 0, lonDeg: 0 }], { fetchImpl, timeoutMs: 20 }),
    /timeout after 20 ms/,
  );
});

test('a response with the wrong number of blocks is rejected, not silently misaligned', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => [omResponse()] });
  await assert.rejects(
    () => fetchColumns([{ latDeg: 0, lonDeg: 0 }, { latDeg: 1, lonDeg: 1 }], { fetchImpl }),
    /returned 1 blocks for 2 points/,
    'misaligned blocks would attach one place’s weather to another’s coordinates',
  );
});

// ── METAR ──────────────────────────────────────────────────────────────────

test('METAR visibility parses the real-world string forms', () => {
  assert.equal(parseVisibilitySm(10), 10);
  assert.equal(parseVisibilitySm('10+'), 10, '"10+" means ten or more');
  assert.equal(parseVisibilitySm('1/2'), 0.5);
  assert.equal(parseVisibilitySm('1 1/2'), 1.5);
  assert.equal(parseVisibilitySm('3'), 3);
  assert.equal(parseVisibilitySm(null), null);
  assert.equal(parseVisibilitySm('rubbish'), null);
});

test('a METAR normalises into SI with cloud bases converted from AGL to MSL', () => {
  const m = normaliseMetar({
    icaoId: 'KHAF', name: 'Half Moon Bay', lat: 37.51, lon: -122.5, elev: 20,
    obsTime: 1767268800, wdir: 270, wspd: 12, wgst: 20, temp: 14, dewp: 9,
    altim: 1013.2, visib: '10+', rawOb: 'KHAF 011200Z 27012G20KT 10SM BKN015 14/09 A2992',
    clouds: [{ cover: 'BKN', base: 1500 }],
  }, 1767268800000 + 600000);

  assert.equal(m.quality, QUALITY.OBSERVED, 'a METAR is an OBSERVATION');
  near(m.windSpeedMs, 12 * 0.514444, 1e-9, 'knots become m/s');
  near(m.tempK, 287.15, 1e-9);
  near(m.altimeterPa, 101320, 1e-6, 'the altimeter setting is QNH in Pa');
  near(m.visibilityM, 10 * 1609.344, 1e-6, 'statute miles become metres');
  assert.equal(m.ageMs, 600000, 'age is measured against the observation time');

  const layer = m.layers[0];
  near(layer.baseAglM, 1500 * 0.3048, 1e-9, 'the base is feet AGL in the source');
  near(layer.baseMslM, 1500 * 0.3048 + 20, 1e-9, 'and is converted to MSL using station elevation');
  assert.equal(m.basesAreMsl, true, 'and that conversion is flagged as having been possible');
  near(m.ceilingAglM, 1500 * 0.3048, 1e-9, 'BKN constitutes a ceiling');

  // The wind vector must point east for a 270 wind.
  near(vectorToWindFrom(m.wind.u, m.wind.v).dirFromDeg, 270, 1e-6);
});

test('a METAR without station elevation does not pretend to know MSL cloud bases', () => {
  const m = normaliseMetar({
    icaoId: 'XXXX', lat: 0, lon: 0, elev: null, obsTime: 1767268800,
    clouds: [{ cover: 'OVC', base: 800 }],
  });
  assert.equal(m.basesAreMsl, false, 'the consumer is told the conversion was not possible');
  assert.equal(m.layers[0].baseMslM, null, 'rather than being handed a base relative to sea level');
  assert.ok(m.layers[0].baseAglM > 0, 'the AGL value is still available');
});

test('FEW and SCT are not ceilings; BKN, OVC and VV are', () => {
  const ceilingOf = (cover) => normaliseMetar({
    icaoId: 'X', obsTime: 1, elev: 0, clouds: [{ cover, base: 1000 }],
  }).ceilingAglM;
  assert.equal(ceilingOf('FEW'), null, 'few cloud is not a ceiling');
  assert.equal(ceilingOf('SCT'), null, 'scattered cloud is not a ceiling');
  assert.ok(ceilingOf('BKN') > 0, 'broken is');
  assert.ok(ceilingOf('OVC') > 0, 'overcast is');
  assert.ok(ceilingOf('VV') > 0, 'and so is an indefinite ceiling');
  near(COVER_FRACTION.SCT, 0.5, 1e-9);
});

test('a variable wind is recorded as variable, not as a bearing of zero', () => {
  const m = normaliseMetar({ icaoId: 'X', obsTime: 1, wdir: 'VRB', wspd: 4 });
  assert.equal(m.windVariable, true);
  assert.equal(m.windDirFromDeg, null, 'VRB has no single direction to report');
  assert.equal(m.wind, null, 'and therefore no vector');
});

test('a junk METAR record is rejected rather than half-parsed', () => {
  assert.equal(normaliseMetar(null), null);
  assert.equal(normaliseMetar({}), null, 'a record with no station id is not a METAR');
});

test('point-in-polygon decides whether an advisory applies here', () => {
  const square = [
    { latDeg: 36, lonDeg: -123 }, { latDeg: 39, lonDeg: -123 },
    { latDeg: 39, lonDeg: -120 }, { latDeg: 36, lonDeg: -120 },
  ];
  assert.equal(pointInPolygon(37.5, -122, square), true);
  assert.equal(pointInPolygon(40, -122, square), false, 'north of the area');
  assert.equal(pointInPolygon(37.5, -119, square), false, 'east of the area');
});

// ── Hazard rules ───────────────────────────────────────────────────────────

test('flight categories follow the published ceiling and visibility thresholds', () => {
  const SM = 1609.344; const ft = 0.3048;
  assert.equal(flightCategory(5000 * ft, 10 * SM), 'VFR');
  assert.equal(flightCategory(2500 * ft, 10 * SM), 'MVFR', 'a 2500 ft ceiling is marginal');
  assert.equal(flightCategory(5000 * ft, 4 * SM), 'MVFR', 'so is 4 SM visibility');
  assert.equal(flightCategory(800 * ft, 10 * SM), 'IFR');
  assert.equal(flightCategory(5000 * ft, 2 * SM), 'IFR');
  assert.equal(flightCategory(400 * ft, 10 * SM), 'LIFR');
  assert.equal(flightCategory(5000 * ft, 0.5 * SM), 'LIFR');
  assert.equal(flightCategory(null, null), null, 'knowing nothing is not the same as VFR');
});

test('icing is reported only in the supercooled-liquid band WITH moisture', () => {
  assert.equal(icingAssessment(268.15, 95)?.id, 'ICING', '-5 C and 95% RH is an icing risk');
  assert.equal(icingAssessment(268.15, 40), null, 'dry air at -5 C is not');
  assert.equal(icingAssessment(283.15, 95), null, '+10 C is not');
  assert.equal(icingAssessment(240, 95), null, 'below -20 C cloud is largely glaciated');
  assert.equal(icingAssessment(null, 95), null, 'missing data invents nothing');
  assert.equal(icingAssessment(268.15, 95).derivation, DERIVATION.MODELLED,
    'and it is labelled a modelled inference, never an observation');
});

test('shear, convection and crosswind rules fire at their documented thresholds', () => {
  assert.equal(shearAssessment(5), null);
  assert.equal(shearAssessment(12).severity, SEVERITY.CAUTION);
  assert.equal(shearAssessment(25).severity, SEVERITY.WARNING);

  assert.equal(convectiveAssessment(500), null, 'CAPE below 1000 J/kg raises nothing');
  assert.equal(convectiveAssessment(1500).severity, SEVERITY.CAUTION);
  assert.equal(convectiveAssessment(3000).severity, SEVERITY.WARNING);
  assert.match(convectiveAssessment(3000).detail, /not confirmed/,
    'CAPE is potential, and the wording must not promise a thunderstorm');

  // 20 kt straight across runway 137.
  const rw = runwayWindAssessment(47, 20 * 0.514444, null, 137);
  // 1e-4, not 1e-6: KT_TO_MS (0.514444) and MS_TO_KT (1.943844492) are both
  // rounded decimals rather than exact reciprocals, so a knots->m/s->knots
  // round trip loses ~2e-5. That is a property of the constants, not an error.
  near(rw.crossAbsMs * 1.943844492, 20, 1e-4);
  near(rw.headwindMs, 0, 1e-6);
  assert.equal(rw.fromLeft, true);
  assert.equal(rw.hazard.severity, SEVERITY.WARNING, 'above the 15 kt demonstrated crosswind');
  assert.equal(rw.hazard.derivation, DERIVATION.DERIVED, 'this is arithmetic, not a forecast');

  const calm = runwayWindAssessment(137, 5 * 0.514444, null, 137);
  assert.equal(calm.hazard, null, 'a pure 5 kt headwind is not a hazard');
  assert.equal(runwayWindAssessment(null, 5, null, 137), null, 'missing wind yields no assessment');
});

test('turbulence severity maps monotonically and stays inside JSBSim’s 0-7 range', () => {
  assert.equal(severityIndexFor({}), 0, 'calm air gets no turbulence at all');
  const a = severityIndexFor({ shearKtPer1000ft: 12 });
  const b = severityIndexFor({ shearKtPer1000ft: 25 });
  const c = severityIndexFor({ shearKtPer1000ft: 35 });
  assert.ok(a < b && b < c, `severity rises with shear (${a} < ${b} < ${c})`);
  assert.ok(severityIndexFor({ shearKtPer1000ft: 999, capeJkg: 9999, gustSpreadMs: 99 }) <= 7,
    'and never exceeds the milspec index range');
});

test('worstQuality reports the weakest link in a blend', () => {
  assert.equal(worstQuality(QUALITY.OBSERVED, QUALITY.INTERPOLATED), QUALITY.INTERPOLATED);
  assert.equal(worstQuality(QUALITY.FORECAST, QUALITY.FALLBACK), QUALITY.FALLBACK);
  assert.equal(worstQuality(QUALITY.OBSERVED, null), QUALITY.OBSERVED, 'nulls are ignored');
});

// ── Advisory hysteresis ────────────────────────────────────────────────────

function snapshotWithCrosswind(crossMs) {
  return {
    fallback: false, stale: false, quality: QUALITY.OBSERVED, flightCategory: 'VFR',
    dataAgeMs: 0, hazards: [],
    runway: {
      crossAbsMs: crossMs, gustCrossAbsMs: crossMs, headwindMs: 2,
      fromLeft: true, crosswindMs: -crossMs, angleOffDeg: -90,
    },
    conditions: { surfaceWindSpeedMs: crossMs, surfaceGustMs: null, shearKtPer1000ft: 0 },
  };
}

test('an advisory latches on at its entry threshold and off only at its exit threshold', () => {
  let now = 0;
  const advisor = createWeatherAdvisor({ now: () => now });
  const crossAt = (kt) => advisor.evaluate(snapshotWithCrosswind(kt / 1.943844492), { onGround: true })
    .advisories.filter((a) => /crosswind/i.test(a.label));

  assert.equal(crossAt(5).length, 0, '5 kt: nothing');
  assert.equal(crossAt(16).length, 1, '16 kt: above the 15 kt entry, so it fires');

  now += 200000;
  assert.equal(crossAt(13).length, 1,
    '13 kt: below the 15 kt entry but above the 12 kt exit, so it stays latched');

  now += 200000;
  assert.equal(crossAt(5).length, 0, '5 kt: below the exit threshold, so it clears');
});

test('only ONE advisory per family is ever shown', () => {
  let now = 0;
  const advisor = createWeatherAdvisor({ now: () => now });
  // Sweep up through every crosswind band in one session.
  for (const kt of [9, 16, 25]) {
    now += 200000;
    const res = advisor.evaluate(snapshotWithCrosswind(kt / 1.943844492), { onGround: true });
    const crosswinds = res.advisories.filter((a) => /crosswind/i.test(a.label));
    assert.equal(crosswinds.length, 1,
      `at ${kt} kt exactly one crosswind advisory is shown, not a stack (got ${crosswinds.map((c) => c.label).join(' | ')})`);
  }
});

test('an unchanged advisory is not re-alerted, but stays visible', () => {
  let now = 0;
  const advisor = createWeatherAdvisor({ now: () => now });
  const first = advisor.evaluate(snapshotWithCrosswind(10), { onGround: true });
  const xw1 = first.advisories.find((a) => /crosswind/i.test(a.label));
  assert.equal(xw1.isNew, true, 'the first time, it is a new alert');

  now += 5000;
  const second = advisor.evaluate(snapshotWithCrosswind(10), { onGround: true });
  const xw2 = second.advisories.find((a) => /crosswind/i.test(a.label));
  assert.ok(xw2, 'it is still shown, because it is still true');
  assert.equal(xw2.isNew, false, 'but it is not a new alert, so nothing re-chimes');
});

test('with no weather data the advisor says so instead of implying clear skies', () => {
  const advisor = createWeatherAdvisor({ now: () => 0 });

  const none = advisor.evaluate(null);
  assert.equal(none.advisories.length, 0);
  assert.equal(none.status.ok, false);
  assert.match(none.status.label, /unavailable/i);

  const fb = advisor.evaluate({ fallback: true, conditions: {} });
  assert.equal(fb.status.ok, false);
  assert.match(fb.status.detail, /NOT the same as no hazards/,
    'the difference between "no warnings" and "no data" must be explicit');
});

// ── Visual mapping ─────────────────────────────────────────────────────────

test('fog distance follows reported visibility, with a documented floor', () => {
  const clear = fogForVisibility(null);
  assert.equal(clear.far, CLEAR_DAY.fogFar, 'unknown visibility keeps the clear-day default');

  const murk = fogForVisibility(3000);
  assert.equal(murk.far, 3000, 'fog becomes opaque exactly at the reported visibility');
  assert.ok(murk.near < murk.far, 'and builds gradually rather than switching on at a wall');

  const zero = fogForVisibility(50);
  assert.equal(zero.far, MIN_RENDER_VISIBILITY_M, 'rendering is clamped at the documented floor');
  assert.equal(zero.clamped, true, 'and the clamp is reported, so the panel can show the real value');
});

test('an overcast obscures the sky from below but not from above', () => {
  const below = overcastFactor({ cloudCover: 1, cloudBaseMslM: 1000, cloudTopMslM: 1900, altMslM: 300 });
  const inside = overcastFactor({ cloudCover: 1, cloudBaseMslM: 1000, cloudTopMslM: 1900, altMslM: 1400 });
  const above = overcastFactor({ cloudCover: 1, cloudBaseMslM: 1000, cloudTopMslM: 1900, altMslM: 3000 });

  assert.ok(below >= 1, 'beneath a solid deck the sky is fully obscured');
  assert.ok(inside >= below, 'inside it, more so');
  assert.ok(above < 0.3, 'on top, the sky above is clear again');
  assert.equal(overcastFactor({ cloudCover: 0 }), 0, 'no cloud, no obscuration');
});

test('visual targets fall back to the simulator’s original clear-day look', () => {
  // This is what guarantees a network failure restores the old appearance
  // rather than producing a broken one.
  assert.deepEqual(visualTargets(null), { ...CLEAR_DAY, source: 'fallback' });
  assert.deepEqual(visualTargets({ fallback: true }), { ...CLEAR_DAY, source: 'fallback' });
});

test('rayleigh stays inside the band proven not to render a white sky', () => {
  for (const cover of [0, 0.3, 0.6, 1]) {
    for (const precip of [0, 5]) {
      const t = visualTargets({
        fallback: false, quality: QUALITY.FORECAST,
        position: { altMslM: 100 },
        conditions: {
          cloud: { total: cover, low: cover, baseMslM: 500, ceilingMslM: 500 },
          visibilityM: 10000, rh: 90, precipMm: precip, surfaceTempK: 290,
        },
      });
      assert.ok(t.rayleigh >= 0.16 && t.rayleigh <= 0.30,
        `rayleigh ${t.rayleigh} stays in the safe band (cover ${cover}, precip ${precip})`);
      assert.ok(t.sunIntensity >= 0 && t.sunIntensity <= CLEAR_DAY.sunIntensity);
    }
  }
});

test('precipitation becomes snow when the surface is at or below freezing', () => {
  const base = (tempK) => visualTargets({
    fallback: false, quality: QUALITY.FORECAST, position: { altMslM: 100 },
    conditions: {
      cloud: { total: 1, low: 1, baseMslM: 400, ceilingMslM: 400 },
      visibilityM: 5000, rh: 95, precipMm: 2, surfaceTempK: tempK,
    },
  });
  assert.ok(base(283).rainRate > 0 && base(283).snowRate === 0, 'at +10 C it rains');
  assert.ok(base(270).snowRate > 0 && base(270).rainRate === 0, 'at -3 C it snows');
});

test('mixHex blends two colours and clamps outside [0,1]', () => {
  assert.equal(mixHex('#000000', '#ffffff', 0), '#000000');
  assert.equal(mixHex('#000000', '#ffffff', 1), '#ffffff');
  assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080');
  assert.equal(mixHex('#000000', '#ffffff', 5), '#ffffff', 'out-of-range t is clamped');
});

test('high cloud cover with unknown ceiling/base still renders cloud decks without fabricating a reported base', () => {
  const t = visualTargets({
    fallback: false,
    quality: QUALITY.FORECAST,
    position: { altMslM: 25, altAglM: 1, trackDeg: 137 },
    conditions: {
      groundElevationM: 20,
      cloud: { total: 0.78, low: 0.78, mid: 0.1, high: 0, baseMslM: null, ceilingMslM: null },
      visibilityM: 12000,
      rh: 80,
      precipMm: 0,
      surfaceTempK: 286,
    },
  });
  assert.ok(t.cloudLayers > 0, `expected cloudLayers > 0 when total cover is 78%, got ${t.cloudLayers}`);
  assert.equal(t.cloudLayers, 3);
  assert.equal(t.cloudBaseMslM, null, 'reported cloudBaseMslM must remain null (no LCL fabrication)');
  assert.ok(Number.isFinite(t.cloudRenderBaseMslM) && t.cloudRenderBaseMslM > 200,
    `expected fallback visual render altitude above ground, got ${t.cloudRenderBaseMslM}`);

  const clear = visualTargets({
    fallback: false,
    quality: QUALITY.FORECAST,
    position: { altMslM: 25, altAglM: 1 },
    conditions: {
      groundElevationM: 20,
      cloud: { total: 0.03, low: 0.03, mid: 0, high: 0, baseMslM: null, ceilingMslM: null },
      visibilityM: 20000,
      rh: 50,
      precipMm: 0,
      surfaceTempK: 288,
    },
  });
  assert.equal(clear.cloudLayers, 0, 'sky stays clear when total cover < 8%');
  assert.equal(clear.cloudRenderBaseMslM, null);
});

test('permissive visual level height draws clouds without lowering SIGNIFICANT_COVER_THRESHOLD', () => {
  const t = visualTargets({
    fallback: false,
    quality: QUALITY.FORECAST,
    position: { altMslM: 50, altAglM: 10 },
    conditions: {
      groundElevationM: 40,
      cloud: { total: 0.65, low: 0.65, mid: 0, high: 0, baseMslM: null, visualBaseMslM: 1450, ceilingMslM: null },
      visibilityM: 15000,
      rh: 75,
      precipMm: 0,
      surfaceTempK: 287,
    },
  });
  assert.equal(t.cloudBaseMslM, null);
  assert.equal(t.cloudRenderBaseMslM, 1450);
  assert.equal(t.cloudLayers, 2);
});

// ── METAR resilience: ids= vs bbox, timeouts, /wx proxy & extension errors ──

test('AWC_BASE uses /wx and fetchMetarById issues light ids=<ICAO> query with shorter timeout than bbox', async () => {
  assert.equal(AWC_BASE, '/wx');
  assert.ok(METAR_ID_TIMEOUT_MS < METAR_BBOX_TIMEOUT_MS,
    `ids timeout (${METAR_ID_TIMEOUT_MS}ms) should be shorter than bbox timeout (${METAR_BBOX_TIMEOUT_MS}ms)`);

  const seenUrls = [];
  const sample = [{ icaoId: 'EGHI', lat: 50.9503, lon: -1.3568, elev: 13, obsTime: 1767268800, wspd: 8, wdir: 210 }];
  const fetchImpl = async (url) => {
    seenUrls.push(url);
    return { ok: true, status: 200, text: async () => JSON.stringify(sample) };
  };

  const byId = await fetchMetarById('EGHI', { latDeg: 50.95, lonDeg: -1.36, fetchImpl, nowMs: 1767268800000 });
  assert.equal(seenUrls[0], '/wx/metar?ids=EGHI&format=json');
  assert.equal(byId.length, 1);
  assert.equal(byId[0].icao, 'EGHI');

  await fetchMetarsNear(50.95, -1.36, { fetchImpl, nowMs: 1767268800000 });
  assert.match(seenUrls[1], /^\/wx\/metar\?bbox=.*&format=json&hours=2$/);
});

test('engine queries ids=<ICAO> near active airport, switches to bbox >25 km or when ids= lacks a fresh station', async () => {
  const nowMs = 1767268800000;
  const freshObsSec = Math.floor((nowMs - 600000) / 1000);
  const staleObsSec = Math.floor((nowMs - METAR_MAX_AGE_MS - 3600000) / 1000);
  const idCalls = [];
  const bboxCalls = [];

  const grid = {
    lastError: null,
    async ensure() {},
    resolve() {
      return {
        corners: [{
          weight: 1,
          ageMs: 0,
          column: {
            timesMs: [nowMs - 1800000, nowMs + 1800000],
            quality: QUALITY.FORECAST,
            surface: Array(2).fill({
              tempK: 288, dewPointK: 280, pressureMslPa: 101325, rh: 70,
              wind: { u: 2, v: 1 }, gustMs: 4, cloud: { total: 0.2, low: 0.2, mid: 0, high: 0 },
              visibilityM: 16000, precipMm: 0, capeJkg: 0,
            }),
            levels: [{ hPa: 1000, series: Array(2).fill({ altM: 100, tempK: 288, wind: { u: 2, v: 1 }, rh: 70, cloudCover: 0.2 }) }],
          },
        }],
      };
    },
  };

  const khaf = { icao: 'KHAF', latDeg: 37.5134, lonDeg: -122.501 };
  const engine = new WeatherEngine({
    now: () => nowMs,
    grid,
    activeAirport: khaf,
    fetchMetarByIdImpl: async (icao) => {
      idCalls.push(icao);
      if (icao === 'KHAF') {
        return [normaliseMetar({ icaoId: 'KHAF', lat: 37.5134, lon: -122.501, elev: 20, obsTime: freshObsSec, altim: 1018 }, nowMs)];
      }
      // KPAO overnight case: station report is too old -> must fall back cleanly to bbox
      return [normaliseMetar({ icaoId: 'KPAO', lat: 37.4611, lon: -122.115, elev: 2, obsTime: staleObsSec, altim: 1017 }, nowMs)];
    },
    fetchMetarsImpl: async (lat, lon) => {
      bboxCalls.push([lat, lon]);
      return [normaliseMetar({ icaoId: 'KSQL', lat: 37.5131, lon: -122.2508, elev: 2, obsTime: freshObsSec, altim: 1019 }, nowMs)];
    },
    fetchAdvisoriesImpl: async () => [],
  });

  // 1. At departure airport -> uses lightweight ids=KHAF, zero bbox calls
  const nearSnap = await engine.tick({ latDeg: 37.5134, lonDeg: -122.501, altMslM: 22, altAglM: 2, simTimeSec: 0 });
  assert.equal(nearSnap.metar?.icao, 'KHAF');
  assert.equal(engine.lastMetarQueryMode, 'ids');
  assert.deepEqual(idCalls, ['KHAF']);
  assert.equal(bboxCalls.length, 0);

  // 2. Beyond DEPARTURE_METAR_RADIUS_M (25 km) -> switches over to bbox query
  assert.equal(DEPARTURE_METAR_RADIUS_M, 25000);
  const farSnap = await engine.tick({ latDeg: 37.78, lonDeg: -122.40, altMslM: 500, altAglM: 500, simTimeSec: 1 });
  assert.equal(engine.lastMetarQueryMode, 'bbox');
  assert.equal(bboxCalls.length, 1);
  assert.equal(farSnap.metar?.icao, 'KSQL');

  // 3. Departure station returns only a stale report -> falls back to nearby fresh station via bbox
  engine.setActiveAirport({ icao: 'KPAO', latDeg: 37.4611, lonDeg: -122.115 });
  const staleFallbackSnap = await engine.tick({ latDeg: 37.4611, lonDeg: -122.115, altMslM: 4, altAglM: 2, simTimeSec: 2 });
  assert.equal(idCalls.at(-1), 'KPAO');
  assert.equal(engine.lastMetarQueryMode, 'bbox');
  assert.equal(staleFallbackSnap.metar?.icao, 'KSQL');
});

test('cold-start transient timeout retries once without poisoning backoff, while persistent failure still surfaces UNREACHABLE', async () => {
  let nowMs = 1767268800000;
  const obsSec = Math.floor((nowMs - 300000) / 1000);
  let attempts = 0;

  const grid = {
    lastError: null,
    async ensure() {},
    resolve() {
      return {
        corners: [{
          weight: 1, ageMs: 0,
          column: {
            timesMs: [nowMs - 1800000, nowMs + 1800000], quality: QUALITY.FORECAST,
            surface: Array(2).fill({
              tempK: 288, dewPointK: 280, pressureMslPa: 101325, rh: 70,
              wind: { u: 2, v: 1 }, gustMs: 4, cloud: { total: 0.2, low: 0.2, mid: 0, high: 0 },
              visibilityM: 16000, precipMm: 0, capeJkg: 0,
            }),
            levels: [{ hPa: 1000, series: Array(2).fill({ altM: 100, tempK: 288, wind: { u: 2, v: 1 }, rh: 70, cloudCover: 0.2 }) }],
          },
        }],
      };
    },
  };

  // Single cold timeout recovers cleanly on warm retry -> APPLIED, 0 cache failures
  const recovering = new WeatherEngine({
    now: () => nowMs,
    grid,
    activeAirport: { icao: 'KHAF', latDeg: 37.5134, lonDeg: -122.501 },
    fetchMetarByIdImpl: async () => {
      attempts++;
      if (attempts === 1) throw new Error('AWC request failed: timeout after 12000 ms');
      return [normaliseMetar({ icaoId: 'KHAF', lat: 37.5134, lon: -122.501, elev: 20, obsTime: obsSec, altim: 1018 }, nowMs)];
    },
    fetchMetarsImpl: async () => [],
    fetchAdvisoriesImpl: async () => [],
  });
  const okSnap = await recovering.tick({ latDeg: 37.5134, lonDeg: -122.501, altMslM: 22, altAglM: 2, simTimeSec: 0 });
  assert.equal(attempts, 2);
  assert.equal(okSnap.observation.applied, true);
  assert.equal(recovering.cache.stats.failures, 0);

  // Genuine block (HTTP 403) must fail immediately with 0 retry loops and show UNREACHABLE
  let blockedCalls = 0;
  const blocked = new WeatherEngine({
    now: () => nowMs,
    grid,
    activeAirport: { icao: 'KHAF', latDeg: 37.5134, lonDeg: -122.501 },
    fetchMetarByIdImpl: async () => {
      blockedCalls++;
      throw new Error('AWC HTTP 403 (blocked-before-upstream) for /metar?ids=KHAF&format=json');
    },
    fetchMetarsImpl: async () => { throw new Error('bbox should not run on error'); },
    fetchAdvisoriesImpl: async () => [],
  });
  const failSnap = await blocked.tick({ latDeg: 37.5134, lonDeg: -122.501, altMslM: 22, altAglM: 2, simTimeSec: 0 });
  assert.equal(blockedCalls, 1, 'HTTP 403 fails immediately without double-requesting');
  assert.equal(failSnap.observation.applied, false);
  assert.equal(failSnap.observation.code, 'UNREACHABLE');
  assert.match(failSnap.observation.detail, /browser extension/i);
});

test('UNREACHABLE diagnostics distinguish extension interception from NOAA 403 firewall, 429 rate limit, and missing /wx proxy', async () => {
  assert.match(
    formatMetarUnreachableDetail('AWC HTTP 403 (blocked-before-upstream) for /metar?ids=KHAF&format=json'),
    /browser extension \(ad-blocker, privacy or security tool\).*flying on model data/i,
  );
  assert.match(
    formatMetarUnreachableDetail('AWC request failed: Failed to fetch'),
    /browser extension \(ad-blocker, privacy or security tool\)/i,
  );
  assert.match(
    formatMetarUnreachableDetail('AWC HTTP 403 (upstream) for /metar?ids=KHAF&format=json'),
    /NOAA blocked the request at their firewall.*NOT a rate limit/i,
  );
  assert.match(
    formatMetarUnreachableDetail('AWC HTTP 429 for /metar?ids=KHAF&format=json'),
    /NOAA rate limit \(100 requests\/minute\) exceeded/i,
  );
  assert.match(
    formatMetarUnreachableDetail('AWC returned a non-JSON body'),
    /\/wx returned something that is not JSON/i,
  );

  // Provider distinguishes synthetic browser-blocked 403 (no upstream headers) vs upstream NOAA 403
  await assert.rejects(
    () => fetchMetarById('KHAF', {
      fetchImpl: async () => ({ ok: false, status: 403, headers: new Headers(), text: async () => '' }),
    }),
    /HTTP 403 \(blocked-before-upstream\)/,
  );
  await assert.rejects(
    () => fetchMetarById('KHAF', {
      fetchImpl: async () => ({
        ok: false, status: 403, headers: new Headers({ server: 'Apache' }), text: async () => 'Access Denied',
      }),
    }),
    /HTTP 403 \(upstream\)/,
  );
});
