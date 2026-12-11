/**
 * Visual alignment of the KR Cessna 172 exterior, and the parts it can animate.
 *
 * Replaces the 33 MB `plane.glb`. The reason for the swap is not file size: the
 * old asset had its ailerons and flaps MERGED into the wing mesh, so flap
 * extension and aileron deflection could never be shown on it. This model has
 * them as separate objects, which is the only way to show them honestly.
 *
 * ── The model's frame ──
 * Established from the geometry in krParts.js: +x LEFT, +y UP, +z FORWARD.
 * Our body frame is x right, y up, −z forward, so a 180° yaw carries one into
 * the other: (mx, my, mz) → (−s·mx, s·my, −s·mz).
 *
 * ── Scale: why this differs from the cockpit's ──
 * The cockpit instance (krParts.js) scales from the WINGSPAN, because what
 * matters inside is that the instruments come out their real physical size —
 * and at that scale the standby gauges measure 2.25 in, exactly right.
 *
 * The exterior scales from the WHEELBASE instead, because what matters outside
 * is that the aircraft sits on the runway where JSBSim says its wheels are.
 *
 *   model wheelbase   nose wheel z 2.3790 − main wheels z 0.4224 = 1.9566 u
 *   JSBSim wheelbase  nose x −6.8 in → main x 58.2 in           = 1.6510 m
 *   scale             1.6510 / 1.9566                           = 0.8438 m/u
 *
 * The two differ by 3.8% because the asset's own proportions are not exact.
 * Rather than split the difference and be wrong in both places, each instance
 * uses the scale that makes ITS job correct. They are never visible at the
 * same time — the exterior is hidden from the pilot's seat.
 */

/** Metres per model unit, from the wheelbase match against JSBSim. */
export const KR_SCALE = 1.6510 / 1.9566;

/**
 * Offset applied AFTER scale and rotation, in body metres.
 *
 * Solved so the main wheels' contact patch lands on JSBSim's: the asset's main
 * tyres bottom out at model y −0.0290, z 0.4224, and JSBSim's compressed main
 * contact sits at body y −1.3102, z 0.4084.
 */
export const KR_OFFSET = {
  x: 0,
  /*
   * Main-wheel height, body metres. Two terms:
   *
   *  -1.2987  derived. Uncompressed main contact -1.3523 m plus 0.0536 m of
   *           strut compression at the promoted c172s's 2496 lb. (The old
   *           configuration compressed less at 1880 lb, giving -1.3102.)
   *
   *  -0.0460  MEASURED residual. The derivation assumes the asset's tyre
   *           touches the ground at its bounding-box minimum; it does not
   *           exactly, and the geometric assumption also ignores the rest
   *           pitch attitude. scripts/verify-kr-exterior.mjs measures the
   *           rendered tyre against the rendered runway and reported the
   *           mains floating 4.6 cm after the derived term alone.
   *
   * The residual is stated separately rather than folded into the first term,
   * so the derivation stays checkable and the fudge stays visible.
   */
  y: -1.2987 - 0.0460 - KR_SCALE * -0.0290,
  z: 0.4084 + KR_SCALE * 0.4224,
};

/**
 * KNOWN LIMITATION — nose wheel, measured not guessed.
 *
 * The asset is posed very slightly nose-high, so with the mains on the ground
 * the nose tyre floats slightly.
 *
 * Measured by scripts/verify-kr-exterior.mjs against the rendered runway:
 *   plane.glb (retired)      0.21  m
 *   KR model on c172p        0.075 m
 *   KR model on c172s        0.013 m   <- current, after the Phase 1d re-derivation
 *
 * The promoted aircraft sits almost level at rest (0.21° versus the old
 * configuration's 2.66°), which is why the float largely disappeared. Mains
 * are still the ones aligned exactly: they carry the aircraft and they are
 * what you watch on touchdown.
 */
export const KR_NOSE_FLOAT_M = 0.013;

/**
 * Animatable parts, by node name, with the hinge each one turns about.
 *
 * Hinge positions are the LEADING edge of each surface, computed from the
 * measured boxes in docs/implementation/kr-parts.json — a control surface
 * pivots about its forward edge, not its centre, and rotating about the centre
 * makes it visibly swing out of the wing.
 */
export const KR_SURFACES = {
  /** Left aileron. +x is left in this model. */
  aileronLeft: { node: 'aileron.001', hinge: [4.9597, 2.3105, -0.1939], axis: 'x', travel: 0.42, sign: 1 },
  /** Right aileron — deflects opposite to the left, as ailerons do. */
  aileronRight: { node: 'aileron.000', hinge: [-4.9597, 2.3105, -0.1939], axis: 'x', travel: 0.42, sign: -1 },
  /** Both flaps are one mesh; they always move together, so that is correct. */
  flaps: { node: 'flaps.001', hinge: [0, 2.1845, -0.5369], axis: 'x', travel: 0.52, sign: 1 },
  elevator: { node: 'elvtoero.001', hinge: [-0.0002, 1.3225, -5.2025], axis: 'x', travel: 0.40, sign: 1 },
  rudder: { node: 'rudder.001', hinge: [-0.0024, 2.0565, -5.1227], axis: 'y', travel: 0.42, sign: 1 },
};

/**
 * Propeller: two separate blade meshes plus the spinner, all turning about the
 * crankshaft axis. The axis runs fore-and-aft through the spinner centre.
 */
export const KR_PROPELLER = {
  nodes: ['prop.002', 'prop.003', 'spinner.001'],
  hinge: [0, 1.7315, 3.3745],
};

export const KR_EXTERIOR_URL = '/models/aircraft/cessna-172/cessna_172kr_with_cockpit_ver_iii.glb';
