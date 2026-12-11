/**
 * Rig audit — can this GLB's cockpit actually be driven by simulation data?
 *
 * A cockpit asset is only usable if the moving parts are addressable. Two ways
 * that can be true:
 *   1. node names describe the part  ("Needle", "LeftYoke", "FlapSwitch")
 *   2. node names are meaningless    ("Cube.137") but MATERIAL names describe
 *      it, in which case parts can still be found, just less reliably
 *
 * This prints both, plus a keyword sweep for the parts the simulator needs.
 * It does not judge how the asset looks; it judges whether it can be wired.
 */
import { readFileSync } from 'node:fs';

const WANTED = [
  'needle', 'hand', 'pointer', 'dial', 'gauge', 'instrument', 'intr',
  'yoke', 'column', 'wheel', 'pedal', 'petal', 'rudder', 'ruder',
  'throttle', 'mixture', 'carb', 'lever', 'knob', 'switch', 'ignition',
  'magneto', 'flap', 'brake', 'trim', 'horizon', 'hor', 'alt', 'asi', 'tas',
  'rpm', 'tach', 'fuel', 'oil', 'compass', 'key',
];

for (const path of process.argv.slice(2)) {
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

  const nodes = g.nodes || [];
  const mats = g.materials || [];

  // How many node names are Blender/Sketchfab defaults rather than descriptive?
  const DEFAULT = /^(Cube|Cylinder|Plane|Circle|Sphere|Cone|Torus|Object|Mesh|node|Empty)[._\d]*\d*(_\d+)?$|^Object_\d+$|^$/i;
  const named = nodes.filter((n) => n.name && !DEFAULT.test(n.name));

  console.log('='.repeat(72));
  console.log(path.split('/').pop());
  console.log(
    `nodes ${nodes.length} · meshes ${(g.meshes || []).length} · materials ${mats.length} · ` +
    `animations ${(g.animations || []).length}`,
  );
  console.log(`descriptive node names: ${named.length}/${nodes.length}`);
  console.log('-'.repeat(72));
  console.log('MATERIALS:');
  console.log('  ' + mats.map((m) => m.name || '(unnamed)').join(' | '));
  console.log('-'.repeat(72));
  console.log('KEYWORD SWEEP (node names):');
  for (const k of WANTED) {
    const hits = nodes.filter((n) => (n.name || '').toLowerCase().includes(k)).map((n) => n.name);
    if (hits.length) console.log(`  ${k.padEnd(10)} ${hits.slice(0, 6).join(', ')}${hits.length > 6 ? ` …(${hits.length})` : ''}`);
  }
  console.log('KEYWORD SWEEP (material names):');
  for (const k of WANTED) {
    const hits = mats.filter((m) => (m.name || '').toLowerCase().includes(k)).map((m) => m.name);
    if (hits.length) console.log(`  ${k.padEnd(10)} ${hits.join(', ')}`);
  }
  console.log();
}
