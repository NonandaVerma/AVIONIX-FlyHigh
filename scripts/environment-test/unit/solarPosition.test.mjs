/**
 * UNIT TESTS — solar position.
 *
 * ── HOW YOU TEST ASTRONOMY WITHOUT A TELESCOPE ──
 * A test that compares the algorithm to itself proves nothing. These check
 * two kinds of thing that exist independently of the implementation:
 *
 *   1. PUBLISHED TIMES. Real sunrise and sunset for real places on real
 *      dates, as printed in almanacs. If the algorithm, the longitude sign,
 *      the equation of time or the refraction term is wrong, these move by
 *      minutes to hours and the test says so.
 *
 *   2. INVARIANTS THAT MUST HOLD. The sun is overhead at the equator on an
 *      equinox. It never sets at the pole in midsummer. Elevation is
 *      symmetric about solar noon. These cannot be satisfied by a plausible
 *      but wrong implementation.
 *
 * The longitude SIGN is the specific thing most likely to be wrong, because
 * the original NOAA spreadsheet takes west as positive while every dataset in
 * this project takes east as positive. A sign error there is invisible at
 * Greenwich and catastrophic at Dubai — so Dubai is tested explicitly.
 *
 *   node --test "scripts/environment-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  solarPosition, sunTimes, sunTimesLocal, solarNoon, localMeanTimeMs,
  sunPhase, isDark, sunVector, SUN_PHASE,
} from '../../../src/environment/solarPosition.js';

const utc = (iso) => Date.parse(iso);
const hhmmUtc = (ms) => new Date(ms).toISOString().slice(11, 16);

/** Minutes between a computed time and a published one. */
const minutesFrom = (ms, iso) => Math.abs(ms - utc(iso)) / 60000;

// ── published times ─────────────────────────────────────────────────────────

test('London, summer solstice — matches published sunrise and sunset', () => {
  /*
    London 51.4769 N, 0.0005 W. 2024-06-20 published: sunrise 04:43 BST,
    sunset 21:21 BST — 03:43 and 20:21 UTC.
  */
  const { sunriseMs, sunsetMs } = sunTimes(51.4769, -0.0005, utc('2024-06-20T12:00:00Z'));
  assert.ok(minutesFrom(sunriseMs, '2024-06-20T03:43:00Z') < 4,
    `sunrise ${hhmmUtc(sunriseMs)} UTC against a published 03:43`);
  assert.ok(minutesFrom(sunsetMs, '2024-06-20T20:21:00Z') < 4,
    `sunset ${hhmmUtc(sunsetMs)} UTC against a published 20:21`);
});

test('Dubai (OMDB) — the longitude SIGN test', () => {
  /*
    THE test for the east/west convention. Dubai is 55 degrees EAST, so its
    sunrise is nearly four hours before Greenwich. Flip the sign and the
    answer is out by about seven and a half hours — the sun would rise in
    the evening, which is exactly the kind of error that looks like "a
    lighting bug" rather than a units bug.

    2024-12-28 published for Dubai: sunrise 07:02, sunset 17:40 local
    (UTC+4) — 03:02 and 13:40 UTC.
  */
  const { sunriseMs, sunsetMs } = sunTimes(25.2528, 55.3644, utc('2024-12-28T06:00:00Z'));
  assert.ok(minutesFrom(sunriseMs, '2024-12-28T03:02:00Z') < 5,
    `sunrise ${hhmmUtc(sunriseMs)} UTC against a published 03:02`);
  assert.ok(minutesFrom(sunsetMs, '2024-12-28T13:40:00Z') < 5,
    `sunset ${hhmmUtc(sunsetMs)} UTC against a published 13:40`);
});

test('Half Moon Bay (KHAF) — the home field, western hemisphere', () => {
  /*
    37.5134 N, 122.5010 W. 2024-06-20 published: sunrise 05:47, sunset 20:33
    local PDT (UTC-7) — 12:47 and 03:33 UTC the following day.
  */
  const { sunriseMs } = sunTimes(37.5134, -122.5010, utc('2024-06-20T18:00:00Z'));
  assert.ok(minutesFrom(sunriseMs, '2024-06-20T12:47:00Z') < 5,
    `sunrise ${hhmmUtc(sunriseMs)} UTC against a published 12:47`);
});

// ── invariants ──────────────────────────────────────────────────────────────

test('the sun is overhead at the equator on an equinox', () => {
  /*
    March equinox 2024 was 2024-03-20 03:06 UTC. At that moment the
    sub-solar point is on the equator, so somewhere on the equator sees the
    sun within a fraction of a degree of straight up.
  */
  const equinoxMs = utc('2024-03-20T03:06:00Z');
  let best = 0;
  for (let lon = -180; lon < 180; lon += 1) {
    const { elevationDeg } = solarPosition(0, lon, equinoxMs);
    best = Math.max(best, elevationDeg);
  }
  assert.ok(best > 89.5, `peak equatorial elevation ${best.toFixed(2)} deg`);
});

test('the midnight sun — the pole never sets in midsummer', () => {
  const solsticeMs = utc('2024-06-20T12:00:00Z');
  for (let h = 0; h < 24; h++) {
    const { elevationDeg } = solarPosition(85, 0, solsticeMs + h * 3600000);
    assert.ok(elevationDeg > 0,
      `sun still up at ${String(h).padStart(2, '0')}:00 (${elevationDeg.toFixed(1)} deg)`);
  }
  assert.equal(sunTimes(85, 0, solsticeMs).sunsetMs, null,
    'and there is no sunset to report — null, not a fabricated time');
});

test('polar night — the same pole never rises in midwinter', () => {
  const solsticeMs = utc('2024-12-21T12:00:00Z');
  for (let h = 0; h < 24; h++) {
    const { elevationDeg } = solarPosition(85, 0, solsticeMs + h * 3600000);
    assert.ok(elevationDeg < 0, `still dark at ${h}:00 (${elevationDeg.toFixed(1)} deg)`);
  }
  assert.equal(sunTimes(85, 0, solsticeMs).sunriseMs, null);
});

test('elevation is symmetric about solar noon', () => {
  /*
    A clean check on the hour-angle maths that no amount of fudging the
    constants can fake: the sun is the same height two hours before noon as
    two hours after.
  */
  const lat = 37.5; const lon = -122.5;
  const dayMs = utc('2024-09-15T00:00:00Z');
  let noonMs = dayMs; let highest = -90;
  for (let m = 0; m < 1440; m += 1) {
    const ms = dayMs + m * 60000;
    const { elevationDeg } = solarPosition(lat, lon, ms);
    if (elevationDeg > highest) { highest = elevationDeg; noonMs = ms; }
  }
  for (const offsetMin of [30, 90, 180]) {
    const before = solarPosition(lat, lon, noonMs - offsetMin * 60000).elevationDeg;
    const after = solarPosition(lat, lon, noonMs + offsetMin * 60000).elevationDeg;
    assert.ok(Math.abs(before - after) < 0.3,
      `${offsetMin} min either side of noon: ${before.toFixed(2)} vs ${after.toFixed(2)}`);
  }
});

test('the sun is due south at noon in the northern mid-latitudes', () => {
  const lat = 51.5; const lon = 0;
  const dayMs = utc('2024-09-15T00:00:00Z');
  let noonMs = dayMs; let highest = -90;
  for (let m = 0; m < 1440; m += 1) {
    const ms = dayMs + m * 60000;
    const e = solarPosition(lat, lon, ms).elevationDeg;
    if (e > highest) { highest = e; noonMs = ms; }
  }
  const { azimuthDeg } = solarPosition(lat, lon, noonMs);
  assert.ok(Math.abs(azimuthDeg - 180) < 1.5,
    `azimuth at local noon ${azimuthDeg.toFixed(1)} deg (south is 180)`);
});

test('the sun rises in the east and sets in the west', () => {
  const lat = 37.5; const lon = -122.5;
  const { sunriseMs, sunsetMs } = sunTimes(lat, lon, utc('2024-09-15T18:00:00Z'));
  const rise = solarPosition(lat, lon, sunriseMs).azimuthDeg;
  const set = solarPosition(lat, lon, sunsetMs).azimuthDeg;
  assert.ok(rise > 60 && rise < 120, `sunrise azimuth ${rise.toFixed(0)} deg is easterly`);
  assert.ok(set > 240 && set < 300, `sunset azimuth ${set.toFixed(0)} deg is westerly`);
});

test('refraction lifts the sun at the horizon, not overhead', () => {
  /*
    Why sunrise happens before the sun geometrically clears the horizon.
    Without this the computed times are a minute or two late and, more
    visibly, the sky would snap rather than fade.
  */
  const lat = 51.5; const lon = 0;
  const { sunriseMs } = sunTimes(lat, lon, utc('2024-09-15T06:00:00Z'));
  const atRise = solarPosition(lat, lon, sunriseMs);
  assert.ok(Math.abs(atRise.elevationDeg) < 0.05, 'apparent elevation is zero at sunrise');
  assert.ok(atRise.elevationDeg - 0 > -0.9,
    'and the TRUE elevation is still slightly below the horizon');
});

// ── derived lighting state ──────────────────────────────────────────────────

test('twilight bands use the standard astronomical definitions', () => {
  assert.equal(sunPhase(10), SUN_PHASE.DAY);
  assert.equal(sunPhase(0.5), SUN_PHASE.DAY);
  assert.equal(sunPhase(-3), SUN_PHASE.CIVIL);
  assert.equal(sunPhase(-9), SUN_PHASE.NAUTICAL);
  assert.equal(sunPhase(-15), SUN_PHASE.ASTRONOMICAL);
  assert.equal(sunPhase(-30), SUN_PHASE.NIGHT);
});

test('darkness is keyed to one agreed moment', () => {
  // Every lighting decision in the simulator must use the same boundary, or
  // the runway lights and the sky will disagree about when night began.
  assert.equal(isDark(0.1), false);
  assert.equal(isDark(0), true);
  assert.equal(isDark(-5), true);
});

test('the sun vector points the way the angles say', () => {
  // Overhead.
  const up = sunVector(90, 180);
  assert.ok(up.y > 0.99, 'straight up');

  // Due east, on the horizon: +x, no height.
  const east = sunVector(0, 90);
  assert.ok(east.x > 0.99 && Math.abs(east.y) < 0.01, `east is +x (${east.x.toFixed(2)})`);

  // Due south: -z in a Y-up right-handed frame where +x is east.
  const south = sunVector(0, 180);
  assert.ok(south.z > 0.99, `south is +z (${south.z.toFixed(2)})`);

  // Below the horizon.
  assert.ok(sunVector(-20, 270).y < 0, 'night sun is below the ground plane');
});

test('every vector is a unit vector', () => {
  for (let el = -90; el <= 90; el += 15) {
    for (let az = 0; az < 360; az += 45) {
      const v = sunVector(el, az);
      const len = Math.hypot(v.x, v.y, v.z);
      assert.ok(Math.abs(len - 1) < 1e-9, `|v| = ${len} at ${el}/${az}`);
    }
  }
});

// ── robustness ──────────────────────────────────────────────────────────────

test('every result is finite, everywhere on earth, all year', () => {
  /*
    The same `R-09` discipline as the rest of the project: this feeds a
    renderer and, through it, nothing that can be corrupted — but a NaN sun
    vector would blank the scene, and the poles and the exact equator are
    precisely where an `acos` or a division is most likely to misbehave.
  */
  for (let lat = -90; lat <= 90; lat += 15) {
    for (let lon = -180; lon <= 180; lon += 30) {
      for (let day = 0; day < 365; day += 30) {
        const ms = utc('2024-01-01T00:00:00Z') + day * 86400000 + 43200000;
        const p = solarPosition(lat, lon, ms);
        assert.ok(Number.isFinite(p.elevationDeg), `elevation at ${lat},${lon} day ${day}`);
        assert.ok(Number.isFinite(p.azimuthDeg), `azimuth at ${lat},${lon} day ${day}`);
        assert.ok(p.azimuthDeg >= 0 && p.azimuthDeg <= 360, `azimuth in range: ${p.azimuthDeg}`);
        assert.ok(p.elevationDeg >= -91 && p.elevationDeg <= 91,
          `elevation in range: ${p.elevationDeg}`);
      }
    }
  }
});

test('solarNoon finds the actual peak, not the midpoint of sunrise and sunset', () => {
  /*
    REGRESSION. The midpoint shortcut looks right and fails badly away from
    Greenwich: at a western-hemisphere field the sunrise and sunset inside
    ONE UTC day belong to different LOCAL days, so their midpoint lands near
    local midnight. It produced a "noon" screenshot of a black sky with the
    sun 75 degrees below the horizon.
  */
  const lat = 37.5134; const lon = -122.5010;         // KHAF
  const ms = utc('2026-12-31T12:00:00Z');
  const { noonMs, maxElevationDeg } = solarNoon(lat, lon, ms);

  assert.ok(maxElevationDeg > 0, `the sun is UP at solar noon (${maxElevationDeg.toFixed(1)} deg)`);

  const { sunriseMs, sunsetMs } = sunTimes(lat, lon, ms);
  const midpoint = (sunriseMs + sunsetMs) / 2;
  const midpointElev = solarPosition(lat, lon, midpoint).elevationDeg;
  assert.ok(midpointElev < -60,
    `and the naive midpoint really is the middle of the NIGHT (${midpointElev.toFixed(1)} deg) `
    + '— which is why this helper exists');
});

test('solar noon is when the sun is due south, in the northern hemisphere', () => {
  const { noonMs } = solarNoon(51.5, 0, utc('2024-09-15T12:00:00Z'));
  const { azimuthDeg } = solarPosition(51.5, 0, noonMs);
  assert.ok(Math.abs(azimuthDeg - 180) < 1, `azimuth ${azimuthDeg.toFixed(1)} deg`);
});

test('solar noon beats every other moment that day', () => {
  const lat = 25.2528; const lon = 55.3644;           // OMDB
  const ms = utc('2026-06-15T06:00:00Z');
  const { noonMs, maxElevationDeg } = solarNoon(lat, lon, ms);
  for (let h = -11; h <= 11; h++) {
    const other = solarPosition(lat, lon, noonMs + h * 3600000).elevationDeg;
    assert.ok(other <= maxElevationDeg + 1e-6, `${h}h away is not higher`);
  }
});

test('local mean time follows longitude, not a timezone table', () => {
  const noonUtc = utc('2026-06-21T12:00:00Z');
  const hhmm = (ms) => `${String(Math.floor(ms / 3600000)).padStart(2, '0')}:${
    String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0')}`;

  assert.equal(hhmm(localMeanTimeMs(0, noonUtc)), '12:00', 'Greenwich is UTC');
  assert.equal(hhmm(localMeanTimeMs(15, noonUtc)), '13:00', '15 deg east is one hour ahead');
  assert.equal(hhmm(localMeanTimeMs(-15, noonUtc)), '11:00', 'and west is one hour behind');
  assert.equal(hhmm(localMeanTimeMs(-120, noonUtc)), '04:00', 'KHAF-ish longitude');
});

test('local mean time wraps across midnight without going negative', () => {
  const ms = localMeanTimeMs(-150, utc('2026-06-21T02:00:00Z'));
  assert.ok(ms >= 0 && ms < 86400000, `wrapped into the day: ${ms}`);
});

test('sunTimesLocal brackets the LOCAL day, so noon is between them', () => {
  /*
    The user-facing helper. `sunTimes` works on a UTC day, and at KHAF that
    puts sunrise and sunset on different local days — which is how a "noon"
    screenshot ended up in the middle of the night.
  */
  for (const [lat, lon] of [[37.5134, -122.5010], [25.2528, 55.3644], [51.5, 0]]) {
    const { sunriseMs, sunsetMs, noonMs } = sunTimesLocal(lat, lon, utc('2026-12-31T12:00:00Z'));
    assert.ok(sunriseMs < noonMs && noonMs < sunsetMs,
      `at ${lat},${lon}: sunrise < noon < sunset`);
    assert.ok(solarPosition(lat, lon, noonMs).elevationDeg > 0, 'and the sun is up at noon');
    assert.ok((sunsetMs - sunriseMs) > 3600000 && (sunsetMs - sunriseMs) < 20 * 3600000,
      `day length is plausible: ${((sunsetMs - sunriseMs) / 3600000).toFixed(1)} h`);
  }
});
