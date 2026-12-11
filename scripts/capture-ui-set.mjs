import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:1600,height:900}});
const errs=[]; p.on('pageerror',e=>errs.push(e.message));
p.on('console',m=>{if(m.type()==='error')errs.push(m.text().slice(0,140));});
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:120000});
await p.waitForFunction(()=>{let f=false;window.__r3fScene?.traverse(o=>{if(o.name==='propelting')f=true;});return f;},null,{timeout:180000});
await p.waitForTimeout(3500);
const T=await p.evaluate(()=>window.__T);
const set=c=>p.evaluate(x=>window.__sim.setControls(x),c);
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const cl=(v,a,z)=>v<a?a:v>z?z:v;

// 1. chase on the runway
await p.screenshot({path:'docs/implementation/ui-1-chase-runway.png'});
// 2. orbit
await p.getByText('orbit',{exact:true}).click(); await sleep(1600);
await p.screenshot({path:'docs/implementation/ui-2-orbit.png'});
await p.getByText('chase',{exact:true}).click(); await sleep(800);

// 3. in flight
await set({master:1,fuelSelector:3,mixture:1,magnetos:3,throttle:0.2,starter:1}); await sleep(5000);
await set({starter:0,parkingBrake:0,throttle:1});
const t0=Date.now();
while(Date.now()-t0<120000){
  const s=await p.evaluate(T=>{const t=window.__sim.current;return{ias:t[T.IAS]*1.94384,agl:t[T.ALT_AGL]*3.28084,pitch:t[T.PITCH]*57.2958,bank:t[T.BANK]*57.2958,rr:t[T.ROLL_RATE]*57.2958};},T);
  if(s.agl>1500) break;
  await set({elevator:cl(0.055*((s.ias<55?0:s.agl<60?8:9)-s.pitch),-0.6,0.6),aileron:cl(0.026*(0-s.bank)-0.05*s.rr,-0.4,0.4)});
  await sleep(110);
}
// gentle bank so the attitude indicator is doing something
for(let i=0;i<120;i++){const s=await p.evaluate(T=>{const t=window.__sim.current;return{pitch:t[T.PITCH]*57.2958,bank:t[T.BANK]*57.2958,rr:t[T.ROLL_RATE]*57.2958};},T);
  await set({elevator:cl(0.055*(3-s.pitch),-0.6,0.6),aileron:cl(0.026*(18-s.bank)-0.05*s.rr,-0.4,0.4)}); await sleep(90);}
await p.screenshot({path:'docs/implementation/ui-3-in-flight.png'});

// 4. cockpit
await p.getByText('cockpit',{exact:true}).click(); await sleep(1800);
await p.screenshot({path:'docs/implementation/ui-4-cockpit.png'});

// 5. instruments + right rail close-up
await p.getByText('chase',{exact:true}).click(); await sleep(1200);
const rail = await p.locator('.right-rail').boundingBox();
await p.screenshot({path:'docs/implementation/ui-5-right-rail.png', clip:{x:rail.x-8,y:rail.y-8,width:rail.width+16,height:Math.min(rail.height+16,880)}});
const strip = await p.locator('.instruments').boundingBox();
await p.screenshot({path:'docs/implementation/ui-6-instruments.png', clip:{x:strip.x-10,y:strip.y-10,width:strip.width+20,height:strip.height+20}});
console.log('errors:', errs.length?errs.slice(0,3).join(' | '):'none');
await b.close();
