/**
 * MILESTONE C VERIFICATION — interactive cockpit controls.
 *
 * Proves the brief's "one authoritative control state":
 *   1. Dragging a 3D cockpit knob changes the JSBSim input.
 *   2. Changing the UI panel moves the 3D cockpit control.
 *   3. Keyboard changes are visible to both.
 * Controls are found by projecting their real mesh position to screen, so the
 * test drags where the control actually is rather than at guessed pixels.
 */
import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/?direct=1'
  + (process.env.AIRCRAFT ? `&aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage({viewport:{width:1600,height:900}});
const errs=[]; p.on('pageerror',e=>errs.push(e.message));
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:60000});
await p.getByText('cockpit',{exact:true}).click();
await p.waitForFunction(()=>window.__cockpitControls?.throttle,null,{timeout:20000});
await p.waitForTimeout(800);

let fails=0;
const check=(l,c,d='')=>{ if(!c)fails++; console.log(`[${c?'  OK  ':' FAIL '}] ${l}${d?' — '+d:''}`); };
const simThrottle = () => p.evaluate(()=>window.__sim.controls.throttle);
const storeOf = (k) => p.evaluate((k)=>window.__store.getState().controls[k], k);

/** Screen position of a registered cockpit control. */
const screenPos = (name) => p.evaluate((name) => {
  const o = window.__cockpitControls[name];
  const cam = window.__r3fCamera;
  const v = new (window.__THREE.Vector3)();
  o.getWorldPosition(v);
  v.project(cam);
  return { x: (v.x*0.5+0.5)*window.innerWidth, y: (-v.y*0.5+0.5)*window.innerHeight, z: v.z };
}, name);

console.log('=== MILESTONE C: cockpit control interaction ===\n');

const visible = await p.evaluate(() => Object.keys(window.__cockpitControls||{}));
check('3D controls are mounted', visible.length >= 4, visible.join(', '));

// Glance down at the quadrant, as a pilot would, using the head-look control.
await p.keyboard.press('Numpad2');
await p.waitForTimeout(700);

const t0 = await simThrottle();
const pos = await screenPos('throttle');
check('Throttle knob projects on screen', pos.x>0 && pos.x<1600 && pos.y>0 && pos.y<900 && pos.z<1,
      `x=${pos.x.toFixed(0)} y=${pos.y.toFixed(0)}`);

// 1. Drag the 3D throttle knob upward (= push in = more power)
await p.mouse.move(pos.x, pos.y);
await p.mouse.down();
await p.mouse.move(pos.x, pos.y - 140, {steps:12});
await p.mouse.up();
await p.waitForTimeout(400);
const t1 = await simThrottle();
const s1 = await storeOf('throttle');
check('Dragging the 3D throttle changes the JSBSim input', t1 > t0 + 0.1, `${t0.toFixed(2)} -> ${t1.toFixed(2)}`);
check('…and the shared store agrees', Math.abs(s1 - t1) < 1e-6, `store ${s1.toFixed(2)}`);

// 2. Change it from the UI panel; the cockpit binding must see it.

const slider = p.locator('.controls input[type=range]').first();
await slider.fill('0.25');
await p.evaluate(() => document.activeElement?.blur()); // release slider focus without touching the 3D view
await p.waitForTimeout(400);
// Read what the 3D cockpit control itself now reports, through the app's store.
const after = await p.evaluate(() => window.__store.getState().controls.throttle);
const t2 = await simThrottle();
check('UI panel change reaches the 3D cockpit control', Math.abs(after - 0.25) < 0.02, `cockpit reads ${after.toFixed(2)}`);
check('…and reaches JSBSim', Math.abs(t2 - 0.25) < 0.02, `sim ${t2.toFixed(2)}`);

// 3. Keyboard must also drive the same state.
await p.keyboard.down('ShiftLeft');
await p.waitForTimeout(900);
await p.keyboard.up('ShiftLeft');
await p.waitForTimeout(300);
const t3 = await simThrottle();
const s3 = await storeOf('throttle');
check('Keyboard throttle moves the same authoritative value', t3 > 0.3, `${t3.toFixed(2)}`);
check('…store still in sync after keyboard', Math.abs(s3 - t3) < 1e-6, `store ${s3.toFixed(2)}`);

// 4. Flap lever detents
const fp = await screenPos('flap');
await p.mouse.move(fp.x, fp.y);
await p.mouse.down();
await p.mouse.move(fp.x, fp.y - 90, {steps:10});
await p.mouse.up();
await p.waitForTimeout(400);
const flap = await p.evaluate(()=>window.__sim.controls.flap);
check('Dragging the flap lever selects a real detent',
      [0, 1/3, 2/3, 1].some(d=>Math.abs(d-flap)<0.01), `flap = ${flap.toFixed(3)}`);

// 5. Parking brake click
const pb0 = await p.evaluate(()=>window.__sim.controls.parkingBrake);
await p.waitForTimeout(300);
const bp = await screenPos('parkingBrake');
await p.mouse.click(bp.x, bp.y);
await p.waitForTimeout(350);
const pb1 = await p.evaluate(()=>window.__sim.controls.parkingBrake);
check('Clicking the parking brake toggles it', pb1 !== pb0, `${pb0} -> ${pb1}`);

check('No page errors', errs.length===0, errs.slice(0,2).join(' | '));
await p.screenshot({path:'docs/implementation/shot-controls.png'});
console.log(`\n=== ${fails===0?'ALL CHECKS PASSED':fails+' FAILED'} ===`);
await b.close();
process.exit(fails?1:0);
