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
import { useRef, useMemo, useEffect, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import gsap from 'gsap';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { AIRFRAME } from '../aircraft/geometry.js';
import { useInstrumentCanvases } from '../instruments/InstrumentPanel.jsx';
import { SIX_PACK, ENGINE_GAUGES } from '../instruments/sixPack.js';
import { drawPanelArtwork, compositeInstruments, PANEL_TEX_W, PANEL_TEX_H } from './panelTexture.js';
import { CabinInterior } from './CabinInterior.jsx';
import { KrCockpit } from './KrCockpit.jsx';
import { UNIT, EYE_MODEL } from './krParts.js';
import {
  PANEL_Z, PANEL_TOP, PANEL_H, PANEL_Y, PANEL_W, PILOT_X,
  GAUGE_LAYOUT, GAUGE_DIAMETER,
} from './panelPlacement.js';
import { COCKPIT_CONTROLS, runStartSequence } from './controlBindings.js';
import { useSimStore } from '../store/useSimStore.js';
import { clamp } from '../utils/units.js';
import { dragState } from './dragState.js';

const PANEL = '#34393f';
const PANEL_DARK = '#20242a';
const KNOB_BLACK = '#17191c';
const BEZEL = '#0d0f11';
const INTERIOR_TRIM = '#3a4047';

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

/**
 * Pointer-drag on a mesh, reported as normalised 0..1 travel.
 * Uses pointer capture so the drag survives leaving the mesh — essential for a
 * lever you yank quickly.
 */
function useDraggable({ get, set, sensitivity = 0.004, invert = false, onHover }) {
  const { gl } = useThree();
  const state = useRef({ dragging: false, startY: 0, startValue: 0 });

  /**
   * The drag is driven by WINDOW listeners for its whole lifetime, attached on
   * pointerdown and removed on pointerup.
   *
   * Two earlier attempts failed in instructive ways:
   *  - mesh-only handlers: moving the pointer off the small knob stopped the
   *    drag dead, so a lever could only be nudged a few pixels.
   *  - pointer capture on the canvas: the drag worked, but the mesh's
   *    onPointerUp never fired when released off the mesh, leaving the control
   *    permanently "dragging" and swallowing every later click in the cockpit.
   * Window listeners give full-travel drags AND a guaranteed release.
   */
  const onPointerDown = (e) => {
    e.stopPropagation();
    const st = state.current;
    st.dragging = true;
    dragState.active = true; // suppress head-look for the duration
    st.startY = e.clientY;
    st.startValue = get();
    gl.domElement.style.cursor = 'grabbing';

    const move = (ev) => {
      if (!st.dragging) return;
      const dy = (ev.clientY - st.startY) * sensitivity;
      set(clamp(st.startValue + (invert ? -dy : dy), 0, 1));
    };
    const up = () => {
      st.dragging = false;
      dragState.active = false;
      gl.domElement.style.cursor = 'auto';
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  return {
    onPointerDown,
    onPointerOver: (e) => {
      e.stopPropagation();
      if (!state.current.dragging) gl.domElement.style.cursor = 'grab';
      onHover?.(true);
    },
    onPointerOut: () => {
      if (!state.current.dragging) gl.domElement.style.cursor = 'auto';
      onHover?.(false);
    },
  };
}

/* ───────────────────────── push-pull knob (throttle / mixture) ───────── */

function PushPullControl({ binding, position, colour, name }) {
  const knob = useRef();
  const shaft = useRef();
  const [hover, setHover] = useState(false);
  const { from, to } = binding.travel;
  const handlers = useDraggable({ get: binding.get, set: binding.set, invert: true, onHover: setHover });

  // GSAP tweens the VISUAL position toward the committed value. The value is
  // already live in the FDM before this animation starts.
  const tweened = useRef({ v: binding.get() });
  useFrame(() => {
    const target = binding.get();
    if (Math.abs(tweened.current.v - target) > 0.0005) {
      gsap.to(tweened.current, { v: target, duration: 0.12, overwrite: true, ease: 'power2.out' });
    }
    const z = from + (to - from) * tweened.current.v;
    if (knob.current) knob.current.position.z = z;
    if (shaft.current) {
      shaft.current.position.z = (z + from) / 2 + 0.06;
      shaft.current.scale.z = Math.max(0.02, Math.abs(from - z) + 0.12);
    }
  });

  return (
    <group position={position}>
      <mesh ref={shaft} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.009, 0.009, 1, 8]} />
        <meshStandardMaterial color="#8a9199" metalness={0.6} roughness={0.35} />
      </mesh>
      <mesh ref={(m) => { knob.current = m; registerControl(name, m); }} {...handlers} castShadow>
        <cylinderGeometry args={[0.026, 0.026, 0.05, 16]} />
        <meshStandardMaterial color={colour} roughness={0.45} metalness={0.1}
          emissive={hover ? '#5a6472' : '#000000'} emissiveIntensity={hover ? 0.9 : 0} />
      </mesh>
    </group>
  );
}

/* ───────────────────────── flap lever with detents ───────────────────── */

function FlapLever({ position }) {
  const lever = useRef();
  const binding = COCKPIT_CONTROLS.flap;
  const [hover, setHover] = useState(false);
  const handlers = useDraggable({ get: binding.get, set: binding.set, sensitivity: 0.005, invert: true, onHover: setHover });
  const tweened = useRef({ v: binding.get() });

  useFrame(() => {
    const target = binding.get();
    if (Math.abs(tweened.current.v - target) > 0.0005) {
      // Slightly springy, so the lever visibly drops into its notch.
      gsap.to(tweened.current, { v: target, duration: 0.22, overwrite: true, ease: 'back.out(1.6)' });
    }
    if (lever.current) lever.current.rotation.x = -0.5 + tweened.current.v * 0.85;
  });

  return (
    <group position={position}>
      {/* Detent gate */}
      <mesh position={[0, -0.02, 0.02]}>
        <boxGeometry args={[0.02, 0.1, 0.09]} />
        <meshStandardMaterial color={PANEL_DARK} roughness={0.8} />
      </mesh>
      <group ref={lever}>
        <mesh position={[0, 0.05, 0]} {...handlers} castShadow>
          <boxGeometry args={[0.016, 0.1, 0.016]} />
          <meshStandardMaterial color="#b6bcc2" metalness={0.5} roughness={0.4} />
        </mesh>
        <mesh position={[0, 0.1, 0]} {...handlers} ref={(m) => registerControl('flap', m)}>
          <boxGeometry args={[0.05, 0.022, 0.03]} />
          <meshStandardMaterial color={KNOB_BLACK} roughness={0.5}
            emissive={hover ? '#5a6472' : '#000000'} emissiveIntensity={hover ? 0.9 : 0} />
        </mesh>
      </group>
    </group>
  );
}

/* ───────────────────────── parking brake (pull handle) ───────────────── */

function ParkingBrake({ position }) {
  const handle = useRef();
  const [hover, setHover] = useState(false);
  const binding = COCKPIT_CONTROLS.parkingBrake;
  const set = useSimStore((s) => s.setControl);
  const tweened = useRef({ v: binding.get() });

  useFrame(() => {
    const target = binding.get();
    if (Math.abs(tweened.current.v - target) > 0.001) {
      gsap.to(tweened.current, { v: target, duration: 0.18, overwrite: true, ease: 'power3.out' });
    }
    if (handle.current) {
      handle.current.position.z = binding.travel.from + (binding.travel.to - binding.travel.from) * tweened.current.v;
    }
  });

  return (
    <group position={position}>
      <mesh
        ref={(m) => { handle.current = m; registerControl('parkingBrake', m); }}
        onClick={(e) => {
          e.stopPropagation();
          binding.set(binding.get() ? 0 : 1);
        }}
        onPointerOver={(e) => { e.stopPropagation(); setHover(true); document.body.style.cursor = 'pointer'; }}
        onPointerOut={() => { setHover(false); document.body.style.cursor = 'auto'; }}
        castShadow
      >
        <cylinderGeometry args={[0.022, 0.022, 0.045, 14]} />
        <meshStandardMaterial color="#b8352f" roughness={0.45}
          emissive={hover ? '#ff6a5e' : '#000000'} emissiveIntensity={hover ? 0.8 : 0} />
      </mesh>
    </group>
  );
}

/* ───────────────────────── magneto key switch ────────────────────────── */

function MagnetoSwitch({ position }) {
  const key = useRef();
  const binding = COCKPIT_CONTROLS.magnetos;
  const tweened = useRef({ a: 0 });
  const [cranking, setCranking] = useState(false);
  const [keyHover, setKeyHover] = useState(false);

  useFrame(() => {
    const idx = clamp(Math.round(binding.get()), 0, 3);
    const target = cranking ? 1.35 : binding.angles[idx];
    if (Math.abs(tweened.current.a - target) > 0.001) {
      gsap.to(tweened.current, { a: target, duration: 0.14, overwrite: true, ease: 'power2.out' });
    }
    if (key.current) key.current.rotation.z = -tweened.current.a;
  });

  const advance = (e) => {
    e.stopPropagation();
    binding.set((binding.get() + 1) % 4);
  };
  const crank = async (e) => {
    e.stopPropagation();
    if (useSimStore.getState().engineRunning) return;
    setCranking(true);
    await runStartSequence();
    setCranking(false);
  };

  return (
    <group position={position}>
      <mesh rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[0.03, 0.03, 0.012, 18]} />
        <meshStandardMaterial color={PANEL_DARK} roughness={0.7} />
      </mesh>
      <group ref={key} position={[0, 0, -0.012]}>
        <mesh
          onClick={advance}
          onDoubleClick={crank}
          onPointerOver={(e) => { e.stopPropagation(); setKeyHover(true); document.body.style.cursor = 'pointer'; }}
          onPointerOut={() => { setKeyHover(false); document.body.style.cursor = 'auto'; }}
          castShadow
          ref={(m) => registerControl('magnetos', m)}
        >
          <boxGeometry args={[0.014, 0.055, 0.009]} />
          <meshStandardMaterial color="#d6c07a" metalness={0.6} roughness={0.35}
            emissive={keyHover ? '#ffd98a' : '#000000'} emissiveIntensity={keyHover ? 1.0 : 0} />
        </mesh>
      </group>
    </group>
  );
}

/* ───────────────────────── yoke ──────────────────────────────────────── */

/**
 * The yoke. Two jobs:
 *   1. It MIRRORS the live commanded stick position, wherever that came from
 *      (keyboard, mouse, autopilot later).
 *   2. It is itself a control: drag it to fly. Pull back / push forward for
 *      elevator, left / right for aileron, and it springs back to centre on
 *      release like a real spring-loaded yoke.
 *
 * Dragging writes the command straight into the control channel — the same
 * channel the keyboard writes to — so there is still exactly one authoritative
 * value (brief Rule 3 / §6).
 */
function Yoke({ position }) {
  const column = useRef();
  const wheel = useRef();
  const { gl } = useThree();
  const drag = useRef({ active: false, x0: 0, y0: 0, e0: 0, a0: 0 });
  const [hover, setHover] = useState(false);

  const onPointerDown = (e) => {
    e.stopPropagation();
    const d = drag.current;
    d.active = true;
    dragState.active = true;
    d.x0 = e.clientX;
    d.y0 = e.clientY;
    d.e0 = simulation.controls.elevator;
    d.a0 = simulation.controls.aileron;
    gl.domElement.style.cursor = 'grabbing';

    const move = (ev) => {
      if (!d.active) return;
      // Pulling the yoke TOWARD you (dragging down the screen) is nose-up.
      const dy = (ev.clientY - d.y0) * 0.0045;
      const dx = (ev.clientX - d.x0) * 0.0045;
      simulation.setControls({
        elevator: clamp(d.e0 + dy, -1, 1),
        aileron: clamp(d.a0 + dx, -1, 1),
      });
    };
    const up = () => {
      d.active = false;
      dragState.active = false;
      gl.domElement.style.cursor = 'auto';
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  useFrame((_, dt) => {
    // Spring back to centre once released, as a real yoke does.
    if (!drag.current.active) {
      const c = simulation.controls;
      const k = Math.min(1, dt * 3.2);
      const e = c.elevator * (1 - k);
      const a = c.aileron * (1 - k);
      if (Math.abs(c.elevator) > 0.001 || Math.abs(c.aileron) > 0.001) {
        simulation.setControls({
          elevator: Math.abs(e) < 0.001 ? 0 : e,
          aileron: Math.abs(a) < 0.001 ? 0 : a,
        });
      }
    }
    const pitch = simulation.controls.elevator;
    const roll = simulation.controls.aileron;
    if (column.current) column.current.position.z = pitch * 0.07;
    if (wheel.current) wheel.current.rotation.z = -roll * 1.25;
  });

  const colour = hover ? '#2d3238' : KNOB_BLACK;

  return (
    <group position={position} ref={column}>
      <mesh rotation={[Math.PI / 2, 0, 0]} castShadow>
        <cylinderGeometry args={[0.018, 0.018, 0.34, 12]} />
        <meshStandardMaterial color="#3c4248" metalness={0.5} roughness={0.5} />
      </mesh>
      <group
        ref={(m) => { wheel.current = m; registerControl('yoke', m); }}
        position={[0, 0, -0.17]}
        onPointerDown={onPointerDown}
        onPointerOver={(e) => { e.stopPropagation(); setHover(true); gl.domElement.style.cursor = 'grab'; }}
        onPointerOut={() => { setHover(false); if (!drag.current.active) gl.domElement.style.cursor = 'auto'; }}
      >
        <mesh castShadow>
          <torusGeometry args={[0.1, 0.014, 10, 28, Math.PI * 1.15]} />
          <meshStandardMaterial color={colour} roughness={0.55} />
        </mesh>
        <mesh rotation={[0, 0, Math.PI]} castShadow>
          <torusGeometry args={[0.1, 0.014, 10, 16, Math.PI * 0.45]} />
          <meshStandardMaterial color={colour} roughness={0.55} />
        </mesh>
        {[-1, 1].map((s) => (
          <mesh key={s} position={[s * 0.1, -0.015, 0]} castShadow>
            <boxGeometry args={[0.035, 0.05, 0.03]} />
            <meshStandardMaterial color={colour} roughness={0.6} />
          </mesh>
        ))}
        {/* Invisible grab volume: the rim alone is a hard target to hit. */}
        <mesh visible={false}>
          <boxGeometry args={[0.26, 0.24, 0.1]} />
        </mesh>
      </group>
    </group>
  );
}

/* ───────────────────────── instrument faces in 3D ────────────────────── */

const GAUGES_3D = [...SIX_PACK, ...ENGINE_GAUGES];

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
const KR_COCKPIT = true;

function LiveGauges() {
  const gauges = useMemo(() => [...SIX_PACK, ...ENGINE_GAUGES], []);
  const { canvases } = useInstrumentCanvases(gauges, 256);

  const textures = useMemo(() => {
    const m = new Map();
    for (const inst of gauges) {
      const tex = new THREE.CanvasTexture(canvases.get(inst.id));
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      m.set(inst.id, tex);
    }
    return m;
  }, [canvases, gauges]);

  // The canvases are repainted every frame by the shared rAF loop, so the GPU
  // copy has to be invalidated to match.
  useFrame(() => {
    for (const tex of textures.values()) tex.needsUpdate = true;
  });

  useEffect(() => () => textures.forEach((t) => t.dispose()), [textures]);

  if (BARE_PANEL) return null;

  return (
    <group>
      {gauges.map((inst) => {
        const slot = GAUGE_LAYOUT[inst.id];
        if (!slot) return null;
        const [x, y] = slot;
        const d = inst.id === 'rpm' ? GAUGE_DIAMETER * 0.94 : GAUGE_DIAMETER;
        return (
          <group key={inst.id} position={[x, PANEL_Y + y, PANEL_Z + 0.055]} rotation={[0.06, 0, 0]}>
            {/* Recessed barrel so the gauge reads as set INTO the panel. */}
            <mesh position={[0, 0, -0.016]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[d / 2 + 0.004, d / 2 + 0.004, 0.03, 24, 1, true]} />
              <meshStandardMaterial color={BEZEL} roughness={0.9} side={THREE.BackSide} />
            </mesh>
            <mesh position={[0, 0, -0.001]}>
              <ringGeometry args={[d / 2, d / 2 + 0.007, 28]} />
              <meshStandardMaterial color="#14171a" roughness={0.6} metalness={0.35} />
            </mesh>
            <mesh>
              <circleGeometry args={[d / 2, 40]} />
              <meshBasicMaterial map={textures.get(inst.id)} toneMapped={false} />
            </mesh>
          </group>
        );
      })}
    </group>
  );
}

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
      {!KR_COCKPIT && (
        <>
          {/* Controls. Throttle black, mixture red — as in the real aircraft. */}
          <PushPullControl
            binding={COCKPIT_CONTROLS.throttle}
            position={[-0.045, PANEL_Y - 0.085, PANEL_Z + 0.072]}
            colour={KNOB_BLACK}
            name="throttle"
          />
          <PushPullControl
            binding={COCKPIT_CONTROLS.mixture}
            position={[0.055, PANEL_Y - 0.085, PANEL_Z + 0.072]}
            colour="#b8352f"
            name="mixture"
          />
          <FlapLever position={[0.21, PANEL_Y - 0.095, PANEL_Z + 0.085]} />
          <ParkingBrake position={[-0.175, PANEL_Y - 0.09, PANEL_Z + 0.08]} />
          <MagnetoSwitch position={[-0.3, PANEL_Y - 0.075, PANEL_Z + 0.03]} />

          <Yoke position={[EYE.x, PANEL_Y - 0.10, PANEL_Z + 0.46]} />

          {/* Cabin interior. Built from separate surfaces, NOT an enclosing box:
              a closed box puts its front wall between the eye and the panel and
              the whole view goes black. The front is deliberately open — that is
              the windscreen. */}
          <CabinInterior />
        </>
      )}
    </group>
  );
}
