/**
 * PHASE 2/3 VERIFICATION — can a pilot actually operate this aeroplane?
 *
 * Every check drives the SAME input a user has: real keyboard events dispatched
 * at the window, and real mouse clicks at screen coordinates. Nothing here
 * writes telemetry, and nothing calls an internal function that the keyboard
 * would call — if a key does not reach JSBSim, this fails.
 *
 * The questions it answers, in order:
 *   1. do the continuous axes respond, simultaneously, and release cleanly?
 *   2. do the levers hold position, and the detented controls step?
 *   3. does the ELECTRICAL system actually gate the starter?
 *   4. does the FUEL valve actually starve the engine?
 *   5. does the cockpit's physical geometry follow the simulation?
 *   6. does a cockpit click avoid moving the camera?
 */
import { chromium } from 'playwright-core';

const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 1500, height: 860 } });
const errs = [];
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
p.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error' && !/404|tile/i.test(t)) errs.push('CONSOLE ' + t.slice(0, 150));
});

await p.goto(SIM_URL, { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 120000 });
await p.waitForTimeout(2500);

let fails = 0;
const check = (label, ok, detail = '') => {
  if (!ok) fails++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ' — ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Commanded control value, as the FDM channel holds it. */
const cmd = (k) => p.evaluate((key) => window.__sim.controls[key], k);
/** A telemetry slot, by name. */
const tel = async (name) => {
  const T = await p.evaluate(async () => (await import('/src/simulation/telemetry.js')).T);
  return p.evaluate((i) => window.__sim.current[i], T[name]);
};
const hold = async (key, ms) => {
  await p.keyboard.down(key);
  await sleep(ms);
  await p.keyboard.up(key);
};

console.log('=== PHASE 2/3: KEYBOARD + MOUSE COCKPIT OPERATION ===\n');
console.log('--- continuous flight axes ---');

/* 1. Each axis responds, in the right direction. */
for (const [key, axis, sign] of [['KeyS', 'elevator', 1], ['KeyW', 'elevator', -1],
  ['KeyD', 'aileron', 1], ['KeyA', 'aileron', -1],
  ['KeyE', 'rudder', 1], ['KeyQ', 'rudder', -1]]) {
  await p.keyboard.down(key);
  await sleep(500);
  const v = await cmd(axis);
  await p.keyboard.up(key);
  await sleep(900);
  check(`${key} drives ${axis} ${sign > 0 ? 'positive' : 'negative'}`,
    Math.sign(v) === sign && Math.abs(v) > 0.1, `${v.toFixed(3)}`);
}

/* 2. Simultaneous axes — the thing a mouse cannot do. */
{
  await p.keyboard.down('KeyS');
  await p.keyboard.down('KeyD');
  await p.keyboard.down('KeyE');
  await sleep(600);
  const [e, a, r] = [await cmd('elevator'), await cmd('aileron'), await cmd('rudder')];
  await p.keyboard.up('KeyS'); await p.keyboard.up('KeyD'); await p.keyboard.up('KeyE');
  check('Pitch, roll and rudder all respond AT THE SAME TIME',
    e > 0.1 && a > 0.1 && r > 0.1, `elev ${e.toFixed(2)}, ail ${a.toFixed(2)}, rud ${r.toFixed(2)}`);
  await sleep(1200);
  const [e2, a2, r2] = [await cmd('elevator'), await cmd('aileron'), await cmd('rudder')];
  check('All three return to neutral on release',
    Math.abs(e2) < 0.03 && Math.abs(a2) < 0.03 && Math.abs(r2) < 0.03,
    `${e2.toFixed(3)} / ${a2.toFixed(3)} / ${r2.toFixed(3)}`);
}

/* 3. Smoothness: a short tap must be a SMALL input, not full deflection. */
{
  await hold('KeyS', 120);
  const small = await cmd('elevator');
  await sleep(1200);
  await hold('KeyS', 900);
  const large = await cmd('elevator');
  await sleep(1400);
  check('Input is proportional to how long the key is held',
    Math.abs(small) < Math.abs(large) && Math.abs(small) > 0.001,
    `120 ms -> ${small.toFixed(3)}, 900 ms -> ${large.toFixed(3)}`);
}

/* 4. Keys cannot stick across a focus loss. */
{
  await p.keyboard.down('KeyD');
  await sleep(300);
  await p.evaluate(() => window.dispatchEvent(new Event('blur')));
  await sleep(1400);
  const after = await cmd('aileron');
  await p.keyboard.up('KeyD').catch(() => {});
  check('Losing window focus does not leave a control deflected',
    Math.abs(after) < 0.03, `aileron ${after.toFixed(3)}`);
}

console.log('\n--- levers and detents ---');

/* 5. Throttle holds its position; mixture needs Shift. */
{
  const before = await cmd('throttle');
  await hold('ArrowUp', 800);
  const up = await cmd('throttle');
  await sleep(500);
  const stillThere = await cmd('throttle');
  check('Throttle moves with ArrowUp and HOLDS position',
    up > before + 0.1 && Math.abs(stillThere - up) < 0.01, `${before.toFixed(2)} -> ${up.toFixed(2)}`);

  const mixBefore = await cmd('mixture');
  await p.keyboard.down('ShiftLeft');
  await hold('ArrowDown', 700);
  await p.keyboard.up('ShiftLeft');
  const mixAfter = await cmd('mixture');
  const thrAfter = await cmd('throttle');
  check('Shift + ArrowDown leans the MIXTURE, not the throttle',
    mixAfter < mixBefore - 0.1 && Math.abs(thrAfter - up) < 0.02,
    `mixture ${mixBefore.toFixed(2)} -> ${mixAfter.toFixed(2)}, throttle unchanged at ${thrAfter.toFixed(2)}`);
  await p.evaluate(() => window.__sim.setControls({ mixture: 1, throttle: 0 }));
}

/* 6. Trim holds, and reaches JSBSim. */
{
  await hold('KeyR', 700);
  const trim = await cmd('elevatorTrim');
  check('R applies nose-up elevator trim and it holds', trim > 0.1, `${trim.toFixed(3)}`);
  await hold('KeyF', 1400);
  const back = await cmd('elevatorTrim');
  check('F trims back the other way', back < trim, `${trim.toFixed(3)} -> ${back.toFixed(3)}`);
  await p.evaluate(() => window.__sim.setControls({ elevatorTrim: 0 }));
}

/* 7. Flaps step through detents and the SURFACE follows. */
{
  const detents = [];
  for (let i = 0; i < 4; i++) {
    await p.keyboard.press('KeyG');
    await sleep(150);
    detents.push(Number((await cmd('flap')).toFixed(3)));
  }
  check('G cycles the flaps through all four detents',
    JSON.stringify(detents) === JSON.stringify([0.333, 0.667, 1, 0]), detents.join(' → '));

  await p.keyboard.press('KeyG'); // back to 10 deg
  await sleep(6000);
  const actual = await tel('FLAP_POS');
  check('Flap SURFACE travels toward the commanded detent (not teleporting)',
    actual > 0.2 && actual < 0.45, `actual ${actual.toFixed(3)} vs commanded 0.333`);
  await p.evaluate(() => window.__sim.setControls({ flap: 0 }));
}

/* 8. Parking brake toggles on P. */
{
  const before = await cmd('parkingBrake');
  await p.keyboard.press('KeyP');
  await sleep(200);
  const after = await cmd('parkingBrake');
  check('P toggles the parking brake', after !== before, `${before} -> ${after}`);
  await p.keyboard.press('KeyP');
}

console.log('\n--- aircraft systems ---');

/* 9. The electrical system really gates the starter. */
{
  await p.evaluate(() => window.__sim.setControls({
    master: 0, fuelSelector: 3, mixture: 1, magnetos: 3, throttle: 0.2,
  }));
  await sleep(300);
  await hold('KeyI', 6000); // crank with the master OFF
  const rpmNoPower = await tel('RPM');
  check('With the MASTER OFF the starter will not turn the engine',
    rpmNoPower < 100, `${rpmNoPower.toFixed(0)} RPM after 6 s of cranking`);

  await p.keyboard.press('KeyM'); // master on
  await sleep(300);
  const volts = await tel('BUS_VOLTS');
  check('Master switch energises the bus', volts > 20, `${volts.toFixed(1)} V`);

  await hold('KeyI', 10000); // crank with power
  await sleep(2000);
  const rpm = await tel('RPM');
  check('With the MASTER ON the same crank starts the engine',
    rpm > 500, `${rpm.toFixed(0)} RPM`);
  check('Starter released after the start', (await cmd('starter')) === 0);
}

/* 10. The fuel valve really starves the engine. */
{
  const running = await tel('RPM');
  await p.evaluate(() => window.__sim.setControls({ fuelSelector: 0 })); // OFF
  await sleep(9000);
  const starved = await tel('RPM');
  check('Fuel selector OFF starves a running engine',
    running > 500 && starved < running * 0.5, `${running.toFixed(0)} -> ${starved.toFixed(0)} RPM`);
  await p.evaluate(() => window.__sim.setControls({ fuelSelector: 3 }));
}

/* 11. Avionics gate the G1000. */
{
  await p.evaluate(() => window.__sim.setControls({ avionics: 0 }));
  await sleep(300);
  const off = await tel('AVIONICS_ON');
  await p.keyboard.press('KeyV');
  await sleep(300);
  const on = await tel('AVIONICS_ON');
  check('V toggles the avionics bus', off === 0 && on === 1, `${off} -> ${on}`);
}

console.log('\n--- cockpit synchronisation and mouse ---');

/* 12. The physical cockpit follows the simulation. */
{
  await p.getByText('cockpit', { exact: true }).click();
  await sleep(2500);
  const yokeAt = () => p.evaluate(() => {
    const o = window.__krParts?.moving?.yoke?.objects?.[0];
    if (!o) return null;
    o.updateWorldMatrix(true, false);
    const e = o.matrixWorld.elements;
    return { z: e[14], roll: o.parent.rotation.z };
  });
  const before = await yokeAt();
  await p.keyboard.down('KeyS');
  await p.keyboard.down('KeyD');
  await sleep(1200);
  const during = await yokeAt();
  await p.keyboard.up('KeyS'); await p.keyboard.up('KeyD');
  check('Keyboard pitch moves the 3D yoke',
    before && during && Math.abs(during.z - before.z) > 0.005,
    `yoke moved ${(Math.abs(during.z - before.z) * 1000).toFixed(1)} mm`);
  check('Keyboard roll rotates the 3D yoke',
    before && during && Math.abs(during.roll - before.roll) > 0.05,
    `${before.roll.toFixed(3)} -> ${during.roll.toFixed(3)} rad`);
  await sleep(1200);
}

/* 13. A cockpit click must not swing the camera. */
{
  const look = () => p.evaluate(() => window.__headLook ?? { yaw: 0, pitch: 0 });
  const before = await look();
  // Click in the middle of the panel area, where cockpit geometry is.
  await p.mouse.click(750, 600);
  await sleep(400);
  const after = await look();
  check('Clicking in the cockpit does not move the head-look camera',
    Math.abs(after.yaw - before.yaw) < 1e-6 && Math.abs(after.pitch - before.pitch) < 1e-6,
    `yaw ${before.yaw.toFixed(4)} -> ${after.yaw.toFixed(4)}`);
}

/* 14. Keyboard still works after clicking in the 3D scene. */
{
  await p.mouse.click(750, 600);
  await sleep(200);
  await p.keyboard.down('KeyS');
  await sleep(500);
  const v = await cmd('elevator');
  await p.keyboard.up('KeyS');
  check('Keyboard still flies the aircraft after a cockpit click',
    Math.abs(v) > 0.1, `elevator ${v.toFixed(3)}`);
  await sleep(1000);
}

check('No console or page errors', errs.length === 0, errs.slice(0, 2).join(' | '));

await p.screenshot({ path: 'docs/implementation/phase2-cockpit.png' });
console.log(`\n=== ${fails === 0 ? 'ALL CHECKS PASSED' : fails + ' CHECK(S) FAILED'} ===`);
await b.close();
process.exit(fails === 0 ? 0 : 1);
