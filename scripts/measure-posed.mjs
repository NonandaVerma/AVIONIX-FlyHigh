import { chromium } from 'playwright-core';
const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:900,height:600}});
p.on('pageerror',e=>console.log('PAGEERROR',e.message));
await p.goto('http://localhost:5173/model-inspect.html',{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__ready===true,null,{timeout:120000});
console.log('has animation:', await p.evaluate(()=>window.__hasAnim));
console.log(JSON.stringify(await p.evaluate(()=>window.__measure()),null,1));
await b.close();
