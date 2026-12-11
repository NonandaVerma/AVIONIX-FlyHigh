/**
 * List every node name in a GLB, with its mesh and child count.
 *
 * The one question that decides whether a cockpit asset is usable: are the
 * needles, yoke, pedals, levers and switches SEPARATE NAMED NODES, or welded
 * into one mesh? A node list answers it in seconds, without Blender, a GPU, or
 * trusting anyone's description of the asset.
 */
import { readFileSync } from 'node:fs';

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

  const tris = (g.meshes || []).reduce((t, m) => t + m.primitives.length, 0);
  console.log('='.repeat(72));
  console.log(path.split('/').pop(), `— ${(buf.length / 1048576).toFixed(1)} MB`);
  console.log(
    `nodes ${g.nodes?.length ?? 0} · meshes ${g.meshes?.length ?? 0} · primitives ${tris} · ` +
    `materials ${g.materials?.length ?? 0} · animations ${g.animations?.length ?? 0} · skins ${g.skins?.length ?? 0}`,
  );
  console.log(`generator: ${g.asset?.generator ?? '(none)'}`);
  console.log('-'.repeat(72));
  (g.nodes || []).forEach((n, i) => {
    const kids = n.children?.length ?? 0;
    const mesh = n.mesh != null ? `mesh#${n.mesh}` : '';
    console.log(`${String(i).padStart(4)}  ${(n.name || '(unnamed)').padEnd(40)} ${mesh.padEnd(9)} ${kids ? kids + ' children' : ''}`);
  });
  console.log();
}
