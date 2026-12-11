/**
 * Local training-area terrain.
 *
 * A flat green plane gives no depth cue at all: you cannot judge height,
 * distance or speed against it. This builds a believable local landscape
 * without any geospatial data — rolling ground relief, a coastline, distant
 * hills on the horizon, and field-sized colour variation.
 *
 * Deliberately PROCEDURAL and local-only. Real USGS 3DEP terrain is Phase 4
 * (docs/research/geospatial-data-sources.md); this component is the thing it
 * will replace, and nothing else depends on its internals.
 *
 * Performance: one displaced plane at a modest resolution plus a ring of
 * low-poly hills. All static geometry, built once, no per-frame work.
 */
import { useMemo } from 'react';
import * as THREE from 'three';

/** Deterministic value noise — no Math.random, so the world is stable. */
function hash2(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}
function smoothNoise(x, y) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash2(xi, yi);
  const b = hash2(xi + 1, yi);
  const c = hash2(xi, yi + 1);
  const d = hash2(xi + 1, yi + 1);
  return a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
}
function fbm(x, y) {
  let total = 0;
  let amp = 1;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < 4; i++) {
    total += smoothNoise(x * freq, y * freq) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.1;
  }
  return total / norm;
}

/**
 * Ground height at a world position, in metres relative to field elevation.
 *
 * IMPORTANT: this is VISUAL ONLY. JSBSim is told the field is flat at the
 * airport elevation, so the physics and the mesh agree near the runway, and
 * the relief is kept clear of the airport. Feeding this into the FDM would
 * require shipping the heightfield to the worker — correct, but out of scope
 * until real terrain arrives.
 */
function terrainHeight(x, z) {
  // Distance from the airport; keep the field itself dead flat.
  const d = Math.hypot(x, z);
  const flat = THREE.MathUtils.smoothstep(d, 900, 2600);

  // West (negative x) is the Pacific at Half Moon Bay — slope it down to sea.
  const coast = THREE.MathUtils.smoothstep(-x, 1200, 4200);

  const rolling = (fbm(x * 0.00035, z * 0.00035) - 0.5) * 120;
  const ridges = Math.max(0, fbm(x * 0.00012 + 7, z * 0.00012 - 3) - 0.45) * 520;

  return (rolling + ridges) * flat - coast * 60;
}

export function Terrain({ fieldElevationM = 20 }) {
  const { geometry, colours } = useMemo(() => {
    const SIZE = 24000;
    const SEG = 180; // 181x181 verts — cheap, and plenty at this scale
    const geo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = terrainHeight(x, z);
      pos.setY(i, h);

      // Colour by height and by a field-sized noise, so the ground reads as
      // farmland and scrub rather than a single green sheet.
      const patch = fbm(x * 0.0016, z * 0.0016);
      if (h < -18) {
        c.setHSL(0.56, 0.42, 0.26 + patch * 0.05); // water
      } else if (h < 4) {
        c.setHSL(0.13, 0.22, 0.44 + patch * 0.06); // sand / dry margin
      } else {
        const alt = THREE.MathUtils.clamp(h / 420, 0, 1);
        c.setHSL(
          0.24 - patch * 0.05 + alt * 0.02,
          0.3 + patch * 0.16 - alt * 0.12,
          0.26 + patch * 0.12 - alt * 0.06,
        );
      }
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.computeVertexNormals();
    return { geometry: geo, colours: col };
  }, []);

  return (
    <mesh geometry={geometry} position={[0, -0.6, 0]} receiveShadow>
      <meshStandardMaterial vertexColors roughness={0.97} metalness={0} />
    </mesh>
  );
}

/**
 * A far backdrop so the horizon is not a hard line between the terrain edge
 * and the sky. Sits beyond the terrain and fades into the haze.
 */
export function DistantHaze() {
  return (
    <mesh position={[0, 300, 0]}>
      <cylinderGeometry args={[23000, 23000, 2600, 48, 1, true]} />
      <meshBasicMaterial color="#9fb9d0" side={THREE.BackSide} transparent opacity={0.32} depthWrite={false} />
    </mesh>
  );
}
