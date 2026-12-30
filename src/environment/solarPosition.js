/**
 * Where the sun actually is, for a real place at a real moment.
 *
 * Implements the NOAA solar position algorithm — the same organisation whose
 * aviation weather this simulator already uses. It is accurate to about
 * 0.01 degrees for years 1800-2100, needs no network, no API key and no data
 * file, and is therefore free in every sense this project cares about.
 *
 * ── WHY THIS IS COMPUTED RATHER THAN FETCHED ──
 * Sun position is deterministic celestial mechanics. There is no observation
 * to be had, no forecast to be wrong, and nothing to tag as stale — which
 * makes it the one part of the environment that is simply CORRECT. That is
 * worth saying out loud in a project where every weather value carries a
 * quality tag: this one does not need one.
 *
 * ── WHAT IT REPLACES ──
 * `WeatherVisuals.jsx` carried `SUN_POSITION`, a hardcoded vector, with the
 * note "Fixed for now — a day/night cycle is a separate feature". Every
 * airport was therefore permanently at local noon: Dubai and Half Moon Bay
 * were lit identically, whatever the clock said.
 *
 * ── UNITS AND CONVENTIONS, STATED ONCE ──
 *   latDeg    +north, degrees
 *   lonDeg    +east, degrees   (NOT the NOAA spreadsheet's +west)
 *   utcMs     milliseconds since the Unix epoch, UTC
 *   elevation degrees above the true horizon, negative when below
 *   azimuth   degrees clockwise from TRUE north (0 N, 90 E, 180 S, 270 W)
 *
 * The longitude sign is the one everybody gets wrong. The original NOAA
 * spreadsheet takes west as positive; every geographic dataset in this
 * project — including `airportCatalogue.js` — takes east as positive. This
 * module uses the latter, and converts internally.
 */

const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

/** Days from the J2000.0 epoch to the Unix epoch. */
const JD_UNIX_EPOCH = 2440587.5;

const sin = (d) => Math.sin(d * DEG);
const cos = (d) => Math.cos(d * DEG);

/** Julian Day from a Unix timestamp. */
export function julianDay(utcMs) {
  return utcMs / 86400000 + JD_UNIX_EPOCH;
}

/**
 * Solar elevation and azimuth.
 *
 * @param {number} latDeg  +north
 * @param {number} lonDeg  +east
 * @param {number} utcMs   Unix epoch milliseconds, UTC
 * @returns {{elevationDeg:number, azimuthDeg:number, declinationDeg:number,
 *            equationOfTimeMin:number, hourAngleDeg:number}}
 */
export function solarPosition(latDeg, lonDeg, utcMs) {
  const jd = julianDay(utcMs);
  // Julian centuries since J2000.0.
  const t = (jd - 2451545) / 36525;

  // Geometric mean longitude and anomaly of the sun, degrees.
  const L0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  const M = 357.52911 + t * (35999.05029 - 0.0001537 * t);

  // Orbital eccentricity, and the equation of centre.
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const C = sin(M) * (1.914602 - t * (0.004817 + 0.000014 * t))
    + sin(2 * M) * (0.019993 - 0.000101 * t)
    + sin(3 * M) * 0.000289;

  const trueLong = L0 + C;

  /*
    Apparent longitude: the true longitude corrected for nutation and
    aberration. Skipping this costs about 0.005 degrees — negligible for
    lighting, but it is two terms, and leaving a known correction out of a
    "correct by construction" module would be a false economy.
  */
  const omega = 125.04 - 1934.136 * t;
  const appLong = trueLong - 0.00569 - 0.00478 * sin(omega);

  // Obliquity of the ecliptic, with the same correction applied.
  const seconds = 21.448 - t * (46.815 + t * (0.00059 - t * 0.001813));
  const obliq0 = 23 + (26 + seconds / 60) / 60;
  const obliq = obliq0 + 0.00256 * cos(omega);

  const declinationDeg = Math.asin(sin(obliq) * sin(appLong)) * RAD;

  /*
    Equation of time, in minutes — the difference between apparent (sundial)
    and mean (clock) solar time. It swings about +/-16 minutes over a year,
    which is the difference between the sun being up and not being up near
    sunrise. It is not an optional refinement.
  */
  const y = Math.tan((obliq / 2) * DEG) ** 2;
  const eqTime = 4 * RAD * (
    y * sin(2 * L0)
    - 2 * e * sin(M)
    + 4 * e * y * sin(M) * cos(2 * L0)
    - 0.5 * y * y * sin(4 * L0)
    - 1.25 * e * e * sin(2 * M)
  );

  // Minutes past UTC midnight.
  const utcMinutes = ((utcMs % 86400000) + 86400000) % 86400000 / 60000;

  /*
    True solar time. The `+ 4 * lonDeg` term is where the east-positive
    convention is honoured: four minutes of solar time per degree of
    longitude, eastward meaning the sun arrives earlier.
  */
  const trueSolarMin = (utcMinutes + eqTime + 4 * lonDeg + 1440) % 1440;

  // Hour angle: 0 at solar noon, negative in the morning.
  let hourAngleDeg = trueSolarMin / 4 - 180;
  if (hourAngleDeg < -180) hourAngleDeg += 360;

  const cosZenith = sin(latDeg) * sin(declinationDeg)
    + cos(latDeg) * cos(declinationDeg) * cos(hourAngleDeg);
  const zenithDeg = Math.acos(Math.min(1, Math.max(-1, cosZenith))) * RAD;
  const trueElevation = 90 - zenithDeg;

  /*
    Atmospheric refraction lifts the sun visually, by about 34 arc-minutes at
    the horizon and almost nothing overhead. It is why the sun appears to rise
    before it geometrically has — and it is the whole reason a "sunrise" time
    is not simply when elevation crosses zero.
  */
  const elevationDeg = trueElevation + refractionDeg(trueElevation);

  /*
    Azimuth, clockwise from true north. The `acos` is symmetric about the
    meridian, so the hour angle decides which side: afternoon is west.
  */
  let azimuthDeg;
  const denom = cos(latDeg) * sin(zenithDeg);
  if (Math.abs(denom) < 1e-9) {
    // Directly overhead or at a pole — azimuth is undefined; pick south.
    azimuthDeg = 180;
  } else {
    const cosAz = (sin(latDeg) * cos(zenithDeg) - sin(declinationDeg)) / denom;
    const az = Math.acos(Math.min(1, Math.max(-1, cosAz))) * RAD;
    /*
      AFTERNOON (hour angle positive) is the `+ 180` branch; morning is
      `540 -`. These were the wrong way round in the first draft, and note
      what did NOT catch it: at solar noon both branches give 180, so the
      "sun is due south at noon" test passed happily. Only a sunrise or
      sunset azimuth distinguishes them — which is why that test exists.
    */
    azimuthDeg = hourAngleDeg > 0 ? (az + 180) % 360 : (540 - az) % 360;
  }

  return {
    elevationDeg,
    azimuthDeg,
    declinationDeg,
    equationOfTimeMin: eqTime,
    hourAngleDeg,
  };
}

/**
 * Apparent lift from atmospheric refraction, in degrees.
 *
 * The piecewise form is NOAA's. Below about -0.575 degrees the model is
 * extrapolation rather than measurement, which is why it is capped: a
 * refraction term that kept growing underground would quietly turn deep night
 * into a permanent dim twilight.
 */
export function refractionDeg(trueElevationDeg) {
  const e = trueElevationDeg;
  if (e > 85) return 0;
  const te = Math.tan(e * DEG);
  let r;
  if (e > 5) {
    r = 58.1 / te - 0.07 / te ** 3 + 0.000086 / te ** 5;
  } else if (e > -0.575) {
    r = 1735 + e * (-518.2 + e * (103.4 + e * (-12.79 + e * 0.711)));
  } else {
    r = -20.772 / te;
  }
  return r / 3600;
}

/**
 * Named lighting phases, by solar elevation.
 *
 * The twilight boundaries are the standard astronomical definitions, not
 * invented thresholds, so "civil twilight" here means what it means in an
 * aviation context — and `CIVIL` is precisely the band in which an airport's
 * lights are required and a VFR pilot is running out of legal daylight.
 */
export const SUN_PHASE = {
  DAY: 'DAY',                  // sun up
  CIVIL: 'CIVIL',              // 0 to -6: lights on, horizon still visible
  NAUTICAL: 'NAUTICAL',        // -6 to -12: horizon going
  ASTRONOMICAL: 'ASTRONOMICAL', // -12 to -18: effectively dark
  NIGHT: 'NIGHT',              // below -18
};

export function sunPhase(elevationDeg) {
  if (elevationDeg > 0) return SUN_PHASE.DAY;
  if (elevationDeg > -6) return SUN_PHASE.CIVIL;
  if (elevationDeg > -12) return SUN_PHASE.NAUTICAL;
  if (elevationDeg > -18) return SUN_PHASE.ASTRONOMICAL;
  return SUN_PHASE.NIGHT;
}

/**
 * Is it dark enough that lights matter?
 *
 * Uses civil twilight rather than "sun below the horizon", because that is
 * the point at which airport lighting is actually switched on, and it keeps
 * every lighting decision in the simulator keyed to one agreed moment rather
 * than to several slightly different ones.
 */
export const isDark = (elevationDeg) => elevationDeg <= 0;

/**
 * A unit direction vector for the sun, in the scene's local ENU frame.
 *
 * x east, y up, z... note the sign: three.js uses a right-handed Y-up frame
 * in which +z points SOUTH when +x is east. Getting this wrong puts the sun
 * in the right place at the wrong time of day, which looks plausible and is
 * extremely hard to notice.
 */
export function sunVector(elevationDeg, azimuthDeg) {
  const el = elevationDeg * DEG;
  const az = azimuthDeg * DEG;
  const horizontal = Math.cos(el);
  return {
    x: horizontal * Math.sin(az),
    y: Math.sin(el),
    z: -horizontal * Math.cos(az),
  };
}

/**
 * Find a horizon crossing by bisection.
 *
 * Solving for sunrise analytically needs an iterative correction anyway,
 * because declination and the equation of time both move during the day.
 * Bisecting the actual elevation function is simpler, has no special cases,
 * and is automatically consistent with whatever `solarPosition` reports —
 * which matters more here than speed, since this runs once per scene load.
 *
 * @returns {number|null} epoch ms, or null if the sun does not cross
 *   (polar day or polar night — a real condition, not an error)
 */
export function findHorizonCrossing(latDeg, lonDeg, fromMs, toMs, rising) {
  const el = (ms) => solarPosition(latDeg, lonDeg, ms).elevationDeg;

  // Scan coarsely for a bracket, then bisect it.
  const stepMs = 10 * 60000;
  let prevMs = fromMs;
  let prev = el(prevMs);
  for (let ms = fromMs + stepMs; ms <= toMs; ms += stepMs) {
    const cur = el(ms);
    const crossed = rising ? (prev <= 0 && cur > 0) : (prev > 0 && cur <= 0);
    if (crossed) {
      let lo = prevMs; let hi = ms;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        const up = el(mid) > 0;
        if (up === rising) hi = mid; else lo = mid;
      }
      return (lo + hi) / 2;
    }
    prevMs = ms; prev = cur;
  }
  return null;
}

/**
 * Solar noon — the moment the sun is highest.
 *
 * Found by search rather than computed, for the same reason as the horizon
 * crossings: it stays automatically consistent with whatever `solarPosition`
 * reports, including the equation of time.
 *
 * Provided because the obvious shortcut is WRONG. Taking the midpoint of
 * sunrise and sunset looks right and fails badly away from Greenwich: at a
 * western-hemisphere field the sunrise and sunset falling inside one UTC day
 * belong to DIFFERENT LOCAL days, so their midpoint lands near local
 * midnight. That mistake produced a "noon" screenshot of a pitch-black sky
 * with the sun 75 degrees below the horizon.
 */
export function solarNoon(latDeg, lonDeg, utcMs, searchHours = 24) {
  const start = utcMs - (searchHours / 2) * 3600000;
  let bestMs = start;
  let best = -Infinity;
  for (let m = 0; m <= searchHours * 60; m += 2) {
    const ms = start + m * 60000;
    const e = solarPosition(latDeg, lonDeg, ms).elevationDeg;
    if (e > best) { best = e; bestMs = ms; }
  }
  // Refine to the minute around the coarse peak.
  for (let m = -3; m <= 3; m += 0.05) {
    const ms = bestMs + m * 60000;
    const e = solarPosition(latDeg, lonDeg, ms).elevationDeg;
    if (e > best) { best = e; bestMs = ms; }
  }
  return { noonMs: bestMs, maxElevationDeg: best };
}

/**
 * Local MEAN time at a longitude, as milliseconds past local midnight.
 *
 * Derived from longitude, not from a timezone database — the browser has no
 * coordinate-to-timezone mapping and the airport catalogue carries none.
 * Fifteen degrees of longitude is one hour.
 *
 * ── CALL IT WHAT IT IS ──
 * This is Local Mean Time, not clock time. A political timezone can sit up to
 * about an hour from its meridian and daylight saving adds another, so this
 * can differ from a wristwatch by over an hour.
 *
 * It is still the right thing to show beside a sun position, because it is the
 * time the SUN keeps: 12:00 LMT is the sun near its highest, which is exactly
 * the question a pilot looking at a dark sky is asking. Anything displaying it
 * must label it LMT rather than implying it is the local clock.
 */
export function localMeanTimeMs(lonDeg, utcMs) {
  const local = utcMs + (lonDeg / 15) * 3600000;
  return ((local % 86400000) + 86400000) % 86400000;
}

/**
 * Sunrise and sunset for the local day AROUND `utcMs`, anchored on solar noon.
 *
 * Prefer this to `sunTimes` for anything user-facing. `sunTimes` works on a
 * UTC day, and for a field far from Greenwich the two crossings inside one UTC
 * day belong to different LOCAL days — at KHAF that produced a "solar noon" in
 * the middle of the night. Anchoring on the real solar noon and looking half a
 * day either side removes the ambiguity entirely.
 */
export function sunTimesLocal(latDeg, lonDeg, utcMs) {
  const { noonMs } = solarNoon(latDeg, lonDeg, utcMs);
  const half = 12 * 3600000;
  return {
    noonMs,
    sunriseMs: findHorizonCrossing(latDeg, lonDeg, noonMs - half, noonMs, true),
    sunsetMs: findHorizonCrossing(latDeg, lonDeg, noonMs, noonMs + half, false),
  };
}

/**
 * Sunrise and sunset for the UTC DAY containing `utcMs`.
 *
 * Note the unit: a UTC day, not a local one. For a field far from Greenwich
 * the two crossings returned here can belong to different LOCAL days — at
 * KHAF (122 W) a UTC day runs from mid-afternoon to mid-afternoon local. The
 * values are correct; the caller has to know which local day each belongs to.
 * See `solarNoon` for the trap this creates.
 *
 * Either may be null, which is a real answer rather than a failure: inside
 * the polar circles there are days with no sunrise and days with no sunset.
 */
export function sunTimes(latDeg, lonDeg, utcMs) {
  const dayStart = Math.floor(utcMs / 86400000) * 86400000;
  const dayEnd = dayStart + 86400000;
  return {
    sunriseMs: findHorizonCrossing(latDeg, lonDeg, dayStart, dayEnd, true),
    sunsetMs: findHorizonCrossing(latDeg, lonDeg, dayStart, dayEnd, false),
  };
}
