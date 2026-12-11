import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage();
p.on('pageerror',e=>console.log('PAGEERROR:',e.message));
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:60000});
await p.waitForTimeout(800);

const out = await p.evaluate(async () => {
  const log = [];
  const mod = await import('/src/cockpit/controlBindings.js');
  const { T } = await import('/src/simulation/telemetry.js');
  const sim = window.__sim;
  const t0 = performance.now();
  const sample = () => log.push({
    ms: Math.round(performance.now()-t0),
    starter: sim.controls.starter,
    mag: sim.controls.magnetos,
    rpm: +sim.current[T.RPM].toFixed(0),
  });
  const iv = setInterval(sample, 300);
  let err = null;
  try { await mod.runStartSequence(); } catch (e) { err = String(e); }
  clearInterval(iv);
  sample();
  return { log, err };
});
console.log('error:', out.err);
console.log(out.log.map(r=>`${r.ms}ms starter=${r.starter} mag=${r.mag} rpm=${r.rpm}`).join('\n'));
await b.close();
