/**
 * Merge a model's STATIC meshes into one mesh per material.
 *
 * ── Why ──
 * The cockpit asset is 241 separate meshes. Separateness is exactly what makes
 * it usable — a merged scan cannot have a moving throttle — but only a dozen
 * of those parts ever move. The rest are seats, trim, switch bodies, bezels
 * and structure that sit still for the whole flight and cost a draw call each.
 *
 * ── What is never merged ──
 * Anything the simulation drives, and anything the pilot can grab. Those are
 * named in krParts.js, and this takes that list as the authority rather than
 * guessing from names: if a part is in the registry, it and everything under
 * it stays independent. Merging one by mistake would silently freeze a control
 * — the exact class of failure this project keeps designing against.
 *
 * ── What is preserved ──
 * World transforms are baked into the merged geometry, so nothing moves.
 * Materials are kept as-is (one merged mesh per material), so appearance,
 * transparency and lighting are unchanged. Shadow flags carry over.
 *
 * Uses three.js's own BufferGeometryUtils — no new dependency.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Same name normalisation the registry uses; GLTFLoader rewrites names. */
const key = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * @param root      the cloned model
 * @param protect   node names that must stay independent (registry entries)
 * @param drop      name fragments whose meshes should be removed entirely
 * @returns {{before:number, merged:number, after:number, protectedCount:number}}
 */
export function mergeStaticMeshes(root, { protect = [], drop = [] } = {}) {
  root.updateMatrixWorld(true);

  const protectKeys = protect.map(key);
  const dropKeys = drop.map(key);

  /** Is this object, or any ancestor, something we must not touch? */
  const isProtected = (obj) => {
    for (let o = obj; o && o !== root.parent; o = o.parent) {
      const k = key(o.name);
      if (protectKeys.some((p) => k === p || k.startsWith(p))) return true;
    }
    return false;
  };

  const candidates = [];
  const removable = [];
  let before = 0;
  let protectedCount = 0;

  root.traverse((o) => {
    if (!o.isMesh) return;
    before++;
    const k = key(o.name);
    if (dropKeys.some((d) => k.includes(d))) { removable.push(o); return; }
    if (isProtected(o)) { protectedCount++; return; }
    if (!o.geometry?.attributes?.position) return;
    candidates.push(o);
  });

  // Meshes we never draw cost memory and traversal; take them out entirely
  // rather than leaving them invisible.
  for (const o of removable) o.parent?.remove(o);

  /** Group by material instance — different materials cannot share a draw. */
  const groups = new Map();
  for (const mesh of candidates) {
    if (Array.isArray(mesh.material)) continue; // multi-material: leave alone
    const id = mesh.material.uuid;
    if (!groups.has(id)) groups.set(id, { material: mesh.material, meshes: [] });
    groups.get(id).meshes.push(mesh);
  }

  let merged = 0;
  for (const { material, meshes } of groups.values()) {
    if (meshes.length < 2) continue;

    const geometries = [];
    for (const mesh of meshes) {
      const g = mesh.geometry.clone();
      // Bake the world transform so the merged mesh can sit at the root with
      // an identity transform and nothing appears to have moved.
      g.applyMatrix4(mesh.matrixWorld);
      // mergeGeometries requires identical attribute sets; normals and uvs are
      // the ones that vary in practice, so fill in what is missing.
      if (!g.attributes.normal) g.computeVertexNormals();
      if (!g.attributes.uv) {
        const count = g.attributes.position.count;
        g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
      }
      // Anything else (colour, tangents, skin weights) would break the merge;
      // drop it rather than produce a corrupt buffer.
      for (const name of Object.keys(g.attributes)) {
        if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
      }
      geometries.push(g);
    }

    const combined = mergeGeometries(geometries, false);
    if (!combined) {
      for (const g of geometries) g.dispose();
      continue; // incompatible set — leave these meshes as they were
    }

    const castShadow = meshes.some((m) => m.castShadow);
    const receiveShadow = meshes.some((m) => m.receiveShadow);
    const batch = new THREE.Mesh(combined, material);
    batch.name = `merged_${material.name || 'material'}`;
    batch.castShadow = castShadow;
    batch.receiveShadow = receiveShadow;
    // The root's own transform still applies; the geometry is in root space.
    root.add(batch);

    for (const mesh of meshes) {
      mesh.parent?.remove(mesh);
      mesh.geometry.dispose();
    }
    for (const g of geometries) g.dispose();
    merged += meshes.length;
  }

  let after = 0;
  root.traverse((o) => { if (o.isMesh) after++; });

  return { before, merged, after, protectedCount, removed: removable.length };
}

export { key as normaliseName };
