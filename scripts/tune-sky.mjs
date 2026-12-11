/**
 * The sky shader is the washout. This finds out WHY it ignores exposure, and
 * what parameter values give a readable sky at altitude.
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
await p.waitForTimeout(2500);
const T = await p.evaluate(()=>window.__T);
const set = c => p.evaluate(x=>window.__sim.setControls(x), c);
const sleep = ms => new Promise(r=>setTimeout(r,ms));
const cl=(v,a,z)=>v<a?a:v>z?z:v;

await p.evaluate(() => {
  const THREE=window.__THREE, r=window.__r3fRenderer, sc=window.__r3fScene, cam=window.__r3fCamera;
  window.__lumaRT = new THREE.WebGLRenderTarget(64,40);
  window.__luma = () => { const prev=r.getRenderTarget(); r.setRenderTarget(window.__lumaRT); r.render(sc,cam);
    const px=new Uint8Array(64*40*4); r.readRenderTargetPixels(window.__lumaRT,0,0,64,40,px); r.setRenderTarget(prev);
    let s=0; for(let i=0;i<px.length;i+=4) s+=px[i]*0.299+px[i+1]*0.587+px[i+2]*0.114; return +(s/(64*40)).toFixed(1); };
  sc.traverse(o=>{ if(o.isMesh && o.material?.type==='ShaderMaterial' && o.geometry?.type==='BoxGeometry') window.__sky=o; });
});
const info = await p.evaluate(() => {
  const m = window.__sky.material;
  return { toneMapped: m.toneMapped, uniforms: Object.keys(m.uniforms),
           turbidity: m.uniforms.turbidity?.value, rayleigh: m.uniforms.rayleigh?.value,
           mieCoefficient: m.uniforms.mieCoefficient?.value, mieG: m.uniforms.mieDirectionalG?.value,
           tone: window.__r3fRenderer.toneMapping, exposure: window.__r3fRenderer.toneMappingExposure };
});
console.log('sky material:', JSON.stringify(info, null, 1));

// Climb to 4000 ft
await set({master:1,fuelSelector:3,mixture:1,magnetos:3,throttle:0.2,starter:1}); await sleep(5000);
await set({starter:0,parkingBrake:0,throttle:1});
const t0=Date.now();
while(Date.now()-t0<200000){
  const s=await p.evaluate(T=>{const t=window.__sim.current;return{ias:t[T.IAS]*1.94384,agl:t[T.ALT_AGL]*3.28084,pitch:t[T.PITCH]*57.2958,bank:t[T.BANK]*57.2958,rr:t[T.ROLL_RATE]*57.2958};},T);
  if(s.agl>4000) break;
  await set({elevator:cl(0.055*((s.ias<55?0:s.agl<60?8:9)-s.pitch),-0.6,0.6), aileron:cl(0.026*(0-s.bank)-0.05*s.rr,-0.4,0.4)});
  await sleep(110);
}
for(let i=0;i<110;i++){const s=await p.evaluate(T=>{const t=window.__sim.current;return{pitch:t[T.PITCH]*57.2958,bank:t[T.BANK]*57.2958,rr:t[T.ROLL_RATE]*57.2958};},T);
  await set({throttle:0.6,elevator:cl(0.055*(0-s.pitch),-0.6,0.6),aileron:cl(0.026*(0-s.bank)-0.05*s.rr,-0.4,0.4)}); await sleep(90);}
console.log('\nlevel at', await p.evaluate(T=>+(window.__sim.current[T.ALT_AGL]*3.28084).toFixed(0),T), 'ft\n');

const test = async (label, fn) => { await p.evaluate(fn); await sleep(220);
  console.log(`  ${label.padEnd(44)} luma = ${String(await p.evaluate(()=>window.__luma())).padStart(6)}`); };

await test('baseline', ()=>{});
await test('material.toneMapped = true', ()=>{ window.__sky.material.toneMapped = true; window.__sky.material.needsUpdate = true; });
await test('  + exposure 0.75', ()=>{ window.__r3fRenderer.toneMappingExposure = 0.75; });
await test('  + exposure 0.55', ()=>{ window.__r3fRenderer.toneMappingExposure = 0.55; });
await test('exposure back to 1, rayleigh 0.8', ()=>{ window.__r3fRenderer.toneMappingExposure=1; window.__sky.material.uniforms.rayleigh.value=0.8; });
await test('  rayleigh 0.35', ()=>{ window.__sky.material.uniforms.rayleigh.value=0.35; });
await test('  + turbidity 2', ()=>{ window.__sky.material.uniforms.turbidity.value=2; });
await test('  + mieCoefficient 0.003', ()=>{ window.__sky.material.uniforms.mieCoefficient.value=0.003; });
await test('  + exposure 0.8', ()=>{ window.__r3fRenderer.toneMappingExposure=0.8; });
await p.screenshot({path:'docs/implementation/diag-sky-tuned.png'});
await b.close();
