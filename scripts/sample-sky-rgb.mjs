/** Samples the actual RGB of the sky at several screen heights and altitudes. */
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
const sleep = ms=>new Promise(r=>setTimeout(r,ms));
const cl=(v,a,z)=>v<a?a:v>z?z:v;

await p.evaluate(() => {
  const THREE=window.__THREE,r=window.__r3fRenderer,sc=window.__r3fScene,cam=window.__r3fCamera;
  const RT=new THREE.WebGLRenderTarget(90,56);
  window.__rgbRows = () => {
    const prev=r.getRenderTarget(); r.setRenderTarget(RT); r.render(sc,cam);
    const px=new Uint8Array(90*56*4); r.readRenderTargetPixels(RT,0,0,90,56,px); r.setRenderTarget(prev);
    // readRenderTargetPixels is bottom-up: row 55 is the TOP of the screen.
    const row = (y) => { let R=0,G=0,B=0; for(let x=0;x<90;x++){const i=(y*90+x)*4;R+=px[i];G+=px[i+1];B+=px[i+2];}
      return [Math.round(R/90),Math.round(G/90),Math.round(B/90)]; };
    return { top: row(53), upper: row(45), mid: row(34), horizon: row(26), lower: row(14) };
  };
  sc.traverse(o=>{ if(o.isMesh&&o.material?.type==='ShaderMaterial'&&o.geometry?.type==='BoxGeometry') window.__sky=o; });
});
const show = async (label) => {
  const r = await p.evaluate(()=>window.__rgbRows());
  const f = (a)=>`rgb(${String(a[0]).padStart(3)},${String(a[1]).padStart(3)},${String(a[2]).padStart(3)})`;
  console.log(`${label.padEnd(26)} top ${f(r.top)}  upper ${f(r.upper)}  mid ${f(r.mid)}  horizon ${f(r.horizon)}`);
};
console.log('ON THE GROUND');
await show('baseline');

await set({master:1,fuelSelector:3,mixture:1,magnetos:3,throttle:0.2,starter:1}); await sleep(5000);
await set({starter:0,parkingBrake:0,throttle:1});
const t0=Date.now();
while(Date.now()-t0<200000){
  const s=await p.evaluate(T=>{const t=window.__sim.current;return{ias:t[T.IAS]*1.94384,agl:t[T.ALT_AGL]*3.28084,pitch:t[T.PITCH]*57.2958,bank:t[T.BANK]*57.2958,rr:t[T.ROLL_RATE]*57.2958};},T);
  if(s.agl>3500) break;
  await set({elevator:cl(0.055*((s.ias<55?0:s.agl<60?8:9)-s.pitch),-0.6,0.6), aileron:cl(0.026*(0-s.bank)-0.05*s.rr,-0.4,0.4)});
  await sleep(110);
}
for(let i=0;i<110;i++){const s=await p.evaluate(T=>{const t=window.__sim.current;return{pitch:t[T.PITCH]*57.2958,bank:t[T.BANK]*57.2958,rr:t[T.ROLL_RATE]*57.2958};},T);
  await set({throttle:0.6,elevator:cl(0.055*(0-s.pitch),-0.6,0.6),aileron:cl(0.026*(0-s.bank)-0.05*s.rr,-0.4,0.4)}); await sleep(90);}
console.log('\nLEVEL AT ~3500 ft');
await show('baseline');
await p.evaluate(()=>{ window.__sky.material.uniforms.rayleigh.value = 0.35; });
await sleep(250); await show('rayleigh 0.35');
await p.evaluate(()=>{ window.__sky.material.uniforms.turbidity.value = 2; });
await sleep(250); await show('+ turbidity 2');
await p.evaluate(()=>{ window.__sky.material.uniforms.rayleigh.value = 2.6; window.__sky.material.uniforms.turbidity.value = 8; });
await sleep(250); await show('rayleigh 2.6 turb 8');
await b.close();
