/**
 * Geodesic navigation maths — the single implementation.
 *
 * Distance, bearing, destination projection, and runway-centreline
 * along-track/cross-track error, on a spherical earth.
 *
 * This file began life as scripts/flight-test/controller/GeoNav.js, written
 * for the autonomous flight controller. Phase E needs exactly the same maths
 * for Direct-To and flight-plan guidance, so rather than write a second copy —
 * which would be two sets of navigation equations that could silently diverge
 * — it was moved here and GeoNav.js now re-exports it. The flight-test
 * controller is unchanged in behaviour.
 *
 * SPHERICAL, not ellipsoidal. Over the tens of nautical miles a 172 navigates,
 * the great-circle approximation differs from the WGS84 geodesic by well under
 * 0.1%, which is far finer than any navigation display resolves.
 */
const EARTH_RADIUS_M = 6371000;
const DEG = Math.PI / 180;
const RAD = 180 / Math.PI;

export function toRad(deg) {
  return deg * DEG;
}

export function toDeg(rad) {
  return rad * RAD;
}

export function wrap360(deg) {
  return ((deg % 360) + 360) % 360;
}

/** Shortest signed heading difference target - actual in [-180, 180). */
export function headingDiffDeg(targetDeg, actualDeg) {
  return ((targetDeg - actualDeg + 540) % 360) - 180;
}

/** Geodesic distance in metres between two {latDeg, lonDeg} points. */
export function distanceMeters(a, b) {
  const lat1 = toRad(a.latDeg);
  const lat2 = toRad(b.latDeg);
  const dLat = lat2 - lat1;
  const dLon = toRad(b.lonDeg - a.lonDeg);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** True initial bearing in degrees [0, 360) from point a to point b. */
export function bearingDeg(a, b) {
  const lat1 = toRad(a.latDeg);
  const lat2 = toRad(b.latDeg);
  const dLon = toRad(b.lonDeg - a.lonDeg);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return wrap360(toDeg(Math.atan2(y, x)));
}

/** Project a point along true bearing (deg) by distanceM (m). */
export function projectPoint(origin, brgDeg, distanceM) {
  const d = distanceM / EARTH_RADIUS_M;
  const br = toRad(brgDeg);
  const lat1 = toRad(origin.latDeg);
  const lon1 = toRad(origin.lonDeg);

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(br),
  );
  const lon2 =
    lon1 +
    Math.atan2(
      Math.sin(br) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * Math.sin(lat2),
    );
  return { latDeg: toDeg(lat2), lonDeg: toDeg(lon2) };
}

/**
 * Signed along-track and cross-track offsets relative to a runway threshold
 * and true runway heading.
 *   - alongM > 0: past threshold in runway direction (on/beyond runway)
 *   - alongM < 0: short of threshold (on final approach)
 *   - crossM > 0: right of centerline
 *   - crossM < 0: left of centerline
 */
export function runwayRelativePosition(pos, threshold, runwayHeadingDeg) {
  const d = distanceMeters(threshold, pos);
  const brg = bearingDeg(threshold, pos);
  const relAngle = toRad(headingDiffDeg(brg, runwayHeadingDeg));
  return {
    distanceM: d,
    alongM: d * Math.cos(relAngle),
    crossM: d * Math.sin(relAngle),
  };
}


/**
 * Cross-track and along-track distance relative to a LEG (from -> to).
 *
 * Positive cross-track means the aircraft is RIGHT of the desired track,
 * matching the convention a course deviation indicator uses: the needle shows
 * where the course is, so a positive error means fly left to regain it.
 *
 * `alongM` is distance travelled from the leg start measured along the track,
 * so it can exceed the leg length once the aircraft has passed the waypoint —
 * which is exactly what sequencing logic needs to know.
 */
export function legDeviation(pos, from, to) {
  const legBrg = bearingDeg(from, to);
  const legLenM = distanceMeters(from, to);
  const distFromStart = distanceMeters(from, pos);
  const brgFromStart = bearingDeg(from, pos);
  const angle = toRad(brgFromStart - legBrg);
  return {
    desiredTrackDeg: legBrg,
    legLengthM: legLenM,
    crossTrackM: distFromStart * Math.sin(angle),
    alongTrackM: distFromStart * Math.cos(angle),
    remainingM: legLenM - distFromStart * Math.cos(angle),
  };
}
