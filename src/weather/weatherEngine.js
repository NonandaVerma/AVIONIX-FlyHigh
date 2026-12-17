/**
 * WeatherEngine — the orchestrator.
 *
 * Owns the clock, the providers, the grid and the cache, and produces on each
 * tick exactly two things:
 *
 *   A. an ENVIRONMENT for JSBSim (wind, temperature bias, sea-level pressure,
 *      humidity, turbulence) — the only channel by which weather affects the
 *      aircraft, and
 *   B. a SNAPSHOT for the UI, visuals and instructor — read-only, never fed
 *      back into the simulation.
 *
 * ── WHAT THIS ENGINE MUST NEVER DO ──
 * It does not touch aircraft position, velocity, attitude, lift or drag. It
 * sets environmental properties and JSBSim decides what the aeroplane does
 * about them. Search this file for "position" and you will find it read, never
 * written.
 *
 * ── RATE DISCIPLINE ──
 * `tick()` runs at ENGINE_TICK_MS (1 Hz). Nothing here is ever called from a
 * render frame. Within a tick, a grid node that is cached and fresh costs no
 * network at all, so the steady-state request rate while cruising inside one
 * cell is ZERO, rising briefly to one batched request when a new cell is
 * approached.
 */
import {
  ENGINE_TICK_MS, ENVIRONMENT_PUSH_MS, METAR_TTL_MS, SIGMET_TTL_MS,
  METAR_MAX_AGE_MS, METAR_MAX_DISTANCE_M, DEPARTURE_METAR_RADIUS_M,
  QUALITY, PA_TO_PSF,
  OBSERVATION, OBSERVATION_LABELS,
  WIND_SLEW_MS2, TEMP_SLEW_K_S, PRESSURE_SLEW_PA_S, MS_TO_FPS, GRID_STEP_DEG,
} from './constants.js';
import { WeatherCache } from './weatherCache.js';
import { GlobalWeatherGrid } from './globalWeatherGrid.js';
import { WeatherTimeManager, WEATHER_MODE } from './weatherTimeManager.js';
import { evaluate, standardAtmosphereFallback } from './weatherInterpolator.js';
import { fitJsbsimBiases, isaPressure } from './atmosphere.js';
import {
  vectorToWindFrom, windToJsbsimNED, windComponents, blendWinds,
} from './windField.js';
import { assessHazards } from './weatherHazards.js';
import {
  fetchMetarById, fetchMetarsNear, fetchAirSigmets, AWC_ATTRIBUTION,
} from './providers/aviationWeatherProvider.js';
import { ATTRIBUTION as OPEN_METEO_ATTRIBUTION } from './providers/openMeteoProvider.js';
import { distanceMeters, projectPoint } from '../navigation/geo.js';

/**
 * Format an UNREACHABLE METAR error with a clear, non-conflated cause:
 *   - client-side interception (extension HTTP 403 or blocked network error)
 *   - confirmed upstream NOAA WAF 403 (distinct from 429 rate limits)
 *   - HTTP 429 rate limiting
 *   - non-JSON / proxy absent (`/wx`)
 *   - timeouts / other transport failures
 */
export function formatMetarUnreachableDetail(errorStr) {
  const err = String(errorStr ?? '');
  const notJson = /non-JSON|Unexpected token|<!doctype|not valid JSON/i.test(err);
  const isTimeout = /timeout/i.test(err);
  const isUpstream403 = /HTTP 403\s*\(upstream\)/i.test(err);
  const isClientIntercept = !isTimeout && !isUpstream403 && (
    /HTTP 403/i.test(err)
    || /ERR_BLOCKED_BY_CLIENT|Failed to fetch|NetworkError|Load failed/i.test(err)
  );

  if (isClientIntercept) {
    return `${err} — a browser extension (ad-blocker, privacy or security tool) `
      + 'may be blocking weather requests; the simulator is flying on model data.';
  }
  if (isUpstream403) {
    return `${err} — NOAA blocked the request at their firewall. `
      + 'This is NOT a rate limit (that returns 429). It usually clears by itself; '
      + 'the engine keeps flying on model data and retries with backoff.';
  }
  if (/HTTP 429/.test(err)) {
    return `${err} — NOAA rate limit (100 requests/minute) exceeded. `
      + 'Something is requesting far more often than this engine should.';
  }
  if (notJson) {
    return `${err} — /wx returned something that is not JSON. `
      + 'Usual causes: no proxy (static deploy), or a dev server started '
      + 'before the proxy was configured. Reload; it retries automatically.';
  }
  return err || 'provider did not respond';
}

/** JSBSim FGWinds::tType — ttNone, ttStandard, ttCulp, ttMilspec, ttTustin. */
export const TURB_TYPE = { NONE: 0, STANDARD: 1, CULP: 2, MILSPEC: 3, TUSTIN: 4 };

/**
 * Map modelled turbulence intensity to JSBSim's milspec "probability of
 * exceedence" index, which runs 0 (off) to 7 (extreme). The mapping is a
 * judgement call and is labelled SIMULATED wherever its effects are shown.
 */
export function severityIndexFor({ shearKtPer1000ft = 0, gustSpreadMs = 0, capeJkg = 0 }) {
  let score = 0;
  if (shearKtPer1000ft >= 10) score = 2;
  if (shearKtPer1000ft >= 20) score = 4;
  if (shearKtPer1000ft >= 30) score = 5;
  if (gustSpreadMs >= 5) score = Math.max(score, 2);
  if (gustSpreadMs >= 8) score = Math.max(score, 3);
  if (capeJkg >= 1500) score = Math.max(score, 3);
  if (capeJkg >= 2500) score = Math.max(score, 4);
  return Math.min(7, score);
}

/** Move `current` toward `target` by at most `rate * dt`. */
function slew(current, target, rate, dtSec) {
  if (current == null) return target;
  if (target == null) return current;
  const max = rate * dtSec;
  const d = target - current;
  return Math.abs(d) <= max ? target : current + Math.sign(d) * max;
}

export class WeatherEngine {
  /**
   * @param {object} [opts] every dependency is injectable so the engine can be
   *   unit-tested in Node with no browser, no network and a fake clock.
   */
  constructor({
    now = () => Date.now(),
    cache = new WeatherCache({ now }),
    grid = null,
    timeManager = new WeatherTimeManager({ now }),
    fetchMetarsImpl = fetchMetarsNear,
    fetchMetarByIdImpl = null,
    fetchAdvisoriesImpl = fetchAirSigmets,
    gridStepDeg = GRID_STEP_DEG,
    model = null,
    useAviationWeather = true,
    runwayHeadingDeg = null,
    activeAirport = null,
  } = {}) {
    this._now = now;
    this.cache = cache;
    this.grid = grid ?? new GlobalWeatherGrid({ cache, now, step: gridStepDeg, model });
    this.time = timeManager;
    this._fetchMetars = fetchMetarsImpl;
    this._fetchMetarById = fetchMetarByIdImpl ?? (fetchMetarsImpl === fetchMetarsNear ? fetchMetarById : null);
    this._fetchAdvisories = fetchAdvisoriesImpl;
    this.useAviationWeather = useAviationWeather;
    this.runwayHeadingDeg = runwayHeadingDeg;
    this.activeAirport = null;
    this._metarColdTimeoutRetried = false;
    this.lastMetarQueryMode = null;
    this._loadId = 0;
    this._abortController = null;
    if (activeAirport) this.setActiveAirport(activeAirport);

    this.enabled = true;
    /** Latest published snapshot. Read by UI/visuals; never written by them. */
    this.snapshot = null;
    /** Latest environment pushed to the FDM, for diagnostics and tests. */
    this.environment = null;
    this.lastTickMs = 0;
    this.lastPushMs = 0;
    this.errors = [];
    this._slewed = { u: null, v: null, w: null, deltaTR: null, pslPa: null };
    this._timer = null;
    this._ticking = false;
    this.tickCount = 0;
    this.attribution = [OPEN_METEO_ATTRIBUTION, AWC_ATTRIBUTION];
  }

  setLoadId(loadId) {
    if (loadId != null) this._loadId = loadId;
  }

  /** Abort any in-flight HTTP fetches belonging to an abandoned airport load. */
  cancelPending() {
    this._loadId++;
    this._abortController?.abort();
    this._abortController = null;
    this._ticking = false;
  }

  /**
   * Relocate the WeatherEngine to a new airport cleanly without recreating
   * its HTTP cache or worker interval. Aborts stale fetches via `loadId`.
   */
  relocate(airport, loadId = null) {
    this._abortController?.abort();
    this._abortController = typeof AbortController !== 'undefined' ? new AbortController() : null;
    this._loadId = loadId != null ? loadId : this._loadId + 1;
    this._ticking = false;
    this.snapshot = null;
    this.environment = null;
    this.lastMetarQueryMode = null;
    this.lastTickMs = 0;
    this.lastPushMs = 0;
    this._slewed = { u: null, v: null, w: null, deltaTR: null, pslPa: null };
    this.setActiveAirport(airport);
  }

  /** Bind the active departure airport so nearby METAR queries use `ids=<ICAO>`. */
  setActiveAirport(airport) {
    this._metarColdTimeoutRetried = false;
    if (airport?.icao && Number.isFinite(airport.latDeg) && Number.isFinite(airport.lonDeg)) {
      this.activeAirport = {
        icao: String(airport.icao).trim().toUpperCase(),
        latDeg: airport.latDeg,
        lonDeg: airport.lonDeg,
      };
    } else {
      this.activeAirport = null;
    }
  }

  /** Idempotent, for StrictMode double-mounts. */
  start({ readState, applyEnvironment, intervalMs = ENGINE_TICK_MS }) {
    if (this._timer) return;
    this._readState = readState;
    this._applyEnvironment = applyEnvironment;
    this._timer = setInterval(() => { this.runOnce(); }, intervalMs);
    this.runOnce();
  }

  stop() {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }

  /** One scheduled tick, guarded so a slow fetch cannot overlap itself. */
  async runOnce() {
    if (this._ticking || !this.enabled) return;
    const state = this._readState?.();
    if (!state) return;
    this._ticking = true;
    const tickLoadId = this._loadId;
    try {
      await this.tick(state, { loadId: tickLoadId });
    } catch (err) {
      if (tickLoadId === this._loadId) this._noteError(err);
    } finally {
      if (tickLoadId === this._loadId) this._ticking = false;
    }
  }

  _noteError(err) {
    const message = err?.message ?? String(err);
    this.errors.unshift({ message, atMs: this._now() });
    this.errors.length = Math.min(this.errors.length, 10);
  }

  /**
   * Evaluate the weather at the aircraft and publish both outputs.
   *
   * @param {object} state
   * @param {number} state.latDeg
   * @param {number} state.lonDeg
   * @param {number} state.altMslM   geometric metres MSL
   * @param {number} state.altAglM
   * @param {number} state.simTimeSec
   * @param {number} [state.trackDeg] ground track, for prefetch and components
   * @param {number} [state.groundSpeedMs]
   */
  async tick(state, { loadId = this._loadId } = {}) {
    const tickLoadId = loadId;
    if (!this._abortController && typeof AbortController !== 'undefined') {
      this._abortController = new AbortController();
    }
    const signal = this._abortController?.signal ?? null;

    const nowMs = this._now();
    const dtSec = this.lastTickMs ? Math.min(10, (nowMs - this.lastTickMs) / 1000) : 1;
    this.lastTickMs = nowMs;
    this.tickCount++;

    const validTimeMs = this.time.validTimeMs(state.simTimeSec ?? 0);

    // Prefetch the cell the aircraft will be in a few minutes from now, so a
    // cell boundary is crossed with data already in hand rather than with a
    // fetch in flight. At 100 kt, 5 minutes is ~15 km — well under a cell.
    const prefetch = [];
    if (state.groundSpeedMs > 10 && state.trackDeg != null) {
      const aheadM = Math.min(60000, state.groundSpeedMs * 600); // 10 min, capped
      prefetch.push(projectPoint(
        { latDeg: state.latDeg, lonDeg: state.lonDeg }, state.trackDeg, aheadM,
      ));
    }

    await this.grid.ensure(state.latDeg, state.lonDeg, { prefetch, signal });
    if (tickLoadId !== this._loadId || signal?.aborted) return null;

    const resolved = this.grid.resolve(state.latDeg, state.lonDeg);
    let conditions = resolved
      ? evaluate(resolved, {
        latDeg: state.latDeg,
        lonDeg: state.lonDeg,
        altM: state.altMslM,
        validTimeMs,
      })
      : null;

    let usedFallback = false;
    if (!conditions) {
      usedFallback = true;
      conditions = standardAtmosphereFallback({
        latDeg: state.latDeg,
        lonDeg: state.lonDeg,
        altM: state.altMslM,
        validTimeMs,
        groundM: state.altMslM - (state.altAglM ?? 0),
      });
    }

    // ── Aviation weather, kept strictly separate from the grid ──
    let metar = null;
    let advisories = null;
    let advisoriesAvailable = false;
    let observation = { code: OBSERVATION.DISABLED, detail: null };
    if (usedFallback) {
      observation = { code: OBSERVATION.NO_MODEL, detail: null };
    } else if (this.useAviationWeather) {
      const found = await this._nearestApplicableMetar(state, validTimeMs, signal, tickLoadId);
      if (tickLoadId !== this._loadId || signal?.aborted) return null;
      metar = found.metar;
      observation = found.status;
      const adv = await this._advisories(nowMs, signal);
      if (tickLoadId !== this._loadId || signal?.aborted) return null;
      advisories = adv.list;
      advisoriesAvailable = adv.available;
    }

    if (metar) this._applyMetarCorrection(conditions, metar, state);

    const hazardReport = assessHazards({
      conditions,
      metar,
      advisories,
      advisoriesAvailable,
      runwayHeadingDeg: this.runwayHeadingDeg,
      altM: state.altMslM,
    });

    const environment = this._buildEnvironment(conditions, hazardReport, dtSec, usedFallback);

    // Final generation check immediately before committing environment & snapshot.
    if (tickLoadId !== this._loadId || signal?.aborted) return null;

    this.environment = environment;

    this.snapshot = this._buildSnapshot(state, conditions, hazardReport, metar, environment, {
      usedFallback, validTimeMs, resolved, observation,
    });

    // Rate-limit the push independently of the tick, so a future faster tick
    // cannot flood the worker's message queue.
    if (nowMs - this.lastPushMs >= ENVIRONMENT_PUSH_MS) {
      this.lastPushMs = nowMs;
      this._applyEnvironment?.(environment);
    }

    return this.snapshot;
  }

  /**
   * The nearest METAR that is close enough, recent enough, and applicable.
   *
   * Returns `{metar, status}` rather than a bare METAR-or-null. Six different
   * situations used to collapse into the same `null`, which made a dead
   * provider indistinguishable from a quiet one: the caller could not tell the
   * user anything useful, so it told them nothing at all.
   */
  async _fetchMetarWithColdRetry(loader) {
    try {
      return await loader();
    } catch (err) {
      const msg = err?.message ?? String(err);
      // Cold-start protection: retry once on the very first session timeout so a
      // warm-up stall does not poison cache backoff or flash a red banner.
      // Genuine HTTP errors (403/404/429) or extension blocks fail immediately.
      if (!this._metarColdTimeoutRetried && /timeout/i.test(msg)) {
        this._metarColdTimeoutRetried = true;
        return loader();
      }
      throw err;
    } finally {
      this._metarColdTimeoutRetried = true;
    }
  }

  _pickMetarCandidate(list, state, validTimeMs) {
    let nearestM = Infinity;
    let freshestAgeMs = Infinity;
    let sawInRange = false;

    for (const m of list) {
      if (m.latDeg == null || m.lonDeg == null) continue;
      const d = distanceMeters({ latDeg: state.latDeg, lonDeg: state.lonDeg }, m);
      if (d < nearestM) nearestM = d;
      if (d > METAR_MAX_DISTANCE_M) continue;
      sawInRange = true;
      const age = m.observedAtMs != null ? validTimeMs - m.observedAtMs : null;
      if (age != null && age < freshestAgeMs) freshestAgeMs = age;
      if (age == null || age > METAR_MAX_AGE_MS || age < -10 * 60 * 1000) continue;
      return { metar: { ...m, distanceM: d, ageMs: age }, nearestM, freshestAgeMs, sawInRange };
    }
    return { metar: null, nearestM, freshestAgeMs, sawInRange };
  }

  async _nearestApplicableMetar(state, validTimeMs, signal = null, tickLoadId = this._loadId) {
    const none = (code, detail = null) => ({ metar: null, status: { code, detail } });

    if (!this.time.observationsApply(state.simTimeSec ?? 0)) {
      return none(OBSERVATION.NOT_NOW, `weather clock is in ${this.time.mode} mode`);
    }

    // Near the active departure airport (<= DEPARTURE_METAR_RADIUS_M = 25 km),
    // ask for `ids=<ICAO>` (~350-440 B instead of ~14 KB bbox). Beyond 25 km, or
    // if that airport lacks a valid fresh report (e.g. closed overnight), fall
    // back cleanly to the area bbox query covering METAR_MAX_DISTANCE_M.
    const nearDeparture = Boolean(
      this._fetchMetarById
      && this.activeAirport?.icao
      && distanceMeters(state, this.activeAirport) <= DEPARTURE_METAR_RADIUS_M,
    );

    if (nearDeparture) {
      const icao = this.activeAirport.icao;
      const idKey = `metar:id:${icao}`;
      const idRes = await this.cache.get(
        idKey,
        () => this._fetchMetarWithColdRetry(
          () => this._fetchMetarById(icao, {
            latDeg: state.latDeg, lonDeg: state.lonDeg, nowMs: this._now(), signal,
          }),
        ),
        METAR_TTL_MS,
        { signal },
      );
      if (tickLoadId !== this._loadId || signal?.aborted || idRes.aborted) {
        return none(OBSERVATION.UNREACHABLE, 'cancelled');
      }
      if (idRes.error) this._noteError(new Error(`METAR: ${idRes.error}`));
      if (!Array.isArray(idRes.value)) {
        this.lastMetarQueryMode = 'ids';
        return none(OBSERVATION.UNREACHABLE, formatMetarUnreachableDetail(idRes.error));
      }
      const picked = this._pickMetarCandidate(idRes.value, state, validTimeMs);
      if (picked.metar) {
        this.lastMetarQueryMode = 'ids';
        return {
          metar: picked.metar,
          status: { code: OBSERVATION.APPLIED, detail: null },
        };
      }
    }

    // Bbox fallback: key on the 0.5 deg grid cell so movement inside one cell
    // does not refetch on every tick.
    const cellLat = Math.round(state.latDeg * 2) / 2;
    const cellLon = Math.round(state.lonDeg * 2) / 2;
    const key = `metar:${cellLat.toFixed(1)}:${cellLon.toFixed(1)}`;

    const res = await this.cache.get(
      key,
      () => this._fetchMetarWithColdRetry(
        () => this._fetchMetars(cellLat, cellLon, { nowMs: this._now(), signal }),
      ),
      METAR_TTL_MS,
      { signal },
    );
    if (tickLoadId !== this._loadId || signal?.aborted || res.aborted) {
      return none(OBSERVATION.UNREACHABLE, 'cancelled');
    }
    this.lastMetarQueryMode = 'bbox';
    if (res.error) this._noteError(new Error(`METAR: ${res.error}`));
    const list = res.value;

    if (!Array.isArray(list)) {
      return none(OBSERVATION.UNREACHABLE, formatMetarUnreachableDetail(res.error));
    }
    if (!list.length) return none(OBSERVATION.NO_STATION);

    const { metar, nearestM, freshestAgeMs, sawInRange } = this._pickMetarCandidate(
      list, state, validTimeMs,
    );
    if (metar) {
      return {
        metar,
        status: { code: OBSERVATION.APPLIED, detail: null },
      };
    }

    if (!sawInRange) {
      return none(
        OBSERVATION.TOO_FAR,
        `nearest is ${(nearestM / 1000).toFixed(0)} km away, limit is `
        + `${(METAR_MAX_DISTANCE_M / 1000).toFixed(0)} km`,
      );
    }
    return none(
      OBSERVATION.TOO_OLD,
      Number.isFinite(freshestAgeMs)
        ? `newest report is ${Math.round(freshestAgeMs / 60000)} min old, limit is `
          + `${Math.round(METAR_MAX_AGE_MS / 60000)} min`
        : null,
    );
  }

  async _advisories(nowMs, signal = null) {
    const res = await this.cache.get(
      'sigmet:conus',
      () => this._fetchAdvisories({ nowMs, signal }),
      SIGMET_TTL_MS,
      { signal },
    );
    if (signal?.aborted || res.aborted) return { list: [], available: false };
    if (res.error) {
      this._noteError(new Error(`SIGMET: ${res.error}`));
      return { list: [], available: false };
    }
    return { list: res.value ?? [], available: Array.isArray(res.value) };
  }

  /**
   * Blend a real surface observation into the modelled surface layer.
   *
   * ── WHY A BLEND AND NOT A REPLACEMENT ──
   * A METAR is exactly right AT its station and says progressively less about
   * the air further away and higher up. Replacing the model outright would put
   * one airfield's surface wind over a 50 km radius and at every altitude. The
   * weight therefore falls to zero at METAR_MAX_DISTANCE_M horizontally and at
   * 600 m AGL vertically — above the surface layer the model is left alone.
   *
   * The QNH is the exception: an altimeter setting is a sea-level-reduced
   * pressure that is valid over a wide area by construction, so the observed
   * value is taken outright when one is available.
   */
  _applyMetarCorrection(conditions, metar, state) {
    const dist = metar.distanceM ?? 0;
    const horizontal = Math.max(0, 1 - dist / METAR_MAX_DISTANCE_M);
    const agl = Math.max(0, state.altAglM ?? 0);
    const vertical = Math.max(0, 1 - agl / 600);
    const w = horizontal * vertical;

    conditions.metar = {
      icao: metar.icao, distanceM: dist, ageMs: metar.ageMs, weight: w, raw: metar.raw,
    };

    if (metar.altimeterPa != null) {
      conditions.pressureMslPa = metar.altimeterPa;
      conditions.qnhSource = QUALITY.OBSERVED;
    }

    if (metar.wind && w > 0) {
      const blended = blendWinds([
        { wind: metar.wind, weight: w },
        { wind: conditions.surfaceWind, weight: 1 - w },
      ]);
      if (blended) {
        conditions.surfaceWind = blended;
        const f = vectorToWindFrom(blended.u, blended.v);
        conditions.surfaceWindDirFromDeg = f.dirFromDeg;
        conditions.surfaceWindSpeedMs = f.speedMs;
      }
      // Near the surface the aircraft itself sits in the corrected layer.
      if (conditions.wind && vertical > 0) {
        const nearSurface = blendWinds([
          { wind: metar.wind, weight: w },
          { wind: conditions.wind, weight: 1 - w },
        ]);
        if (nearSurface) {
          conditions.wind = nearSurface;
          const f2 = vectorToWindFrom(nearSurface.u, nearSurface.v);
          conditions.windDirFromDeg = f2.dirFromDeg;
          conditions.windSpeedMs = f2.speedMs;
        }
      }
    }
    if (metar.gustMs != null && w > 0.3) conditions.surfaceGustMs = metar.gustMs;
    if (metar.visibilityM != null && w > 0) {
      conditions.visibilityM = metar.visibilityM;
      conditions.visibilitySource = QUALITY.OBSERVED;
    }
    if (metar.ceilingMslM != null) {
      conditions.cloud.ceilingMslM = metar.ceilingMslM;
      conditions.cloud.ceilingSource = QUALITY.OBSERVED;
    }
    if (metar.layers?.length) {
      const lowest = metar.layers.find((l) => l.baseMslM != null);
      if (lowest) {
        conditions.cloud.baseMslM = lowest.baseMslM;
        conditions.cloud.baseSource = QUALITY.OBSERVED;
      }
      conditions.cloud.total = Math.max(conditions.cloud.total ?? 0, metar.skyCover);
      conditions.cloud.metarLayers = metar.layers;
    }
    if (metar.tempK != null && w > 0.5) {
      conditions.surfaceTempK = metar.tempK;
      conditions.surfaceDewPointK = metar.dewPointK;
    }
    conditions.quality = QUALITY.OBSERVED === metar.quality && w > 0.5
      ? QUALITY.OBSERVED
      : conditions.quality;
  }

  /**
   * Translate conditions into the exact JSBSim property values.
   *
   * ── THE PROPERTIES, THEIR UNITS AND THEIR FRAMES ──
   *   atmosphere/wind-north-fps  ft/s, local NED, air-mass velocity ("toward")
   *   atmosphere/wind-east-fps   ft/s, local NED
   *   atmosphere/wind-down-fps   ft/s, local NED, POSITIVE DOWN (our w is up)
   *   atmosphere/delta-T         degrees Rankine, uniform temperature bias
   *   atmosphere/P-sl-psf        lbf/ft^2, sea-level pressure (QNH)
   *   atmosphere/RH              percent, 0-100
   *   atmosphere/turb-type       3 = ttMilspec (Dryden)
   *   .../milspec/severity       integer 0-7, 0 = no turbulence
   *   .../milspec/windspeed_at_20ft_AGL-fps  ft/s
   *
   * Gust properties are deliberately NOT written: writing both a gust and a
   * milspec turbulence severity would apply two independent perturbations to
   * the same air and double-count the unsteadiness. The gust magnitude is
   * instead folded into the turbulence severity.
   */
  _buildEnvironment(conditions, hazardReport, dtSec, usedFallback) {
    const target = conditions.wind ?? { u: 0, v: 0, w: 0 };
    const s = this._slewed;
    s.u = slew(s.u, target.u, WIND_SLEW_MS2, dtSec);
    s.v = slew(s.v, target.v, WIND_SLEW_MS2, dtSec);
    s.w = slew(s.w, target.w ?? 0, WIND_SLEW_MS2, dtSec);

    const fit = conditions.tempK != null
      ? fitJsbsimBiases(conditions.position.altM, conditions.tempK)
      : { deltaTRankine: 0, gradedDeltaRankine: 0, isaDevK: 0, residualLapseKPerKm: 0 };
    s.deltaTR = slew(s.deltaTR, fit.deltaTRankine, TEMP_SLEW_K_S * 1.8, dtSec);

    const pslTarget = conditions.pressureMslPa ?? isaPressure(0);
    s.pslPa = slew(s.pslPa, pslTarget, PRESSURE_SLEW_PA_S, dtSec);

    const ned = windToJsbsimNED({ u: s.u, v: s.v, w: s.w });

    const gustSpread = (conditions.surfaceGustMs ?? 0) - (conditions.surfaceWindSpeedMs ?? 0);
    const severity = usedFallback ? 0 : severityIndexFor({
      shearKtPer1000ft: conditions.shearKtPer1000ft ?? 0,
      gustSpreadMs: Math.max(0, gustSpread),
      capeJkg: conditions.capeJkg ?? 0,
    });

    return {
      windNorthFps: ned.northFps,
      windEastFps: ned.eastFps,
      windDownFps: ned.downFps,
      deltaTRankine: s.deltaTR,
      pressureSlPsf: s.pslPa * PA_TO_PSF,
      relativeHumidityPct: conditions.rh ?? null,
      turbType: severity > 0 ? TURB_TYPE.MILSPEC : TURB_TYPE.NONE,
      turbSeverityIndex: severity,
      windspeed20ftFps: (conditions.surfaceWindSpeedMs ?? 0) * MS_TO_FPS,
      /** Diagnostics — not written to JSBSim, carried for the panel/tests. */
      meta: {
        isaDeviationK: fit.isaDevK,
        residualLapseKPerKm: fit.residualLapseKPerKm,
        quality: conditions.quality,
        fallback: usedFallback,
        category: hazardReport.category,
      },
    };
  }

  _buildSnapshot(state, conditions, hazardReport, metar, environment, extra) {
    const windFrom = conditions.windDirFromDeg;
    const trackDeg = state.trackDeg ?? state.headingDeg ?? null;
    const relative = windFrom != null && trackDeg != null
      ? windComponents(windFrom, conditions.windSpeedMs ?? 0, trackDeg)
      : null;

    const sources = [];
    if (!extra.usedFallback) sources.push({ kind: 'model', name: 'Open-Meteo (GFS/HRRR/ICON)', quality: QUALITY.FORECAST });
    if (metar) sources.push({ kind: 'metar', name: `${metar.icao} METAR`, quality: QUALITY.OBSERVED, ageMs: metar.ageMs, distanceM: metar.distanceM });
    if (hazardReport.advisoryCoverage === 'available' || hazardReport.advisoryCoverage === 'available-none-active') {
      sources.push({ kind: 'advisory', name: 'NOAA AIRMET/SIGMET', quality: QUALITY.OBSERVED });
    }
    if (extra.usedFallback) sources.push({ kind: 'fallback', name: '1976 Standard Atmosphere, calm', quality: QUALITY.FALLBACK });

    const oldestAgeMs = extra.resolved?.corners?.reduce(
      (max, c) => Math.max(max, c.ageMs ?? 0), 0,
    ) ?? null;

    return {
      atMs: this._now(),
      tickCount: this.tickCount,
      position: { latDeg: state.latDeg, lonDeg: state.lonDeg, altMslM: state.altMslM, altAglM: state.altAglM },
      time: this.time.status(state.simTimeSec ?? 0),
      conditions,
      environment,
      hazards: hazardReport.hazards,
      flightCategory: hazardReport.category,
      runway: hazardReport.runway,
      relativeWind: relative,
      metar,
      /*
        Why an observation is or is not in play. Always present, including on
        the happy path, so a consumer never has to infer "applied" from the
        absence of a reason.
      */
      observation: {
        ...extra.observation,
        label: OBSERVATION_LABELS[extra.observation?.code] ?? 'Observation status unknown',
        applied: extra.observation?.code === OBSERVATION.APPLIED,
      },
      sources,
      quality: conditions.quality,
      fallback: extra.usedFallback,
      stale: extra.resolved?.stale ?? false,
      substituted: extra.resolved?.substituted ?? false,
      substituteDistanceM: extra.resolved?.substituteDistanceM ?? null,
      dataAgeMs: oldestAgeMs,
      cacheStats: { ...this.cache.stats, entries: this.cache.size },
      gridError: this.grid.lastError,
      errors: this.errors.slice(0, 3),
      attribution: this.attribution,
    };
  }

  /** Switch weather time mode. Returns {ok, reason}. */
  setMode(mode, opts) { return this.time.setMode(mode, opts); }
}

export { WEATHER_MODE };
