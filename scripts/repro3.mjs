import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage();
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:60000});
await p.waitForTimeout(800);
const out = await p.evaluate(async () => {
  const { useSimStore } = await import('/src/store/useSimStore.js');
  const { T } = await import('/src/simulation/telemetry.js');
  const sim = window.__sim;
  const log = [];
  // Watch the store flag and the raw telemetry flag side by side.
  const t0 = performance.now();
  const iv = setInterval(() => log.push({
    ms: Math.round(performance.now()-t0),
    storeEngineRunning: useSimStore.getState().engineRunning,
    telemEngineRunning: sim.current[T.ENGINE_RUNNING],
    rpm: +sim.current[T.RPM].toFixed(0),
  }), 150);
  sim.setControls({ master:1, fuelSelector:3, mixture:1, magnetos:3, throttle:0.2, starter:1 });
  await new Promise(r=>setTimeout(r,2500));
  clearInterval(iv);
  return log;
});
console.log(out.map(r=>`${r.ms}ms store=${r.storeEngineRunning} telem=${r.telemEngineRunning} rpm=${r.rpm}`).join('\n'));
await b.close();
