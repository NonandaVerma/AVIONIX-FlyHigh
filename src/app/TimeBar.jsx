/**
 * Local time and sun state, bottom-right — the counterpart to the titlebar.
 *
 * ── WHY THIS EXISTS ──
 * The day/night cycle made the scene load dark at a field whose local evening
 * it happened to be, and nothing on screen said so. The lighting was correct
 * and completely unexplained, which reads as a rendering fault rather than as
 * a time of day. A simulator that changes what you see without saying why has
 * made itself harder to trust, not more realistic.
 *
 * ── LMT, NOT CLOCK TIME, AND IT SAYS SO ──
 * There is no coordinate-to-timezone mapping in the browser and the airport
 * catalogue carries none, so the time shown is Local Mean Time derived from
 * longitude. That can sit over an hour from a wristwatch once a political
 * timezone and daylight saving are involved.
 *
 * Labelling it `LMT` is not pedantry. This project tags every weather value
 * with where it came from precisely so nothing is mistaken for an observation
 * it is not, and a time is no different: showing a derived time as if it were
 * the local clock would be the same failure in a different costume.
 *
 * The SUN PHASE is the part that actually answers "why is it dark", which is
 * why it sits next to the clock rather than being left to be inferred.
 */
import { useEffect, useState } from 'react';
import { weather } from '../weather/weatherRuntime.js';
import {
  solarPosition, sunTimesLocal, localMeanTimeMs, sunPhase, SUN_PHASE,
} from '../environment/solarPosition.js';

const PHASE_LABEL = {
  [SUN_PHASE.DAY]: 'DAY',
  [SUN_PHASE.CIVIL]: 'CIVIL TWILIGHT',
  [SUN_PHASE.NAUTICAL]: 'NAUTICAL TWILIGHT',
  [SUN_PHASE.ASTRONOMICAL]: 'ASTRO TWILIGHT',
  [SUN_PHASE.NIGHT]: 'NIGHT',
};

/** Milliseconds past midnight to `HH:MM`. */
function hhmm(msPastMidnight) {
  const total = Math.floor(msPastMidnight / 60000);
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${
    String(total % 60).padStart(2, '0')}`;
}

/**
 * Read everything the bar shows from the weather snapshot.
 *
 * Returns null until the engine reports a position — a few hundred
 * milliseconds at startup. Showing a placeholder time would be worse than
 * showing nothing, because a wrong clock is read as information.
 */
function readSunState() {
  const snap = weather.snapshot;
  const lat = snap?.position?.latDeg;
  const lon = snap?.position?.lonDeg;
  const utcMs = snap?.time?.validTimeMs;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(utcMs)) return null;

  const { elevationDeg } = solarPosition(lat, lon, utcMs);
  const { sunriseMs, sunsetMs } = sunTimesLocal(lat, lon, utcMs);

  return {
    utcMs,
    localMs: localMeanTimeMs(lon, utcMs),
    elevationDeg,
    phase: sunPhase(elevationDeg),
    // Null inside the polar circles, where there genuinely is no crossing.
    sunriseLocal: sunriseMs == null ? null : localMeanTimeMs(lon, sunriseMs),
    sunsetLocal: sunsetMs == null ? null : localMeanTimeMs(lon, sunsetMs),
    utcIso: snap.time.validTimeIso,
    rate: snap.time.rate,
  };
}

export function TimeBar() {
  const [s, setS] = useState(() => readSunState());

  useEffect(() => {
    /*
      1 Hz. The engine only produces a snapshot that often, and a clock that
      shows whole minutes has nothing to gain from a faster poll. Recomputing
      sunrise and sunset each tick is a short bisection, not a concern.
    */
    const id = setInterval(() => setS(readSunState()), 1000);
    return () => clearInterval(id);
  }, []);

  if (!s) return null;

  const day = s.phase === SUN_PHASE.DAY;
  const twilight = s.phase === SUN_PHASE.CIVIL || s.phase === SUN_PHASE.NAUTICAL;

  return (
    <aside
      className="timebar"
      data-testid="timebar"
      data-phase={s.phase}
      title={`${s.utcIso} UTC\n`
        + 'Local Mean Time, derived from longitude — not a political timezone, '
        + 'so it can differ from the local clock by an hour or more.'}
    >
      <span className={`tb-phase${day ? ' day' : twilight ? ' twilight' : ' night'}`}>
        {day ? '☀' : '☾'}
      </span>
      <strong data-testid="timebar-local">{hhmm(s.localMs)}</strong>
      <span className="dim tb-unit">LMT</span>

      <span className="tb-sep" />
      <span className="tb-state" data-testid="timebar-phase">{PHASE_LABEL[s.phase]}</span>
      <span className="dim tb-elev" data-testid="timebar-elev">
        sun {s.elevationDeg >= 0 ? '+' : ''}{s.elevationDeg.toFixed(0)}&deg;
      </span>

      {/* Sunrise and sunset, so the pilot can see how long the light has left
          rather than having to watch for it. */}
      <span className="tb-sep" />
      <span className="dim tb-rs" data-testid="timebar-riseset">
        {s.sunriseLocal == null ? '—' : `↑${hhmm(s.sunriseLocal)}`}
        {' '}
        {s.sunsetLocal == null ? '—' : `↓${hhmm(s.sunsetLocal)}`}
      </span>

      {/* Only when the clock is NOT running at real time, so the common case
          stays uncluttered and an accelerated one is never mistaken for it. */}
      {s.rate !== 1 && (
        <span className="tb-rate" data-testid="timebar-rate">{s.rate}&times;</span>
      )}
    </aside>
  );
}
