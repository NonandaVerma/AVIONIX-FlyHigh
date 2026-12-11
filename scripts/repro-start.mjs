import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:1400,height:800}});
p.on('pageerror',e=>console.log('PAGEERROR:',e.message));
p.on('console',m=>{if(m.type()==='error')console.log('CONSOLE:',m.text().slice(0,200));});
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:60000});
await p.waitForTimeout(1000);

const T = await p.evaluate(async()=> (await import('/src/simulation/telemetry.js')).T);
const snap = () => p.evaluate((T)=>({
  rpm: window.__sim.current[T.RPM],
  mag: window.__sim.controls.magnetos,
  starter: window.__sim.controls.starter,
  mixture: window.__sim.controls.mixture,
  throttle: window.__sim.controls.throttle,
  storeEngine: !!document.querySelector('.flag.run'),
}), T);

console.log('before click:', JSON.stringify(await snap()));
await p.getByRole('button',{name:/START/i}).first().click();
for (const ms of [1000,3000,5000,8000,12000]) {
  await p.waitForTimeout(ms === 1000 ? 1000 : 2000);
  console.log(`t+${ms}ms:`, JSON.stringify(await snap()));
}
await b.close();
