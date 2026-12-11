/**
 * Finds the model's three wheel contact patches by clustering its lowest
 * vertices, so the GLB can be aligned to JSBSim's contact points by
 * MEASUREMENT rather than by eye.
 *
 * Why this matters: the acceptance criterion is that the aircraft sits on the
 * runway, neither sinking nor floating, and that the existing gear accuracy
 * (verified to 0.2 mm) is preserved. Deriving scale and offset from the
 * wheel geometry does that directly; guessing a CG position does not.
 */
import { readFileSync } from 'node:fs';

const buf = readFileSync('public/models/aircraft/cessna-172/plane.glb');
const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
let off = 12, g = null, bin = null;
const total = dv.getUint32(8, true);
while (off < total) {
  const len = dv.getUint32(off, true);
  const type = dv.getUint32(off + 4, true);
  const slice = buf.subarray(off + 8, off + 8 + len);
  if (type === 0x4e4f534a) g = JSON.parse(new TextDecoder().decode(slice));
  if (type === 0x004e4942) bin = slice;
  off += 8 + len + ((4 - (len % 4)) % 4);
}

const mul = (a, b) => {
  const o = new Array(16).fill(0);
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
};
const trs = (n) => {
  if (n.matrix) return n.matrix;
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [qx, qy, qz, qw] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2, yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  return [(1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
          (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
          (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
          tx, ty, tz, 1];
};
const ap = (m, p) => [
  m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
  m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
  m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
];

function readPositions(accIdx) {
  const acc = g.accessors[accIdx];
  const bv = g.bufferViews[acc.bufferView];
  const stride = bv.byteStride || 12;
  const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const out = [];
  for (let i = 0; i < acc.count; i++) {
    const o = base + i * stride;
    out.push([
      bin.readFloatLE(o),
      bin.readFloatLE(o + 4),
      bin.readFloatLE(o + 8),
    ]);
  }
  return out;
}

const pts = [];
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
(function walk(i, m0) {
  const n = g.nodes[i];
  const m = mul(m0, trs(n));
  if (n.mesh !== undefined) {
    for (const prim of g.meshes[n.mesh].primitives) {
      for (const p of readPositions(prim.attributes.POSITION)) pts.push(ap(m, p));
    }
  }
  for (const c of n.children ?? []) walk(c, m);
})(g.scenes[g.scene ?? 0].nodes[0], I);

const minY = Math.min(...pts.map(p => p[1]));
const maxY = Math.max(...pts.map(p => p[1]));
const minX = Math.min(...pts.map(p => p[0]));
const maxX = Math.max(...pts.map(p => p[0]));
const minZ = Math.min(...pts.map(p => p[2]));
const maxZ = Math.max(...pts.map(p => p[2]));

console.log(`vertices read: ${pts.length}`);
console.log(`bounds  X ${minX.toFixed(1)} .. ${maxX.toFixed(1)}   (span ${(maxX - minX).toFixed(1)})`);
console.log(`        Y ${minY.toFixed(1)} .. ${maxY.toFixed(1)}   (height ${(maxY - minY).toFixed(1)})`);
console.log(`        Z ${minZ.toFixed(1)} .. ${maxZ.toFixed(1)}   (length ${(maxZ - minZ).toFixed(1)})`);

// Lowest 1.5% of the height band = tyre contact patches.
const band = minY + (maxY - minY) * 0.10;
const low = pts.filter(p => p[1] <= band);
console.log(`\nlowest-band vertices (y <= ${band.toFixed(1)}): ${low.length}`);

// Cluster them in the X/Z plane.
const clusters = [];
for (const p of low) {
  let hit = null;
  for (const c of clusters) {
    if (Math.hypot(p[0] - c.cx, p[2] - c.cz) < 70) { hit = c; break; }
  }
  if (hit) {
    hit.pts.push(p);
    hit.cx = hit.pts.reduce((s, q) => s + q[0], 0) / hit.pts.length;
    hit.cz = hit.pts.reduce((s, q) => s + q[2], 0) / hit.pts.length;
  } else {
    clusters.push({ cx: p[0], cz: p[2], pts: [p] });
  }
}
clusters.sort((a, b) => b.pts.length - a.pts.length);
console.log('\nWHEEL CONTACT CLUSTERS (model units)');
for (const c of clusters.slice(0, 6)) {
  const y = Math.min(...c.pts.map(p => p[1]));
  console.log(`  n=${String(c.pts.length).padStart(4)}  x=${c.cx.toFixed(1).padStart(8)}  y=${y.toFixed(1).padStart(7)}  z=${c.cz.toFixed(1).padStart(8)}`);
}

// ── Is the model axis-aligned, or yawed/rolled inside its own transforms? ──
// The wingtips give the lateral axis; nose and tail give the longitudinal one.
const byX = [...pts].sort((a, b) => a[0] - b[0]);
const tipL = byX[0], tipR = byX[byX.length - 1];
const byZ = [...pts].sort((a, b) => a[2] - b[2]);
const nose = byZ[0], tail = byZ[byZ.length - 1];
const deg = (r) => (r * 180 / Math.PI).toFixed(2);
console.log('');
console.log('-- Axis check --');
console.log(`  left tip   ${tipL.map(v=>v.toFixed(1)).join(', ')}`);
console.log(`  right tip  ${tipR.map(v=>v.toFixed(1)).join(', ')}`);
console.log(`  nose-most  ${nose.map(v=>v.toFixed(1)).join(', ')}`);
console.log(`  tail-most  ${tail.map(v=>v.toFixed(1)).join(', ')}`);
const wingYaw = Math.atan2(tipR[2] - tipL[2], tipR[0] - tipL[0]);
const wingRoll = Math.atan2(tipR[1] - tipL[1], tipR[0] - tipL[0]);
const bodyYaw = Math.atan2(tail[0] - nose[0], tail[2] - nose[2]);
const bodyPitch = Math.atan2(tail[1] - nose[1], tail[2] - nose[2]);
console.log(`  wing line yaw   ${deg(wingYaw)} deg   (0 = wings along X)`);
console.log(`  wing line roll  ${deg(wingRoll)} deg   (includes dihedral asymmetry)`);
console.log(`  body line yaw   ${deg(bodyYaw)} deg   (0 = fuselage along Z)`);
console.log(`  body line pitch ${deg(bodyPitch)} deg`);

// ── Derive scale from the JSBSim gear geometry ────────────────────────────
// JSBSim c172p contact points, body metres (src/aircraft/geometry.js):
const JSB = {
  noseZ: -1.2426, mainZ: 0.4084, mainX: 1.0922,
  noseContactY: -1.3872, mainContactY: -1.3102,
};
const mains = clusters.filter(c => Math.abs(c.cx - (clusters[0]?.cx ?? 0)) > -1).slice(0, 4);
console.log('\n── Derivation ──');
const spanUnits = maxX - minX;
console.log(`span: ${spanUnits.toFixed(1)} units  ->  C172 span 10.91 m  =>  scale ${(10.91 / spanUnits).toFixed(7)} m/unit`);
const lenUnits = maxZ - minZ;
console.log(`length: ${lenUnits.toFixed(1)} units ->  C172 length 8.28 m =>  scale ${(8.28 / lenUnits).toFixed(7)} m/unit`);
const hUnits = maxY - minY;
console.log(`height: ${hUnits.toFixed(1)} units  ->  C172 height 2.72 m =>  scale ${(2.72 / hUnits).toFixed(7)} m/unit`);
