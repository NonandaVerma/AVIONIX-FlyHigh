/**
 * Local visual traffic circuit around KHAF Runway 12 (137°T) for the live
 * voice flight instructor.
 *
 * Reuses the exact published KHAF coordinates from `src/environment/airports.js`
 * and geodesic math from `src/navigation/geo.js`, and matches the proven
 * coastal circuit flown by the autonomous flight test pilot.
 */
import { KHAF } from '../environment/airports.js';
import { projectPoint } from '../navigation/geo.js';
import { navigation } from '../navigation/navigationState.js';

export function buildKhafPatternRoute() {
  const th = KHAF.runway.ends.le;
  const rwyHdg = KHAF.runway.headingDeg; // 137 deg true (RWY 12)
  const pt = (alongM, crossM) => {
    const a = projectPoint(th, rwyHdg, alongM);
    return projectPoint(a, (rwyHdg + 90) % 360, crossM);
  };

  const waypoints = [
    {
      id: 'WP1-UPWIND',
      ident: 'WP1',
      name: 'RWY 12 Upwind / Turn Point',
      ...pt(2750, 0),
      targetAltFt: 480,
      targetSpeedKt: 76,
      captureRadiusM: 450,
    },
    {
      id: 'WP2-CROSSWIND',
      ident: 'WP2',
      name: 'Coastline Crosswind Turn',
      ...pt(3400, 1450),
      targetAltFt: 880,
      targetSpeedKt: 88,
      captureRadiusM: 480,
    },
    {
      id: 'WP3-OUTBOUND-NW',
      ident: 'WP3',
      name: 'Downwind Coastal Leg',
      ...pt(-3000, 1500),
      targetAltFt: 900,
      targetSpeedKt: 90,
      captureRadiusM: 480,
    },
    {
      id: 'WP4-FINAL-FIX',
      ident: 'WP4',
      name: 'RWY 12 Final Intercept',
      ...pt(-3100, 320),
      targetAltFt: 720,
      targetSpeedKt: 72,
      captureRadiusM: 420,
    },
  ];

  return {
    airport: KHAF,
    threshold: th,
    runwayHeadingDeg: rwyHdg,
    waypoints,
  };
}

/**
 * Populate the G1000 MFD flight plan with the KHAF pattern waypoints so the
 * pilot can see the magenta route line on the moving map while flying.
 */
export function loadPatternOnMfd(route) {
  navigation.clearPlan();
  for (const wp of route.waypoints) {
    navigation.addWaypoint({
      ident: wp.ident,
      name: wp.name,
      latDeg: wp.latDeg,
      lonDeg: wp.lonDeg,
    });
  }
  navigation.addWaypoint({
    ident: `${route.airport.icao}12`,
    name: 'RWY 12 Threshold',
    latDeg: route.threshold.latDeg,
    lonDeg: route.threshold.lonDeg,
  });
}

export function clearPatternFromMfd() {
  navigation.clearPlan();
}
