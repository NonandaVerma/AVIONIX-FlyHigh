/**
 * Camera rig — cockpit, chase, orbit and free views.
 *
 * Hard rule from the brief: the camera READS the aircraft pose and never
 * influences it. There is no path from this file back into the simulation.
 * Head-look is applied as an offset ON TOP of the airframe attitude, so
 * looking around can never alter where the aircraft is pointing.
 *
 * Cockpit and chase are driven from the interpolated FDM pose, so the view and
 * the airframe cannot drift apart. Chase uses an exponential follow on the
 * boom so the aircraft's motion is legible without the view feeling detached
 * (the pattern from OpenSkyFlight's ChaseCameraController, MIT).
 */
import { useRef, useEffect } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { useSimStore } from '../store/useSimStore.js';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { AIRFRAME } from '../aircraft/geometry.js';
import { clamp } from '../utils/units.js';
import { dragState } from '../cockpit/dragState.js';
import { liveTrafficRuntime } from '../environment/liveTrafficRuntime.js';

/** Pilot's eye in body metres — left seat; see aircraft/geometry.js. */
const EYE = new THREE.Vector3(...AIRFRAME.eyepoint);

/** Chase boom direction; its LENGTH is the zoomable follow distance. */
const CHASE_BOOM = new THREE.Vector3(0, 7.5, 30);
const CHASE_PITCH_DOWN = -0.11;

/**
 * Zoom limits per mode. Zoom means different things in each: field of view in
 * the cockpit (the head cannot move through the panel), follow distance in
 * chase, orbit radius in orbit, and travel along the view axis when free.
 */
const ZOOM = {
  cockpitFov: { min: 32, max: 95, default: 72 },
  chaseDist: { min: 0.35, max: 3.0, default: 1.0 }, // multiplier on the boom
  freeStep: 0.12,
};

/** Head-look limits. A pilot can turn their head a long way, but not freely. */
const LOOK_YAW_LIMIT = 2.3;   // ~130°, enough to see behind the shoulder
const LOOK_PITCH_LIMIT = 1.0; // ~57° up/down
const LOOK_SENSITIVITY = 0.0032;

/**
 * Mouse/keyboard head-look state, shared by the rig.
 *
 * Drag with the LEFT button over empty space, or hold the RIGHT button
 * anywhere. Left-drag on a cockpit control is consumed by that control
 * (it calls stopPropagation), so looking around never fights the levers.
 */
function useHeadLook(enabled) {
  const look = useRef({ yaw: 0, pitch: 0, targetYaw: 0, targetPitch: 0 });
  const { gl } = useThree();

  useEffect(() => {
    if (!enabled) return;
    const el = gl.domElement;
    let dragging = false;
    let lastX = 0;
    let lastY = 0;

    const down = (e) => {
      if (e.button !== 0 && e.button !== 2) return;
      if (dragState.active) return; // a cockpit control already owns this drag
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const move = (e) => {
      // A drag that began on a cockpit lever belongs to that lever, not to the
      // pilot's head. Without this, pulling the throttle also swung the view.
      if (!dragging || dragState.active) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      const L = look.current;
      L.targetYaw = clamp(L.targetYaw - dx * LOOK_SENSITIVITY, -LOOK_YAW_LIMIT, LOOK_YAW_LIMIT);
      L.targetPitch = clamp(L.targetPitch - dy * LOOK_SENSITIVITY, -LOOK_PITCH_LIMIT, LOOK_PITCH_LIMIT);
    };
    const up = () => { dragging = false; };
    const ctx = (e) => e.preventDefault(); // right-drag must not open the menu

    // Double-click snaps the view back to straight ahead.
    const dbl = () => { look.current.targetYaw = 0; look.current.targetPitch = 0; };

    el.addEventListener('pointerdown', down);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    el.addEventListener('contextmenu', ctx);
    el.addEventListener('dblclick', dbl);

    // Keyboard view presets, as a real pilot glances: numpad-style.
    const key = (e) => {
      const L = look.current;
      switch (e.code) {
        /*
          Numpad only. `[` and `]` were aliases here AND the MFD map range
          keys in `keyBindings.js`, so changing map range jerked the head
          camera 1.15 rad sideways at the same time — one keypress, two
          unrelated effects, neither of them cancellable.

          The brackets are the map's: that is what the key reference says
          they do, and head-look has a dedicated numpad cluster.
        */
        case 'Numpad4': L.targetYaw = 1.15; break;  // look left
        case 'Numpad6': L.targetYaw = -1.15; break; // look right
        case 'Numpad8': L.targetPitch = 0.45; break;
        case 'Numpad2': L.targetPitch = -0.45; break;
        case 'Numpad5': L.targetYaw = 0; L.targetPitch = 0; break;
        default: return;
      }
    };
    window.addEventListener('keydown', key);

    return () => {
      el.removeEventListener('pointerdown', down);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      el.removeEventListener('contextmenu', ctx);
      el.removeEventListener('dblclick', dbl);
      window.removeEventListener('keydown', key);
    };
  }, [enabled, gl]);

  return look;
}

/**
 * Mouse-wheel zoom for every camera mode.
 *
 * Previously only orbit had zoom, because Drei's OrbitControls provided it.
 * Each mode now gets the zoom that makes sense for it, with its own limits,
 * and the values persist per mode so switching views does not reset them.
 */
function useZoom(mode, enabled) {
  const zoom = useRef({
    cockpitFov: ZOOM.cockpitFov.default,
    chaseDist: ZOOM.chaseDist.default,
    freeDolly: 0,
  });
  const { gl } = useThree();

  useEffect(() => {
    if (!enabled) return;
    const el = gl.domElement;
    const onWheel = (e) => {
      e.preventDefault();
      const z = zoom.current;
      const step = Math.sign(e.deltaY);
      if (mode === 'cockpit') {
        z.cockpitFov = clamp(z.cockpitFov + step * 3.5, ZOOM.cockpitFov.min, ZOOM.cockpitFov.max);
      } else if (mode === 'chase') {
        z.chaseDist = clamp(z.chaseDist * (1 + step * 0.12), ZOOM.chaseDist.min, ZOOM.chaseDist.max);
      } else if (mode === 'free') {
        z.freeDolly = step;
      }
      // 'orbit' is handled by OrbitControls' own dolly.
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [mode, enabled, gl]);

  return zoom;
}

export function CameraRig({ poseRef, resetKey = 0 }) {
  const mode = useSimStore((s) => s.cameraMode);
  const { camera } = useThree();
  const look = useHeadLook(mode === 'cockpit' || mode === 'chase');
  const zoom = useZoom(mode, mode !== 'orbit');

  const smoothQuat = useRef(new THREE.Quaternion());
  const tmpVec = useRef(new THREE.Vector3()).current;
  const tmpQuat = useRef(new THREE.Quaternion()).current;
  const lookQuat = useRef(new THREE.Quaternion()).current;
  const lookEuler = useRef(new THREE.Euler(0, 0, 0, 'YXZ')).current;
  const initialised = useRef(false);

  // Re-snap chase/cockpit camera onto the relocated aircraft without changing `cameraMode`.
  useEffect(() => {
    initialised.current = false;
    look.current.yaw = 0;
    look.current.pitch = 0;
    look.current.targetYaw = 0;
    look.current.targetPitch = 0;
  }, [resetKey, look]);

  /** Mode transition: 0..1, eased, so switching views is not a hard cut. */
  const blend = useRef({
    from: mode,
    t: 1,
    pos: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
    fov: 55,
  });
  const targetPos = useRef(new THREE.Vector3()).current;
  const targetQuat = useRef(new THREE.Quaternion()).current;
  const prevMode = useRef(mode);
  useEffect(() => {
    if (prevMode.current !== mode) {
      blend.current.from = prevMode.current;
      blend.current.t = initialised.current ? 0 : 1;
      blend.current.pos.copy(camera.position);
      blend.current.quat.copy(camera.quaternion);
      blend.current.fov = camera.fov;
      prevMode.current = mode;
    }
  }, [mode, camera]);

  useFrame((_, dt) => {
    // One-click Live ADS-B Spotter camera overrides normal camera while watching a real flight.
    const watched = liveTrafficRuntime.getWatchedScenePose();
    if (watched) {
      const dist = watched.ac.isLarge ? 78 : 26;
      const side = watched.ac.isLarge ? 26 : 8.5;
      const up = watched.ac.isLarge ? 18 : 5.5;
      const hdgRad = watched.trackDeg * (Math.PI / 180);
      const fx = Math.sin(hdgRad);
      const fz = -Math.cos(hdgRad);
      const rx = Math.cos(hdgRad);
      const rz = Math.sin(hdgRad);
      targetPos.set(
        watched.x - fx * dist + rx * side,
        watched.y + up,
        watched.z - fz * dist + rz * side,
      );
      camera.position.lerp(targetPos, 1 - Math.exp(-8 * dt));
      camera.lookAt(watched.x, watched.y + 1.5, watched.z);
      setLens(camera, 52, 0.5);
      return;
    }

    if (!simulation.ready || !poseRef.current) return;
    const { position, quaternion } = poseRef.current;

    if (!initialised.current) {
      smoothQuat.current.copy(quaternion);
      initialised.current = true;
    }

    // Smooth the head-look toward its target so it never snaps.
    const L = look.current;
    const k = 1 - Math.exp(-14 * dt);
    L.yaw += (L.targetYaw - L.yaw) * k;
    L.pitch += (L.targetPitch - L.pitch) * k;
    lookEuler.set(L.pitch, L.yaw, 0, 'YXZ');
    lookQuat.setFromEuler(lookEuler);
    // Dev handle: lets tests assert that an interaction did or did not move
    // the pilot's head, independently of the aircraft's own motion.
    if (import.meta.env.DEV) window.__headLook = { yaw: L.targetYaw, pitch: L.targetPitch };

    // Ease the view-change blend (smoothstep over 0.38 s).
    const b = blend.current;
    if (b.t < 1) b.t = Math.min(1, b.t + dt / 0.38);
    const easeT = b.t * b.t * (3 - 2 * b.t);

    if (mode === 'cockpit') {
      // Rigidly attached to the airframe: the view pitches, rolls and yaws
      // exactly with the aircraft, including inverted. Head-look is composed
      // AFTER the airframe attitude, so it is a head turn, not a control input.
      tmpVec.copy(EYE).applyQuaternion(quaternion);
      targetPos.copy(position).add(tmpVec);
      targetQuat.copy(quaternion).multiply(lookQuat);
      if (b.t < 1) {
        camera.position.lerpVectors(b.pos, targetPos, easeT);
        camera.quaternion.slerpQuaternions(b.quat, targetQuat, easeT);
        const fov = b.fov + (zoom.current.cockpitFov - b.fov) * easeT;
        setLens(camera, fov, 0.08);
      } else {
        camera.position.copy(targetPos);
        camera.quaternion.copy(targetQuat);
        // Zoom in the cockpit is FOV only: moving the eye would push it through
        // the panel or outside the fuselage.
        setLens(camera, zoom.current.cockpitFov, 0.08);
      }
    } else if (mode === 'chase') {
      const ks = 1 - Math.exp(-6 * dt);
      smoothQuat.current.slerp(quaternion, ks);
      tmpVec.copy(CHASE_BOOM).multiplyScalar(zoom.current.chaseDist).applyQuaternion(smoothQuat.current);
      targetPos.copy(position).add(tmpVec);
      targetQuat.copy(smoothQuat.current).multiply(lookQuat);
      tmpQuat.setFromAxisAngle(RIGHT_AXIS, CHASE_PITCH_DOWN);
      targetQuat.multiply(tmpQuat);
      if (b.t < 1) {
        camera.position.lerpVectors(b.pos, targetPos, easeT);
        camera.quaternion.slerpQuaternions(b.quat, targetQuat, easeT);
        const fov = b.fov + (55 - b.fov) * easeT;
        setLens(camera, fov, 0.5);
      } else {
        camera.position.copy(targetPos);
        camera.quaternion.copy(targetQuat);
        setLens(camera, 55, 0.5);
      }
    } else if (mode === 'orbit') {
      setLens(camera, 50, 0.5);
    } else if (mode === 'free') {
      // Free camera: the wheel dollies along the view axis.
      if (zoom.current.freeDolly !== 0) {
        const d = zoom.current.freeDolly;
        zoom.current.freeDolly = 0;
        tmpVec.set(0, 0, 1).applyQuaternion(camera.quaternion)
          .multiplyScalar(d * Math.max(2, camera.position.distanceTo(position)) * ZOOM.freeStep);
        camera.position.add(tmpVec);
      }
      setLens(camera, 55, 0.5);
    }
  });

  return mode === 'orbit' ? <OrbitControlsOnAircraft poseRef={poseRef} /> : null;
}

const RIGHT_AXIS = new THREE.Vector3(1, 0, 0);

/**
 * A wide FOV in the cockpit is not a stylistic choice: a real pilot's useful
 * field of view is far wider than a 50° monitor frustum, and a narrow FOV makes
 * the cabin feel like a tunnel and the runway feel distant on the flare.
 */
function setLens(camera, fov, near) {
  if (camera.fov !== fov || camera.near !== near) {
    camera.fov = fov;
    camera.near = near;
    camera.updateProjectionMatrix();
  }
}

function OrbitControlsOnAircraft({ poseRef }) {
  const ref = useRef();
  useFrame(() => {
    if (ref.current && poseRef.current) {
      ref.current.target.copy(poseRef.current.position);
      ref.current.update();
    }
  });
  return <OrbitControls ref={ref} enablePan={false} minDistance={8} maxDistance={200} makeDefault />;
}
