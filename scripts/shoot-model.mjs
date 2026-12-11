import { chromium } from 'playwright-core';
const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:1100,height:700}});
p.on('pageerror',e=>console.log('PAGEERROR',e.message));
p.on('console',m=>{if(m.type()==='error')console.log('ERR',m.text().slice(0,160));});
const t0=Date.now();
await p.goto('http://localhost:5173/model-inspect.html',{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__ready===true,null,{timeout:120000});
console.log('load+parse time:', Date.now()-t0, 'ms');
console.log(JSON.stringify(await p.evaluate(()=>window.__modelInfo),null,1));
const views = [['front',180,5],['rear',0,5],['left',90,5],['right',270,5],
               ['top',180,85],['bottom',180,-60],['three-quarter',145,18],['rear-quarter',35,15]];
for (const [name,az,el] of views){
  await p.evaluate(([a,e])=>window.__frame(a,e),[az,el]);
  await p.waitForTimeout(350);
  await p.screenshot({path:`docs/implementation/model-${name}.png`});
}
console.log('shot', views.length, 'views');
await b.close();
