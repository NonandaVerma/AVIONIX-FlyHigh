/**
 * END-TO-END FLIGHT TEST — engine start → taxi → takeoff → climb → turn →
 * descend → land, driven through the real app in Chrome.
 *
 * Drives ONLY the control channel (simulation.setControls), exactly as the
 * cockpit does. Nothing is teleported or scripted into position.
 *
 * Per docs lesson: assert on the whole trajectory, not one sample.
 */
import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');


const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
const errs = [];
p.on('pageerror', e => errs.push('PAGEERROR: ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE: ' + m.text().slice(0, 160)); });

await p.goto(SIM_URL, { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 60000 });
await p.getByText('cockpit', { exact: true }).click();
await p.waitForTimeout(1200);

// Telemetry slot indices, read from the app itself so the test cannot drift
// out of sync with the layout.
const T = await p.evaluate(async () => (await import('/src/simulation/telemetry.js')).T);

const set = (c) => p.evaluate((c) => window.__sim.setControls(c), c);
const get = () => p.evaluate((T) => {
  const t = window.__sim.current;
  return {
    t: t[T.SIM_TIME], ias: t[T.IAS] * 1.94384, aglFt: t[T.ALT_AGL] * 3.28084,
    mslFt: t[T.ALT_MSL] * 3.28084, vsFpm: t[T.VERTICAL_SPEED] * 196.85,
    pitch: t[T.PITCH] * 57.2958, bank: t[T.BANK] * 57.2958,
    hdg: ((t[T.HEADING] * 57.2958) % 360 + 360) % 360,
    alpha: t[T.ALPHA] * 57.2958, rpm: t[T.RPM], onGround: t[T.ON_GROUND],
    rollRate: t[T.ROLL_RATE] * 57.2958, pitchRate: t[T.PITCH_RATE] * 57.2958,
    gs: t[T.GROUND_SPEED] * 1.94384, slipBeta: t[T.BETA] * 57.2958,
  };
}, T);

let fails = 0;
const check = (label, cond, detail = '') => {
  if (!cond) fails++;
  console.log(`[${cond ? '  OK  ' : ' FAIL '}] ${label}${detail ? ' — ' + detail : ''}`);
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const clamp = (v, a, z) => v < a ? a : v > z ? z : v;

// Trajectory tracking
const tr = { maxBank: 0, maxAlpha: 0, maxAgl: 0, stalled: false, minIasAirborne: 1e9, touchdownVs: null, bounced: 0, cumTurn: 0, lastHdg: null };
let wasAirborne = false;

async function track() {
  const s = await get();
  if (tr.lastHdg !== null) {
    tr.cumTurn += Math.abs(((s.hdg - tr.lastHdg + 540) % 360) - 180);
  }
  tr.lastHdg = s.hdg;
  if (!s.onGround) {
    wasAirborne = true;
    tr.maxBank = Math.max(tr.maxBank, Math.abs(s.bank));
    tr.maxAlpha = Math.max(tr.maxAlpha, s.alpha);
    tr.maxAgl = Math.max(tr.maxAgl, s.aglFt);
    tr.minIasAirborne = Math.min(tr.minIasAirborne, s.ias);
    if (s.alpha > 18) tr.stalled = true;
  } else if (wasAirborne && tr.touchdownVs === null) {
    tr.touchdownVs = s.vsFpm;
  }
  return s;
}

console.log('=== END-TO-END FLIGHT: KHAF ===\n');
let s = await get();
check('Starts on the ground, engine off', s.onGround === 1 && s.rpm < 10, `${s.aglFt.toFixed(1)} ft AGL`);

// ── Engine start ──
console.log('\n--- engine start ---');
await set({ master: 1, fuelSelector: 3, mixture: 1, magnetos: 3, throttle: 0.2, starter: 1 });
await sleep(5000);
await set({ starter: 0 });
await sleep(1500);
s = await get();
check('Engine running at idle', s.rpm > 500 && s.rpm < 1500, `${s.rpm.toFixed(0)} RPM`);

// ── Taxi: brake off, partial power, should roll ──
console.log('\n--- taxi ---');
await set({ parkingBrake: 0, throttle: 0.4 });
await sleep(9000);
s = await get();
check('Aircraft taxis under partial power', s.gs > 3, `${s.gs.toFixed(1)} kt groundspeed`);
await set({ brake: 1, throttle: 0.15 });
await sleep(3500);
s = await get();
check('Brakes stop the aircraft', s.gs < 3, `${s.gs.toFixed(1)} kt`);
await set({ brake: 0 });

// ── Takeoff + climb, closed loop ──
console.log('\n--- takeoff and climb ---');
await set({ throttle: 1.0 });
let liftIas = 0, liftT = 0;
const HDG = 135;
/**
 * Cascaded autopilot, as a real one is built:
 *   heading error → TARGET BANK (limited to 20°) → aileron from bank error
 * Commanding aileron straight from heading error means a 90° turn asks for
 * full deflection and the aircraft rolls past 50°. Limiting the intermediate
 * bank target is what keeps the turn coordinated and survivable.
 */
const fly = async (targetPitch, targetHdg, ms) => {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const st = await track();
    const pitchErr = (typeof targetPitch === 'function' ? targetPitch(st) : targetPitch) - st.pitch;
    const hdgErr = ((targetHdg - st.hdg + 540) % 360) - 180;

    // On the ground, keep straight with the rudder only — banking a tricycle
    // aeroplane on its wheels just scrapes a wingtip.
    const onGround = st.onGround === 1;
    // Proportional-DERIVATIVE on bank. The earlier integral term wound up and
    // flew the aeroplane through a full 360 before settling; damping on the
    // measured roll rate is what a pilot actually does — lead the roll out.
    const targetBank = onGround ? 0 : clamp(0.7 * hdgErr, -20, 20);
    const bankErr = targetBank - st.bank;

    await set({
      elevator: clamp(0.055 * pitchErr, -0.7, 0.7),
      aileron: onGround ? clamp(-0.04 * st.bank, -0.3, 0.3)
        : clamp(0.026 * bankErr - 0.05 * st.rollRate, -0.45, 0.45),
      rudder: onGround ? clamp(0.015 * hdgErr, -0.5, 0.5) : clamp(-0.6 * st.slipBeta, -0.3, 0.3),
    });
    if (!liftIas && st.onGround === 0 && st.aglFt > 15) { liftIas = st.ias; liftT = st.t; }
    await sleep(60);
  }
};
await fly((st) => (st.ias < 55 ? 0 : st.aglFt < 60 ? 8 : 10), HDG, 70000);
s = await get();
check('Rotated and left the ground', liftIas > 0, liftIas ? `${liftIas.toFixed(0)} kt IAS` : 'never');
check('Rotation speed realistic (45–75 kt)', liftIas > 45 && liftIas < 75, `${liftIas.toFixed(1)} kt`);
const climbRate = (s.aglFt - 4) / ((s.t - liftT) / 60);
check('Gained real altitude under its own lift', s.aglFt > 400, `${s.aglFt.toFixed(0)} ft AGL`);
check('Climb rate is plausible for a C172 (300-1500 fpm)', climbRate > 300 && climbRate < 1500,
      `${climbRate.toFixed(0)} fpm average since lift-off`);
check('Never stalled in the climb', !tr.stalled, `max alpha ${tr.maxAlpha.toFixed(1)}°`);

// ── Level off and turn ──
console.log('\n--- level turn ---');
const hdgBefore = (await get()).hdg;
await fly(2, (hdgBefore + 90) % 360, 42000);
s = await get();
const targetHdg = (hdgBefore + 90) % 360;
const finalErr = Math.abs(((s.hdg - targetHdg + 540) % 360) - 180);
check('Rolled into a turn and changed heading substantially', tr.cumTurn > 45,
      `${tr.cumTurn.toFixed(0)}° of heading change accumulated`);
check('Arrived on the commanded heading', finalErr < 30,
      `target ${targetHdg.toFixed(0)}°, actual ${s.hdg.toFixed(0)}°, error ${finalErr.toFixed(0)}°`);
check('Stayed upright through the turn', tr.maxBank < 35, `max bank ${tr.maxBank.toFixed(1)}°`);

// ── Descend and land ──
console.log('\n--- descent and landing ---');
await set({ throttle: 0.25, flap: 2 / 3 });
await fly(-4, s.hdg, 30000);
let st = await get();
check('Lost altitude under reduced power', st.aglFt < tr.maxAgl - 100,
      `${st.aglFt.toFixed(0)} ft AGL, down ${(tr.maxAgl - st.aglFt).toFixed(0)} ft from peak ${tr.maxAgl.toFixed(0)}`);
check('Established a descent', st.vsFpm < -100, `${st.vsFpm.toFixed(0)} fpm`);

// Flare and touch down on whatever ground is beneath.
await set({ throttle: 0.0, flap: 1 });
const t0 = Date.now();
// Descending ~700 fpm from circuit height takes a while; give the approach
// enough real time to actually reach the ground rather than timing out mid-air.
while (Date.now() - t0 < 170000) {
  st = await track();
  if (st.onGround === 1 && st.gs < 5) break;
  const target = st.aglFt < 30 ? 4 : -3;
  await set({
    elevator: clamp(0.055 * (target - st.pitch), -0.7, 0.7),
    aileron: clamp(-0.04 * st.bank, -0.4, 0.4),
    brake: st.onGround === 1 ? 1 : 0,
  });
  await sleep(60);
}
st = await get();
check('Touched down', st.onGround === 1, `${st.aglFt.toFixed(1)} ft AGL`);
check('Touchdown was survivable (sink < 500 fpm)', tr.touchdownVs !== null && Math.abs(tr.touchdownVs) < 500,
      tr.touchdownVs !== null ? `${tr.touchdownVs.toFixed(0)} fpm` : 'no touchdown recorded');
check('Braked to a stop', st.gs < 8, `${st.gs.toFixed(1)} kt`);
check('No stall at any point in the flight', !tr.stalled, `max alpha ${tr.maxAlpha.toFixed(1)}°`);
check('No console/page errors', errs.length === 0, errs.slice(0, 3).join(' | '));

console.log(`\npeak altitude ${tr.maxAgl.toFixed(0)} ft AGL · max bank ${tr.maxBank.toFixed(1)}° · sim time ${st.t.toFixed(0)} s`);
console.log(`\n=== ${fails === 0 ? 'ALL CHECKS PASSED' : fails + ' CHECK(S) FAILED'} ===`);
await p.screenshot({ path: 'docs/implementation/shot-landed.png' });
await b.close();
process.exit(fails === 0 ? 0 : 1);
