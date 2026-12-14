/**
 * WeatherTimeManager — the mapping from SIMULATION time to the UTC instant
 * whose weather should be used.
 *
 * These are two different clocks and conflating them is the single easiest way
 * to show a pilot a plausible lie. The aircraft's clock is
 * `T.SIM_TIME` — seconds since the FDM started, unaffected by pauses in
 * wall-clock terms and scalable if the simulation is ever accelerated. The
 * weather's clock is a UTC instant that indexes into observation and forecast
 * validity times.
 *
 *   validUtcMs = epochAtSimZeroMs + simTimeSec * 1000 * rate
 *
 * MODES
 *   live       epochAtSimZero = the real UTC instant the session began, rate 1.
 *              Observations and the latest forecast apply.
 *   forecast   epochAtSimZero is set to a chosen future instant. Only forecast
 *              data is valid; observations are explicitly NOT applied, because
 *              a METAR from now says nothing about 14:00 tomorrow.
 *   historical **NOT IMPLEMENTED.** Selecting it is refused rather than
 *              silently served with current data. Open-Meteo does publish an
 *              archive API (ERA5) which would make this straightforward, but
 *              it is not integrated and must not be claimed.
 *
 * ACCELERATED SIMULATION: `rate` multiplies simulation seconds into weather
 * seconds, so weather progresses with the SIMULATION, never with the wall
 * clock. At rate 1 they coincide, which is why the distinction is easy to miss
 * and important to encode.
 */

export const WEATHER_MODE = {
  LIVE: 'live',
  FORECAST: 'forecast',
  HISTORICAL: 'historical',
};

export class WeatherTimeManager {
  /**
   * @param {object} [opts]
   * @param {() => number} [opts.now] injectable wall clock (tests)
   */
  constructor({ now = () => Date.now() } = {}) {
    this._now = now;
    this.mode = WEATHER_MODE.LIVE;
    this.rate = 1;
    this.epochAtSimZeroMs = this._now();
    this._lastSimTimeSec = 0;
  }

  /**
   * Anchor simulation time zero to a UTC instant.
   * Called once when the FDM reports ready, and again whenever the mode or
   * target time changes.
   */
  anchor(epochMs = this._now(), simTimeSec = 0) {
    this.epochAtSimZeroMs = epochMs - simTimeSec * 1000 * this.rate;
  }

  /**
   * @param {string} mode one of WEATHER_MODE
   * @param {object} [opts]
   * @param {number} [opts.targetEpochMs] the UTC instant the CURRENT sim time
   *   should map to. Required for forecast mode.
   * @param {number} [opts.simTimeSec] the aircraft's current sim time.
   * @returns {{ok:boolean, reason?:string}}
   */
  setMode(mode, { targetEpochMs = null, simTimeSec = this._lastSimTimeSec } = {}) {
    if (mode === WEATHER_MODE.HISTORICAL) {
      return {
        ok: false,
        reason: 'Historical weather is not implemented: no historical dataset is integrated. '
          + 'Use live or forecast mode.',
      };
    }
    if (mode === WEATHER_MODE.FORECAST) {
      if (targetEpochMs == null) return { ok: false, reason: 'Forecast mode needs a target time' };
      if (targetEpochMs < this._now() - 60 * 60 * 1000) {
        return {
          ok: false,
          reason: 'Requested time is in the past; that would be historical weather, which is not implemented.',
        };
      }
      this.mode = mode;
      this.anchor(targetEpochMs, simTimeSec);
      return { ok: true };
    }
    if (mode === WEATHER_MODE.LIVE) {
      this.mode = mode;
      this.rate = 1;
      this.anchor(this._now(), simTimeSec);
      return { ok: true };
    }
    return { ok: false, reason: `Unknown weather mode "${mode}"` };
  }

  /** Change the weather-progression rate without moving the current instant. */
  setRate(rate, simTimeSec = this._lastSimTimeSec) {
    if (!(rate > 0)) return { ok: false, reason: 'Rate must be positive' };
    const current = this.validTimeMs(simTimeSec);
    this.rate = rate;
    this.anchor(current, simTimeSec);
    return { ok: true };
  }

  /** The UTC instant whose weather applies at this simulation time. */
  validTimeMs(simTimeSec) {
    this._lastSimTimeSec = simTimeSec;
    return this.epochAtSimZeroMs + simTimeSec * 1000 * this.rate;
  }

  /**
   * Whether a real observation (METAR) may be applied at this sim time.
   *
   * In forecast mode the answer is NO — the whole point of forecast mode is
   * that observations do not describe it. Returning false here is what stops
   * the engine presenting an hour-old METAR as the weather for tomorrow.
   */
  observationsApply(simTimeSec) {
    if (this.mode !== WEATHER_MODE.LIVE) return false;
    // Even in live mode, a heavily accelerated session will run the weather
    // clock away from the wall clock, at which point live observations stop
    // describing it.
    const drift = Math.abs(this.validTimeMs(simTimeSec) - this._now());
    return drift <= 90 * 60 * 1000;
  }

  status(simTimeSec) {
    const validMs = this.validTimeMs(simTimeSec);
    return {
      mode: this.mode,
      rate: this.rate,
      validTimeMs: validMs,
      validTimeIso: new Date(validMs).toISOString(),
      wallClockMs: this._now(),
      offsetFromWallClockMs: validMs - this._now(),
      observationsApply: this.observationsApply(simTimeSec),
    };
  }
}

/**
 * Index-and-weight for linear interpolation of a value in `timesMs` at
 * `targetMs`. Clamps at both ends and reports it, so a caller can refuse to
 * extrapolate rather than silently flattening off the end of a forecast.
 *
 * @returns {{i0:number, i1:number, w:number, clamped:'none'|'before'|'after'}}
 */
export function timeBracket(timesMs, targetMs) {
  if (!timesMs?.length) return null;
  if (targetMs <= timesMs[0]) {
    return { i0: 0, i1: 0, w: 0, clamped: targetMs < timesMs[0] ? 'before' : 'none' };
  }
  const last = timesMs.length - 1;
  if (targetMs >= timesMs[last]) {
    return { i0: last, i1: last, w: 0, clamped: targetMs > timesMs[last] ? 'after' : 'none' };
  }
  // Binary search: a 54-hour hourly series is small, but this runs for every
  // grid corner on every tick and linear scanning is needless.
  let lo = 0; let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (timesMs[mid] <= targetMs) lo = mid; else hi = mid;
  }
  const span = timesMs[hi] - timesMs[lo];
  return { i0: lo, i1: hi, w: span > 0 ? (targetMs - timesMs[lo]) / span : 0, clamped: 'none' };
}
