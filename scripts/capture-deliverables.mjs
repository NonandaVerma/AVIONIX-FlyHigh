import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:1600,height:900}});
const errs=[]; p.on('pageerror',e=>errs.push(e.message));
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:60000});
const T = await p.evaluate(async()=>(await import('/src/simulation/telemetry.js')).T);
const set = c => p.evaluate(c2=>window.__sim.setControls(c2), c);
const get = () => p.evaluate(T=>{const t=window.__sim.current;return{
  ias:t[T.IAS]*1.94384, agl:t[T.ALT_AGL]*3.28084, pitch:t[T.PITCH]*57.2958,
  bank:t[T.BANK]*57.2958, hdg:((t[T.HEADING]*57.2958)%360+360)%360, rr:t[T.ROLL_RATE]*57.2958};},T);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const cl=(v,a,z)=>v<a?a:v>z?z:v;

await p.getByText('cockpit',{exact:true}).click();
await p.waitForTimeout(1500);
await p.screenshot({path:'docs/implementation/shot-A-cockpit-cold.png'});

// engine start, visible in the cockpit
await set({master:1,fuelSelector:3,mixture:1,magnetos:3,throttle:0.2,starter:1});
await sleep(5000); await set({starter:0}); await sleep(1500);
await p.screenshot({path:'docs/implementation/shot-B-engine-running.png'});

// takeoff + climb, closed loop
await set({parkingBrake:0, throttle:1.0});
for (let i=0;i<1100;i++){
  const s=await get();
  const tgt = s.ias<55?0 : s.agl<60?8:9;
  await set({elevator:cl(0.055*(tgt-s.pitch),-0.6,0.6),
             aileron:cl(0.026*(0-s.bank)-0.05*s.rr,-0.4,0.4)});
  if (s.agl>900) break;
  await sleep(45);
}
await p.screenshot({path:'docs/implementation/shot-C-climb-cockpit.png'});

// bank into a turn, cockpit view
for (let i=0;i<260;i++){
  const s=await get();
  await set({aileron:cl(0.026*(22-s.bank)-0.05*s.rr,-0.4,0.4),
             elevator:cl(0.055*(4-s.pitch),-0.6,0.6)});
  await sleep(45);
}
await p.screenshot({path:'docs/implementation/shot-D-turn-cockpit.png'});

// look left out of the window
await p.keyboard.press('Numpad4'); await sleep(900);
await p.screenshot({path:'docs/implementation/shot-E-look-left.png'});
await p.keyboard.press('Numpad5'); await sleep(700);

// external view of the same airborne aircraft
await p.getByText('chase',{exact:true}).click();
await sleep(1500);
await p.screenshot({path:'docs/implementation/shot-F-external-flight.png'});

const s = await get();
console.log(`captured at ${s.agl.toFixed(0)} ft AGL, ${s.ias.toFixed(0)} kt, bank ${s.bank.toFixed(0)}°`);
console.log('errors:', errs.length?errs.slice(0,3).join(' | '):'none');
await b.close();
