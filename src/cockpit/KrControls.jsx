/**
 * Input layer for the KR cockpit: the parts you can actually grab.
 *
 * ── Why invisible proxies instead of handlers on the model's own meshes ──
 * The interactive meshes live deep inside a cloned glTF hierarchy and are
 * animated every frame by KrLive. Attaching React event handlers to them means
 * reparenting them into R3F's tree, which fights the animation layer for
 * ownership of the same transforms. A proxy is a separate, invisible volume at
 * the measured position of the part: it catches the pointer, the real mesh
 * moves, and neither one has to know about the other.
 *
 * Proxy positions and sizes are the measured values from
 * scripts/map-cockpit-parts.mjs, in model units, exactly like everything else
 * in this cockpit.
 *
 * ── The rule this file exists to honour ──
 * A drag writes the COMMAND to the flight model first. Nothing here moves a
 * mesh; KrLive redraws the part afterwards from what JSBSim reports back. So
 * if the simulation refuses an input, the cockpit shows the refusal.
 */
import { useRef, useEffect } from 'react';
import { useThree, useFrame } from '@react-three/fiber';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { useSimStore } from '../store/useSimStore.js';
import { COCKPIT_CONTROLS } from './controlBindings.js';
import { clamp } from '../utils/units.js';
import { dragState } from './dragState.js';
import { claimAxis, releaseAxis, holdsAxis } from '../controls/axisOwnership.js';
import { setControl as writeControl, engageStarter, releaseStarter } from '../controls/aircraftControls.js';

/**
 * Measured positions of the grabbable parts, model units.
 * `r` is the proxy radius; it is deliberately a little larger than the part so
 * a small knob is still reachable without pixel-hunting.
 */
const GRABS = {
  throttle: { at: [0.0387, 1.4199, 1.0547], r: 0.032 },
  mixture: { at: [-0.0704, 1.4199, 1.0547], r: 0.032 },
  parkingBrake: { at: [0.0662, 1.5175, 1.1004], r: 0.028 },
  // Placed slightly proud of the key head (z 1.0957) so the panel face never occludes clicks.
  ignition: { at: [0.4886, 1.4279, 1.082], r: 0.05 },
};

/** The pilot's half of the yoke bar, which spans both seats at x ±0.40. */
const YOKE_GRAB = { at: [0.30, 1.6441, 0.8693], size: [0.24, 0.06, 0.06] };

/** How far the pointer must travel for full deflection, in pixels. */
const DRAG_FULL_PX = 220;
/** Spring-back rate for the yoke, units per second — matches the HUD axes. */
const RETURN_RATE = 2.4;
/** Identifies the 3D yoke in the axis-ownership registry. */
const YOKE_OWNER = 'cockpit-yoke';

/**
 * Shared drag plumbing. Window listeners for the drag's lifetime, because an
 * R3F mesh handler stops firing the moment the pointer leaves the mesh — which
 * is immediately, on a knob this small. This is the same fix the HUD axis
 * controls needed.
 */
function useGrab({ onStart, onMove, onEnd }) {
  const { gl } = useThree();
  const st = useRef({ x0: 0, y0: 0 });

  return {
    onPointerDown: (e) => {
      e.stopPropagation();
      dragState.active = true; // stop the drag from swinging the head-look
      st.current.x0 = e.clientX;
      st.current.y0 = e.clientY;
      gl.domElement.style.cursor = 'grabbing';
      onStart?.();

      const move = (ev) => onMove?.(ev.clientX - st.current.x0, ev.clientY - st.current.y0);
      const up = () => {
        dragState.active = false;
        gl.domElement.style.cursor = 'auto';
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        onEnd?.();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    },
    onPointerOver: (e) => { e.stopPropagation(); gl.domElement.style.cursor = 'grab'; },
    onPointerOut: () => { if (!dragState.active) gl.domElement.style.cursor = 'auto'; },
  };
}

/** Invisible but raycastable. `visible={false}` would stop it catching clicks. */
const GHOST = <meshBasicMaterial transparent opacity={0} depthWrite={false} />;

/* ─────────────────── push-pull knobs (throttle, mixture) ─────────────── */

function PlungerGrab({ id, binding }) {
  const start = useRef(0);
  const handlers = useGrab({
    onStart: () => { start.current = binding.get(); },
    // Pulling the knob out (dragging DOWN the screen) reduces the setting.
    onMove: (_dx, dy) => binding.set(clamp(start.current - dy / DRAG_FULL_PX, 0, 1)),
  });
  const { at, r } = GRABS[id];
  return (
    <mesh position={at} {...handlers}>
      <sphereGeometry args={[r, 10, 8]} />
      {GHOST}
    </mesh>
  );
}

/* ────────────────────────── click-only controls ──────────────────────── */

function ClickGrab({ at, r, onClick }) {
  const { gl } = useThree();
  return (
    <mesh
      position={at}
      onPointerDown={(e) => { e.stopPropagation(); onClick(); }}
      onPointerOver={(e) => { e.stopPropagation(); gl.domElement.style.cursor = 'pointer'; }}
      onPointerOut={() => { if (!dragState.active) gl.domElement.style.cursor = 'auto'; }}
    >
      <sphereGeometry args={[r, 10, 8]} />
      {GHOST}
    </mesh>
  );
}

/**
 * A grab you HOLD rather than click.
 *
 * ── WHY THE IGNITION KEY IS NOT A BUTTON ──
 * A 172's ignition key is spring-loaded out of START. You turn it against
 * the spring, the starter cranks for as long as you hold it, and you let go
 * the moment the engine catches. Holding it after the engine is running
 * grinds the starter; letting go too early leaves it unstarted.
 *
 * The 3D key used to fire `runStartSequence()` — the automated macro behind
 * the HUD's START button — so the one control in the cockpit that models
 * that judgement instead removed it. The keyboard had it right all along
 * (`I` is a hold key); the 3D key did not.
 *
 * The macro is still there on the HUD button, for anyone who wants the
 * aeroplane running without the ceremony. This is the ceremony.
 */
function HoldGrab({ at, r, onPress, onRelease }) {
  const { gl } = useThree();
  const held = useRef(false);

  useEffect(() => {
    /*
      Released on the WINDOW, not on the mesh. A pointer that leaves the
      sphere mid-crank would otherwise never fire `pointerup`, and the
      starter would keep turning with nothing holding it.
    */
    const up = () => {
      if (!held.current) return;
      held.current = false;
      onRelease();
      gl.domElement.style.cursor = 'auto';
    };
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    window.addEventListener('blur', up);
    return () => {
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('blur', up);
      if (held.current) { held.current = false; onRelease(); }
    };
  }, [gl, onRelease]);

  return (
    <mesh
      position={at}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (held.current) return;
        held.current = true;
        onPress();
      }}
      onPointerOver={(e) => { e.stopPropagation(); gl.domElement.style.cursor = 'grab'; }}
      onPointerOut={() => { if (!dragState.active && !held.current) gl.domElement.style.cursor = 'auto'; }}
    >
      <sphereGeometry args={[r, 10, 8]} />
      {GHOST}
    </mesh>
  );
}

/* ──────────────────────────────── yoke ───────────────────────────────── */

/**
 * The yoke is the primary control, so it gets the largest grab volume and
 * both axes at once: across for aileron, fore-and-aft for elevator.
 *
 * It springs back to neutral on release, like the real thing and like every
 * other axis input in this simulator, so a yoke left alone does not hold a
 * deflection you have forgotten about.
 */
function YokeGrab() {
  const dragging = useRef(false);
  const start = useRef({ a: 0, e: 0 });

  const write = (aileron, elevator) => simulation.setControls({ aileron, elevator });

  const handlers = useGrab({
    onStart: () => {
      dragging.current = true;
      // Hold both axes for the drag AND its spring-back, so the HUD sliders
      // and the keyboard stop writing to them.
      claimAxis('aileron', YOKE_OWNER);
      claimAxis('elevator', YOKE_OWNER);
      start.current = {
        a: simulation.controls.aileron ?? 0,
        e: simulation.controls.elevator ?? 0,
      };
    },
    onMove: (dx, dy) => {
      // Right across the screen rolls right; pulling BACK (down the screen)
      // raises the nose, which is positive elevator.
      write(
        clamp(start.current.a + dx / DRAG_FULL_PX, -1, 1),
        clamp(start.current.e + dy / DRAG_FULL_PX, -1, 1),
      );
    },
    onEnd: () => { dragging.current = false; },
  });

  useFrame((_, dt) => {
    if (dragging.current) return;
    // Only ease an axis this yoke still owns. Easing unconditionally made the
    // yoke drag every other input back to neutral sixty times a second.
    const mine = holdsAxis('aileron', YOKE_OWNER) || holdsAxis('elevator', YOKE_OWNER);
    if (!mine) return;
    const step = RETURN_RATE * Math.min(dt, 0.1);
    const ease = (v) => (Math.abs(v) <= step ? 0 : v - Math.sign(v) * step);
    const a = simulation.controls.aileron ?? 0;
    const e = simulation.controls.elevator ?? 0;
    if (a === 0 && e === 0) {
      releaseAxis('aileron', YOKE_OWNER);
      releaseAxis('elevator', YOKE_OWNER);
      return;
    }
    write(ease(a), ease(e));
  });

  return (
    <mesh position={YOKE_GRAB.at} {...handlers}>
      <boxGeometry args={YOKE_GRAB.size} />
      {GHOST}
    </mesh>
  );
}

/* ─────────────────────────────── export ──────────────────────────────── */

export function KrControls({ parts }) {
  const setControl = useSimStore((s) => s.setControl);

  // Cursor must not be left as "grab" if this unmounts mid-hover.
  const { gl } = useThree();
  useEffect(() => () => { gl.domElement.style.cursor = 'auto'; }, [gl]);

  if (!parts) return null;

  return (
    <>
      <YokeGrab />
      <PlungerGrab id="throttle" binding={COCKPIT_CONTROLS.throttle} />
      <PlungerGrab id="mixture" binding={COCKPIT_CONTROLS.mixture} />

      {/* Parking brake: a knob you pull, so a click toggles it. */}
      <ClickGrab
        {...GRABS.parkingBrake}
        onClick={() => {
          const next = useSimStore.getState().controls.parkingBrake ? 0 : 1;
          /*
            Through the single writer, not around it. The 3D lever and the
            HUD switch must take the same path or they can disagree about
            what the brake is set to.
          */
          writeControl('parkingBrake', next);
        }}
      />

      {/*
        Ignition key — HELD to crank, exactly as the real one is and exactly
        as the `I` key already was. The HUD's START button keeps the
        automated sequence for anyone who wants it.
      */}
      <HoldGrab
        {...GRABS.ignition}
        onPress={engageStarter}
        onRelease={releaseStarter}
      />
    </>
  );
}
