/**
 * AviationWeatherProvider — NOAA Aviation Weather Center (METAR / TAF / SIGMET).
 *
 * ── TRANSPORT ──
 * aviationweather.gov sends no `Access-Control-Allow-Origin`, so a browser
 * cannot call it directly. Everything here goes through the **same-origin**
 * path `/wx/...`, which `vite.config.js` proxies to
 * `https://aviationweather.gov/api/data/...`. (Renamed from `/api/awc` so
 * ad-blockers/privacy tools are less likely to trigger `/api/` heuristics.)
 *
 *   KNOWN LIMITATION — the proxy exists in `vite dev` and `vite preview`.
 *   A static production deploy with no server would lose METAR/TAF/SIGMET and
 *   fall back to the global model alone. The engine degrades to FORECAST
 *   quality and says so; it does not break.
 *
 * ── LICENCE ──
 * US Government work, public domain (17 U.S.C. 105). No key, no registration,
 * no commercial restriction. Attribution is courtesy, not obligation, and is
 * shown anyway.
 *
 * ── WHAT A METAR IS, AND IS NOT ──
 * A METAR is a POINT OBSERVATION at one airfield, at one instant, near the
 * SURFACE. It is not a 3D atmosphere and not a forecast. This module therefore
 * returns it tagged as an observation with an explicit station position,
 * distance and age, and the engine uses it to CORRECT the model's surface
 * layer near that station — never to define the atmosphere aloft, and never
 * beyond `METAR_MAX_DISTANCE_M`.
 */
import { distanceMeters } from '../../navigation/geo.js';
import { C_TO_K, QUALITY, SM_TO_M, FT_TO_M } from '../constants.js';
import { windFromToVector } from '../windField.js';

/** Same-origin proxy prefix. See vite.config.js `server.proxy` & `preview.proxy`. */
export const AWC_BASE = '/wx';

export const AWC_ATTRIBUTION = 'METAR / TAF / SIGMET: NOAA Aviation Weather Center (public domain)';

export const METAR_ID_TIMEOUT_MS = 12000;
export const METAR_BBOX_TIMEOUT_MS = 20000;
export const SIGMET_TIMEOUT_MS = 20000;

const KT_TO_MS = 0.514444;

async function awcJson(path, { fetchImpl = globalThis.fetch, timeoutMs = 15000, signal = null } = {}) {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(`${AWC_BASE}${path}`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new Error(`AWC request failed: ${err?.name === 'AbortError' ? `timeout after ${timeoutMs} ms` : err?.message ?? err}`);
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
  if (!res.ok) {
    if (res.status === 403) {
      const hasUpstreamHeader = Boolean(
        res.headers?.get?.('server')
        || res.headers?.get?.('via')
        || res.headers?.get?.('x-cache')
        || res.headers?.get?.('cf-ray')
        || /json/i.test(res.headers?.get?.('content-type') ?? ''),
      );
      const errBody = await res.text?.().catch(() => '') ?? '';
      const hasUpstreamBody = /aviationweather|cloudfront|akamai|access denied|waf/i.test(errBody);
      const origin = hasUpstreamHeader || hasUpstreamBody ? 'upstream' : 'blocked-before-upstream';
      throw new Error(`AWC HTTP 403 (${origin}) for ${path}`);
    }
    throw new Error(`AWC HTTP ${res.status} for ${path}`);
  }
  const text = await res.text();
  if (!text.trim()) return [];
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    // The AWC occasionally answers with an HTML error page and a 200. Treating
    // that as "no data" rather than crashing is the difference between a
    // degraded panel and a dead simulator.
    throw new Error('AWC returned a non-JSON body');
  }
  return Array.isArray(body) ? body : [body];
}

const num = (v) => {
  if (v == null) return null;
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * AWC reports visibility as a number, or as strings like "10+" (ten or more
 * statute miles) and "1/2". Both appear in real responses.
 */
export function parseVisibilitySm(v) {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = String(v).trim();
  if (/^\d+(\.\d+)?\+$/.test(s)) return parseFloat(s);
  const frac = s.match(/^(\d+)?\s*(\d+)\/(\d+)$/);
  if (frac) {
    const whole = frac[1] ? parseInt(frac[1], 10) : 0;
    return whole + parseInt(frac[2], 10) / parseInt(frac[3], 10);
  }
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

/** METAR cloud cover token -> fraction of sky covered (the standard oktas). */
export const COVER_FRACTION = {
  SKC: 0, CLR: 0, CAVOK: 0, NCD: 0, NSC: 0,
  FEW: 2 / 8, SCT: 4 / 8, BKN: 6 / 8, OVC: 1, OVX: 1, VV: 1,
};

/** Cloud layers at or above 5/8 cover constitute a CEILING. */
const CEILING_COVERS = new Set(['BKN', 'OVC', 'OVX', 'VV']);

/**
 * Normalise one AWC METAR JSON record.
 *
 * ── ALTITUDE CONVENTION ──
 * AWC cloud bases are **feet AGL above the station**. They are converted to
 * MSL here using the station elevation, and `basesAreMsl` records whether that
 * conversion was actually possible. A consumer must never assume.
 */
export function normaliseMetar(raw, nowMs = Date.now()) {
  if (!raw || !raw.icaoId) return null;

  const elevM = num(raw.elev); // AWC publishes station elevation in metres
  const dirRaw = raw.wdir;
  const variable = dirRaw === 'VRB';
  const dirFromDeg = dirRaw === 'VRB' ? null : num(dirRaw);
  const speedKt = num(raw.wspd);
  const gustKt = num(raw.wgst);
  const tempC = num(raw.temp);
  const dewC = num(raw.dewp);
  const altimHpa = num(raw.altim); // AWC `altim` is hPa in the JSON feed
  const visSm = parseVisibilitySm(raw.visib);

  const layers = (raw.clouds ?? [])
    .map((c) => {
      const cover = String(c.cover ?? '').toUpperCase();
      const baseFt = num(c.base);
      return {
        cover,
        fraction: COVER_FRACTION[cover] ?? null,
        baseAglM: baseFt != null ? baseFt * FT_TO_M : null,
        baseMslM: baseFt != null && elevM != null ? baseFt * FT_TO_M + elevM : null,
        isCeiling: CEILING_COVERS.has(cover),
      };
    })
    .filter((l) => l.fraction != null)
    .sort((a, b) => (a.baseAglM ?? Infinity) - (b.baseAglM ?? Infinity));

  const ceiling = layers.find((l) => l.isCeiling && l.baseAglM != null) ?? null;
  const obsMs = raw.obsTime != null ? num(raw.obsTime) * 1000 : null;

  return {
    kind: 'METAR',
    quality: QUALITY.OBSERVED,
    icao: raw.icaoId,
    name: raw.name ?? raw.icaoId,
    latDeg: num(raw.lat),
    lonDeg: num(raw.lon),
    elevationM: elevM,
    observedAtMs: obsMs,
    ageMs: obsMs != null ? nowMs - obsMs : null,
    raw: raw.rawOb ?? null,

    windDirFromDeg: dirFromDeg,
    windVariable: variable,
    windSpeedMs: speedKt != null ? speedKt * KT_TO_MS : null,
    gustMs: gustKt != null ? gustKt * KT_TO_MS : null,
    wind: dirFromDeg != null && speedKt != null
      ? windFromToVector(dirFromDeg, speedKt * KT_TO_MS)
      : null,

    tempK: tempC != null ? C_TO_K(tempC) : null,
    dewPointK: dewC != null ? C_TO_K(dewC) : null,
    /** Altimeter setting = QNH. NOT the ambient pressure at the station. */
    altimeterPa: altimHpa != null ? altimHpa * 100 : null,
    visibilityM: visSm != null ? visSm * SM_TO_M : null,
    visibilityPlus: typeof raw.visib === 'string' && raw.visib.includes('+'),

    layers,
    ceilingAglM: ceiling?.baseAglM ?? null,
    ceilingMslM: ceiling?.baseMslM ?? null,
    basesAreMsl: elevM != null,
    /** Highest reported sky cover, as a 0-1 fraction. */
    skyCover: layers.length ? Math.max(...layers.map((l) => l.fraction)) : 0,
    weatherString: raw.wxString ?? null,
    attribution: AWC_ATTRIBUTION,
  };
}

/**
 * All METARs inside a bounding box around a position, nearest first.
 *
 * A bbox query rather than a station-id query because the aircraft is at an
 * arbitrary point, not at an airport — "which stations are near me" is the
 * actual question, and asking the server is cheaper and more correct than
 * shipping a station database to the browser.
 *
 * ── WHY THE BOX IS 0.6 deg AND NOT 1.0 ──
 * The engine only ever USES a station within METAR_MAX_DISTANCE_M (50 km,
 * ~0.45 deg of latitude). A 1.0 deg box therefore asked for roughly four
 * times the area we can act on: measured at KHAF it returned 113 stations and
 * ~36-49 kB per request, every one of them beyond 50 km discarded on arrival.
 *
 * NOAA's API guidance is explicit — "please keep requests limited in scope
 * and frequency" — and they document HTTP 403 as a firewall block from
 * automated filtering. Asking for four times what we can use is exactly the
 * kind of request that invites it. 0.6 deg still covers the full 50 km
 * radius with margin at any latitude the box-widening below supports.
 */
function normaliseMetarRows(rows, { latDeg = null, lonDeg = null, nowMs = Date.now() } = {}) {
  const out = [];
  const seen = new Set();
  const hasRef = Number.isFinite(latDeg) && Number.isFinite(lonDeg);
  for (const r of rows) {
    const m = normaliseMetar(r, nowMs);
    if (!m || m.latDeg == null || m.lonDeg == null) continue;
    // The feed can carry several observations per station; keep the newest.
    const prev = seen.has(m.icao) ? out.find((x) => x.icao === m.icao) : null;
    if (prev) {
      if ((m.observedAtMs ?? 0) > (prev.observedAtMs ?? 0)) Object.assign(prev, m);
      continue;
    }
    seen.add(m.icao);
    if (hasRef) m.distanceM = distanceMeters({ latDeg, lonDeg }, m);
    out.push(m);
  }
  if (hasRef) out.sort((a, b) => a.distanceM - b.distanceM);
  return out;
}

/**
 * Fetch the current METAR for a known station ICAO (~350–440 bytes instead of ~14 KB bbox).
 * Used while operating near the active airport before falling back to bbox.
 */
export async function fetchMetarById(icao, {
  latDeg = null, lonDeg = null, fetchImpl, timeoutMs = METAR_ID_TIMEOUT_MS, nowMs = Date.now(), signal = null,
} = {}) {
  const clean = String(icao ?? '').trim().toUpperCase();
  if (!clean) return [];
  const rows = await awcJson(
    `/metar?ids=${encodeURIComponent(clean)}&format=json`,
    { fetchImpl, timeoutMs, signal },
  );
  return normaliseMetarRows(rows, { latDeg, lonDeg, nowMs });
}

export async function fetchMetarsNear(latDeg, lonDeg, {
  radiusDeg = 0.6, fetchImpl, timeoutMs = METAR_BBOX_TIMEOUT_MS, nowMs = Date.now(), hours = 2, signal = null,
} = {}) {
  const lat0 = Math.max(-90, latDeg - radiusDeg);
  const lat1 = Math.min(90, latDeg + radiusDeg);
  // Longitude span is widened by 1/cos(lat) so the box stays roughly square in
  // ground distance; at 60 deg N a 1 deg longitude box is only half as wide.
  const lonPad = Math.min(20, radiusDeg / Math.max(0.2, Math.cos((latDeg * Math.PI) / 180)));
  const lon0 = lonDeg - lonPad;
  const lon1 = lonDeg + lonPad;

  const bbox = `${lat0.toFixed(3)},${lon0.toFixed(3)},${lat1.toFixed(3)},${lon1.toFixed(3)}`;
  const rows = await awcJson(
    `/metar?bbox=${encodeURIComponent(bbox)}&format=json&hours=${hours}`,
    { fetchImpl, timeoutMs, signal },
  );

  return normaliseMetarRows(rows, { latDeg, lonDeg, nowMs });
}

/** TAFs for specific station ids. Forecast, not observation — tagged as such. */
export async function fetchTafs(icaoIds, { fetchImpl, timeoutMs } = {}) {
  if (!icaoIds?.length) return [];
  const rows = await awcJson(
    `/taf?ids=${encodeURIComponent(icaoIds.join(','))}&format=json`,
    { fetchImpl, timeoutMs },
  );
  return rows.filter(Boolean).map((r) => ({
    kind: 'TAF',
    quality: QUALITY.FORECAST,
    icao: r.icaoId,
    latDeg: num(r.lat),
    lonDeg: num(r.lon),
    issuedAtMs: num(r.issueTime) != null ? num(r.issueTime) * 1000 : null,
    validFromMs: num(r.validTimeFrom) != null ? num(r.validTimeFrom) * 1000 : null,
    validToMs: num(r.validTimeTo) != null ? num(r.validTimeTo) * 1000 : null,
    raw: r.rawTAF ?? null,
    periods: (r.fcsts ?? []).map((f) => ({
      fromMs: num(f.timeFrom) != null ? num(f.timeFrom) * 1000 : null,
      toMs: num(f.timeTo) != null ? num(f.timeTo) * 1000 : null,
      changeIndicator: f.fcstChange ?? null,
      windDirFromDeg: num(f.wdir),
      windSpeedMs: num(f.wspd) != null ? num(f.wspd) * KT_TO_MS : null,
      gustMs: num(f.wgst) != null ? num(f.wgst) * KT_TO_MS : null,
      visibilityM: parseVisibilitySm(f.visib) != null ? parseVisibilitySm(f.visib) * SM_TO_M : null,
      layers: (f.clouds ?? []).map((c) => ({
        cover: String(c.cover ?? '').toUpperCase(),
        fraction: COVER_FRACTION[String(c.cover ?? '').toUpperCase()] ?? null,
        baseAglM: num(c.base) != null ? num(c.base) * FT_TO_M : null,
      })),
      weatherString: f.wxString ?? null,
    })),
    attribution: AWC_ATTRIBUTION,
  }));
}

/**
 * AIRMETs / SIGMETs. These are the ONLY hazard source in this engine that
 * represents a real meteorologist's judgement; everything else the hazard
 * engine produces is model-derived or simulated and is labelled accordingly.
 *
 * Coverage is the United States and adjacent FIRs only. Outside it, an empty
 * list means "no US advisory service here", NOT "no hazards" — a distinction
 * the hazard engine is careful to preserve.
 */
export async function fetchAirSigmets({ fetchImpl, timeoutMs = SIGMET_TIMEOUT_MS, nowMs = Date.now(), signal = null } = {}) {
  const rows = await awcJson('/airsigmet?format=json', { fetchImpl, timeoutMs, signal });
  return rows.filter(Boolean).map((r) => ({
    kind: String(r.airSigmetType ?? 'SIGMET').toUpperCase(),
    quality: QUALITY.OBSERVED,
    id: r.airSigmetId ?? r.alphaChar ?? null,
    hazard: String(r.hazard ?? '').toUpperCase(), // TURB | ICE | IFR | CONVECTIVE | MTN OBSCN
    severity: r.severity ?? null,
    validFromMs: num(r.validTimeFrom) != null ? num(r.validTimeFrom) * 1000 : null,
    validToMs: num(r.validTimeTo) != null ? num(r.validTimeTo) * 1000 : null,
    /** Feet MSL in the source; metres MSL here. */
    baseMslM: num(r.altitudeLow1) != null ? num(r.altitudeLow1) * FT_TO_M : null,
    topMslM: num(r.altitudeHi1) != null ? num(r.altitudeHi1) * FT_TO_M : null,
    /** Polygon vertices, degrees. */
    area: (r.coords ?? []).map((c) => ({ latDeg: num(c.lat), lonDeg: num(c.lon) }))
      .filter((c) => c.latDeg != null && c.lonDeg != null),
    raw: r.rawAirSigmet ?? null,
    fetchedAtMs: nowMs,
    attribution: AWC_ATTRIBUTION,
  })).filter((s) => s.area.length >= 3);
}

/** Ray-casting point-in-polygon. Used to test whether an advisory applies here. */
export function pointInPolygon(latDeg, lonDeg, area) {
  let inside = false;
  for (let i = 0, j = area.length - 1; i < area.length; j = i++) {
    const yi = area[i].latDeg; const xi = area[i].lonDeg;
    const yj = area[j].latDeg; const xj = area[j].lonDeg;
    const intersects = (yi > latDeg) !== (yj > latDeg)
      && lonDeg < ((xj - xi) * (latDeg - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}
