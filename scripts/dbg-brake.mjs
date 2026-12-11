import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:1600,height:900}});
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:60000});
await p.getByText('cockpit',{exact:true}).click();
await p.waitForFunction(()=>window.__cockpitControls?.parkingBrake,null,{timeout:20000});
await p.keyboard.press('Numpad2');
await p.waitForTimeout(800);
const info = await p.evaluate(() => {
  const out = {};
  for (const [k,o] of Object.entries(window.__cockpitControls)) {
    const v = new window.__THREE.Vector3(); o.getWorldPosition(v); v.project(window.__r3fCamera);
    out[k] = { x:+((v.x*0.5+0.5)*innerWidth).toFixed(0), y:+((-v.y*0.5+0.5)*innerHeight).toFixed(0), z:+v.z.toFixed(3), vis:o.visible };
  }
  return out;
});
console.log(JSON.stringify(info,null,1));
// what does a raycast at the brake position actually hit?
const hit = await p.evaluate(() => {
  const o = window.__cockpitControls.parkingBrake;
  const v = new window.__THREE.Vector3(); o.getWorldPosition(v); v.project(window.__r3fCamera);
  const rc = new window.__THREE.Raycaster();
  rc.setFromCamera({x:v.x,y:v.y}, window.__r3fCamera);
  let root = o; while (root.parent) root = root.parent;
  return rc.intersectObject(root, true).slice(0,4).map(i=>({
    name: i.object.name||i.object.type, geo: i.object.geometry?.type, d:+i.distance.toFixed(3),
    isBrake: i.object === o }));
});
console.log('raycast hits:', JSON.stringify(hit,null,1));
await b.close();
