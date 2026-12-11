import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
for (const vp of [[1920,1080],[1600,900],[1440,810],[1366,768]]) {
  const p = await b.newPage({viewport:{width:vp[0],height:vp[1]}});
  await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
  await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:120000});
  await p.waitForTimeout(1500);
  const r = await p.evaluate(()=>{
    const rail=document.querySelector('.right-rail');
    const tracks=[...document.querySelectorAll('.surfaces .track')];
    const last=tracks[tracks.length-1]?.getBoundingClientRect();
    return { scrollH: rail.scrollHeight, clientH: rail.clientHeight,
             overflow: rail.scrollHeight - rail.clientHeight,
             lastTrackBottom: last? Math.round(last.bottom):null, winH: innerHeight };
  });
  console.log(`${vp[0]}x${vp[1]}  rail ${r.clientH}px visible / ${r.scrollH}px content  overflow ${r.overflow}px  ` +
              `last axis bottom ${r.lastTrackBottom} (window ${r.winH})`);
  await p.close();
}
await b.close();
