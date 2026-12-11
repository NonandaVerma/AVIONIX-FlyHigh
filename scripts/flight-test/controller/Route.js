/**
 * Configurable geographical flight routes anchored on verified KHAF airport
 * coordinates from `src/environment/airports.js`.
 */
import { KHAF } from '../../../src/environment/airports.js';
import { distanceMeters, projectPoint, wrap360 } from './GeoNav.js';

export function buildKhafRunwayApproachFixes(airport = KHAF) {
  const rwy12 = airport.runway.ends.le;
  const headingDeg = airport.runway.headingDeg; // 137°T
  const reciprocalDeg = wrap360(headingDeg + 180); // 317°T
  const crossRightDeg = wrap360(headingDeg + 90); // 227°T (SW / offshore)
  const crossLeftDeg = wrap360(headingDeg - 90); // 047°T (NE / onshore)

  const threshold = {
    latDeg: rwy12.latDeg,
    lonDeg: rwy12.lonDeg,
    elevFt: rwy12.elevFt,
    headingDeg,
  };

  // Aimpoint: 350 m past RWY 12 physical end (~117 m past the 763 ft displaced threshold)
  const aimpoint = {
    ...projectPoint(threshold, headingDeg, 350),
    elevFt: rwy12.elevFt,
  };

  // Final Approach Fix: 7.5 km NW on RWY 12 extended centerline
  const faf = projectPoint(threshold, reciprocalDeg, 7500);
  // Base-to-final setup point: 10.0 km NW, 4.5 km NE (onshore coast)
  const cl10 = projectPoint(threshold, reciprocalDeg, 10000);
  const baseEntry = projectPoint(cl10, crossLeftDeg, 4500);

  return { threshold, aimpoint, faf, baseEntry, crossRightDeg, reciprocalDeg };
}

/**
 * Primary 50-100 km Half Moon Bay coastal + Santa Cruz Mountains route (~91.6 km).
 * All landmark coordinates come from verified USGS/GNIS data and KHAF airport data.
 */
export function createKhafCoastalMountainRoute() {
  const fixes = buildKhafRunwayApproachFixes(KHAF);

  const waypoints = [
    {
      id: 'WP1',
      name: 'San Gregorio State Beach (Pacific Coast)',
      latDeg: 37.3231,
      lonDeg: -122.4020,
      targetAltFt: 2500,
      targetIasKt: 105,
      arrivalRadiusM: 1200,
      terrainType: 'coastal',
      captureScreenshot: true,
    },
    {
      id: 'WP2',
      name: 'Windy Hill (Santa Cruz Mountains)',
      latDeg: 37.3627,
      lonDeg: -122.2244,
      targetAltFt: 3500, // ~1,580 ft clearance above 1,919 ft summit
      targetIasKt: 105,
      arrivalRadiusM: 1200,
      terrainType: 'mountainous',
      captureScreenshot: true,
    },
    {
      id: 'WP3',
      name: 'Kings Mountain Ridge (Santa Cruz Mountains)',
      latDeg: 37.4397,
      lonDeg: -122.3239,
      targetAltFt: 3200,
      targetIasKt: 108,
      arrivalRadiusM: 1200,
      terrainType: 'mountainous',
      captureScreenshot: false,
    },
    {
      id: 'WP4',
      name: 'Montara Mountain North Peak',
      latDeg: 37.5613,
      lonDeg: -122.4778,
      targetAltFt: 2200,
      targetIasKt: 100,
      arrivalRadiusM: 1200,
      terrainType: 'coastal-mountain',
      captureScreenshot: true,
    },
    {
      id: 'WP5',
      name: 'Pacifica Coast Base Turn',
      latDeg: fixes.baseEntry.latDeg,
      lonDeg: fixes.baseEntry.lonDeg,
      targetAltFt: 1700,
      targetIasKt: 90,
      arrivalRadiusM: 1200,
      terrainType: 'coastal',
      captureScreenshot: false,
    },
    {
      id: 'WP6',
      name: 'KHAF RWY 12 Final Approach Fix (7.5 km)',
      latDeg: fixes.faf.latDeg,
      lonDeg: fixes.faf.lonDeg,
      targetAltFt: 1350,
      targetIasKt: 80,
      arrivalRadiusM: 1200,
      terrainType: 'approach',
      captureScreenshot: true,
    },
  ];

  const routePoints = [
    { latDeg: KHAF.latDeg, lonDeg: KHAF.lonDeg },
    ...waypoints,
    fixes.threshold,
  ];
  let totalDistanceM = 0;
  for (let i = 0; i < routePoints.length - 1; i++) {
    totalDistanceM += distanceMeters(routePoints[i], routePoints[i + 1]);
  }

  return {
    name: 'KHAF Coastal & Santa Cruz Mountains Test Route',
    airport: KHAF,
    fixes,
    waypoints,
    totalDistanceKm: +(totalDistanceM / 1000).toFixed(2),
    cruiseAltFt: 2500,
  };
}

/**
 * Compact scenic coastal + hillside route (~17 km, ~6.5-8 min total runtime)
 * around Half Moon Bay Airport (KHAF): covers engine start, taxi, takeoff,
 * climb, Pacific coastline, coastal hills, cockpit view, terrain streaming,
 * approach, centerline landing, rollout, and shutdown.
 */
export function createKhafScenicRoute() {
  const fixes = buildKhafRunwayApproachFixes(KHAF);
  const faf = projectPoint(fixes.threshold, fixes.reciprocalDeg, 4800);
  const upwind = projectPoint(fixes.threshold, KHAF.runway.headingDeg, 2400);
  const crosswind = projectPoint(upwind, wrap360(KHAF.runway.headingDeg - 90), 2200);
  const downwind = projectPoint(fixes.threshold, wrap360(KHAF.runway.headingDeg - 90), 2200);
  const base = projectPoint(faf, wrap360(KHAF.runway.headingDeg - 90), 2200);

  const waypoints = [
    { id: 'WP1', name: 'Half Moon Bay Coast South', ...upwind, targetAltFt: 1000, targetIasKt: 92, arrivalRadiusM: 750, terrainType: 'coastal', captureScreenshot: true },
    { id: 'WP2', name: 'San Mateo Coastal Hills', ...crosswind, targetAltFt: 1250, targetIasKt: 96, arrivalRadiusM: 800, terrainType: 'hills', captureScreenshot: true },
    { id: 'WP3', name: 'Half Moon Bay Overlook', ...downwind, targetAltFt: 1250, targetIasKt: 96, arrivalRadiusM: 800, terrainType: 'hills', captureScreenshot: false },
    { id: 'WP4', name: 'Pillar Point Base Turn', ...base, targetAltFt: 1150, targetIasKt: 85, arrivalRadiusM: 850, terrainType: 'coastal', captureScreenshot: true },
    { id: 'WP5', name: 'KHAF RWY 12 Final Approach Fix (4.8 km)', ...faf, targetAltFt: 980, targetIasKt: 76, arrivalRadiusM: 900, terrainType: 'approach', captureScreenshot: true },
  ];

  const pts = [{ latDeg: KHAF.latDeg, lonDeg: KHAF.lonDeg }, ...waypoints, fixes.threshold];
  let totalDistanceM = 0;
  for (let i = 0; i < pts.length - 1; i++) totalDistanceM += distanceMeters(pts[i], pts[i + 1]);

  return {
    name: 'KHAF Scenic Coastal & Hills Circuit',
    airport: KHAF,
    fixes,
    waypoints,
    totalDistanceKm: +(totalDistanceM / 1000).toFixed(2),
    cruiseAltFt: 1100,
  };
}

/**
 * Short local pattern route (~18 km) for Stage D verification of takeoff, climb,
 * controlled turns, return to RWY 12 extended centerline, and landing.
 */
export function createKhafShortPatternRoute() {
  return createKhafScenicRoute();
}
