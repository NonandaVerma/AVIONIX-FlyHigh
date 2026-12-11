/**
 * Geodesic navigation maths for the autonomous flight controller.
 *
 * The implementation moved to src/navigation/geo.js in Phase E, because the
 * G1000 Direct-To and flight-plan guidance need exactly the same equations.
 * Keeping two copies would mean two sets of navigation maths that could
 * silently diverge; this re-export keeps one.
 *
 * Behaviour is unchanged — this is the same code, in one place.
 */
export {
  toRad,
  toDeg,
  wrap360,
  headingDiffDeg,
  distanceMeters,
  bearingDeg,
  projectPoint,
  runwayRelativePosition,
  legDeviation,
} from '../../../src/navigation/geo.js';
