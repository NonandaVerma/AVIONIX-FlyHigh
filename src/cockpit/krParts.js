/**
 * Parts registry for the KR Cessna 172 cockpit model.
 *
 * ── Why a registry, and why these numbers ──
 * The asset (cessna_172kr_with_cockpit_ver_iii.glb, CC-BY, TonyWony) has 241
 * separate meshes — exactly what we need, because separate meshes can be moved
 * independently. But 243 of its nodes are called things like `Cube.137`, so the
 * parts cannot be found by name alone. They were identified instead by WHERE
 * THEY ARE and HOW BIG THEY ARE, using scripts/map-cockpit-parts.mjs, which
 * reads world-space boxes straight out of the glTF accessors.
 *
 * Every position below is a measured value from that map, not an estimate.
 * Re-run the script after any asset change and these must still match.
 *
 * ── The model's own frame ──
 * Measured from the geometry:
 *   +x = LEFT   (ignition switch at x +0.489 — a 172's key is on the far left;
 *                PFD at x +0.210 is left of the MFD at x −0.098)
 *   +y = UP
 *   +z = FORWARD (panel at z ≈ 1.11, front seats at z ≈ 0.27, rear bench −0.79)
 *
 * Our body frame is x right, y up, −z forward, so the model needs a 180° yaw.
 *
 * ── Scale ──
 * Wing node `wing.001_wings_0` spans 13.5369 units. A Cessna 172 wingspan is
 * 11.00 m, so 1 unit = 0.8126 m. Two independent cross-checks agree closely:
 *   cabin interior width 1.1398 u × 0.8126 = 0.926 m   (real: ~1.00 m)
 *   standby gauge dia    0.0713 u × 0.8126 = 0.058 m   (real 2.25" = 0.057 m)
 * The gauge check is the tight one and it lands within a millimetre, so the
 * panel-area geometry is to scale even if the cabin shell is slightly narrow.
 */

/** Metres per model unit, from the measured 13.5369-unit wingspan. */
export const UNIT = 11.0 / 13.5369;

/**
 * Where the pilot's eye sits IN MODEL UNITS.
 *
 * Not guessed: derived from the instruments the pilot has to look at.
 *   x  the left seat's own centreline, measured at +0.314
 *   z  0.72 m (the real eye-to-panel distance in a 172) behind the panel face
 *      at z 1.1053 → 1.1053 − 0.72/UNIT
 *   y  set so the PFD centre sits 15° below the sight line, which is a natural
 *      instrument scan: 1.7405 + (1.1053 − eyeZ) · tan 15°
 */
const PANEL_FACE_Z = 1.1053;
const PFD_Y = 1.7405;
export const EYE_MODEL = (() => {
  const z = PANEL_FACE_Z - 0.72 / UNIT;
  const y = PFD_Y + (PANEL_FACE_Z - z) * Math.tan((15 * Math.PI) / 180);
  return [0.314, y, z];
})();

/**
 * Display surfaces — flat faces whose texture we replace with a live canvas.
 *
 * This asset is a G1000 glass-cockpit 172, not the steam-gauge 172P our JSBSim
 * model simulates. That changes what the instruments LOOK like, not whether
 * they work: a PFD is drawn from the same telemetry as a six-pack, and the
 * three standby gauges give us classic round dials as well.
 *
 * `size` is the mesh's own extent in model units — the live canvas is fitted
 * to it, so nothing has to be positioned by hand.
 */
export const DISPLAYS = {
  pfd: { node: 'Cube.178_g1000 display_0', centre: [0.2095, 1.7405, 1.1053], size: [0.1999, 0.1421], shape: 'rect' },
  mfd: { node: 'Cube.176_g1000 display_0', centre: [-0.0981, 1.7405, 1.1053], size: [0.1999, 0.1421], shape: 'rect' },
  asi: { node: 'Cylinder.101_mech intr (TAS)_0', centre: [0.1204, 1.6047, 1.1114], size: [0.0713, 0.0712], shape: 'round' },
  ai: { node: 'Cylinder.102_mech intr (hor)_0', centre: [0.0246, 1.6047, 1.1114], size: [0.0713, 0.0712], shape: 'round' },
  alt: { node: 'Cylinder.103_mech intr (alt)_0', centre: [-0.082, 1.6047, 1.1114], size: [0.0713, 0.0712], shape: 'round' },
};

/**
 * Moving parts. Each entry names the model node (or nodes) that must move and
 * how, so the animation layer never has to know about model internals.
 *
 * `axis`/`pivot` are in model units. Travel values are the full deflection for
 * a control input of ±1, measured against the part's own geometry.
 */
export const MOVING = {
  /**
   * Both control columns are ONE mesh. That is not a defect: the two yokes in
   * a 172 are mechanically linked and always move together, so animating them
   * as one object is the correct behaviour, not a compromise.
   *   aileron  → roll about the fore-aft (z) column axis
   *   elevator → translate along z
   */
  yoke: {
    nodes: ['Cube.085'],
    pivot: [0, 1.6441, 0.8693], // the yoke-face centreline, where the shaft runs
    rollAxis: 'z',
    maxRollRad: (80 * Math.PI) / 180,
    pushTravel: 0.085, // model units of fore-aft travel at full elevator
  },
  /**
   * Four separate pedal meshes: pilot pair at x +0.41 / +0.17, copilot pair at
   * −0.16 / −0.40. Left pedal is the one further LEFT, i.e. larger x.
   */
  pedalLeft: { nodes: ['Cube.091', 'Cube.093'], pushTravel: 0.055 },
  pedalRight: { nodes: ['Cube.092', 'Cube.094'], pushTravel: 0.055 },
  /**
   * Engine quadrant plungers, in the real left-to-right order. Colour confirms
   * the identification — this is the standard scheme and the model follows it.
   */
  throttle: { nodes: ['Cylinder.116', 'Cylinder.007'], colour: 'grey', pullTravel: 0.06 },
  propeller: { nodes: ['Cylinder.104', 'Cylinder.008'], colour: 'blue', pullTravel: 0.06 },
  mixture: { nodes: ['Cylinder.105', 'Cylinder.009'], colour: 'red', pullTravel: 0.06 },
  /** Key switch, far left of the panel where a 172's ignition actually is. */
  ignition: { nodes: ['Cylinder.120'], centre: [0.4886, 1.4279, 1.0957], maxRotRad: (90 * Math.PI) / 180 },
  /** Small red knob below the panel centre — the parking brake position. */
  parkingBrake: { nodes: ['Cylinder.117'], centre: [0.0662, 1.5175, 1.1004], pullTravel: 0.02 },

  /**
   * The propeller blades, seen through the windscreen.
   *
   * They were not registered before, so two things happened: the static merge
   * was free to weld them into the cabin batch, and nothing animated them. The
   * result was a propeller that sat dead still in front of the pilot while the
   * engine ran — the one part of the aeroplane you cannot help looking at.
   */
  propellerBlades: {
    nodes: ['prop.002', 'prop.003'],
    hinge: [0, 1.7315, 3.3745],
  },

  /**
   * Flap control assembly on the centre console. `Cube.090` carries the
   * `flap_panel` material, which is how it was identified — the node names
   * themselves are meaningless (`Cube.090`).
   *
   * Registered so the static merge leaves it alone. Anything NOT in this
   * registry is welded into the cabin batch at load, which is exactly why the
   * flap lever was unreachable: it had been merged away before any code could
   * look for it.
   */
  flapLever: {
    nodes: ['Cube.090'],
    hinge: [0, 1.0865, 1.0264],
    maxRotRad: (26 * Math.PI) / 180,
  },

  /**
   * Elevator trim wheel: a 0.287-unit (23 cm) thin disc on the centre console
   * at the base of the panel, which is where a 172's trim wheel lives. Turns
   * about its own fore-aft axis.
   */
  trimWheel: {
    nodes: ['Cylinder.158'],
    hinge: [0.0375, 1.1535, 1.1166],
    turnsPerFullTravel: 2.5,
  },

  /** Small plate beside the trim wheel — the trim position indicator. */
  trimIndicator: {
    nodes: ['Cube.116'],
    hinge: [-0.0175, 1.1754, 1.1162],
    travel: 0.045,
  },
};

/**
 * Nodes to hide in cockpit view. The asset is a whole aircraft; from the left
 * seat the wings, tail and exterior shell are either invisible or in the way,
 * and we already draw the exterior from plane.glb in the outside cameras.
 */
export const HIDE_IN_COCKPIT = ['wing.', 'aileron.', 'flaps.', 'rudder.', 'elevator.', 'tail', 'spinner', 'nose wheel pant', 'main gear pants', 'nose gear strut'];
