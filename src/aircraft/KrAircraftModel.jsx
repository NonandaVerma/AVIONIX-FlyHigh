/**
 * The Cessna 172 exterior, with every control surface it has actually driven
 * by the flight model.
 *
 * What the previous asset could show: elevator, rudder, propeller.
 * What this one shows:                elevator, rudder, propeller,
 *                                     BOTH ailerons, and the flaps.
 *
 * Ailerons and flaps are the two surfaces a pilot can see working from the
 * cockpit and from a chase camera, and they were the two the old model had
 * welded into the wing. That is the whole reason for the swap.
 *
 * ARCHITECTURAL BOUNDARY: this file renders. It never computes aircraft state,
 * and the simulation does not know it exists. Every deflection below reads the
 * ACTUAL surface position JSBSim reports — never the commanded one — so a
 * rate-limited or refused input is visible on the airframe.
 *
 * Asset: "Cessna 172KR with cockpit" by TonyWony, CC BY — see
 * docs/assets/aircraft-assets.md.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import {
  KR_EXTERIOR_URL, KR_SCALE, KR_OFFSET, KR_SURFACES, KR_PROPELLER,
} from './krExteriorConfig.js';
import { spinDelta, bladeOpacity, discOpacity, makeFadeable, setOpacity } from './propellerSpin.js';

useGLTF.preload(KR_EXTERIOR_URL);

/**
 * glTF node names arrive sanitised by three.js — dots dropped, spaces and
 * brackets turned into underscores — so `aileron.001` becomes `aileron001`.
 * Matching on letters and digits only makes the lookup independent of that.
 * (Same helper as the cockpit's registry, for the same reason.)
 */
const key = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

function indexByKey(root) {
  const map = new Map();
  root.traverse((o) => {
    const k = key(o.name);
    if (k && !map.has(k)) map.set(k, o);
  });
  return map;
}

/**
 * Put a node inside a group positioned at its hinge, so rotation happens about
 * the hinge line rather than about wherever the modeller left the origin.
 * Without this an aileron swings bodily out of the wing instead of deflecting.
 *
 * ── Why the space conversion ──
 * The hinge positions in krExteriorConfig.js are measured in the MODEL ROOT's
 * space, because that is the space scripts/map-cockpit-parts.mjs reports. A
 * node's own `position`, however, is in its PARENT's space. Those two are only
 * the same when every transform between root and parent is identity.
 *
 * They are not. The control surfaces happen to sit at identity and worked by
 * luck; the propeller blades do not, and subtracting a root-space hinge from a
 * parent-space position flung a blade out past the wingtip — visible as a
 * black stick sweeping around the aircraft.
 *
 * Converting the hinge into the parent's space first makes the offset and the
 * group position cancel exactly, for every node, regardless of hierarchy.
 */
function hingeGroup(root, object, hingeInRootSpace) {
  root.updateMatrixWorld(true);
  const parent = object.parent;

  const rootToParent = parent.matrixWorld.clone().invert().multiply(root.matrixWorld);
  const hinge = new THREE.Vector3(...hingeInRootSpace).applyMatrix4(rootToParent);

  const pivot = new THREE.Group();
  pivot.position.copy(hinge);
  object.position.sub(hinge);
  parent.add(pivot);
  pivot.add(object);
  return pivot;
}

export function KrAircraftModel({ interiorView = false }) {
  const { scene } = useGLTF(KR_EXTERIOR_URL);

  /**
   * Clone once. useGLTF caches the parsed scene, so mutating it directly would
   * leak transforms across mounts — and camera-mode switches remount this.
   */
  const model = useMemo(() => {
    const root = scene.clone(true);
    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = true;
      o.receiveShadow = true;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        const glass = /glass|window/i.test(m.name ?? '');
        // The asset is authored doubleSided, which doubles the shaded
        // fragments and lets you see the cabin through the skin. The hull is
        // closed, so front faces suffice — except the glazing, where seeing
        // the far side of the canopy is the point.
        m.side = glass ? THREE.DoubleSide : THREE.FrontSide;
        if (glass) {
          m.transparent = true;
          m.opacity = Math.min(m.opacity ?? 1, 0.45);
          m.depthWrite = false;
          m.roughness = 0.08;
          m.metalness = 0;
        }
      }
    });
    return root;
  }, [scene]);

  /** Resolve the hinged surfaces and the propeller, once per clone. */
  const parts = useMemo(() => {
    const byKey = indexByKey(model);
    const find = (name) => byKey.get(key(name)) ?? null;

    const surfaces = {};
    const missing = [];
    for (const [id, spec] of Object.entries(KR_SURFACES)) {
      const node = find(spec.node);
      if (!node) { missing.push(`${id} (${spec.node})`); continue; }
      surfaces[id] = { ...spec, pivot: hingeGroup(model, node, spec.hinge) };
    }

    const propNodes = KR_PROPELLER.nodes.map(find).filter(Boolean);
    const prop = propNodes.length
      ? propNodes.map((n) => hingeGroup(model, n, KR_PROPELLER.hinge))
      : null;
    if (propNodes.length !== KR_PROPELLER.nodes.length) missing.push('propeller blades');

    // Blades must be able to fade as rpm rises — see propellerSpin.js. The
    // spinner is excluded: it is solid hardware and stays visible.
    const blades = [];
    for (const name of ['prop.002', 'prop.003']) {
      const node = find(name);
      node?.traverse?.((o) => { if (o.isMesh) { makeFadeable(o); blades.push(o); } });
    }

    /*
     * Translucent disc, standing in for the blur a spinning propeller makes.
     *
     * ORIENTATION: a CircleGeometry already faces +Z, and +Z is this model's
     * FORWARD axis — the same axis the crankshaft turns about. It therefore
     * needs no rotation at all. Rotating it 90 degrees about Y, as a first
     * attempt did, turned the disc edge-on to the propeller and broadside to
     * the viewer: from outside it appeared as an enormous grey circle hanging
     * off the side of the nose rather than a blur in the propeller's plane.
     *
     * SIZE: the real propeller is 75 in across, so 0.95 m radius. In model
     * units that is 0.95 / KR_SCALE = 1.126, not 0.95 — mixing the two unit
     * systems is what made it the wrong size as well as the wrong way round.
     */
    // DUPLICATE GUARD: this memo can run more than once against the same
    // model (React re-invokes it, and StrictMode does so deliberately in
    // development). Each run used to `model.add` another disc, leaving an
    // orphan stacked on the live one — measured as two identical meshes at
    // the hub, one at 0.3 opacity and one at 0.
    const previous = model.getObjectByName('propeller-blur');
    if (previous) {
      previous.geometry.dispose();
      previous.material.dispose();
      previous.parent.remove(previous);
    }

    const discRadius = 0.95 / KR_SCALE;
    const disc = new THREE.Mesh(
      new THREE.CircleGeometry(discRadius, 48),
      new THREE.MeshBasicMaterial({
        color: '#1c1c1c', transparent: true, opacity: 0, depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    disc.name = 'propeller-blur';
    disc.position.set(...KR_PROPELLER.hinge);
    disc.renderOrder = 2;
    model.add(disc);

    return { surfaces, prop, blades, disc, missing };
  }, [model]);

  useEffect(() => {
    // Dev-only handle so verification scripts can measure the real scene
    // graph — wheel heights, hinge rotations — instead of judging a
    // screenshot. Never read by anything that renders.
    if (import.meta.env.DEV) window.__krExterior = { model, ...parts };
    if (parts.missing.length) {
      console.error('[KrAircraftModel] asset no longer matches krExteriorConfig.js — missing:\n  '
        + parts.missing.join('\n  '));
    }
  }, [parts, model]);

  const spin = useRef(0);

  useFrame((_, dt) => {
    if (!simulation.ready) return;
    const t = simulation.current;
    const s = parts.surfaces;

    // ── Ailerons: equal and opposite, from the ACTUAL left-aileron position ──
    const ail = t[T.AILERON_POS];
    if (s.aileronLeft) s.aileronLeft.pivot.rotation.x = ail * s.aileronLeft.travel * s.aileronLeft.sign;
    if (s.aileronRight) s.aileronRight.pivot.rotation.x = ail * s.aileronRight.travel * s.aileronRight.sign;

    // ── Flaps: 0..1 of travel, and they only ever go DOWN ──
    if (s.flaps) s.flaps.pivot.rotation.x = t[T.FLAP_POS] * s.flaps.travel;

    if (s.elevator) s.elevator.pivot.rotation.x = -t[T.ELEVATOR_POS] * s.elevator.travel;
    if (s.rudder) s.rudder.pivot.rotation.y = -t[T.RUDDER_POS] * s.rudder.travel;

    // ── Propeller, from actual engine RPM ──
    // Blades turn at the TRUE rate and fade out as they wind up, while a
    // translucent disc fades in. Spinning at a fraction of true rate — what
    // this used to do — made a 2,300 rpm propeller look like a desk fan.
    if (parts.prop) {
      const rpm = t[T.RPM];
      spin.current += spinDelta(rpm, dt);
      for (const pivot of parts.prop) pivot.rotation.z = spin.current;

      const bladeA = bladeOpacity(rpm);
      for (const mesh of parts.blades) setOpacity(mesh, bladeA);
      if (parts.disc) {
        const d = discOpacity(rpm);
        parts.disc.material.opacity = d;
        parts.disc.visible = d > 0.005;
      }
    }
  });

  return (
    /*
     * Hidden from the pilot's seat: the cockpit view renders its own instance
     * of this model, scaled and placed for the interior (see KrCockpit.jsx).
     * Drawing both would put two overlapping airframes in the same space.
     */
    <group visible={!interiorView} position={[KR_OFFSET.x, KR_OFFSET.y, KR_OFFSET.z]}>
      {/* 180° yaw carries the model's +x-left / +z-forward frame into ours. */}
      <group rotation={[0, Math.PI, 0]} scale={KR_SCALE}>
        <primitive object={model} />
      </group>
    </group>
  );
}
