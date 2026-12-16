/**
 * Phase D — Data-driven runway geometry placement in the active local ENU frame.
 *
 * Converts published runway endpoint coordinates (`ends.le` and `ends.he`)
 * from `airportCatalogue.js` into Three.js local ENU coordinates relative to
 * the airport's `originFor(airport)` reference frame (`x = east`, `y = up`,
 * `z = south`).
 *
 * Rules enforced:
 *   - Runway midpoint is computed from actual endpoints, NOT assumed at (0,0,0).
 *   - Rendered runway length comes from actual endpoint geometry so thresholds
 *     remain geodetically anchored (critical at EGHI where published length
 *     disagrees with endpoints by -166.4 m).
 *   - Published width, published scalar length, and `DISPUTED` metadata remain
 *     preserved separately for validation and diagnostics.
 */
import { DEG_TO_RAD, FT_TO_M, RAD_TO_DEG, geodeticToEnu, wrap360 } from '../utils/units.js';
import { bearingDeg, distanceMeters } from '../navigation/geo.js';

function defaultOrigin(airport) {
  return {
    latRad: airport.latDeg * DEG_TO_RAD,
    lonRad: airport.lonDeg * DEG_TO_RAD,
    altM: (airport.fieldElevationFt ?? 0) * FT_TO_M,
  };
}

export function computeRunwayGeometry(airport, origin = null) {
  if (!airport) throw new Error('computeRunwayGeometry requires an airport record');
  const resolvedOrigin = origin || defaultOrigin(airport);
  const runway = airport.runways?.[0] ?? airport.runway;
  if (!runway) throw new Error(`Airport "${airport.icao}" has no runway record`);

  const { le, he } = runway.ends || {};
  if (
    !Number.isFinite(le?.latDeg) || !Number.isFinite(le?.lonDeg)
    || !Number.isFinite(he?.latDeg) || !Number.isFinite(he?.lonDeg)
  ) {
    throw new Error(`Airport "${airport.icao}" runway "${runway.designator}" lacks valid endpoint coordinates`);
  }

  // Project both endpoints onto the airport's flat orthometric runway plane
  // (y = 0 at origin.altM = fieldElevationFt) matching JSBSim terrain plane.
  const leEnu = geodeticToEnu(le.latDeg * DEG_TO_RAD, le.lonDeg * DEG_TO_RAD, resolvedOrigin.altM, resolvedOrigin);
  const heEnu = geodeticToEnu(he.latDeg * DEG_TO_RAD, he.lonDeg * DEG_TO_RAD, resolvedOrigin.altM, resolvedOrigin);

  const dx = heEnu.x - leEnu.x;
  const dz = heEnu.z - leEnu.z;
  const lengthM = Math.hypot(dx, dz);
  if (!(lengthM > 0)) {
    throw new Error(`Airport "${airport.icao}" runway "${runway.designator}" has zero endpoint span`);
  }

  // In local ENU: x = east, -z = north. Local -Z aligns with `headingDeg`
  // (le -> he direction) when rotating the runway group by [0, -headingRad, 0].
  const enuHeadingDeg = wrap360(Math.atan2(dx, -dz) * RAD_TO_DEG);
  const enuHeadingRad = enuHeadingDeg * DEG_TO_RAD;

  const centerEnu = {
    x: (leEnu.x + heEnu.x) / 2,
    y: 0,
    z: (leEnu.z + heEnu.z) / 2,
  };

  const geodesicLengthM = distanceMeters(le, he);
  const geodesicHeadingDeg = bearingDeg(le, he);
  const widthM = Number.isFinite(runway.widthM) ? runway.widthM : (runway.widthFt * 0.3048);

  return {
    icao: airport.icao,
    designator: runway.designator,
    surface: runway.surface,
    lighted: runway.lighted,
    widthM,
    lengthM,
    geodesicLengthM,
    publishedLengthM: runway.publishedLengthM ?? null,
    lengthDiscrepancyM: runway.lengthDiscrepancyM ?? null,
    lengthQuality: runway.quality?.length ?? null,
    headingDeg: enuHeadingDeg,
    headingRad: enuHeadingRad,
    geodesicHeadingDeg,
    publishedHeadingDeg: le.headingDegT ?? runway.headingDeg ?? null,
    leEnu,
    heEnu,
    centerEnu,
    ends: { le, he },
  };
}
