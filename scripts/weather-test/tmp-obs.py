# -*- coding: utf-8 -*-
"""Give the engine an explicit observation STATUS, and surface it in the panel."""
import io


def rw(p, pairs):
    s = io.open(p, encoding='utf-8').read()
    for a, b in pairs:
        if a not in s:
            raise SystemExit('NOT FOUND in %s:\n%s' % (p, a[:160]))
        s = s.replace(a, b, 1)
    io.open(p, 'w', encoding='utf-8').write(s)
    print('updated', p)


# ── constants.js: the status vocabulary ─────────────────────────────────────
rw('src/weather/constants.js', [(
    "export const QUALITY = {",
    """/**
 * Why a real observation is or is not being used.
 *
 * This exists because "no METAR" was previously indistinguishable from "METAR
 * applied" anywhere in the UI: the engine returned `null` for six different
 * reasons and the panel simply omitted a line. A user comparing the simulator
 * against the real KHAF METAR saw a cloud ceiling of 428 ft against an
 * observed 1,300 ft and had no way to tell that the observation pipeline was
 * dead — the number was tagged `SIM`, which was true but far too quiet.
 *
 * A missing observation is the single most important thing this panel can
 * say, because it is exactly when the remaining values are least trustworthy.
 */
export const OBSERVATION = {
  /** A real METAR was fetched and blended in. */
  APPLIED: 'APPLIED',
  /** The provider could not be reached at all (commonly: no proxy). */
  UNREACHABLE: 'UNREACHABLE',
  /** Provider answered, but reported no stations in this region. */
  NO_STATION: 'NO_STATION',
  /** Stations exist but all lie beyond the documented radius. */
  TOO_FAR: 'TOO_FAR',
  /** The nearest station's newest report is too old to apply. */
  TOO_OLD: 'TOO_OLD',
  /** Simulation time is not "now", so a current observation does not apply. */
  NOT_NOW: 'NOT_NOW',
  /** Aviation weather is switched off for this session. */
  DISABLED: 'DISABLED',
  /** The grid itself fell back, so nothing was attempted. */
  NO_MODEL: 'NO_MODEL',
};

/** Short human text for each status. Kept beside the codes so they cannot drift. */
export const OBSERVATION_LABELS = {
  [OBSERVATION.APPLIED]: 'Observation applied',
  [OBSERVATION.UNREACHABLE]: 'Aviation weather unreachable',
  [OBSERVATION.NO_STATION]: 'No reporting station in this region',
  [OBSERVATION.TOO_FAR]: 'Nearest station too far away',
  [OBSERVATION.TOO_OLD]: 'Nearest report too old',
  [OBSERVATION.NOT_NOW]: 'Observations do not apply to this simulation time',
  [OBSERVATION.DISABLED]: 'Aviation weather disabled',
  [OBSERVATION.NO_MODEL]: 'No model data to correct',
};

export const QUALITY = {"""
)])

# ── weatherEngine.js ────────────────────────────────────────────────────────
rw('src/weather/weatherEngine.js', [
    # import
    ("import { QUALITY, worstQuality",
     "import { QUALITY, OBSERVATION, OBSERVATION_LABELS, worstQuality"),

    # call site
    ("""    let metar = null;
    let advisories = null;
    let advisoriesAvailable = false;
    if (this.useAviationWeather && !usedFallback) {
      metar = await this._nearestApplicableMetar(state, validTimeMs);
      const adv = await this._advisories(nowMs);
      advisories = adv.list;
      advisoriesAvailable = adv.available;
    }""",
     """    let metar = null;
    let advisories = null;
    let advisoriesAvailable = false;
    let observation = { code: OBSERVATION.DISABLED, detail: null };
    if (usedFallback) {
      observation = { code: OBSERVATION.NO_MODEL, detail: null };
    } else if (this.useAviationWeather) {
      const found = await this._nearestApplicableMetar(state, validTimeMs);
      metar = found.metar;
      observation = found.status;
      const adv = await this._advisories(nowMs);
      advisories = adv.list;
      advisoriesAvailable = adv.available;
    }"""),

    # the selector itself
    ("""  /** The nearest METAR that is close enough, recent enough, and applicable. */
  async _nearestApplicableMetar(state, validTimeMs) {
    if (!this.time.observationsApply(state.simTimeSec ?? 0)) return null;""",
     """  /**
   * The nearest METAR that is close enough, recent enough, and applicable.
   *
   * Returns `{metar, status}` rather than a bare METAR-or-null. Six different
   * situations used to collapse into the same `null`, which made a dead
   * provider indistinguishable from a quiet one; the caller could not tell the
   * user anything useful, so it told them nothing.
   */
  async _nearestApplicableMetar(state, validTimeMs) {
    const none = (code, detail = null) => ({ metar: null, status: { code, detail } });

    if (!this.time.observationsApply(state.simTimeSec ?? 0)) {
      return none(OBSERVATION.NOT_NOW, `weather clock is in ${this.time.mode} mode`);
    }"""),

    ("""    if (res.error) this._noteError(new Error(`METAR: ${res.error}`));
    const list = res.value;
    if (!Array.isArray(list) || !list.length) return null;

    for (const m of list) {
      const d = distanceMeters({ latDeg: state.latDeg, lonDeg: state.lonDeg }, m);
      if (d > METAR_MAX_DISTANCE_M) continue;
      const age = m.observedAtMs != null ? validTimeMs - m.observedAtMs : null;
      if (age == null || age > METAR_MAX_AGE_MS || age < -10 * 60 * 1000) continue;
      return { ...m, distanceM: d, ageMs: age };
    }
    return null;
  }""",
     """    if (res.error) this._noteError(new Error(`METAR: ${res.error}`));
    const list = res.value;

    if (!Array.isArray(list)) {
      /*
        No usable response at all. By far the most common cause in this project
        is the /api/awc proxy being absent — `vite dev` and `vite preview` both
        provide it, a static deploy does not. The proxy's absence returns the
        SPA's index.html, so the JSON parse fails rather than the request.
      */
      const err = String(res.error ?? '');
      const looksLikeNoProxy = /Unexpected token|<!doctype|JSON|404/i.test(err);
      return none(
        OBSERVATION.UNREACHABLE,
        looksLikeNoProxy
          ? 'the /api/awc proxy did not answer with JSON — is this a static deploy?'
          : (err || 'provider did not respond'),
      );
    }
    if (!list.length) return none(OBSERVATION.NO_STATION);

    // Track the best near-miss so the reason given is the real one.
    let nearestM = Infinity;
    let freshestAgeMs = Infinity;
    let sawInRange = false;

    for (const m of list) {
      const d = distanceMeters({ latDeg: state.latDeg, lonDeg: state.lonDeg }, m);
      if (d < nearestM) nearestM = d;
      if (d > METAR_MAX_DISTANCE_M) continue;
      sawInRange = true;
      const age = m.observedAtMs != null ? validTimeMs - m.observedAtMs : null;
      if (age != null && age < freshestAgeMs) freshestAgeMs = age;
      if (age == null || age > METAR_MAX_AGE_MS || age < -10 * 60 * 1000) continue;
      return {
        metar: { ...m, distanceM: d, ageMs: age },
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
  }"""),
])
print('engine patched')
