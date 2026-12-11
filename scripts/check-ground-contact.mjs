/**
 * Measures, in the live scene, how far the aircraft's wheels are from the
 * runway surface. Eyeballing a screenshot cannot distinguish 2 cm from 20 cm;
 * this reads the actual world-space geometry.
 */
import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:1280,height:720}});
p.on('pageerror',e=>console.log('PAGEERROR',e.message));
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:120000});
await p.waitForFunction(()=>{let f=false;window.__r3fScene?.traverse(o=>{if(o.name==='propelting')f=true;});return f;},null,{timeout:180000});
await p.waitForTimeout(2500);

const r = await p.evaluate(() => {
  const THREE = window.__THREE;
  const T = window.__T;
  // Find the aircraft model root (the group holding the GLB).
  let modelRoot = null;
  window.__r3fScene.traverse(o => { if (o.name === 'Sketchfab_model') modelRoot = o; });
  if (!modelRoot) return { error: 'model root not found' };
  modelRoot.updateMatrixWorld(true);

  const low = [];
  const v = new THREE.Vector3();
  modelRoot.traverse(o => {
    if (!o.isMesh || !o.visible) return;
    const pos = o.geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
      low.push([v.x, v.y, v.z]);
    }
  });
  const minY = Math.min(...low.map(q => q[1]));
  const band = low.filter(q => q[1] < minY + 0.30);
  // Cluster the low band to find the individual wheels.
  const cl = [];
  for (const q of band) {
    let h = cl.find(c => Math.hypot(q[0]-c.cx, q[2]-c.cz) < 0.7);
    if (h) { h.pts.push(q); h.cx = h.pts.reduce((s,a)=>s+a[0],0)/h.pts.length; h.cz = h.pts.reduce((s,a)=>s+a[2],0)/h.pts.length; }
    else cl.push({ cx: q[0], cz: q[2], pts: [q] });
  }
  cl.sort((a,b)=>b.pts.length-a.pts.length);
  const t = window.__sim.current;
  return {
    aircraftAltMSLft: t[3] * 3.28084,
    aircraftAGLft: t[4] * 3.28084,
    lowestVertexWorldY: +minY.toFixed(4),
    wheels: cl.slice(0,4).map(c => ({
      n: c.pts.length, x: +c.cx.toFixed(2), z: +c.cz.toFixed(2),
      lowestY: +Math.min(...c.pts.map(q=>q[1])).toFixed(4),
    })),
  };
});
console.log(JSON.stringify(r, null, 1));
console.log('\nRunway surface is at world y = 0.');
if (r.wheels) for (const w of r.wheels)
  console.log(`  wheel at x=${w.x} z=${w.z}: ${(w.lowestY*100).toFixed(1)} cm ` + (w.lowestY>0?'ABOVE':'BELOW') + ' the runway');
await b.close();
