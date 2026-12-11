import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:1200,height:700}});
const bad=[], ok={terrarium:0, naip:0, other:0};
p.on('response', r => {
  const u = r.url();
  if (!/elevation-tiles-prod|nationalmap/.test(u)) return;
  if (r.status() !== 200) bad.push(`${r.status()} ${u}`);
  else if (/elevation-tiles/.test(u)) ok.terrarium++;
  else ok.naip++;
});
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:120000});
await p.waitForTimeout(16000);
console.log('OK tiles:', JSON.stringify(ok));
console.log('non-200 responses:', bad.length);
for (const x of bad.slice(0,12)) console.log('  ', x);
await b.close();
