import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage();
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:60000});
const T = await p.evaluate(async()=>(await import('/src/simulation/telemetry.js')).T);
const out = await p.evaluate(async (T) => {
  const sim = window.__sim; const log=[];
  const g = () => { const t=sim.current; return {
    ias:t[T.IAS]*1.94384, agl:t[T.ALT_AGL]*3.28084, bank:t[T.BANK]*57.2958,
    hdg:((t[T.HEADING]*57.2958)%360+360)%360, yawRate:t[T.YAW_RATE]*57.2958,
    beta:t[T.BETA]*57.2958, pitch:t[T.PITCH]*57.2958 }; };
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  // start, take off quickly
  sim.setControls({master:1,fuelSelector:3,mixture:1,magnetos:3,throttle:0.2,starter:1});
  await sleep(5000); sim.setControls({starter:0,parkingBrake:0,throttle:1});
  for(let i=0;i<500;i++){ const s=g();
    sim.setControls({elevator: s.ias<55?0:Math.max(-0.5,Math.min(0.5,0.055*(9-s.pitch))), aileron:Math.max(-0.3,Math.min(0.3,-0.04*s.bank)), rudder:0});
    if(s.agl>400) break; await sleep(60); }
  // Now: pure aileron roll to 25 deg, NO rudder, then hold and measure.
  const t0=performance.now();
  for(let i=0;i<420;i++){ const s=g();
    const bankErr = 25 - s.bank;
    sim.setControls({elevator:Math.max(-0.5,Math.min(0.5,0.055*(2-s.pitch))), aileron:Math.max(-0.45,Math.min(0.45,0.03*bankErr)), rudder:0});
    if(i%40===0) log.push({ms:Math.round(performance.now()-t0),...s});
    await sleep(60); }
  return log;
}, T);
console.log('   ms   ias   agl   bank    hdg  yawRate   beta  pitch');
for(const r of out) console.log(
 String(r.ms).padStart(5), r.ias.toFixed(0).padStart(5), r.agl.toFixed(0).padStart(5),
 r.bank.toFixed(1).padStart(6), r.hdg.toFixed(0).padStart(6), r.yawRate.toFixed(2).padStart(7),
 r.beta.toFixed(1).padStart(6), r.pitch.toFixed(1).padStart(6));
await b.close();
