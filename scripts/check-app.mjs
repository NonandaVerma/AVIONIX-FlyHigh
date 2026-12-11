import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:1600,height:900}});
const errs=[];
p.on('pageerror',e=>errs.push('PAGEERROR: '+e.message));
p.on('console',m=>{if(m.type()==='error')errs.push('CONSOLE: '+m.text().slice(0,200));});
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>document.querySelector('.pill')?.textContent?.trim()==='ready',null,{timeout:60000}).catch(()=>{});
await p.waitForTimeout(2500);
console.log('status :', (await p.textContent('.pill').catch(()=>'?')).trim());
console.log('gauges :', await p.locator('.gauge canvas').count());
console.log('errors :', errs.length ? errs.slice(0,5).join('\n         ') : 'none');
await p.screenshot({path:'docs/implementation/shot-chase.png'});
await b.close();
