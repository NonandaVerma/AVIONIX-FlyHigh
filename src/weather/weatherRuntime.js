/**
 * The app's single WeatherEngine instance and its binding to the simulation.
 *
 * Mirrors the SimulationClient pattern: one module-level instance, started
 * once, read by anything that needs it. Continuous weather values live here
 * and are read on an rAF/interval by consumers — they never go through React
 * state, for the same reason telemetry does not.
 */
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T, ENVIRONMENT_DEFAULTS } from '../simulation/telemetry.js';
import { WeatherEngine } from './weatherEngine.js';
import { radToDeg, wrap360 } from '../utils/units.js';

export const weather = new WeatherEngine();

/** Only these keys cross to the worker — `meta` and friends stay here. */
const ENV_KEYS = Object.keys(ENVIRONMENT_DEFAULTS);

/** Aircraft state the engine needs, read from the FDM's own telemetry. */
function readState() {
  if (!simulation.ready) return null;
  const t = simulation.current;
  const gsMs = t[T.GROUND_SPEED];
  return {
    latDeg: radToDeg(t[T.LAT]),
    lonDeg: radToDeg(t[T.LON]),
    altMslM: t[T.ALT_MSL],
    altAglM: t[T.ALT_AGL],
    simTimeSec: t[T.SIM_TIME],
    headingDeg: wrap360(radToDeg(t[T.HEADING])),
    // Below a few knots a "track" is noise, so heading stands in for it.
    trackDeg: gsMs > 2 ? wrap360(radToDeg(t[T.HEADING])) : null,
    groundSpeedMs: gsMs,
  };
}

function applyEnvironment(env) {
  const payload = {};
  for (const k of ENV_KEYS) if (env[k] !== undefined) payload[k] = env[k];
  simulation.setEnvironment(payload);
}

let started = false;

/** Idempotent — StrictMode mounts effects twice. */
export function startWeather({ runwayHeadingDeg = null, airport = null, loadId = null } = {}) {
  if (started) return weather;
  started = true;
  if (runwayHeadingDeg != null) weather.runwayHeadingDeg = runwayHeadingDeg;
  if (loadId != null) weather.setLoadId(loadId);
  weather.setActiveAirport(airport);
  // Anchor weather time to the instant the session began.
  weather.time.anchor(Date.now(), 0);
  weather.start({ readState, applyEnvironment });
  if (typeof window !== 'undefined') window.__weather = weather;
  return weather;
}

/**
 * Re-anchor and re-evaluate the existing WeatherEngine for a new airport
 * without recreating its HTTP cache or worker interval. Cancels any in-flight
 * fetches from the previous airport via `loadId` + AbortController.
 */
export function relocateWeather({ runwayHeadingDeg = null, airport = null, loadId = null } = {}) {
  if (!started) return startWeather({ runwayHeadingDeg, airport, loadId });
  if (runwayHeadingDeg != null) weather.runwayHeadingDeg = runwayHeadingDeg;
  weather.time.anchor(Date.now(), 0);
  weather.relocate(airport, loadId);
  weather.runOnce();
  return weather;
}

export function stopWeather() {
  weather.relocate(null);
  weather.stop();
  started = false;
}
