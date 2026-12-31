/**
 * Interactive 3D cockpit.
 *
 * Only rendered in cockpit view. Contains the panel shell, the six-pack as
 * live CanvasTextures, the yoke, and the throttle/mixture/flap/brake/magneto
 * controls — every one of them wired to the simulation through
 * controlBindings.js.
 *
 * THE RULE (brief Rule 3): a control's mesh position is a PICTURE of a value
 * that has already been committed to the FDM. Dragging writes the value first;
 * GSAP then tweens the mesh toward it. The simulation never reads a mesh.
 *
 * Geometry is positioned relative to the pilot's eyepoint, which comes from the
 * c172p model itself (see aircraft/geometry.js), so the panel sits where a
 * panel would actually be.
 */
import { useRef, useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { AIRFRAME } from '../aircraft/geometry.js';
import { SIX_PACK, ENGINE_GAUGES } from '../instruments/sixPack.js';
import { KrCockpit } from './KrCockpit.jsx';
import { UNIT, EYE_MODEL } from './krParts.js';
import { PANEL_Z, PANEL_Y, GAUGE_LAYOUT } from './panelPlacement.js';
import { useSimStore } from '../store/useSimStore.js';

const EYE = new THREE.Vector3(...AIRFRAME.eyepoint);

/**
 * Stall annunciator position, body metres, derived from the KR cockpit the
 * same way everything else in it is: a point in the model's own frame carried
 * through the cockpit group's transform.
 *
 * Model coords (0.21, 1.70, 1.10) put it on the glareshield directly above the
 * pilot's standby instruments, which is where a 172's stall-warning light is.
 */
const STALL_LIGHT_MODEL = [0.21, 1.70, 1.10];
const STALL_LIGHT_POSITION = [
  EYE.x + UNIT * (EYE_MODEL[0] - STALL_LIGHT_MODEL[0]),
  EYE.y - UNIT * (EYE_MODEL[1] - STALL_LIGHT_MODEL[1]),
  EYE.z + UNIT * (EYE_MODEL[2] - STALL_LIGHT_MODEL[2]),
];

/**
 * Dev-only registry of interactive control meshes, so tests (and a human at
 * the console) can find where a control is on screen. Never used in logic.
 */
const registerControl = (name, obj) => {
  if (!import.meta.env.DEV || !obj) return;
  window.__cockpitControls = window.__cockpitControls || {};
  window.__cockpitControls[name] = obj;
};

/* ───────────────────────── interaction helper ───────────────────────── */

/* ───────────────────────── yoke ──────────────────────────────────────── */

/* ───────────────────────── instrument faces in 3D ────────────────────── */

/**
 * Live instrument gauges, drawn as individual discs positioned over the
 * imported panel's instrument openings.
 *
 * The imported asset has its needles PAINTED INTO THE TEXTURE, frozen wherever
 * they were photographed. Those are not instruments, they are a picture of
 * instruments. These discs are the real ones: each is a CanvasTexture fed by
 * the same telemetry-driven renderer the 2D strip uses, so a gauge here and a
 * gauge there can never disagree — they are literally the same pixels.
 */
/**
 * Dev switch: `?bare-panel` renders the imported panel with no live gauges on
 * it. That is how GAUGE_LAYOUT gets measured — the painted instrument openings
 * are only visible when nothing is drawn over them. See
 * scripts/measure-panel-openings.mjs.
 */
const BARE_PANEL =
  typeof location !== 'undefined' && new URLSearchParams(location.search).has('bare-panel');

/**
 * The KR cockpit is now the default: its controls, screens and moving parts
 * are verified by scripts/verify-kr-controls.mjs, and the exterior is the same
 * asset so the yoke in here and the ailerons out there move from one source.
 *
 * `?old-cockpit` still renders the photogrammetry panel. It is kept because it
 * is the only thing that exercises the hand-built lever geometry, which the
 * procedural-cockpit tests still cover — not because it is a fallback anyone
 * should need.
 */
/**
 * The KR cockpit is the only cockpit now. The photogrammetry panel it replaced
 * could not animate anything — its needles were painted into the texture — so
 * keeping it as a fallback meant maintaining a cockpit that was known not to
 * work, and holding on to a 8.9 MB asset nothing rendered.
 */

/**
 * Dev probe used only under `?bare-panel`.
 *
 * Exposes `window.__panelProbe(px, py)` → the [x, y] position, in the same
 * panel-relative metres GAUGE_LAYOUT uses, of whatever screen pixel you name.
 * That turns "where is the painted ASI hole?" from an eyeballed nudge into a
 * measurement: screenshot the bare panel, read the opening centres in pixels,
 * unproject them onto the gauge plane.
 */
function PanelProbe({ groupRef }) {
  const { camera, size } = useThree();

  useEffect(() => {
    const planeZ = PANEL_Z + 0.055;
    window.__panelProbe = (px, py) => {
      const group = groupRef.current;
      if (!group) return null;
      const ndc = new THREE.Vector3((px / size.width) * 2 - 1, -(py / size.height) * 2 + 1, 0.5);
      ndc.unproject(camera);
      const toLocal = group.matrixWorld.clone().invert();
      const origin = camera.position.clone().applyMatrix4(toLocal);
      const dir = ndc.applyMatrix4(toLocal).sub(origin).normalize();
      if (Math.abs(dir.z) < 1e-9) return null;
      const t = (planeZ - origin.z) / dir.z;
      const hit = origin.addScaledVector(dir, t);
      // Reported the way GAUGE_LAYOUT stores it: absolute x, y relative to
      // the panel centre.
      return [Number(hit.x.toFixed(4)), Number((hit.y - PANEL_Y).toFixed(4))];
    };
    return () => { delete window.__panelProbe; };
  }, [camera, size.width, size.height, groupRef]);

  return null;
}

/* ───────────────────────── the cockpit shell ─────────────────────────── */

export function Cockpit() {
  const stallWarning = useSimStore((s) => s.stallWarning);
  const warnLight = useRef();
  const rootRef = useRef();

  useFrame((state) => {
    if (warnLight.current) {
      // Flashing annunciator, driven by the real stall flag.
      const on = stallWarning && Math.sin(state.clock.elapsedTime * 14) > 0;
      warnLight.current.material.emissiveIntensity = on ? 2.4 : 0.05;
    }
  });

  return (
    <group ref={rootRef}>
      {BARE_PANEL && <PanelProbe groupRef={rootRef} />}
      {/* Cabin lighting. The scene's sun is outside and the headliner shades
          the panel, so without this the interior renders as a black hole.
          Low intensity + a soft fill reads like daylight through the glass. */}
      <ambientLight intensity={0.55} color="#c8d8ea" />
      <pointLight position={[0, EYE.y + 0.25, EYE.z - 0.35]} intensity={0.8} distance={2.4} decay={2} color="#dce8f5" />

      {/*
        ── Panel ──
        The imported Cessna 172 panel replaces the hand-drawn one: real
        photogrammetric glareshield, avionics stack, switch rows and wear.
        The procedural box/coaming/sub-panel geometry it supersedes has been
        removed rather than hidden behind it.

        Live gauges are drawn OVER its painted instrument faces, because the
        asset's needles are baked into the texture (see PanelModel.jsx).
      */}
      {/*
        ── Cockpit ──
        One fully-modelled cockpit whose pedals, columns, quadrant plungers,
        switches and instrument bezels are separate meshes, so the simulation
        can drive them. Its static interior is batched at load (241 meshes ->
        39) with every registry part excluded; see mergeStatic.js.
      */}
      <KrCockpit />

      {/*
        Stall warning annunciator.

        Positioned from the KR cockpit's own geometry — the glareshield above
        the pilot's six-pack — rather than the retired photogrammetry panel's
        PANEL_Y/PANEL_Z constants it used to use. Those described a panel that
        no longer exists; it landed in roughly the right place by coincidence,
        which is not a reason to leave it there.
      */}
      <mesh ref={warnLight} position={STALL_LIGHT_POSITION}>
        <boxGeometry args={[0.07, 0.022, 0.006]} />
        <meshStandardMaterial color="#5a1f1f" emissive="#ff3b30" emissiveIntensity={0.05} />
      </mesh>

      {/*
        The hand-built controls and the procedural cabin exist only for the
        photogrammetry panel. The KR cockpit already contains a modelled
        quadrant, magneto, brake, yoke columns and cabin shell, so drawing
        these as well would put two of every control in the same cockpit.
      */}
    </group>
  );
}
