/**
 * The KR Cessna 172 cockpit, placed so the pilot's eye lands exactly on the
 * eyepoint our camera already uses.
 *
 * ── Placement, not nudging ──
 * The transform is solved, not tuned. The model's own frame is +x left,
 * +y up, +z forward (see krParts.js for how that was established), so it needs
 * a 180° yaw to face our −z-forward body frame, and a uniform scale of UNIT
 * metres per model unit. The translation is then whatever puts EYE_MODEL on
 * AIRFRAME.eyepoint:
 *
 *   world = position + R(π about y) · (UNIT · local)
 *         = position + (−UNIT·mx,  UNIT·my,  −UNIT·mz)
 *
 *   so   position = EYE − (−UNIT·ex, UNIT·ey, −UNIT·ez)
 *
 * Get that right and the panel distance, the glance angle down to the
 * instruments and the reach to the controls all follow from the model's own
 * geometry. Nothing is placed by eye.
 *
 * ── What this component does ──
 * It is the cockpit SHELL and the part registry. It does not animate anything
 * and it does not draw instruments; it finds the named parts and publishes
 * them so the animation and instrument layers can drive them. Keeping those
 * separate means a change to the asset breaks the registry loudly rather than
 * silently mis-animating a control.
 */
import { useMemo, useRef, useEffect, useState } from 'react';
import { useGLTF } from '@react-three/drei';
import * as THREE from 'three';
import { AIRFRAME } from '../aircraft/geometry.js';
import { UNIT, EYE_MODEL, DISPLAYS, MOVING, HIDE_IN_COCKPIT } from './krParts.js';
import { mergeStaticMeshes } from './mergeStatic.js';
import { KrLive } from './KrLive.jsx';
import { KrControls } from './KrControls.jsx';
import { KrSwitches } from './KrSwitches.jsx';
import { KrFlapLever } from './KrFlapLever.jsx';

export const KR_MODEL_URL = '/models/aircraft/cessna-172/cessna_172kr_with_cockpit_ver_iii.glb';
useGLTF.preload(KR_MODEL_URL);

const EYE = AIRFRAME.eyepoint;
/** Solved from the equation in the header comment. */
const GROUP_POSITION = [
  EYE[0] + UNIT * EYE_MODEL[0],
  EYE[1] - UNIT * EYE_MODEL[1],
  EYE[2] + UNIT * EYE_MODEL[2],
];

export function KrCockpit({ onParts }) {
  const { scene } = useGLTF(KR_MODEL_URL);
  const groupRef = useRef();
  const [parts, setParts] = useState(null);

  const model = useMemo(() => {
    const root = scene.clone(true);

    root.traverse((o) => {
      if (!o.isMesh) return;
      o.castShadow = false;
      o.receiveShadow = true;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        // The asset is authored doubleSided; front faces are enough from
        // inside and it halves the shaded fragments.
        if (!m.transparent) m.side = THREE.FrontSide;
      }
    });

    /**
     * Batch the static interior.
     *
     * Everything in the registry — every control, screen and moving part —
     * is passed as protected, so the authority on what must stay independent
     * is the registry itself rather than a second list that could drift out
     * of step with it.
     *
     * The exterior airframe is REMOVED rather than hidden: from the left seat
     * it is either invisible or in the way, and the outside cameras draw it
     * from their own instance.
     */
    const protect = [
      ...Object.values(MOVING).flatMap((m) => m.nodes),
      ...Object.values(DISPLAYS).map((d) => d.node),
    ];
    const stats = mergeStaticMeshes(root, { protect, drop: HIDE_IN_COCKPIT });
    if (import.meta.env.DEV) {
      console.info(
        `[KrCockpit] static merge: ${stats.before} meshes -> ${stats.after} `
        + `(${stats.merged} merged, ${stats.protectedCount} kept interactive, `
        + `${stats.removed} exterior removed)`,
      );
      window.__krMergeStats = stats;
    }

    return root;
  }, [scene]);

  /**
   * Resolve the registry to real Object3Ds, once, and shout if the asset no
   * longer matches krParts.js. A silently missing part would show up later as
   * a control that simply does nothing — the exact failure mode this project
   * keeps having to design against.
   */
  useEffect(() => {
    const byName = new Map();
    model.traverse((o) => { if (!byName.has(o.name)) byName.set(o.name, o); });

    /**
     * Names in the GLB are NOT the names three.js gives the loaded objects:
     * GLTFLoader sanitises them, dropping dots and turning spaces and brackets
     * into underscores, so `Cylinder.101_mech intr (TAS)_0` arrives as
     * `Cylinder101_mech_intr_TAS_0`. Comparing raw names finds nothing.
     *
     * Reducing both sides to letters and digits makes the match independent of
     * whatever punctuation survives the loader, and of what the exporter did
     * to the names before that.
     */
    const key = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
    const byKey = new Map();
    for (const [name, obj] of byName) {
      const k = key(name);
      if (!byKey.has(k)) byKey.set(k, obj);
    }

    const find = (wanted) => {
      const k = key(wanted);
      if (byKey.has(k)) return byKey.get(k);
      // Mesh children carry their material as a suffix, e.g. `Cube.085` →
      // `Cube.085_collums_0`, so the registry name is a prefix of the mesh.
      for (const [name, obj] of byKey) if (name.startsWith(k)) return obj;
      return null;
    };

    const displays = {};
    const moving = {};
    const missing = [];

    for (const [id, spec] of Object.entries(DISPLAYS)) {
      const obj = find(spec.node);
      if (obj) displays[id] = { ...spec, object: obj };
      else missing.push(`display ${id} (${spec.node})`);
    }
    for (const [id, spec] of Object.entries(MOVING)) {
      const objs = spec.nodes.map(find).filter(Boolean);
      if (objs.length) moving[id] = { ...spec, objects: objs };
      if (objs.length !== spec.nodes.length) {
        missing.push(`moving ${id} (${spec.nodes.filter((n) => !find(n)).join(', ')})`);
      }
    }

    if (missing.length) {
      console.error('[KrCockpit] asset no longer matches krParts.js — missing:\n  ' + missing.join('\n  '));
    }

    const resolved = { displays, moving, root: model, group: groupRef.current };
    if (import.meta.env.DEV) window.__krParts = resolved;
    setParts(resolved);
    onParts?.(resolved);
  }, [model, onParts]);

  return (
    <group ref={groupRef} position={GROUP_POSITION} rotation={[0, Math.PI, 0]} scale={UNIT}>
      <primitive object={model} />
      {/* Live screens, live dials and the parts that move. Children of this
          group, so they share the model's units and cannot drift from it. */}
      <KrLive parts={parts} />
      <KrControls parts={parts} />
      {/* Clickable switches for the systems that actually exist. */}
      <KrSwitches />
      {/* Flap selector. New geometry: the asset has no separate lever. */}
      <KrFlapLever />
    </group>
  );
}
