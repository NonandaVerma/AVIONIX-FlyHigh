import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:1500,height:860}});
const errs=[]; const net=[];
p.on('pageerror',e=>errs.push('PAGEERROR '+e.message));
p.on('console',m=>{if(m.type()==='error')errs.push('CONSOLE '+m.text().slice(0,200));
                   if(/RealTerrain/.test(m.text())) console.log('  ',m.text());});
p.on('requestfailed',r=>net.push(r.url().slice(0,90)+' :: '+r.failure()?.errorText));
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:120000});
await p.waitForTimeout(14000);
const stats = await p.evaluate(()=>{
  const r=window.__r3fRenderer;
  let tiles=0, meshes=0;
  window.__r3fScene.traverse(o=>{ if(o.isMesh) meshes++; if(o.name?.includes?.('TILE')) tiles++; });
  return { calls:r.info.render.calls, tris:r.info.render.triangles,
           textures:r.info.memory.textures, geometries:r.info.memory.geometries, meshes };
});
console.log('stats:', JSON.stringify(stats));
console.log('errors:', errs.length?errs.slice(0,5).join('\n  '):'none');
console.log('failed requests:', net.length?net.slice(0,5).join('\n  '):'none');
await p.screenshot({path:'docs/implementation/terrain-1.png'});
await b.close();
