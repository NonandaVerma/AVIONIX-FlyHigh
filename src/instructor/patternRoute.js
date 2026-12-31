/**
 * Local visual traffic circuit around the active departure runway for the live
 * HUD flight instructor.
 *
 * Driven by the active airport catalogue record (`airportCatalogue.js` /
 * `spawnConfig.js`) and geodesic math (`navigation/geo.js`). All waypoint
 * altitudes are computed relative to `fieldElevationFt` (MSL) rather than
 * hardcoded to sea-level KHAF.
 */
import { DEFAULT_AIRPORT } from '../environment/airports.js';
import { getSpawnConfig } from '../environment/spawnConfig.js';
import { bearingDeg, projectPoint } from '../navigation/geo.js';
import { navigation } from '../navigation/navigationState.js';

const M_TO_FT = 3.280839895;
const PATTERN_ALT_AGL_FT = 800;

export function buildPatternRoute(airport = DEFAULT_AIRPORT) {
  const ap = airport ?? DEFAULT_AIRPORT;
  const spawnCfg = ap ? getSpawnConfig(ap) : null;
  const runway = (spawnCfg?.runwayDesignator && ap?.runways?.find((r) => r.designator === spawnCfg.runwayDesignator))
    ?? ap?.runways?.[0]
    ?? ap?.runway
    ?? null;
  const endKey = spawnCfg?.referenceEnd === 'he' ? 'he' : 'le';
  const oppKey = endKey === 'he' ? 'le' : 'he';
  const th = runway?.ends?.[endKey] ?? runway?.ends?.le ?? null;
  const opp = runway?.ends?.[oppKey] ?? runway?.ends?.he ?? null;

  const fieldElevFtRaw = Number.isFinite(ap?.fieldElevationFt)
    ? ap.fieldElevationFt
    : (Number.isFinite(ap?.elevationM) ? ap.elevationM * M_TO_FT : null);

  if (
    !runway
    || !Number.isFinite(th?.latDeg) || !Number.isFinite(th?.lonDeg)
    || !Number.isFinite(opp?.latDeg) || !Number.isFinite(opp?.lonDeg)
    || !Number.isFinite(fieldElevFtRaw)
  ) {
    return {
      supported: false,
      reason: `${ap?.icao ?? 'Airport'} lacks complete runway endpoints or elevation for a visual circuit`,
      airport: ap,
      runwayIdent: null,
      threshold: null,
      runwayHeadingDeg: null,
      fieldElevFt: null,
      fieldElevM: null,
      patternAltAglFt: PATTERN_ALT_AGL_FT,
      patternAltMslFt: null,
      waypoints: [],
    };
  }

  const fieldElevFt = Math.round(fieldElevFtRaw);
  const fieldElevM = fieldElevFtRaw * 0.3048;
  const patternAltMslFt = fieldElevFt + PATTERN_ALT_AGL_FT;
  const rwyIdent = th.ident || runway.designator?.split('/')[endKey === 'he' ? 1 : 0] || 'RWY';
  const rwyHdg = bearingDeg(th, opp);
  const pt = (alongM, crossM) => {
    const a = projectPoint(th, rwyHdg, alongM);
    return projectPoint(a, (rwyHdg + 90) % 360, crossM);
  };

  const waypoints = [
    {
      id: 'WP1-UPWIND',
      ident: 'WP1',
      name: `RWY ${rwyIdent} Upwind / Turn Point`,
      ...pt(2750, 0),
      targetAltAglFt: 410,
      targetAltFt: fieldElevFt + 410,
      targetSpeedKt: 76,
      captureRadiusM: 450,
    },
    {
      id: 'WP2-CROSSWIND',
      ident: 'WP2',
      name: `${ap.icao} Crosswind Turn`,
      ...pt(3400, 1450),
      targetAltAglFt: 810,
      targetAltFt: fieldElevFt + 810,
      targetSpeedKt: 88,
      captureRadiusM: 480,
    },
    {
      id: 'WP3-OUTBOUND-NW',
      ident: 'WP3',
      name: `${ap.icao} Downwind Leg`,
      ...pt(-3000, 1500),
      targetAltAglFt: 830,
      targetAltFt: fieldElevFt + 830,
      targetSpeedKt: 90,
      captureRadiusM: 480,
    },
    {
      id: 'WP4-FINAL-FIX',
      ident: 'WP4',
      name: `RWY ${rwyIdent} Final Intercept`,
      ...pt(-3100, 320),
      targetAltAglFt: 650,
      targetAltFt: fieldElevFt + 650,
      targetSpeedKt: 72,
      captureRadiusM: 420,
    },
  ];

  return {
    supported: true,
    reason: null,
    airport: ap,
    runwayIdent: rwyIdent,
    /*
      The FULL designator ("12/30"), not just the end being flown. The
      lighting config is keyed by runway, not by direction — one runway, two
      ends, one set of installed equipment.
    */
    runwayDesignator: runway.designator ?? null,
    /* Which end this approach is to, so the right PAPI is read. */
    approachEnd: endKey,
    threshold: th,
    runwayHeadingDeg: rwyHdg,
    fieldElevFt,
    fieldElevM,
    patternAltAglFt: PATTERN_ALT_AGL_FT,
    patternAltMslFt,
    waypoints,
  };
}

/** Backwards-compatible alias for legacy callers/tests targeting KHAF. */
export function buildKhafPatternRoute() {
  return buildPatternRoute(DEFAULT_AIRPORT);
}

/**
 * Populate the G1000 MFD flight plan with the active pattern waypoints so the
 * pilot can see the magenta route line on the moving map while flying.
 */
export function loadPatternOnMfd(route) {
  navigation.clearPlan();
  if (!route || route.supported === false || !route.threshold || !route.waypoints?.length) {
    return false;
  }
  for (const wp of route.waypoints) {
    navigation.addWaypoint({
      ident: wp.ident,
      name: wp.name,
      latDeg: wp.latDeg,
      lonDeg: wp.lonDeg,
    });
  }
  navigation.addWaypoint({
    ident: `${route.airport.icao}${route.runwayIdent}`,
    name: `RWY ${route.runwayIdent} Threshold`,
    latDeg: route.threshold.latDeg,
    lonDeg: route.threshold.lonDeg,
  });
  return true;
}

export function clearPatternFromMfd() {
  navigation.clearPlan();
}
