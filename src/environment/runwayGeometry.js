/**
 * Phase D + OMDB — Data-driven multi-runway geometry placement in the active local ENU frame.
 *
 * Converts published runway endpoint coordinates (`ends.le` and `ends.he`)
 * from `airportCatalogue.js` into Three.js local ENU coordinates relative to
 * the airport's `originFor(airport)` reference frame (`x = east`, `y = up`,
 * `z = south`).
 *
 * Rules enforced:
 *   - Runway midpoint is computed from actual endpoints, NOT assumed at (0,0,0).
 *   - When `endpointConvention === 'DISPLACED_THRESHOLDS'` (e.g. OMDB), the
 *     paved runway geometry extends outward beyond `ends.le` and `ends.he` by
 *     `leExtensionM` and `heExtensionM` so the full paved surface is rendered
 *     while preserving exact threshold coordinates inside `leEnu` / `heEnu`.
 *   - When `DISPUTED` (e.g. EGHI), geometry remains anchored strictly on `le`/`he`
 *     so pavement does not overshoot unconfirmed endpoints.
 *   - Supports multiple runways per airport (`computeRunwaysGeometry()`).
 */
import { DEG_TO_RAD, FT_TO_M, RAD_TO_DEG, geodeticToEnu, wrap360 } from '../utils/units.js';
import { bearingDeg, distanceMeters } from '../navigation/geo.js';
import { ENDPOINT_CONVENTION } from './airportCatalogue.js';
import { getSpawnConfig } from './spawnConfig.js';

function defaultOrigin(airport) {
  return {
    latRad: airport.latDeg * DEG_TO_RAD,
    lonRad: airport.lonDeg * DEG_TO_RAD,
    altM: (airport.fieldElevationFt ?? 0) * FT_TO_M,
  };
}

export function computeSingleRunwayGeometry(airport, runway, origin = null, isPrimary = true) {
  if (!airport) throw new Error('computeSingleRunwayGeometry requires an airport record');
  if (!runway) throw new Error(`Airport "${airport.icao}" has no runway record`);
  const resolvedOrigin = origin || defaultOrigin(airport);

  const { le, he } = runway.ends || {};
  if (
    !Number.isFinite(le?.latDeg) || !Number.isFinite(le?.lonDeg)
    || !Number.isFinite(he?.latDeg) || !Number.isFinite(he?.lonDeg)
  ) {
    throw new Error(`Airport "${airport.icao}" runway "${runway.designator}" lacks valid endpoint coordinates`);
  }

  // Project both source endpoints onto the airport's flat orthometric runway plane
  // (y = 0 at origin.altM = fieldElevationFt) matching JSBSim terrain plane.
  const leEnu = geodeticToEnu(le.latDeg * DEG_TO_RAD, le.lonDeg * DEG_TO_RAD, resolvedOrigin.altM, resolvedOrigin);
  const heEnu = geodeticToEnu(he.latDeg * DEG_TO_RAD, he.lonDeg * DEG_TO_RAD, resolvedOrigin.altM, resolvedOrigin);

  const dx = heEnu.x - leEnu.x;
  const dz = heEnu.z - leEnu.z;
  const thresholdSpanM = Math.hypot(dx, dz);
  if (!(thresholdSpanM > 0)) {
    throw new Error(`Airport "${airport.icao}" runway "${runway.designator}" has zero endpoint span`);
  }

  const ux = dx / thresholdSpanM;
  const uz = dz / thresholdSpanM;
  const leExtensionM = Number.isFinite(runway.leExtensionM) ? runway.leExtensionM : 0;
  const heExtensionM = Number.isFinite(runway.heExtensionM) ? runway.heExtensionM : 0;

  // Full paved runway endpoints (equal to `leEnu`/`heEnu` unless endpoints encode displaced thresholds).
  const paveLeEnu = {
    x: leEnu.x - ux * leExtensionM,
    y: 0,
    z: leEnu.z - uz * leExtensionM,
  };
  const paveHeEnu = {
    x: heEnu.x + ux * heExtensionM,
    y: 0,
    z: heEnu.z + uz * heExtensionM,
  };
  const lengthM = Math.hypot(paveHeEnu.x - paveLeEnu.x, paveHeEnu.z - paveLeEnu.z);

  // In local ENU: x = east, -z = north. Local -Z aligns with `headingDeg`
  // (le -> he direction) when rotating the runway group by [0, -headingRad, 0].
  const enuHeadingDeg = wrap360(Math.atan2(dx, -dz) * RAD_TO_DEG);
  const enuHeadingRad = enuHeadingDeg * DEG_TO_RAD;

  const centerEnu = {
    x: (paveLeEnu.x + paveHeEnu.x) / 2,
    y: 0,
    z: (paveLeEnu.z + paveHeEnu.z) / 2,
  };

  const geodesicLengthM = distanceMeters(le, he);
  const geodesicHeadingDeg = bearingDeg(le, he);
  const widthM = Number.isFinite(runway.widthM) ? runway.widthM : (runway.widthFt * 0.3048);

  return {
    icao: airport.icao,
    designator: runway.designator,
    isPrimary,
    surface: runway.surface,
    lighted: runway.lighted,
    widthM,
    lengthM,
    thresholdSpanM,
    geodesicLengthM,
    publishedLengthM: runway.publishedLengthM ?? null,
    lengthDiscrepancyM: runway.lengthDiscrepancyM ?? null,
    reconciledLengthM: runway.reconciledLengthM ?? runway.derivedLengthM ?? null,
    reconciledDiscrepancyM: runway.reconciledDiscrepancyM ?? runway.lengthDiscrepancyM ?? null,
    lengthQuality: runway.quality?.length ?? null,
    endpointConvention: runway.endpointConvention ?? ENDPOINT_CONVENTION.MISSING,
    leExtensionM,
    heExtensionM,
    headingDeg: enuHeadingDeg,
    headingRad: enuHeadingRad,
    geodesicHeadingDeg,
    publishedHeadingDeg: le.headingDegT ?? runway.headingDeg ?? null,
    leEnu,
    heEnu,
    paveLeEnu,
    paveHeEnu,
    centerEnu,
    ends: { le, he },
  };
}

export function computeRunwaysGeometry(airport, origin = null) {
  if (!airport) throw new Error('computeRunwaysGeometry requires an airport record');
  const runways = Array.isArray(airport.runways) && airport.runways.length
    ? airport.runways
    : (airport.runway ? [airport.runway] : []);
  if (!runways.length) throw new Error(`Airport "${airport.icao}" has no runway record`);

  const spawnCfg = getSpawnConfig(airport);
  const primaryDesignator = spawnCfg?.runwayDesignator ?? runways[0]?.designator ?? null;

  return runways.map((rw, idx) => {
    const isPrimary = primaryDesignator ? rw.designator === primaryDesignator : idx === 0;
    return computeSingleRunwayGeometry(airport, rw, origin, isPrimary);
  });
}

export function computeRunwayGeometry(airport, origin = null, designator = null) {
  if (!airport) throw new Error('computeRunwayGeometry requires an airport record');
  const runways = Array.isArray(airport.runways) && airport.runways.length
    ? airport.runways
    : (airport.runway ? [airport.runway] : []);
  if (!runways.length) throw new Error(`Airport "${airport.icao}" has no runway record`);

  const targetDesignator = designator ?? getSpawnConfig(airport)?.runwayDesignator;
  const runway = (targetDesignator && runways.find((r) => r.designator === targetDesignator))
    ?? runways[0];
  return computeSingleRunwayGeometry(airport, runway, origin, true);
}
