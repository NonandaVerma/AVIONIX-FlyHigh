import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:1600,height:900}});
p.on('pageerror',e=>console.log('PAGEERROR',e.message));
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:60000});
await p.getByText('cockpit',{exact:true}).click();
await p.waitForFunction(()=>window.__cockpitControls?.parkingBrake,null,{timeout:20000});
await p.keyboard.press('Numpad2');
await p.waitForTimeout(800);
const pos = await p.evaluate(()=>{const o=window.__cockpitControls.parkingBrake;
  const v=new window.__THREE.Vector3(); o.getWorldPosition(v); v.project(window.__r3fCamera);
  return {x:(v.x*0.5+0.5)*innerWidth, y:(-v.y*0.5+0.5)*innerHeight};});
console.log('before:', await p.evaluate(()=>window.__sim.controls.parkingBrake));
await p.mouse.click(pos.x, pos.y);
await p.waitForTimeout(500);
console.log('after click:', await p.evaluate(()=>window.__sim.controls.parkingBrake));
// try again with explicit down/up
await p.mouse.move(pos.x,pos.y); await p.mouse.down(); await p.waitForTimeout(60); await p.mouse.up();
await p.waitForTimeout(500);
console.log('after down/up:', await p.evaluate(()=>window.__sim.controls.parkingBrake));
await b.close();
