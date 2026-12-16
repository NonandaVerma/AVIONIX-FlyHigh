/**
 * Phase D — Geospatial aircraft spawn calculation.
 *
 * Computes the aircraft's initial geodetic latitude, longitude, true heading,
 * orthometric terrain elevation, and local ENU position strictly along the
 * selected airport's endpoint-defined runway centreline — never from the ARP.
 */
import { DEG_TO_RAD, FT_TO_M, geodeticToEnu, wrap360 } from '../utils/units.js';
import { bearingDeg, distanceMeters, projectPoint, runwayRelativePosition } from '../navigation/geo.js';
import { getSpawnConfig } from './spawnConfig.js';

export function computeAirportSpawn(airport, overrideConfig = null) {
  if (!airport) throw new Error('computeAirportSpawn requires an airport record');
  const cfg = overrideConfig || getSpawnConfig(airport);
  const runway = airport.runways?.find((r) => r.designator === cfg.runwayDesignator)
    ?? airport.runways?.[0]
    ?? airport.runway;

  if (!runway?.ends?.le || !runway?.ends?.he) {
    throw new Error(`Airport "${airport.icao}" lacks valid runway endpoints for spawn`);
  }

  const startEnd = cfg.referenceEnd === 'he' ? runway.ends.he : runway.ends.le;
  const farEnd = cfg.referenceEnd === 'he' ? runway.ends.le : runway.ends.he;

  if (!Number.isFinite(startEnd.latDeg) || !Number.isFinite(startEnd.lonDeg)
      || !Number.isFinite(farEnd.latDeg) || !Number.isFinite(farEnd.lonDeg)) {
    throw new Error(`Airport "${airport.icao}" has incomplete endpoint coordinates`);
  }

  const endpointSpanM = distanceMeters(startEnd, farEnd);
  const alongTrackOffsetM = Number.isFinite(cfg.alongTrackOffsetM) ? cfg.alongTrackOffsetM : 50;
  const lateralOffsetM = Number.isFinite(cfg.lateralOffsetM) ? cfg.lateralOffsetM : 0;
  const widthM = Number.isFinite(runway.widthM) ? runway.widthM : (runway.widthFt * 0.3048);

  if (alongTrackOffsetM < 0 || alongTrackOffsetM >= endpointSpanM) {
    throw new Error(
      `Spawn alongTrackOffsetM (${alongTrackOffsetM} m) out of runway bounds [0, ${endpointSpanM.toFixed(1)} m) at ${airport.icao}`,
    );
  }
  if (Math.abs(lateralOffsetM) > widthM / 2) {
    throw new Error(
      `Spawn lateralOffsetM (${lateralOffsetM} m) exceeds runway half-width (${(widthM / 2).toFixed(1)} m) at ${airport.icao}`,
    );
  }

  // Exact great-circle true heading along the physical endpoint centreline so
  // JSBSim initial yaw (`ic/psi-true-deg`) matches rendered runway alignment.
  const runwayHeadingDeg = bearingDeg(startEnd, farEnd);

  // Project along-track from the reference endpoint, then optional cross-track.
  const centerPoint = projectPoint(startEnd, runwayHeadingDeg, alongTrackOffsetM);
  const spawnPoint = lateralOffsetM !== 0
    ? projectPoint(centerPoint, wrap360(runwayHeadingDeg + 90), lateralOffsetM)
    : centerPoint;

  const origin = {
    latRad: airport.latDeg * DEG_TO_RAD,
    lonRad: airport.lonDeg * DEG_TO_RAD,
    altM: (airport.fieldElevationFt ?? 0) * FT_TO_M,
  };
  const enu = geodeticToEnu(
    spawnPoint.latDeg * DEG_TO_RAD,
    spawnPoint.lonDeg * DEG_TO_RAD,
    origin.altM,
    origin,
  );
  const runwayRelative = runwayRelativePosition(spawnPoint, startEnd, runwayHeadingDeg);

  return {
    icao: airport.icao,
    runwayDesignator: runway.designator,
    runwayDirectionIdent: cfg.runwayDirectionIdent ?? startEnd.ident,
    referenceEnd: cfg.referenceEnd,
    alongTrackOffsetM,
    lateralOffsetM,
    latDeg: spawnPoint.latDeg,
    lonDeg: spawnPoint.lonDeg,
    fieldElevationFt: airport.fieldElevationFt,
    runwayHeadingDeg,
    altitudeReference: cfg.altitudeReference || 'AIRPORT_FIELD_ELEVATION_FT',
    enu,
    runwayRelative,
    source: cfg.source || 'DERIVED_FROM_RUNWAY_ENDPOINTS',
    quality: cfg.quality || 'DERIVED',
    lengthQuality: runway.quality?.length ?? null,
    notes: cfg.notes ?? null,
  };
}
