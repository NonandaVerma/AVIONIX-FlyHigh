/**
 * Cessna 172P airframe geometry, derived from the JSBSim c172p model.
 *
 * WHY THIS FILE EXISTS: the visual aircraft must sit on the ground exactly when
 * JSBSim says its wheels are on the ground. Guessing the offsets put the model
 * through the runway. These numbers are measured from the running FDM
 * (experiments/jsbsim-poc/probe-gear.mjs), not estimated.
 *
 * ── Frames ──
 * JSBSim structural frame (inches): X aft+, Y right+, Z up+, from the datum.
 * Three.js body frame (metres):     x right+, y up+, z AFT+ (so -z is forward).
 *
 *   x_three = (y_struct - cg_y) / 39.3701
 *   y_three = (z_struct - cg_z) / 39.3701
 *   z_three = (x_struct - cg_x) / 39.3701
 *
 * The group origin in Three is the CG, because that is what JSBSim's
 * position/lat,lon,h-sl refers to.
 *
 * ── Verification (measured at rest, brakes set) ──
 *   CG at rest:            x 42.12, y -1.34, z 37.74 in
 *   contact points:        NOSE (-6.8, 0, -19.5), MAIN (58.2, ∓43, -15.5) in
 *     — IDENTICAL in c172p and c172s, which is why promoting the aircraft did
 *       not move the gear geometry, only how far the struts squash.
 *
 *   PRODUCTION c172s @ 2496 lb (Phase 1d, scripts/flight-test/_gear probe):
 *     compression at rest: nose 0.3312 ft, mains 0.1757 / 0.1757 ft
 *     CG height:           1.3469 m   pitch at rest 0.21°
 *
 *   LEGACY c172p @ 1880 lb (pre-Phase-1d baseline, kept for reference):
 *     compression at rest: nose 0.2191 ft, mains 0.1430 / 0.1315 ft
 *     CG height:           1.3279 m   pitch at rest 2.66°
 *
 *   The values below are the PRODUCTION ones. Selecting the legacy c172p for
 *   regression leaves its wheels a centimetre or two out, which is accepted:
 *   it is a physics baseline, not a configuration anyone flies for its looks.
 */

const IN_TO_M = 0.0254;

/** CG position at rest, structural inches. */
const CG = { x: 42.12, y: -1.34, z: 37.74 };

/** Convert a structural-inch point to Three body-frame metres. */
export function structToBody(xIn, yIn, zIn) {
  return [
    (yIn - CG.y) * IN_TO_M,
    (zIn - CG.z) * IN_TO_M,
    (xIn - CG.x) * IN_TO_M,
  ];
}

/**
 * Landing gear. `contactY` is the uncompressed contact height in body metres;
 * `restCompressionM` is how far the strut is squashed sitting at rest, so the
 * drawn wheel touches the runway instead of hovering or sinking.
 *
 * LIMITATION: compression is applied as a fixed rest value. Live strut travel
 * (gear/unit[n]/compression-ft) is not yet animated, so the aircraft will not
 * visibly compress on touchdown. Tracked for the landing milestone.
 */
export const GEAR = [
  {
    name: 'nose',
    contact: structToBody(-6.8, 0, -19.5),
    restCompressionM: 0.3312 * 0.3048, // c172s @ 2496 lb (was 0.2191 on c172p)
    wheelRadius: 0.19, // 5.00-5 tyre
    steerable: true,
  },
  {
    name: 'left_main',
    contact: structToBody(58.2, -43.0, -15.5),
    restCompressionM: 0.1757 * 0.3048, // c172s @ 2496 lb (was 0.1430 on c172p)
    wheelRadius: 0.24, // 6.00-6 tyre
  },
  {
    name: 'right_main',
    contact: structToBody(58.2, 43.0, -15.5),
    restCompressionM: 0.1757 * 0.3048, // c172s @ 2496 lb (was 0.1315 on c172p)
    wheelRadius: 0.24,
  },
].map((g) => {
  const [x, yUncompressed, z] = g.contact;
  const contactY = yUncompressed + g.restCompressionM;
  return {
    ...g,
    position: [x, contactY + g.wheelRadius, z], // wheel CENTRE
    contactY,
  };
});

/**
 * Airframe dimensions. Span and length are the real published figures and match
 * what JSBSim reports (WingArea 174 ft², WingSpan 35.8 ft, Chord 4.9 ft).
 *
 * LIMITATION: the longitudinal placement of the nose, tail and wing relative to
 * the CG is approximate — the c172p model does not publish a full structural
 * breakdown, only the aero reference and contact points. The gear is exact; the
 * rest is a plausible airframe hung around it. Replace wholesale when a
 * licensed GLB arrives (docs/research/licensing-review.md §4).
 */
export const AIRFRAME = {
  spanM: 10.91, // 35.8 ft
  chordM: 1.49, // 4.9 ft
  lengthM: 8.28, // 27.2 ft
  // Longitudinal extents in body metres, relative to the CG.
  propZ: -2.34,
  noseZ: -1.62,
  tailZ: 4.35,
  wingZ: -0.32, // quarter-chord slightly ahead of the CG, as it must be for stability
  wingY: 1.02, // high wing, above the cabin
  dihedralRad: 0.0309, // 1.77°
  // Eyepoint. JSBSim's c172p puts its eyepoint on the CENTRELINE (37, 0, 48
  // structural inches) because the FDM does not care where the pilot sits.
  // A real 172 pilot sits in the LEFT seat, about 0.30 m left of centre, with
  // the six-pack ahead of them and the avionics stack to their right. Using
  // the centreline value makes the cockpit feel wrong — you appear to sit
  // straddling the cabin — so we offset laterally while keeping JSBSim's
  // height and station.
  eyepoint: [-0.303, structToBody(37, 0, 48)[1], structToBody(37, 0, 48)[2]],
};
