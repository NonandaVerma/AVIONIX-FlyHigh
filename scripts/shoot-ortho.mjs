import { chromium } from 'playwright-core';
const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:900,height:600}});
p.on('pageerror',e=>console.log('PAGEERROR',e.message));
await p.goto('http://localhost:5173/model-inspect.html',{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__ready===true,null,{timeout:120000});
for (const ax of ['+X','+Y','+Z']) {
  await p.evaluate(a=>window.__ortho(a), ax);
  await p.waitForTimeout(250);
  await p.screenshot({path:`docs/implementation/ortho-${ax.replace('+','p')}.png`});
}
console.log('done');
await b.close();
