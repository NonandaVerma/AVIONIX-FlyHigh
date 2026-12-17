/**
 * GlobalWeatherProvider — Open-Meteo.
 *
 * ── WHY THIS SOURCE ──
 * The brief asks for NOAA GFS as the global atmospheric backbone. GFS itself
 * ships as GRIB2 files of 300 MB+ per cycle; decoding GRIB2 in a browser is
 * not viable and NCEI publishes no per-point JSON endpoint. Open-Meteo serves
 * **GFS (and ICON/ECMWF) output** as point JSON, keyless, with CORS enabled —
 * it is GFS reached through a usable transport, not a different model.
 * `models=gfs_seamless` pins it to NOAA GFS specifically; the default
 * `best_match` lets Open-Meteo pick the best-resolution model for the region,
 * which over the US means HRRR.
 *
 * ── LICENCE — RECORDED, NOT ASSUMED ──
 *   - API code: AGPL-3.0.
 *   - Weather data: CC-BY-4.0, derived from national weather services
 *     (NOAA GFS/HRRR, DWD ICON, ECMWF IFS open data), which are themselves
 *     public domain or open.
 *   - **The free endpoint is NON-COMMERCIAL, under 10,000 calls/day.**
 *     This project is non-commercial, so the terms are met. Any commercial
 *     deployment MUST either buy an Open-Meteo plan or self-host the AGPL
 *     API. This restriction is recorded in ARCHITECTURE.md and
 *     KNOWN_ISSUES_AND_TECHNICAL_DEBT.md and must not be quietly dropped.
 *   - Attribution is required and is rendered in the weather panel footer.
 *
 * ── COVERAGE ──
 * Global, land and sea, including polar regions and the open ocean. Pressure
 * levels cover the whole troposphere. `visibility` is NOT global — it is
 * published only by some models — so a null visibility is normal and is
 * handled, never faked.
 *
 * This module does ONE thing: issue a request and normalise the response. It
 * does no caching (WeatherCache), no interpolation (WeatherInterpolator) and
 * no time selection (WeatherTimeManager).
 */
import {
  C_TO_K, HPA_TO_PA, QUALITY,
} from '../constants.js';
import { geopotentialToGeometric } from '../atmosphere.js';
import { windFromToVector } from '../windField.js';

export const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';

export const ATTRIBUTION = 'Weather data by Open-Meteo.com (CC BY 4.0) · NOAA GFS / HRRR, DWD ICON, ECMWF IFS';

/**
 * Pressure levels requested, hPa. Chosen to bracket a C172's entire operating
 * band with margin: 1000 hPa is near sea level, 500 hPa is ~18,000 ft, well
 * above the type's 13,500 ft service ceiling. Adding levels costs response
 * size on every fetch, so the list stops where the aeroplane does.
 */
/**
 * Pressure levels requested, surface upward.
 *
 * 975/950/900 were added on `2026-12-15` for VERTICAL RESOLUTION NEAR THE
 * GROUND. With 1000 and 925 alone the first two samples sit ~180 m and ~840 m
 * up, so a stratus deck between them is invisible: measured at EGLL the model
 * reported 76% low cloud while no individual level exceeded 10%, and the
 * engine could not locate a ceiling it knew was there. The extra levels close
 * the gap to roughly 200 m through the band where light-aircraft ceilings
 * actually occur, and they sharpen wind and temperature interpolation on
 * approach as a side effect. They ride along in the same HTTP request.
 */
export const PRESSURE_LEVELS_HPA = [1000, 975, 950, 925, 900, 850, 700, 600, 500];

/**
 * Per-pressure-level variables.
 *
 * `cloud_cover` was added on `2026-12-15`. Without it the engine had no idea
 * WHERE the model put its cloud, only how much there was in the low/mid/high
 * thirds, and cloud base had to be guessed from a surface-parcel LCL rule.
 * That rule is wrong by roughly 3x in a marine layer — precisely the regime
 * Half Moon Bay sits in most mornings — because coastal stratus forms from
 * air aloft rather than from a lifted surface parcel. Asking for cloud cover
 * at each level costs nothing extra: it rides along in the same request.
 */
const LEVEL_VARS = ['temperature', 'relative_humidity', 'cloud_cover', 'wind_speed', 'wind_direction', 'geopotential_height'];

const SURFACE_VARS = [
  'temperature_2m',
  'relative_humidity_2m',
  'dew_point_2m',
  'surface_pressure',
  'pressure_msl',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'cloud_cover',
  'cloud_cover_low',
  'cloud_cover_mid',
  'cloud_cover_high',
  'visibility',
  'precipitation',
  'weather_code',
  'cape',
  'freezing_level_height',
];

function buildHourlyList() {
  const vars = [...SURFACE_VARS];
  for (const p of PRESSURE_LEVELS_HPA) {
    for (const v of LEVEL_VARS) vars.push(`${v}_${p}hPa`);
  }
  return vars;
}

/**
 * @param {Array<{latDeg:number, lonDeg:number}>} points
 * @param {object} [opts]
 * @param {string} [opts.model] Open-Meteo model id, e.g. 'gfs_seamless'
 */
export function buildRequestUrl(points, { model = null, pastHours = 6, forecastHours = 48 } = {}) {
  const params = new URLSearchParams();
  params.set('latitude', points.map((p) => p.latDeg.toFixed(4)).join(','));
  params.set('longitude', points.map((p) => p.lonDeg.toFixed(4)).join(','));
  params.set('hourly', buildHourlyList().join(','));
  params.set('wind_speed_unit', 'ms');   // ask for SI; never convert a guess
  params.set('temperature_unit', 'celsius');
  params.set('timeformat', 'unixtime');
  params.set('timezone', 'UTC');
  params.set('past_hours', String(pastHours));
  params.set('forecast_hours', String(forecastHours));
  params.set('cell_selection', 'nearest');
  if (model) params.set('models', model);
  return `${OPEN_METEO_URL}?${params.toString()}`;
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Normalise one location block of an Open-Meteo response into the engine's
 * internal column format.
 *
 * ── UNITS AFTER NORMALISATION (all SI, no exceptions) ──
 *   timesMs            epoch milliseconds, UTC
 *   tempK              kelvin
 *   pressurePa         pascals
 *   wind u/v           m/s, "toward", u east / v north
 *   altM               geometric metres MSL (converted from geopotential)
 *   rh                 percent 0-100
 *   visibilityM        metres, or null when the model does not publish it
 *   cloud cover        fraction 0-1 (Open-Meteo sends percent)
 *   precipMm           mm in the hour
 */
export function normaliseLocation(block, requested, fetchedAtMs) {
  const h = block?.hourly;
  if (!h || !Array.isArray(h.time) || h.time.length === 0) {
    throw new Error('Open-Meteo response contained no hourly block');
  }

  const timesMs = h.time.map((t) => t * 1000);
  const n = timesMs.length;
  const col = (name) => (Array.isArray(h[name]) ? h[name] : new Array(n).fill(null));

  const t2m = col('temperature_2m');
  const rh2m = col('relative_humidity_2m');
  const dew = col('dew_point_2m');
  const psfc = col('surface_pressure');
  const pmsl = col('pressure_msl');
  const ws10 = col('wind_speed_10m');
  const wd10 = col('wind_direction_10m');
  const gust = col('wind_gusts_10m');
  const cc = col('cloud_cover');
  const ccl = col('cloud_cover_low');
  const ccm = col('cloud_cover_mid');
  const cch = col('cloud_cover_high');
  const vis = col('visibility');
  const precip = col('precipitation');
  const wcode = col('weather_code');
  const cape = col('cape');
  const frz = col('freezing_level_height');

  const surface = [];
  for (let i = 0; i < n; i++) {
    const speed = num(ws10[i]);
    const dir = num(wd10[i]);
    const wind = speed != null && dir != null ? windFromToVector(dir, speed) : null;
    const tK = num(t2m[i]) != null ? C_TO_K(t2m[i]) : null;
    surface.push({
      wind,
      windDirFromDeg: dir,
      windSpeedMs: speed,
      gustMs: num(gust[i]),
      tempK: tK,
      dewPointK: num(dew[i]) != null ? C_TO_K(dew[i]) : null,
      rh: num(rh2m[i]),
      surfacePressurePa: num(psfc[i]) != null ? psfc[i] * HPA_TO_PA : null,
      pressureMslPa: num(pmsl[i]) != null ? pmsl[i] * HPA_TO_PA : null,
      cloud: {
        total: num(cc[i]) != null ? cc[i] / 100 : null,
        low: num(ccl[i]) != null ? ccl[i] / 100 : null,
        mid: num(ccm[i]) != null ? ccm[i] / 100 : null,
        high: num(cch[i]) != null ? cch[i] / 100 : null,
      },
      visibilityM: num(vis[i]),
      precipMm: num(precip[i]),
      weatherCode: num(wcode[i]),
      capeJkg: num(cape[i]),
      freezingLevelM: num(frz[i]),
    });
  }

  // Pressure levels, each a time series. A level whose data is entirely
  // missing is DROPPED rather than filled, so the interpolator never spans a
  // gap it cannot see.
  const levels = [];
  for (const p of PRESSURE_LEVELS_HPA) {
    const temp = col(`temperature_${p}hPa`);
    const rh = col(`relative_humidity_${p}hPa`);
    const spd = col(`wind_speed_${p}hPa`);
    const dir = col(`wind_direction_${p}hPa`);
    const gph = col(`geopotential_height_${p}hPa`);
    const ccp = col(`cloud_cover_${p}hPa`);

    const series = [];
    let any = false;
    for (let i = 0; i < n; i++) {
      const s = num(spd[i]);
      const d = num(dir[i]);
      const gh = num(gph[i]);
      const tC = num(temp[i]);
      if (s == null || d == null || gh == null || tC == null) { series.push(null); continue; }
      any = true;
      const cloudPct = num(ccp[i]);
      series.push({
        altM: geopotentialToGeometric(gh),
        tempK: C_TO_K(tC),
        rh: num(rh[i]),
        /** 0-1 fraction, or null when this model does not publish it. */
        cloudCover: cloudPct == null ? null : cloudPct / 100,
        wind: windFromToVector(d, s),
        windDirFromDeg: d,
        windSpeedMs: s,
      });
    }
    if (any) levels.push({ pressurePa: p * HPA_TO_PA, hPa: p, series });
  }

  if (levels.length === 0) {
    throw new Error('Open-Meteo response contained no usable pressure levels');
  }

  return {
    latDeg: num(block.latitude) ?? requested.latDeg,
    lonDeg: num(block.longitude) ?? requested.lonDeg,
    requestedLatDeg: requested.latDeg,
    requestedLonDeg: requested.lonDeg,
    elevationM: num(block.elevation),
    model: block.model ?? 'best_match',
    quality: QUALITY.FORECAST,
    fetchedAtMs,
    timesMs,
    surface,
    levels,
    attribution: ATTRIBUTION,
  };
}

/**
 * Fetch a batch of points in ONE request. Open-Meteo accepts comma-separated
 * coordinates and returns an array of location blocks — which is why a grid
 * cell's four corners cost one HTTP request, not four.
 *
 * @param {Array<{latDeg:number, lonDeg:number}>} points
 * @returns {Promise<Array<object>>} one normalised column per requested point
 */
export async function fetchColumns(points, {
  fetchImpl = globalThis.fetch,
  timeoutMs = 12000,
  now = () => Date.now(),
  model = null,
  signal = null,
} = {}) {
  if (!points.length) return [];
  const url = buildRequestUrl(points, { model });

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(url, { signal: controller.signal });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new Error(`Open-Meteo request failed: ${err?.name === 'AbortError' ? `timeout after ${timeoutMs} ms` : err?.message ?? err}`);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }

  if (!res.ok) {
    // Open-Meteo returns its error text in a JSON `reason`; surfacing it makes
    // a bad variable name a five-second fix instead of a mystery.
    let reason = '';
    try { reason = (await res.json())?.reason ?? ''; } catch { /* body not JSON */ }
    throw new Error(`Open-Meteo HTTP ${res.status}${reason ? `: ${reason}` : ''}`);
  }

  const body = await res.json();
  // One point -> an object; several -> an array. Normalise the shape first.
  const blocks = Array.isArray(body) ? body : [body];
  if (blocks.length !== points.length) {
    throw new Error(`Open-Meteo returned ${blocks.length} blocks for ${points.length} points`);
  }
  const at = now();
  return blocks.map((b, i) => normaliseLocation(b, points[i], at));
}
