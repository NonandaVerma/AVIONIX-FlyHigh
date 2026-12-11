/**
 * Build a parts map for a GLB: every mesh node with its world-space centre and
 * size, in the model's own units.
 *
 * Why this exists: the KR cockpit has 241 separate meshes, which is exactly
 * what we want (they can be moved independently) — but 243 of them are named
 * `Cube.137`. The names are useless, so the parts have to be identified by
 * WHERE THEY ARE and HOW BIG THEY ARE instead.
 *
 * Nothing here needs a GPU or Blender. glTF stores min/max on every POSITION
 * accessor, so an axis-aligned box per primitive is exact, and node transforms
 * compose straight from the JSON.
 *
 * Usage:
 *   node scripts/map-cockpit-parts.mjs <file.glb> [--json out.json] [--grep tas]
 */
import { readFileSync, writeFileSync } from 'node:fs';

/* ── tiny 4x4 maths, column-major like glTF ── */
const ident = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
function mul(a, b) {
  const o = new Array(16);
  for (let c = 0; c < 4; c++)
    for (let r = 0; r < 4; r++)
      o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
  return o;
}
function apply(m, [x, y, z]) {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
  ];
}
/** TRS → matrix. glTF rotation is a quaternion [x,y,z,w]. */
function trs(node) {
  if (node.matrix) return node.matrix.slice();
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [qx, qy, qz, qw] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

const path = process.argv[2];
if (!path) throw new Error('usage: map-cockpit-parts.mjs <file.glb> [--json out] [--grep term]');
const jsonOut = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const grep = process.argv.includes('--grep') ? process.argv[process.argv.indexOf('--grep') + 1].toLowerCase() : null;

const buf = readFileSync(path);
const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
const total = dv.getUint32(8, true);
let off = 12;
let g = null;
while (off < total) {
  const len = dv.getUint32(off, true);
  const type = dv.getUint32(off + 4, true);
  if (type === 0x4e4f534a) g = JSON.parse(new TextDecoder().decode(buf.subarray(off + 8, off + 8 + len)));
  off += 8 + len + ((4 - (len % 4)) % 4);
}

const parts = [];
function walk(index, parent, trail) {
  const node = g.nodes[index];
  const world = mul(parent, trs(node));
  const name = node.name || `node${index}`;
  const here = trail ? `${trail}/${name}` : name;

  if (node.mesh != null) {
    const mesh = g.meshes[node.mesh];
    let lo = [Infinity, Infinity, Infinity];
    let hi = [-Infinity, -Infinity, -Infinity];
    const mats = new Set();
    for (const prim of mesh.primitives) {
      if (prim.material != null) mats.add(g.materials[prim.material]?.name ?? `mat${prim.material}`);
      const acc = g.accessors[prim.attributes.POSITION];
      if (!acc?.min) continue;
      // Transform all 8 corners: a rotated box's world AABB is not the
      // transformed min/max. (This is the same mistake that once inflated a
      // panel measurement by 3x — see verify-panel-fit.mjs.)
      for (let c = 0; c < 8; c++) {
        const p = apply(world, [
          c & 1 ? acc.max[0] : acc.min[0],
          c & 2 ? acc.max[1] : acc.min[1],
          c & 4 ? acc.max[2] : acc.min[2],
        ]);
        for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
      }
    }
    if (Number.isFinite(lo[0])) {
      parts.push({
        index, name, path: here,
        materials: [...mats],
        centre: lo.map((v, k) => +((v + hi[k]) / 2).toFixed(4)),
        size: hi.map((v, k) => +(v - lo[k]).toFixed(4)),
      });
    }
  }
  for (const c of node.children ?? []) walk(c, world, here);
}
for (const root of g.scenes[g.scene ?? 0].nodes) walk(root, ident(), '');

/* ── model-wide bounds, so the numbers can be scaled to metres ── */
const all = parts.reduce((acc, p) => {
  for (let k = 0; k < 3; k++) {
    acc.lo[k] = Math.min(acc.lo[k], p.centre[k] - p.size[k] / 2);
    acc.hi[k] = Math.max(acc.hi[k], p.centre[k] + p.size[k] / 2);
  }
  return acc;
}, { lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] });

console.log('='.repeat(78));
console.log(path.split('/').pop(), `— ${parts.length} mesh parts`);
console.log(`model bounds  x ${all.lo[0].toFixed(2)}..${all.hi[0].toFixed(2)}  ` +
  `y ${all.lo[1].toFixed(2)}..${all.hi[1].toFixed(2)}  z ${all.lo[2].toFixed(2)}..${all.hi[2].toFixed(2)}`);
console.log(`model span    ${(all.hi[0] - all.lo[0]).toFixed(2)} x ${(all.hi[1] - all.lo[1]).toFixed(2)} x ${(all.hi[2] - all.lo[2]).toFixed(2)} units`);
console.log('='.repeat(78));

const shown = grep
  ? parts.filter((p) => (p.name + ' ' + p.materials.join(' ')).toLowerCase().includes(grep))
  : parts;

console.log(`${'idx'.padStart(4)}  ${'name'.padEnd(34)} ${'centre x,y,z'.padEnd(26)} ${'size'.padEnd(22)} materials`);
for (const p of shown) {
  console.log(
    `${String(p.index).padStart(4)}  ${p.name.slice(0, 34).padEnd(34)} ` +
    `${p.centre.join(', ').padEnd(26)} ${p.size.join(' x ').padEnd(22)} ${p.materials.join(',')}`,
  );
}
console.log(`\n${shown.length} shown of ${parts.length}`);

if (jsonOut) {
  writeFileSync(jsonOut, JSON.stringify({ file: path, bounds: all, parts }, null, 2));
  console.log(`wrote ${jsonOut}`);
}
