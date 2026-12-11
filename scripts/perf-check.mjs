import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:1280,height:720}});
p.on('pageerror',e=>console.log('PAGEERROR',e.message));
const t0=Date.now();
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:120000});
console.log('sim ready at', Date.now()-t0, 'ms');
// wait for the GLB
await p.waitForFunction(()=>{
  let found=false;
  window.__r3fScene?.traverse(o=>{ if(o.name==='propelting') found=true; });
  return found;
},null,{timeout:180000}).catch(()=>console.log('(model probe timed out)'));
console.log('model present at', Date.now()-t0, 'ms');
await p.waitForTimeout(3000);
const stats = await p.evaluate(() => new Promise(res => {
  const r = window.__r3fRenderer;
  let n=0; const t=performance.now();
  function tick(){ n++; if(performance.now()-t<3000) requestAnimationFrame(tick);
    else res({ fps: +(n/((performance.now()-t)/1000)).toFixed(1),
               calls: r?.info.render.calls, tris: r?.info.render.triangles,
               geometries: r?.info.memory.geometries, textures: r?.info.memory.textures,
               programs: r?.info.programs?.length }); }
  requestAnimationFrame(tick);
}));
console.log(JSON.stringify(stats,null,1));
const mem = await p.evaluate(()=>performance.memory ? {usedMB:+(performance.memory.usedJSHeapSize/1048576).toFixed(1)} : null);
console.log('js heap', JSON.stringify(mem));
await b.close();
