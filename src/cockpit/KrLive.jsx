/**
 * What makes the KR cockpit a cockpit rather than a model: live screens, live
 * gauges, and parts that move because the simulation moved.
 *
 * Rendered as a CHILD of the KrCockpit group, so everything here is expressed
 * in the model's own units and the group's scale/rotation carry it into the
 * world. That is deliberate: the positions below are the measured positions
 * from krParts.js, unchanged, so a display can never drift away from the bezel
 * it belongs in.
 *
 * ── Direction of travel ──
 * Nothing here is an input. Every transform is read from TELEMETRY — the
 * ACTUAL surface and lever positions JSBSim reports, not the commanded ones.
 * So when the flight model refuses or lags an input, the yoke in the cockpit
 * shows it. Input lives in KrControls.jsx.
 */
import { useMemo, useLayoutEffect, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { useInstrumentCanvases } from '../instruments/InstrumentPanel.jsx';
import { airspeedIndicator, attitudeIndicator, altimeter } from '../instruments/sixPack.js';
import { drawPfd, drawMfd } from '../instruments/glassDisplays.js';
import { DISPLAYS } from './krParts.js';
import { radios } from '../navigation/radioState.js';
import { navigation } from '../navigation/navigationState.js';
import { SCREEN_HZ, makeRateLimiter } from '../instruments/redrawRate.js';
import { useSimStore } from '../store/useSimStore.js';
import { getAirport } from '../environment/airportCatalogue.js';
import { DEFAULT_AIRPORT } from '../environment/airports.js';
import { spinDelta, bladeOpacity, makeFadeable, setOpacity } from '../aircraft/propellerSpin.js';

/**
 * Dev experiment switches, used to ATTRIBUTE the cockpit's frame cost rather
 * than guess at it. `?no-screens` stops the glass displays redrawing,
 * `?no-dials` stops the standby gauges. Measuring with each disabled is how
 * the bottleneck in docs/implementation/cockpit-performance-and-inputs.md was
 * identified. Neither affects the simulation.
 */
const QUERY = typeof location !== 'undefined' ? new URLSearchParams(location.search) : new URLSearchParams();
const NO_SCREENS = QUERY.has('no-screens');
const NO_DIALS = QUERY.has('no-dials');

/** Pixel resolution for the two big screens. 512x364 keeps text crisp. */
const SCREEN_W = 512;
const SCREEN_H = Math.round(512 * (0.1421 / 0.1999));

/**
 * The displays face the pilot, who is at SMALLER z than the panel, so their
 * normals point along −z in model space. A plane's default normal is +z, so a
 * 180° yaw turns it to face the pilot — and because that same yaw flips the
 * local x axis, which is LEFT in this model, the texture comes out the right
 * way round rather than mirrored.
 */
const FACE_PILOT = [0, Math.PI, 0];
/** Sit a hair in front of the model's own surface so there is no z-fighting. */
const PROUD = 0.004;

/* ───────────────────────── the two big screens ───────────────────────── */

function GlassScreen({ spec, draw, options }) {
  /**
   * Repainted at SCREEN_HZ, not every frame. Measured: redrawing both screens
   * every frame cost ~39% of the cockpit's frame rate, for a picture that is
   * indistinguishable at 20 Hz. See instruments/redrawRate.js.
   */
  const shouldRedraw = useRef(makeRateLimiter(SCREEN_HZ)).current;
  // Held in a ref so a range change does not re-create the canvas texture.
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const texture = useMemo(() => {
    const canvas = document.createElement('canvas');
    canvas.width = SCREEN_W;
    canvas.height = SCREEN_H;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    return tex;
  }, []);

  useFrame(() => {
    if (!simulation.ready || NO_SCREENS) return;
    // The radios are powered by the avionics bus, so the bus state is pushed
    // in before anything draws. Tuning is refused with the bus off, and the
    // frequencies render dark — see navigation/radioState.js.
    radios.setPowered(simulation.current[T.AVIONICS_ON] > 0.5);
    // Advance the flight plan if the active waypoint has genuinely been
    // reached — geodesic distance AND passed abeam, never screen proximity.
    navigation.sequence({
      latDeg: (simulation.current[T.LAT] * 180) / Math.PI,
      lonDeg: (simulation.current[T.LON] * 180) / Math.PI,
    });
    if (!shouldRedraw()) return;
    const canvas = texture.image;
    draw(canvas.getContext('2d'), canvas.width, canvas.height, simulation.current, optionsRef.current);
    // Only flag the upload when something was actually repainted — setting
    // this every frame re-uploads an unchanged image.
    texture.needsUpdate = true;
  });

  useLayoutEffect(() => () => texture.dispose(), [texture]);

  const [cx, cy, cz] = spec.centre;
  return (
    <mesh position={[cx, cy, cz - PROUD]} rotation={FACE_PILOT}>
      <planeGeometry args={spec.size} />
      <meshBasicMaterial map={texture} toneMapped={false} />
    </mesh>
  );
}

/* ──────────────────────── the three standby dials ────────────────────── */

/**
 * The model's standby gauges have their needles painted into the texture. We
 * cover each face with the SAME canvas the 2D instrument strip uses, so the
 * panel in the cockpit and the panel in the HUD are literally the same pixels
 * and cannot disagree.
 */
function StandbyGauges() {
  const instruments = useMemo(() => (NO_DIALS ? [] : [airspeedIndicator, attitudeIndicator, altimeter]), []);
  const { canvases, dirty } = useInstrumentCanvases(instruments, 256);

  const textures = useMemo(() => {
    const m = new Map();
    for (const inst of instruments) {
      const tex = new THREE.CanvasTexture(canvases.get(inst.id));
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 8;
      m.set(inst.id, tex);
    }
    return m;
  }, [canvases, instruments]);

  /**
   * The canvases are repainted by the shared rAF loop, which now runs at
   * DIAL_HZ. Upload only when it has actually repainted: flagging every frame
   * re-sent three unchanged 256x256 textures to the GPU sixty times a second.
   */
  const uploaded = useRef(-1);
  useFrame(() => {
    if (uploaded.current === dirty.current) return;
    uploaded.current = dirty.current;
    for (const tex of textures.values()) tex.needsUpdate = true;
  });
  useLayoutEffect(() => () => textures.forEach((t) => t.dispose()), [textures]);

  return (
    <>
      {instruments.map((inst) => {
        const spec = DISPLAYS[inst.id];
        if (!spec) return null;
        const [cx, cy, cz] = spec.centre;
        return (
          <mesh key={inst.id} position={[cx, cy, cz - PROUD]} rotation={FACE_PILOT}>
            <circleGeometry args={[spec.size[0] / 2, 48]} />
            <meshBasicMaterial map={textures.get(inst.id)} toneMapped={false} />
          </mesh>
        );
      })}
    </>
  );
}

/* ─────────────────────────── moving parts ────────────────────────────── */

/**
 * Give an object a pivot it can rotate about.
 *
 * A glTF node's origin is wherever the modeller left it — usually the scene
 * origin, metres away from the part. Rotating such an object swings it across
 * the cabin instead of turning it in place. Inserting a group AT the pivot and
 * offsetting the child by the same amount makes rotation behave, without
 * touching the geometry.
 *
 * The pivot is measured in the MODEL ROOT's space but a node's `position` is
 * in its PARENT's space, so it has to be converted first. Skipping that step
 * works only for nodes whose ancestors are all at identity — and silently
 * displaces the rest. (It flung a propeller blade out past the wingtip in the
 * exterior model before the same fix was applied there.)
 */
function attachPivot(root, object, pivotInRootSpace) {
  if (!object || object.userData.krPivot) return object.parent;
  root.updateMatrixWorld(true);
  const parent = object.parent;

  const rootToParent = parent.matrixWorld.clone().invert().multiply(root.matrixWorld);
  const pivot = new THREE.Vector3(...pivotInRootSpace).applyMatrix4(rootToParent);

  const group = new THREE.Group();
  group.position.copy(pivot);
  object.position.sub(pivot);
  parent.add(group);
  group.add(object);
  object.userData.krPivot = true;
  return group;
}

/** Remember where a part started, so travel is always relative to its rest. */
function restOf(object) {
  if (!object.userData.krRest) object.userData.krRest = object.position.clone();
  return object.userData.krRest;
}

function MovingParts({ moving, root }) {
  const state = useRef(null);

  useLayoutEffect(() => {
    const yokeSpec = moving.yoke;
    const yokePivot = yokeSpec ? attachPivot(root, yokeSpec.objects[0], yokeSpec.pivot) : null;
    if (yokeSpec) restOf(yokeSpec.objects[0]);
    for (const id of ['pedalLeft', 'pedalRight', 'throttle', 'propeller', 'mixture', 'parkingBrake']) {
      moving[id]?.objects.forEach(restOf);
    }

    // Propeller seen through the windscreen. Same treatment as the exterior:
    // blades turn at the true rate and fade as they wind up.
    const bladeSpec = moving.propellerBlades;
    const bladePivots = [];
    const bladeMeshes = [];
    if (bladeSpec) {
      for (const obj of bladeSpec.objects) {
        bladePivots.push(attachPivot(root, obj, bladeSpec.hinge));
        obj.traverse?.((o) => { if (o.isMesh) { makeFadeable(o); bladeMeshes.push(o); } });
      }
    }

    /* Elevator trim wheel: a real 172's wheel turns about 2.5 full turns from
       stop to stop, so the visible rotation is that times the commanded trim.
       The indicator plate beside it slides with the same value. */
    const trimSpec = moving.trimWheel;
    const trimPivot = trimSpec ? attachPivot(root, trimSpec.objects[0], trimSpec.hinge) : null;
    const trimInd = moving.trimIndicator;
    trimInd?.objects.forEach(restOf);

    state.current = { yokePivot, bladePivots, bladeMeshes, spin: 0, trimPivot, trimSpec, trimInd };
  }, [moving, root]);

  useFrame((_, dt) => {
    if (!simulation.ready || !state.current) return;
    const t = simulation.current;
    const { yokePivot, bladePivots, bladeMeshes } = state.current;

    /* Propeller, from actual engine RPM. */
    if (bladePivots?.length) {
      state.current.spin += spinDelta(t[T.RPM], dt);
      for (const pivot of bladePivots) pivot.rotation.z = state.current.spin;
      const a = bladeOpacity(t[T.RPM]);
      for (const mesh of bladeMeshes) setOpacity(mesh, a);
    }

    /* Yoke — ACTUAL aileron and elevator, so a jammed or rate-limited surface
       shows up in the cockpit instead of being hidden by the command. */
    const yoke = moving.yoke;
    if (yoke && yokePivot) {
      yokePivot.rotation.z = -t[T.AILERON_POS] * yoke.maxRollRad;
      const obj = yoke.objects[0];
      const rest = restOf(obj);
      // Elevator back (positive command, nose up) pulls the yoke toward the
      // pilot, which is −z in this model's forward-positive frame.
      obj.position.z = rest.z - t[T.ELEVATOR_POS] * yoke.pushTravel;
    }

    /* Elevator trim wheel and its position indicator.
       Driven by the COMMANDED trim: JSBSim exposes no trim-position readback,
       and a trim wheel has no servo lag anyway — where the pilot leaves it is
       where it is. Flagged here so the distinction is not silently lost. */
    {
      const { trimPivot, trimSpec, trimInd } = state.current;
      const trim = simulation.controls.elevatorTrim ?? 0;
      if (trimPivot && trimSpec) {
        trimPivot.rotation.x = trim * trimSpec.turnsPerFullTravel * Math.PI * 2;
      }
      if (trimInd) {
        for (const obj of trimInd.objects) {
          obj.position.y = restOf(obj).y + trim * trimInd.travel;
        }
      }
    }

    /* Rudder pedals — one forward, the other back. */
    const rud = t[T.RUDDER_POS];
    for (const [id, sign] of [['pedalLeft', 1], ['pedalRight', -1]]) {
      const spec = moving[id];
      if (!spec) continue;
      for (const obj of spec.objects) {
        obj.position.z = restOf(obj).z + sign * rud * spec.pushTravel;
      }
    }

    /* Quadrant plungers. Throttle uses the ACTUAL position JSBSim reports;
       mixture has no actual-position property in the c172p, so the commanded
       value is used and labelled as such here rather than silently. */
    // Read the FDM COMMAND channel, not the UI store: the store is only
    // written by UI widgets, so a command from the keyboard, a test or the
    // autopilot would leave these levers frozen.
    const controls = simulation.controls;
    const plungers = [
      ['throttle', t[T.THROTTLE_POS]],
      ['mixture', controls.mixture],
      ['propeller', 1], // fixed-pitch 172: the blue lever does not move
    ];
    for (const [id, value] of plungers) {
      const spec = moving[id];
      if (!spec) continue;
      // Pushed fully IN is full power / full rich, so travel runs backwards.
      for (const obj of spec.objects) {
        obj.position.z = restOf(obj).z + (1 - value) * -spec.pullTravel;
      }
    }

    /* Parking brake knob: out when set. */
    const brake = moving.parkingBrake;
    if (brake) {
      const set = controls.parkingBrake ? 1 : 0;
      for (const obj of brake.objects) {
        obj.position.z = restOf(obj).z - set * brake.pullTravel;
      }
    }
  });

  return null;
}

/* ─────────────────────────────── export ──────────────────────────────── */

export function KrLive({ parts }) {
  const rangeNm = useSimStore((s) => s.mapRangeNm);
  const confirmedAirportIcao = useSimStore((s) => s.confirmedAirportIcao);
  const airport = useMemo(
    () => (confirmedAirportIcao ? getAirport(confirmedAirportIcao) : null) ?? DEFAULT_AIRPORT,
    [confirmedAirportIcao],
  );
  // Dev handle for verification. A test cannot read the store through a
  // dynamic import under Vite — HMR can hand back a second module instance
  // whose state never changes — so the live value is published from the
  // component that actually consumes it.
  if (import.meta.env.DEV) window.__mapRangeNm = rangeNm;
  if (!parts) return null;
  const { displays, moving } = parts;

  return (
    <>
      {displays.pfd && <GlassScreen spec={displays.pfd} draw={drawPfd} />}
      {displays.mfd && <GlassScreen spec={displays.mfd} draw={drawMfd} options={{ rangeNm, airport }} />}
      <StandbyGauges />
      <MovingParts moving={moving} root={parts.root} />
    </>
  );
}
