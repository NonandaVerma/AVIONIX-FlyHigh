/**
 * Isolates the cause of the altitude washout by toggling one scene layer at a
 * time at a fixed altitude and re-measuring frame luminance. Whichever layer's
 * removal drops the brightness most is the culprit.
 */
import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:900,height:560}});
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:120000});
await p.waitForFunction(()=>{let f=false;window.__r3fScene?.traverse(o=>{if(o.name==='propelting')f=true;});return f;},null,{timeout:180000});
await p.waitForTimeout(2000);

const T = await p.evaluate(()=>window.__T);
const set = c => p.evaluate(x=>window.__sim.setControls(x), c);
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const cl=(v,a,z)=>v<a?a:v>z?z:v;

// Install the luma probe + a layer catalogue.
await p.evaluate(() => {
  const THREE = window.__THREE, r = window.__r3fRenderer, sc = window.__r3fScene, cam = window.__r3fCamera;
  window.__lumaRT = new THREE.WebGLRenderTarget(64, 40);
  window.__luma = () => {
    const prev = r.getRenderTarget();
    r.setRenderTarget(window.__lumaRT); r.render(sc, cam);
    const px = new Uint8Array(64*40*4);
    r.readRenderTargetPixels(window.__lumaRT, 0, 0, 64, 40, px);
    r.setRenderTarget(prev);
    let s=0; for(let i=0;i<px.length;i+=4) s+=px[i]*0.299+px[i+1]*0.587+px[i+2]*0.114;
    return +(s/(64*40)).toFixed(1);
  };
  // Catalogue the big background layers by their geometry signature.
  window.__layers = {};
  sc.traverse(o => {
    if (!o.isMesh) return;
    const g = o.geometry;
    if (g?.type === 'CylinderGeometry' && g.parameters?.radiusTop > 10000) window.__layers.haze = o;
    if (o.material?.type === 'ShaderMaterial' && g?.type === 'BoxGeometry') window.__layers.sky = o;
  });
  // Drei Clouds group
  sc.traverse(o => { if (o.type === 'Group' && o.children.some(c => c.isInstancedMesh)) window.__layers.clouds = o; });
  return Object.keys(window.__layers);
});
console.log('layers found:', await p.evaluate(()=>Object.keys(window.__layers)));

// Climb to ~4000 ft
await set({master:1,fuelSelector:3,mixture:1,magnetos:3,throttle:0.2,starter:1}); await sleep(5000);
await set({starter:0, parkingBrake:0, throttle:1});
const t0=Date.now();
while (Date.now()-t0 < 200000) {
  const s = await p.evaluate(T=>{const t=window.__sim.current;return{
    ias:t[T.IAS]*1.94384, agl:t[T.ALT_AGL]*3.28084, pitch:t[T.PITCH]*57.2958,
    bank:t[T.BANK]*57.2958, rr:t[T.ROLL_RATE]*57.2958};}, T);
  if (s.agl > 4000) break;
  const tgt = s.ias<55?0 : s.agl<60?8:9;
  await set({elevator:cl(0.055*(tgt-s.pitch),-0.6,0.6), aileron:cl(0.026*(0-s.bank)-0.05*s.rr,-0.4,0.4)});
  await sleep(110);
}
// Level off so the camera is not staring at the sky
for (let i=0;i<120;i++){
  const s = await p.evaluate(T=>{const t=window.__sim.current;return{pitch:t[T.PITCH]*57.2958,bank:t[T.BANK]*57.2958,rr:t[T.ROLL_RATE]*57.2958};},T);
  await set({throttle:0.6, elevator:cl(0.055*(0-s.pitch),-0.6,0.6), aileron:cl(0.026*(0-s.bank)-0.05*s.rr,-0.4,0.4)});
  await sleep(90);
}
const agl = await p.evaluate(T=>+(window.__sim.current[T.ALT_AGL]*3.28084).toFixed(0), T);
console.log(`\nlevel at ${agl} ft — isolating layers:\n`);

const measure = async (label, fn) => {
  if (fn) await p.evaluate(fn);
  await sleep(250);
  const l = await p.evaluate(()=>window.__luma());
  console.log(`  ${label.padEnd(34)} luma = ${String(l).padStart(6)}`);
  return l;
};
const base = await measure('baseline (everything on)');
await measure('haze cylinder OFF',  () => { if (window.__layers.haze)   window.__layers.haze.visible = false; });
await measure('  + clouds OFF',     () => { if (window.__layers.clouds) window.__layers.clouds.visible = false; });
await measure('  + sky OFF',        () => { if (window.__layers.sky)    window.__layers.sky.visible = false; });
await measure('restore all',        () => { for (const k in window.__layers) window.__layers[k].visible = true; });
await measure('exposure 0.7',       () => { window.__r3fRenderer.toneMappingExposure = 0.7; });
await measure('exposure 1.0 + fog', () => {
  const THREE = window.__THREE;
  window.__r3fRenderer.toneMappingExposure = 1.0;
  window.__r3fScene.fog = new THREE.Fog(0x9fb9d0, 3000, 26000);
});
await p.screenshot({path:'docs/implementation/diag-isolate.png'});
await b.close();
