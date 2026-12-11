import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:1600,height:900}});
const errs=[];
p.on('pageerror',e=>errs.push('PAGEERROR: '+e.message));
p.on('console',m=>{if(m.type()==='error')errs.push('CONSOLE: '+m.text().slice(0,180));});
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:60000});
await p.waitForTimeout(1200);
await p.getByText('cockpit',{exact:true}).click();
await p.waitForTimeout(1800);
await p.screenshot({path:'docs/implementation/shot-cockpit.png'});

// head-look left via drag on the canvas
const box = await p.locator('canvas').first().boundingBox();
await p.mouse.move(box.x+box.width*0.5, box.y+box.height*0.45);
await p.mouse.down();
await p.mouse.move(box.x+box.width*0.5+330, box.y+box.height*0.45, {steps:14});
await p.mouse.up();
await p.waitForTimeout(900);
await p.screenshot({path:'docs/implementation/shot-lookleft.png'});
console.log('errors:', errs.length? errs.slice(0,4).join(' | ') : 'none');
await b.close();
