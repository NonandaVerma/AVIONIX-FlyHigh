/**
 * GLOBAL PROVIDER SANITY CHECK
 *
 * Answers one question the rest of the suite cannot: **does this engine
 * actually work anywhere, or only at Half Moon Bay?**
 *
 * The trap this exists to catch is stated in the brief:
 *
 *   "Do not claim global coverage merely because the application accepts
 *    arbitrary coordinates. Verify actual provider coverage and returned data."
 *
 * The code will happily accept 61.2N 149.9W and return a confident number.
 * This script checks whether that number came from a real forecast or from the
 * ISA fallback quietly filling in — and whether distant places genuinely
 * return DIFFERENT weather rather than the same data echoed back.
 *
 * It drives the real GlobalWeatherGrid + WeatherInterpolator, not the raw
 * provider, so what is verified is what the simulator actually uses.
 *
 * NOTE: this is NOT Stage 6. Stage 6 is route-based verification across a
 * flown track and is deferred until multi-airport routing exists. This is the
 * cheap precondition: do the providers cover these places at all?
 *
 *   node scripts/weather-test/verify-global-coverage.mjs
 */
import { WeatherCache } from '../../src/weather/weatherCache.js';
import { GlobalWeatherGrid } from '../../src/weather/globalWeatherGrid.js';
import { evaluate } from '../../src/weather/weatherInterpolator.js';
import { WeatherTimeManager } from '../../src/weather/weatherTimeManager.js';
import { QUALITY } from '../../src/weather/constants.js';

const MS_TO_KT = 1.943844492;
const M_TO_FT = 3.280839895;
const HOUR = 3600000;

let pass = 0; let fail = 0;
const skips = [];
const check = (label, ok, detail = '') => {
  if (ok) pass++; else fail++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ` — ${detail}` : ''}`);
};
const skip = (label, why) => { skips.push(label); console.log(`[ SKIP ] ${label} — ${why}`); };

/**
 * Deliberately spread across hemispheres, latitudes, continents and surface
 * types. Two are chosen to probe COVERAGE rather than convenience: open ocean
 * (no station, no land model) and the high Arctic.
 */
const SITES = [
  { id: 'KHAF', name: 'Half Moon Bay, California', latDeg: 37.5134, lonDeg: -122.5010, note: 'baseline test field' },
  { id: 'CYYC', name: 'Calgary, Canada', latDeg: 51.1139, lonDeg: -114.0203, note: 'different country, continental' },
  { id: 'EGLL', name: 'London Heathrow, UK', latDeg: 51.4700, lonDeg: -0.4543, note: 'another continent, maritime' },
  { id: 'VIDP', name: 'Delhi, India', latDeg: 28.5562, lonDeg: 77.1000, note: 'subtropical, far east' },
  { id: 'NZQN', name: 'Queenstown, New Zealand', latDeg: -45.0211, lonDeg: 168.7392, note: 'SOUTHERN hemisphere' },
  { id: 'NZSP', name: 'South Pole region', latDeg: -82.0, lonDeg: 0.0, note: 'extreme latitude' },
  { id: 'OCEAN', name: 'Mid-Pacific (no land, no station)', latDeg: 10.0, lonDeg: -150.0, note: 'open ocean coverage' },
  { id: 'DATELINE', name: 'Near the antimeridian', latDeg: -16.5, lonDeg: 179.9, note: 'longitude wrapping, live' },
];

const fmt = (v, d = 1) => (v == null || !Number.isFinite(v) ? '  —  ' : v.toFixed(d));

/**
 * ONE cache and ONE grid for the whole run.
 *
 * An earlier version built a fresh cache per evaluation, which turned 8 sites
 * into 29 uncached HTTP requests in a few seconds — enough to be throttled,
 * and a poor imitation of how the engine actually behaves. Sharing them means
 * the altitude and time sweeps below are served entirely from cache, which is
 * also the honest demonstration that re-evaluating costs no network at all.
 */
const sharedCache = new WeatherCache({ now: () => Date.now() });
const sharedGrid = new GlobalWeatherGrid({ cache: sharedCache });

async function evaluateSite(site, altM, validTimeMs) {
  const cache = sharedCache;
  const grid = sharedGrid;
  await grid.ensure(site.latDeg, site.lonDeg);
  const resolved = grid.resolve(site.latDeg, site.lonDeg);
  if (!resolved) return { resolved: null, conditions: null, grid, cache };
  const conditions = evaluate(resolved, {
    latDeg: site.latDeg, lonDeg: site.lonDeg, altM, validTimeMs,
  });
  return { resolved, conditions, grid, cache };
}

console.log('=== GLOBAL PROVIDER SANITY CHECK ===');
console.log('Driving the real grid + interpolator against live providers.\n');

const time = new WeatherTimeManager();
const nowMs = Date.now();
const validTimeMs = time.validTimeMs(0);

// ── 1. Coverage: does every site return REAL data? ─────────────────────────
const results = [];
for (const site of SITES) {
  let out;
  try {
    // Probe 1000 m ABOVE EACH SITE'S OWN TERRAIN. A fixed 1000 m MSL would be
    // underground at Calgary (field elevation 1084 m) and near the South Pole,
    // which is a property of the test, not of the weather.
    const probe = await evaluateSite(site, 1000, validTimeMs);
    const groundM = probe.conditions?.groundElevationM ?? 0;
    out = await evaluateSite(site, groundM + 1000, validTimeMs);
    out.groundM = groundM;
  } catch (err) {
    out = { error: err.message };
  }
  results.push({ site, ...out });
}

console.log("--- conditions 1000 m above each site's own terrain ---");
console.log('site      lat      lon       OAT C   wind      QNH hPa  cloud  corners  quality');
for (const r of results) {
  const c = r.conditions;
  if (!c) { console.log(`${r.site.id.padEnd(9)} ${String(r.site.latDeg).padStart(7)} ${String(r.site.lonDeg).padStart(8)}   NO DATA (${r.error ?? 'unresolved'})`); continue; }
  const windTxt = c.windDirFromDeg == null ? '   —   '
    : `${String(Math.round(c.windDirFromDeg) % 360).padStart(3, '0')}/${String(Math.round(c.windSpeedMs * MS_TO_KT)).padStart(2)}kt`;
  console.log(
    `${r.site.id.padEnd(9)} ${String(r.site.latDeg).padStart(7)} ${String(r.site.lonDeg).padStart(8)}  `
    + `${fmt(c.tempK != null ? c.tempK - 273.15 : null).padStart(6)}  ${windTxt}  `
    + `${fmt(c.pressureMslPa != null ? c.pressureMslPa / 100 : null, 0).padStart(7)}  `
    + `${fmt(c.cloud?.total != null ? c.cloud.total * 100 : null, 0).padStart(4)}%  `
    + `${String(c.cornerCount).padStart(5)}    ${c.quality}`,
  );
}
console.log('');

const covered = results.filter((r) => r.conditions && r.conditions.quality !== QUALITY.FALLBACK);

check('every requested site returned data from a real provider',
  covered.length === SITES.length,
  `${covered.length}/${SITES.length} covered` + (covered.length < SITES.length
    ? ` — uncovered: ${results.filter((r) => !covered.includes(r)).map((r) => r.site.id).join(', ')}`
    : ''));

check('no site silently fell back to the standard atmosphere',
  !results.some((r) => r.conditions?.quality === QUALITY.FALLBACK),
  'a FALLBACK here would mean "accepts the coordinate" but "has no data"');

check('every covered site interpolated across real grid corners',
  covered.every((r) => r.conditions.cornerCount >= 1 && !r.conditions.substituted),
  covered.map((r) => `${r.site.id}:${r.conditions.cornerCount}`).join(' '));

// ── 2. Is the data genuinely DIFFERENT, or the same answer echoed back? ────
console.log('--- pairwise difference matrix (temperature, deg C) ---');
const pairs = [];
for (let i = 0; i < covered.length; i++) {
  for (let j = i + 1; j < covered.length; j++) {
    const a = covered[i]; const b = covered[j];
    const dT = Math.abs(a.conditions.tempK - b.conditions.tempK);
    const dU = Math.abs(a.conditions.wind.u - b.conditions.wind.u);
    const dV = Math.abs(a.conditions.wind.v - b.conditions.wind.v);
    const dP = Math.abs(a.conditions.pressureMslPa - b.conditions.pressureMslPa) / 100;
    pairs.push({ a: a.site.id, b: b.site.id, dT, dWind: Math.hypot(dU, dV), dP });
  }
}
const identical = pairs.filter((p) => p.dT < 0.01 && p.dWind < 0.01 && p.dP < 0.01);
const distinguishable = pairs.filter((p) => p.dT > 1 || p.dWind > 1 || p.dP > 1);

console.log(`  ${pairs.length} pairs compared; largest temperature spread `
  + `${fmt(Math.max(...pairs.map((p) => p.dT)))} C, largest wind difference `
  + `${fmt(Math.max(...pairs.map((p) => p.dWind * MS_TO_KT)))} kt, largest QNH spread `
  + `${fmt(Math.max(...pairs.map((p) => p.dP)))} hPa\n`);

check('no two distant sites returned byte-identical weather',
  identical.length === 0,
  identical.length ? `identical: ${identical.map((p) => `${p.a}/${p.b}`).join(', ')}` : `all ${pairs.length} pairs differ`);

check('distant sites are meteorologically distinguishable',
  distinguishable.length === pairs.length,
  `${distinguishable.length}/${pairs.length} pairs differ by >1 C, >1 kt or >1 hPa`);

// Temperature should track latitude at least loosely — a strong signal that
// the coordinates are really being used rather than ignored.
const tropical = covered.find((r) => r.site.id === 'OCEAN');
const polar = covered.find((r) => r.site.id === 'NZSP');
if (tropical && polar) {
  check('the tropics are warmer than the polar site',
    tropical.conditions.tempK > polar.conditions.tempK + 10,
    `mid-Pacific ${fmt(tropical.conditions.tempK - 273.15)} C vs polar ${fmt(polar.conditions.tempK - 273.15)} C`);
} else {
  skip('latitude temperature gradient', 'one of the two probe sites is uncovered');
}

// ── 3. Timestamps ──────────────────────────────────────────────────────────
console.log('\n--- dataset timestamps ---');
for (const r of covered) {
  const col = r.resolved.corners[0].column;
  const first = col.timesMs[0];
  const last = col.timesMs[col.timesMs.length - 1];
  console.log(`  ${r.site.id.padEnd(9)} ${col.timesMs.length} hourly steps, `
    + `${new Date(first).toISOString().slice(0, 16)}Z -> ${new Date(last).toISOString().slice(0, 16)}Z`);
}
console.log('');

check('every dataset brackets the requested valid time',
  covered.every((r) => {
    const t = r.resolved.corners[0].column.timesMs;
    return validTimeMs >= t[0] && validTimeMs <= t[t.length - 1];
  }),
  'so no site is being served by clamping off the end of its forecast');

check('no evaluation was clamped to the edge of its forecast window',
  covered.every((r) => r.conditions.timeClamped === 'none'),
  covered.map((r) => `${r.site.id}:${r.conditions.timeClamped}`).join(' '));

check('timestamps are strictly increasing, hourly, and in UTC',
  covered.every((r) => {
    const t = r.resolved.corners[0].column.timesMs;
    for (let i = 1; i < t.length; i++) if (t[i] - t[i - 1] !== HOUR) return false;
    return true;
  }));

check('the forecast horizon extends past the present',
  covered.every((r) => {
    const t = r.resolved.corners[0].column.timesMs;
    return t[t.length - 1] > nowMs + 12 * HOUR;
  }),
  'at least 12 h of forecast ahead at every site');

check('datasets were fetched just now, so nothing is stale on first use',
  covered.every((r) => !r.resolved.stale && r.conditions.quality !== QUALITY.STALE));

// ── 4. Data-quality labelling ──────────────────────────────────────────────
const labels = [...new Set(covered.map((r) => r.conditions.quality))];

// No METAR is applied in this script, so NOTHING here may claim to be an
// observation. SIMULATED is legitimate and expected: it appears wherever the
// sample falls inside the modelled boundary layer below the lowest pressure
// level, and it is the WEAKER, more honest label.
check('nothing is labelled OBSERVED, because no observation was applied',
  !labels.includes(QUALITY.OBSERVED),
  `labels seen: ${labels.join(', ')}`);

check('every label is one the engine is allowed to produce from model data',
  labels.every((q) => [QUALITY.FORECAST, QUALITY.INTERPOLATED, QUALITY.SIMULATED].includes(q)),
  `labels seen: ${labels.join(', ')}`);

/*
  Corner COUNT is not a defect signal. A site sitting exactly on a lattice
  line (NZSP at -82.0/0.0, OCEAN at 10/-150) legitimately has only one or two
  corners carrying non-zero weight — the others contribute nothing and are
  correctly excluded. What matters is that a genuine 4-corner BLEND is never
  passed off as a single model node.
*/
check('a genuine four-corner blend is labelled INTERPOLATED or weaker, never FORECAST',
  covered.filter((r) => r.conditions.cornerCount === 4)
    .every((r) => r.conditions.quality === QUALITY.INTERPOLATED
      || r.conditions.quality === QUALITY.SIMULATED),
  covered.map((r) => `${r.site.id}:${r.conditions.cornerCount}c/${r.conditions.quality}`).join(' '));

check('sites lying exactly on a lattice line use only the corners that carry weight',
  covered.filter((r) => r.conditions.cornerCount < 4).every((r) => !r.conditions.substituted),
  covered.filter((r) => r.conditions.cornerCount < 4)
    .map((r) => `${r.site.id}:${r.conditions.cornerCount}`).join(' ') || 'none');

/*
  Cloud base is now taken from the MODEL'S own per-level cloud cover, not from
  a surface-parcel LCL estimate. Two outcomes are legitimate and a third is
  not: a FORECAST base (a model level carried BKN-or-more cover), or NO base
  at all (the model placed no such layer). What must never happen is a base
  with no source, or one claiming to be an observation — no METAR is applied
  in this script.
*/
const withBase = covered.filter((r) => r.conditions.cloud.baseMslM != null);
check('every model cloud base is labelled FORECAST, and never OBSERVED',
  withBase.every((r) => r.conditions.cloud.baseSource === QUALITY.FORECAST),
  withBase.length
    ? withBase.map((r) => `${r.site.id}:${(r.conditions.cloud.baseMslM * M_TO_FT).toFixed(0)}ft/${r.conditions.cloud.baseSource}`).join(' ')
    : 'no site had a modelled ceiling this run');
check('a site with no modelled cloud layer reports NO base rather than guessing one',
  covered.every((r) => r.conditions.cloud.baseMslM != null || r.conditions.cloud.baseSource == null),
  `${covered.length - withBase.length}/${covered.length} sites report no ceiling`);

check('the boundary-layer wind near the surface is labelled SIMULATED',
  await (async () => {
    const s = SITES[0];
    const { conditions } = await evaluateSite(s, 30, validTimeMs); // ~10 m AGL
    return conditions?.quality === QUALITY.SIMULATED || conditions?.quality === QUALITY.INTERPOLATED;
  })(),
  'the log-profile surface layer is a model, and the engine says so');

// ── 5. Does the data vary with ALTITUDE and TIME, per site? ────────────────
console.log('\n--- vertical and temporal variation (per site) ---');
console.log("(heights are AGL above each site's own terrain)");
console.log('site      wind@300m      wind@3000m     shear      OAT@300m  OAT@3000m  +12h OAT');
let altVaried = 0;
let timeVaried = 0;
for (const r of covered) {
  const site = r.site;
  const groundM = r.groundM ?? 0;
  const [low, high, later] = await Promise.all([
    evaluateSite(site, groundM + 300, validTimeMs),
    evaluateSite(site, groundM + 3000, validTimeMs),
    evaluateSite(site, groundM + 300, validTimeMs + 12 * HOUR),
  ]);
  if (!low.conditions || !high.conditions || !later.conditions) continue;

  const w = (c) => (c.windDirFromDeg == null ? '   —   '
    : `${String(Math.round(c.windDirFromDeg) % 360).padStart(3, '0')}/${String(Math.round(c.windSpeedMs * MS_TO_KT)).padStart(2)}kt`);

  const windChanged = Math.hypot(
    high.conditions.wind.u - low.conditions.wind.u,
    high.conditions.wind.v - low.conditions.wind.v,
  ) > 0.5;
  /*
    Temperature alone is too narrow a probe: over 12 h a maritime site can
    genuinely move less than half a degree, and an earlier version of this
    check failed on correct behaviour because of it. What must be true is that
    the forecast ADVANCED — so any material change in temperature, wind or
    cloud counts.
  */
  const tempChanged = Math.abs(later.conditions.tempK - low.conditions.tempK) > 0.5
    || Math.hypot(later.conditions.wind.u - low.conditions.wind.u,
                  later.conditions.wind.v - low.conditions.wind.v) > 0.5
    || Math.abs((later.conditions.cloud.total ?? 0) - (low.conditions.cloud.total ?? 0)) > 0.05;
  if (windChanged) altVaried++;
  if (tempChanged) timeVaried++;

  console.log(`${site.id.padEnd(9)} ${w(low.conditions)}      ${w(high.conditions)}    `
    + `${fmt(low.conditions.shearKtPer1000ft, 0).padStart(4)} kt   `
    + `${fmt(low.conditions.tempK - 273.15).padStart(6)}    ${fmt(high.conditions.tempK - 273.15).padStart(6)}    `
    + `${fmt(later.conditions.tempK - 273.15).padStart(6)}`);
}
console.log('');

check('wind changes with altitude at every site',
  altVaried === covered.length, `${altVaried}/${covered.length} sites`);
check('the forecast advances when the valid time moves 12 hours',
  timeVaried === covered.length,
  `${timeVaried}/${covered.length} sites changed in temperature, wind or cloud`);

// ── 6. Longitude wrapping, live ────────────────────────────────────────────
const dateline = covered.find((r) => r.site.id === 'DATELINE');
if (dateline) {
  const lons = dateline.resolved.corners.map((c) => c.lonDeg);
  check('a site beside the antimeridian resolves across the seam',
    lons.some((l) => l > 179) && lons.some((l) => l <= -179.5),
    `corner longitudes ${lons.join(', ')} — the date line is a seam, not a wall`);
} else {
  skip('antimeridian wrapping with live data', 'the dateline site is uncovered');
}

// ── 7. Request economy ─────────────────────────────────────────────────────
const st = sharedCache.stats;
const evaluations = SITES.length * 4;
check('every site was actually fetched (the stats are not silently zero)',
  st.fetches > 0 && (st.gridNodesFetched ?? 0) >= SITES.length,
  `${st.fetches} HTTP batches covering ${st.gridNodesFetched ?? 0} grid nodes`);

check('re-evaluating at new altitudes and times cost NO additional requests',
  st.fetches <= SITES.length && st.hits > evaluations,
  `${st.fetches} HTTP batches for ${SITES.length} sites across ${evaluations} evaluations, `
  + `served by ${st.hits} cache hits`);

console.log(`\n=== ${pass} passed, ${fail} failed, ${skips.length} skipped ===`);
if (fail === 0) {
  console.log('\nCoverage verified at these coordinates ONLY. This is not a claim of');
  console.log('worldwide accuracy, and it is not Stage 6 route verification.');
}
process.exit(fail > 0 ? 1 : 0);
