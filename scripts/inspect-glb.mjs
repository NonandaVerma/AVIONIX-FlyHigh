/**
 * GLB inspector — reads the container and JSON chunk directly.
 *
 * No dependency on three.js or a GPU: a GLB is a 12-byte header plus a JSON
 * chunk and a binary chunk, so everything we need to judge the asset (node
 * hierarchy, meshes, materials, textures, animations, accessor bounds) is
 * readable with a DataView.
 */
import { readFileSync } from 'node:fs';

const path = process.argv[2] ?? 'public/models/aircraft/cessna-172/plane.glb';
const buf = readFileSync(path);
const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);

const magic = dv.getUint32(0, true);
if (magic !== 0x46546c67) throw new Error('Not a GLB (bad magic)');
const version = dv.getUint32(4, true);
const total = dv.getUint32(8, true);

let off = 12;
let json = null;
let binLength = 0;
while (off < total) {
  const len = dv.getUint32(off, true);
  const type = dv.getUint32(off + 4, true);
  const data = buf.subarray(off + 8, off + 8 + len);
  if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(data));
  if (type === 0x004e4942) binLength = len;
  off += 8 + len + ((4 - (len % 4)) % 4);
}

const g = json;
const mb = (n) => (n / 1048576).toFixed(2) + ' MB';
const num = (n) => n.toLocaleString('en-US');

console.log('='.repeat(72));
console.log('GLB INSPECTION:', path);
console.log('='.repeat(72));
console.log(`container     glTF v${version}, ${mb(total)} total, ${mb(binLength)} binary`);
console.log(`generator     ${g.asset?.generator ?? '(none)'}`);
console.log(`gltf version  ${g.asset?.version}  copyright: ${g.asset?.copyright ?? '(none)'}`);
console.log(`extensions    used=${(g.extensionsUsed || []).join(', ') || 'none'}`);
console.log(`              required=${(g.extensionsRequired || []).join(', ') || 'none'}`);

// ── Counts ────────────────────────────────────────────────────────────────
let tris = 0;
let verts = 0;
let primCount = 0;
for (const m of g.meshes ?? []) {
  for (const p of m.primitives ?? []) {
    primCount++;
    const posAcc = g.accessors[p.attributes.POSITION];
    verts += posAcc.count;
    if (p.indices !== undefined) tris += g.accessors[p.indices].count / 3;
    else tris += posAcc.count / 3;
  }
}
console.log(`\nmeshes        ${g.meshes?.length ?? 0}  (${primCount} primitives)`);
console.log(`triangles     ${num(Math.round(tris))}`);
console.log(`vertices      ${num(verts)}`);
console.log(`materials     ${g.materials?.length ?? 0}`);
console.log(`textures      ${g.textures?.length ?? 0}   images: ${g.images?.length ?? 0}`);
console.log(`nodes         ${g.nodes?.length ?? 0}`);
console.log(`skins         ${g.skins?.length ?? 0}`);
console.log(`animations    ${g.animations?.length ?? 0}`);
console.log(`cameras       ${g.cameras?.length ?? 0}`);

// ── Images ────────────────────────────────────────────────────────────────
if (g.images?.length) {
  console.log('\nIMAGES');
  g.images.forEach((im, i) => {
    const bv = im.bufferView !== undefined ? g.bufferViews[im.bufferView] : null;
    console.log(`  [${i}] ${(im.name ?? '(unnamed)').padEnd(28)} ${im.mimeType ?? ''} ` +
      (bv ? mb(bv.byteLength) : `EXTERNAL uri=${im.uri}`));
  });
}

// ── Materials ─────────────────────────────────────────────────────────────
if (g.materials?.length) {
  console.log('\nMATERIALS');
  g.materials.forEach((m, i) => {
    const p = m.pbrMetallicRoughness ?? {};
    const bits = [];
    if (p.baseColorTexture) bits.push('baseColorTex');
    if (p.metallicRoughnessTexture) bits.push('mrTex');
    if (m.normalTexture) bits.push('normalTex');
    if (m.emissiveTexture) bits.push('emissiveTex');
    if (m.occlusionTexture) bits.push('aoTex');
    if (m.alphaMode && m.alphaMode !== 'OPAQUE') bits.push(`alpha=${m.alphaMode}`);
    if (m.doubleSided) bits.push('doubleSided');
    const bc = p.baseColorFactor ? `rgba(${p.baseColorFactor.map(v => v.toFixed(2)).join(',')})` : '';
    console.log(`  [${i}] ${(m.name ?? '(unnamed)').padEnd(30)} ${bits.join(' ') || 'plain'} ${bc}`);
  });
}

// ── Node hierarchy with world transforms and bounds ───────────────────────
function mulMat(a, b) {
  const o = new Array(16).fill(0);
  for (let r = 0; r < 4; r++)
    for (let c = 0; c < 4; c++)
      for (let k = 0; k < 4; k++) o[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return o;
}
function trs(n) {
  if (n.matrix) return n.matrix;
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [qx, qy, qz, qw] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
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
function applyMat(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}

const world = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
console.log('\nNODE HIERARCHY  (name | mesh tris | local bbox size in model units)');

function walk(idx, depth, parentMat) {
  const n = g.nodes[idx];
  const m = mulMat(parentMat, trs(n));
  let info = '';
  if (n.mesh !== undefined) {
    const mesh = g.meshes[n.mesh];
    let t = 0;
    const bmin = [Infinity, Infinity, Infinity];
    const bmax = [-Infinity, -Infinity, -Infinity];
    for (const p of mesh.primitives) {
      const acc = g.accessors[p.attributes.POSITION];
      t += (p.indices !== undefined ? g.accessors[p.indices].count / 3 : acc.count / 3);
      if (acc.min && acc.max) {
        for (let i = 0; i < 3; i++) {
          bmin[i] = Math.min(bmin[i], acc.min[i]);
          bmax[i] = Math.max(bmax[i], acc.max[i]);
        }
        // Accumulate world bounds over the 8 corners.
        for (let c = 0; c < 8; c++) {
          const p3 = [c & 1 ? acc.max[0] : acc.min[0], c & 2 ? acc.max[1] : acc.min[1], c & 4 ? acc.max[2] : acc.min[2]];
          const w = applyMat(m, p3);
          for (let i = 0; i < 3; i++) {
            world.min[i] = Math.min(world.min[i], w[i]);
            world.max[i] = Math.max(world.max[i], w[i]);
          }
        }
      }
    }
    const size = bmin[0] === Infinity ? '' :
      `[${(bmax[0] - bmin[0]).toFixed(2)} x ${(bmax[1] - bmin[1]).toFixed(2)} x ${(bmax[2] - bmin[2]).toFixed(2)}]`;
    info = `  mesh:${num(Math.round(t))}tri ${size}`;
  }
  console.log('  ' + '  '.repeat(depth) + (n.name ?? `node${idx}`) + info);
  for (const c of n.children ?? []) walk(c, depth + 1, m);
}
const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
for (const s of g.scenes?.[g.scene ?? 0]?.nodes ?? []) walk(s, 0, I);

console.log('\nWORLD BOUNDS (model units)');
console.log(`  min  ${world.min.map(v => v.toFixed(3)).join(', ')}`);
console.log(`  max  ${world.max.map(v => v.toFixed(3)).join(', ')}`);
const size = world.max.map((v, i) => v - world.min[i]);
console.log(`  size X=${size[0].toFixed(3)}  Y=${size[1].toFixed(3)}  Z=${size[2].toFixed(3)}`);
console.log(`  centre ${world.max.map((v, i) => ((v + world.min[i]) / 2).toFixed(3)).join(', ')}`);

// Which axis is longest tells us the likely forward axis for an aeroplane,
// since span is usually the largest dimension and length the second.
const order = [0, 1, 2].sort((a, b) => size[b] - size[a]);
const axis = 'XYZ';
console.log(`  longest=${axis[order[0]]} second=${axis[order[1]]} shortest=${axis[order[2]]}`);

if (g.animations?.length) {
  console.log('\nANIMATIONS');
  g.animations.forEach((a, i) => {
    const targets = a.channels.map(c => `${g.nodes[c.target.node]?.name ?? c.target.node}.${c.target.path}`);
    console.log(`  [${i}] ${a.name ?? '(unnamed)'} — ${a.channels.length} channels: ${[...new Set(targets)].slice(0, 8).join(', ')}`);
  });
}
