/**
 * Free, zero-API-key live real-world ADS-B traffic client.
 *
 * Modes:
 *   - `'ai'`   (default) — 3 deterministic simulated circuit aircraft driving RWSL & ATC.
 *   - `'live'` — real-world ADS-B aircraft within ~25 nm via free public feeds:
 *                1. `api.adsb.lol` (primary, keyless CORS JSON)
 *                2. `opensky-network.org` (secondary fallback, anonymous quota)
 *   - `'off'`  — skies clear (player-only occupancy).
 *
 * ── Strict Honesty Rule ──
 * Never fabricates live flights when offline, blocked, or empty. Exposes explicit
 * status (`IDLE | LOADING | LIVE | EMPTY | UNAVAILABLE`), provider name, and error.
 */
import { trafficRuntime } from './trafficRuntime.js';

export const TRAFFIC_MODES = Object.freeze({
  AI: 'ai',
  LIVE: 'live',
  OFF: 'off',
});

export const LIVE_STATUS = Object.freeze({
  IDLE: 'IDLE',
  LOADING: 'LOADING',
  LIVE: 'LIVE',
  EMPTY: 'EMPTY',
  UNAVAILABLE: 'UNAVAILABLE',
});

const POLL_INTERVAL_MS = 12000;
const FETCH_TIMEOUT_MS = 7000;
const RADIUS_NM = 25;
const DEG = Math.PI / 180;
const M_PER_DEG_LAT = (6378137 * Math.PI) / 180;
const NM_PER_DEG_LAT = 60.0;
const KT_TO_MS = 0.514444;

const CARDINALS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

function bearingInfo(lat1, lon1, lat2, lon2) {
  const y = Math.sin((lon2 - lon1) * DEG) * Math.cos(lat2 * DEG);
  const x = Math.cos(lat1 * DEG) * Math.sin(lat2 * DEG)
    - Math.sin(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.cos((lon2 - lon1) * DEG);
  const deg = ((Math.atan2(y, x) / DEG) + 360) % 360;
  return { deg: Math.round(deg), cardinal: CARDINALS[Math.round(deg / 45) % 8] };
}

const state = {
  mode: TRAFFIC_MODES.AI,
  labelsEnabled: true,
  watchedId: null,
  airport: null,
  status: LIVE_STATUS.IDLE,
  provider: null,
  error: null,
  aircraft: [],
  lastUpdateMs: 0,
  timerId: null,
  inFlight: false,
  listeners: new Set(),
};

function emit() {
  for (const fn of state.listeners) fn();
}

function classifyPhase(altBaroFt, gsKt, vertRateFpm, onGround) {
  if (onGround || (altBaroFt < 120 && gsKt < 55)) return 'GROUND';
  if (vertRateFpm <= -250 && altBaroFt < 9000) return 'APPROACHING';
  if (vertRateFpm >= 250 && altBaroFt < 9000) return 'DEPARTING';
  return 'OVERFLYING';
}

function isLargeAircraft(typeCode, altFt, gsKt) {
  const t = String(typeCode ?? '').toUpperCase();
  if (/^(A3|B7|B3|E1|E2|CRJ|MD|DC|B73|B74|B75|B76|B77|B78|A20|A21|A31|A32|A33|A34|A35|A38|DH8|AT7|AT4|GLF|CL3|CL6|E55|C56|C68|C75)/.test(t)) {
    return true;
  }
  if (/^(C15|C17|C18|C20|PA2|PA3|PA4|SR2|DA4|DA2|M20|BE3|BE5|C172|C182|P28A)/.test(t)) {
    return false;
  }
  return gsKt > 180 || altFt > 10000;
}

function distNmBetween(lat1, lon1, lat2, lon2) {
  const dLat = (lat2 - lat1) * NM_PER_DEG_LAT;
  const dLon = (lon2 - lon1) * NM_PER_DEG_LAT * Math.cos(((lat1 + lat2) * 0.5) * DEG);
  return Math.hypot(dLat, dLon);
}

/** Normalize an `adsb.lol` `/v2/lat/...` response. */
export function normalizeAdsbLol(json, centerLat, centerLon, fieldElevFt = 0) {
  const rows = Array.isArray(json?.ac) ? json.ac : [];
  const out = [];
  for (const r of rows) {
    const lat = Number(r?.lat);
    const lon = Number(r?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const onGround = r?.alt_baro === 'ground';
    const altMslFt = onGround ? fieldElevFt : (Number(r?.alt_baro ?? r?.alt_geom) || fieldElevFt);
    const gsKt = Number(r?.gs) || 0;
    const trackDeg = Number(r?.track) || 0;
    const vrFpm = Number(r?.baro_rate ?? r?.geom_rate) || 0;
    const callsign = String(r?.flight ?? r?.r ?? r?.hex ?? 'UNKNOWN').trim().toUpperCase();
    const typeCode = String(r?.t ?? '').trim().toUpperCase();
    out.push({
      id: String(r?.hex ?? callsign),
      callsign,
      typeCode,
      latDeg: lat,
      lonDeg: lon,
      altMslFt,
      altAglFt: Math.max(0, altMslFt - fieldElevFt),
      gsKt,
      trackDeg,
      vertRateFpm: vrFpm,
      onGround,
      phase: classifyPhase(Math.max(0, altMslFt - fieldElevFt), gsKt, vrFpm, onGround),
      isLarge: isLargeAircraft(typeCode, altMslFt, gsKt),
      distanceNm: distNmBetween(centerLat, centerLon, lat, lon),
      ...bearingInfo(centerLat, centerLon, lat, lon),
    });
  }
  out.sort((a, b) => a.distanceNm - b.distanceNm);
  return out.slice(0, 40);
}

/** Normalize an OpenSky Network `/api/states/all` response. */
export function normalizeOpenSky(json, centerLat, centerLon, fieldElevFt = 0) {
  const rows = Array.isArray(json?.states) ? json.states : [];
  const out = [];
  for (const s of rows) {
    if (!Array.isArray(s) || s.length < 12) continue;
    const lon = Number(s[5]);
    const lat = Number(s[6]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const onGround = Boolean(s[8]);
    const baroM = Number(s[7] ?? s[13]);
    const altMslFt = onGround || !Number.isFinite(baroM) ? fieldElevFt : baroM * 3.28084;
    const gsKt = Number.isFinite(Number(s[9])) ? Number(s[9]) * 1.94384 : 0;
    const trackDeg = Number(s[10]) || 0;
    const vrFpm = Number.isFinite(Number(s[11])) ? Number(s[11]) * 196.85 : 0;
    const callsign = String(s[1] ?? s[0] ?? 'UNKNOWN').trim().toUpperCase();
    out.push({
      id: String(s[0] ?? callsign),
      callsign,
      typeCode: '',
      latDeg: lat,
      lonDeg: lon,
      altMslFt,
      altAglFt: Math.max(0, altMslFt - fieldElevFt),
      gsKt,
      trackDeg,
      vertRateFpm: vrFpm,
      onGround,
      phase: classifyPhase(Math.max(0, altMslFt - fieldElevFt), gsKt, vrFpm, onGround),
      isLarge: isLargeAircraft('', altMslFt, gsKt),
      distanceNm: distNmBetween(centerLat, centerLon, lat, lon),
      ...bearingInfo(centerLat, centerLon, lat, lon),
    });
  }
  out.sort((a, b) => a.distanceNm - b.distanceNm);
  return out.slice(0, 40);
}

async function fetchWithTimeout(url) {
  const ctrl = new AbortController();
  const id = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const ct = (res.headers.get('content-type') ?? '').toLowerCase();
    if (!ct.includes('json')) throw new Error('Proxy unavailable');
    return await res.json();
  } finally {
    clearTimeout(id);
  }
}

async function pollNow() {
  if (state.mode !== TRAFFIC_MODES.LIVE || !state.airport || state.inFlight) return;
  state.inFlight = true;
  if (state.status === LIVE_STATUS.IDLE) {
    state.status = LIVE_STATUS.LOADING;
    emit();
  }
  const { latDeg, lonDeg, fieldElevationFt = 0 } = state.airport;
  const dLat = RADIUS_NM / NM_PER_DEG_LAT;
  const dLon = RADIUS_NM / (NM_PER_DEG_LAT * Math.max(0.2, Math.cos(latDeg * DEG)));

  try {
    let list = null;
    let provider = null;
    const errs = [];
    // Primary: same-origin Vite proxy `/adsb` -> https://api.adsb.lol/v2
    try {
      const adsb = await fetchWithTimeout(`/adsb/lat/${latDeg.toFixed(4)}/lon/${lonDeg.toFixed(4)}/dist/${RADIUS_NM}`);
      list = normalizeAdsbLol(adsb, latDeg, lonDeg, fieldElevationFt);
      provider = 'adsb.lol';
    } catch (e1) {
      errs.push(`adsb.lol: ${e1?.name === 'AbortError' ? 'timeout' : (e1?.message || 'err')}`);
      // Fallback: same-origin Vite proxy `/osky` -> https://opensky-network.org/api
      try {
        const url = `/osky/states/all?lamin=${(latDeg - dLat).toFixed(3)}&lomin=${(lonDeg - dLon).toFixed(3)}&lamax=${(latDeg + dLat).toFixed(3)}&lomax=${(lonDeg + dLon).toFixed(3)}`;
        const os = await fetchWithTimeout(url);
        list = normalizeOpenSky(os, latDeg, lonDeg, fieldElevationFt);
        provider = 'OpenSky';
      } catch (e2) {
        errs.push(`OpenSky: ${e2?.name === 'AbortError' ? 'timeout' : (e2?.message || 'err')}`);
        throw new Error(errs.join(' · '));
      }
    }

    if (state.mode !== TRAFFIC_MODES.LIVE) return;
    state.aircraft = list ?? [];
    state.provider = provider;
    state.lastUpdateMs = Date.now();
    state.error = null;
    if (state.watchedId && !state.aircraft.some((a) => a.id === state.watchedId)) {
      state.watchedId = null;
    }
    state.status = state.aircraft.length > 0 ? LIVE_STATUS.LIVE : LIVE_STATUS.EMPTY;
  } catch (err) {
    if (state.mode !== TRAFFIC_MODES.LIVE) return;
    state.aircraft = [];
    state.provider = null;
    state.error = err?.name === 'AbortError' ? 'Timed out' : (err?.message || 'Offline / blocked');
    state.status = LIVE_STATUS.UNAVAILABLE;
  } finally {
    state.inFlight = false;
    emit();
  }
}

function stopPolling() {
  if (state.timerId != null) {
    clearInterval(state.timerId);
    state.timerId = null;
  }
}

function startPolling() {
  stopPolling();
  pollNow();
  state.timerId = setInterval(pollNow, POLL_INTERVAL_MS);
}

/** Dead-reckon a live aircraft's position between polls (clamped to 20 s). */
export function estimateLivePosition(ac, nowMs) {
  if (!ac || ac.onGround || ac.gsKt < 15) {
    return { latDeg: ac.latDeg, lonDeg: ac.lonDeg, altAglFt: ac.altAglFt };
  }
  const dtSec = Math.max(0, Math.min(20, (nowMs - state.lastUpdateMs) / 1000));
  const distM = ac.gsKt * KT_TO_MS * dtSec;
  const hdgRad = ac.trackDeg * DEG;
  const northM = distM * Math.cos(hdgRad);
  const eastM = distM * Math.sin(hdgRad);
  const cosLat = Math.max(0.2, Math.cos(ac.latDeg * DEG));
  return {
    latDeg: ac.latDeg + northM / M_PER_DEG_LAT,
    lonDeg: ac.lonDeg + eastM / (M_PER_DEG_LAT * cosLat),
    altAglFt: Math.max(0, ac.altAglFt + (ac.vertRateFpm / 60) * dtSec),
  };
}

export const liveTrafficRuntime = {
  get mode() { return state.mode; },
  get labelsEnabled() { return state.labelsEnabled; },
  get watchedId() { return state.watchedId; },
  get watchedFlight() {
    if (!state.watchedId || state.mode !== TRAFFIC_MODES.LIVE) return null;
    return state.aircraft.find((a) => a.id === state.watchedId) ?? null;
  },
  getWatchedScenePose() {
    const ac = this.watchedFlight;
    if (!ac || !state.airport) return null;
    const est = estimateLivePosition(ac, Date.now());
    const x = (est.lonDeg - state.airport.lonDeg) * M_PER_DEG_LAT * Math.cos(state.airport.latDeg * DEG);
    const z = -(est.latDeg - state.airport.latDeg) * M_PER_DEG_LAT;
    const y = Math.max(2, est.altAglFt * 0.3048);
    return { ac, x, y, z, trackDeg: ac.trackDeg };
  },
  get status() { return state.status; },
  get provider() { return state.provider; },
  get error() { return state.error; },
  get aircraft() { return state.aircraft; },
  get lastUpdateMs() { return state.lastUpdateMs; },

  setWatchedId(id) {
    state.watchedId = id || null;
    emit();
  },

  setLabelsEnabled(on) {
    state.labelsEnabled = Boolean(on);
    emit();
  },

  subscribe(fn) {
    state.listeners.add(fn);
    return () => state.listeners.delete(fn);
  },

  setAirport(airport) {
    if (!airport?.icao) return;
    if (state.airport?.icao === airport.icao) return;
    state.airport = airport;
    state.watchedId = null;
    state.aircraft = [];
    state.error = null;
    if (state.mode === TRAFFIC_MODES.LIVE) {
      state.status = LIVE_STATUS.LOADING;
      emit();
      pollNow();
    }
  },

  setMode(mode) {
    const next = Object.values(TRAFFIC_MODES).includes(mode) ? mode : TRAFFIC_MODES.AI;
    if (state.mode === next) return;
    state.mode = next;

    if (next === TRAFFIC_MODES.AI) {
      stopPolling();
      state.watchedId = null;
      state.status = LIVE_STATUS.IDLE;
      state.aircraft = [];
      state.error = null;
      trafficRuntime.setEnabled(true);
    } else if (next === TRAFFIC_MODES.OFF) {
      stopPolling();
      state.watchedId = null;
      state.status = LIVE_STATUS.IDLE;
      state.aircraft = [];
      state.error = null;
      trafficRuntime.setEnabled(false);
    } else if (next === TRAFFIC_MODES.LIVE) {
      trafficRuntime.setEnabled(false);
      state.status = LIVE_STATUS.LOADING;
      state.error = null;
      startPolling();
    }
    emit();
  },

  refreshNow() {
    if (state.mode === TRAFFIC_MODES.LIVE) pollNow();
  },
};
