/**
 * Where the imported panel sits, and where the live gauges sit on it.
 *
 * Kept out of the component so there is ONE place to tune placement, and so
 * the gauge positions and the panel transform cannot drift apart.
 *
 * All values are in the aircraft body frame: x right, y up, −z forward,
 * metres, origin at the CG (what JSBSim's position refers to).
 */
import * as THREE from 'three';
import { AIRFRAME } from '../aircraft/geometry.js';

const EYE = new THREE.Vector3(...AIRFRAME.eyepoint);

/**
 * Panel plane, unchanged from the procedural cockpit so the camera, cabin and
 * controls all keep working. Derived from the c172p eyepoint:
 * ~0.70 m forward, coaming just below the sight line.
 */
/**
 * ── Derived from ergonomics, then verified by measurement ──
 *
 * `scripts/verify-panel-fit.mjs` reported the imported panel's nearest face
 * sitting 0.46 m from the pilot's eye, with its instrument cluster about 36°
 * below the sight line — right at the edge of the 72° cockpit FOV, which is
 * why the gauges fell off the bottom of the screen.
 *
 * Two real-aircraft numbers fix it:
 *   PANEL_DISTANCE  eye to panel face. ~0.72 m in a 172; close enough to reach
 *                   the switches, far enough not to fill the lower view.
 *   GLANCE_ANGLE    how far below the sight line the six-pack sits. ~20° is a
 *                   natural instrument scan — you drop your eyes, not your head.
 */
const PANEL_DISTANCE = 0.72;
const GLANCE_ANGLE = (20 * Math.PI) / 180;

export const PANEL_Z = EYE.z - PANEL_DISTANCE;
/** Height that puts the gauge cluster centre at the glance angle. */
export const PANEL_Y = EYE.y - PANEL_DISTANCE * Math.tan(GLANCE_ANGLE) - 0.045;
export const PANEL_H = 0.46;
export const PANEL_TOP = PANEL_Y + PANEL_H / 2;
export const PANEL_W = 1.12;
/** The pilot sits in the left seat; the six-pack is ahead of THEM. */
export const PILOT_X = EYE.x;

/**
 * ── Imported panel transform ──
 *
 * scale: measured against a 1 m reference cube with standard 3.125 in
 * instruments → 1 model unit ≈ 0.47 m. The asset's own bounds are
 * 1.911 x 1.194 x 1.011 units, so at 0.47 it is ~0.90 m wide — correct for a
 * 172 panel, and close to the 1.12 m PANEL_W we already use for the full
 * panel-plus-surround width.
 *
 * rotation: the asset faces +Z. Our pilot looks along −z, so it needs a 180°
 * yaw to face them.
 *
 * position: centred on the cabin centreline (x = 0, NOT on the pilot — the
 * panel spans the cabin), with its face at the established panel plane.
 *
 * These are starting values from measurement; `scripts/verify-panel-fit.mjs`
 * reports the rendered bounds so they can be corrected against the real thing
 * rather than adjusted by eye.
 */
export const PANEL_MODEL = {
  url: '/models/aircraft/cessna-172/cockpit.glb',
  scale: 0.47,
  rotation: [0, Math.PI, 0],
  position: [0, PANEL_Y, PANEL_Z],
};

/**
 * Live gauge layout on the panel face, in metres relative to the panel centre.
 * Standard six-pack: ASI / AI / ALT across the top, TC / DG / VSI beneath,
 * engine instruments to the right.
 */
export const GAUGE_DIAMETER = 0.082; // 3.125 in
const G = GAUGE_DIAMETER + 0.011;

export const GAUGE_LAYOUT = {
  asi: [PILOT_X - G, 0.095],
  ai: [PILOT_X, 0.095],
  alt: [PILOT_X + G, 0.095],
  tc: [PILOT_X - G, 0.095 - G],
  dg: [PILOT_X, 0.095 - G],
  vsi: [PILOT_X + G, 0.095 - G],
  rpm: [PILOT_X + 2.2 * G, 0.095 - G * 0.5],
  fuel: [PILOT_X + 3.2 * G, 0.095],
  oilt: [PILOT_X + 3.2 * G, 0.095 - G],
};
