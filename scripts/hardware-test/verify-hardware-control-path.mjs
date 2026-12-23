/**
 * HARDWARE CONTROL PATH — does moving a control actually fly the aeroplane?
 *
 * Everything up to now proved the LINK: the ESP32 publishes, Mosquitto routes,
 * the browser receives, the panel displays. None of that proves a pot moves a
 * control surface.
 *
 * ── WHAT THIS ASSERTS ON, AND WHY ──
 * Every check reads JSBSim's OWN reported surface position out of telemetry
 * (`fcs/elevator-pos-norm`, `fcs/flap-pos-norm`, …) rather than the value the
 * hardware panel is displaying. The panel showing "Roll 0.78" only proves a
 * number arrived over the network. `AILERON_POS` moving proves the flight
 * model acted on it.
 *
 * ── WHAT IS MOCKED, AND WHY THAT IS HONEST ──
 * Samples are injected through the REAL mapper
 * (`hardwareLink.mapper.apply(...)`), so deadzones, arming, thresholds, axis
 * ownership and the whole write path into JSBSim are exercised exactly as in
 * flight. Only the MQTT transport is bypassed — and that half is already
 * verified live against the real broker and a real ESP32. This way the suite
 * runs on any machine, with or without Mosquitto.
 *
 *   node scripts/hardware-test/verify-hardware-control-path.mjs
 */
import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';

let pass = 0; let fail = 0;
const check = (label, ok, detail = '') => {
  if (ok) pass++; else fail++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ` — ${detail}` : ''}`);
};

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`CONSOLE: ${m.text().slice(0, 160)}`); });

/** Feed one hardware sample through the real mapper and let JSBSim settle. */
async function send(sample, settleMs = 450) {
  await page.evaluate((s) => {
    window.__hardwareLink.mapper.apply({
      roll: 0, pitch: 0, throttle: 0, brake: 0, ...s,
    });
  }, sample);
  await page.waitForTimeout(settleMs);
}

const read = () => page.evaluate(() => {
  const T = window.__T; const t = window.__sim.current;
  return {
    aileron: t[T.AILERON_POS], elevator: t[T.ELEVATOR_POS], rudder: t[T.RUDDER_POS],
    flap: t[T.FLAP_POS], throttlePos: t[T.THROTTLE_POS], rpm: t[T.RPM],
    cmd: { ...window.__sim.controls },
    flapCmd: window.__sim.controls.flap,
    owners: window.__axisOwners(),
  };
});

try {
  console.log('=== HARDWARE CONTROL PATH VERIFICATION ===');
  console.log('Asserting on JSBSim telemetry, not on the hardware panel.\n');

  await page.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.querySelector('.pill')?.textContent?.trim() === 'ready',
    null, { timeout: 90000 },
  );
  await page.waitForTimeout(1500);
  check('simulator ready', true);

  // Arm the mapper the way a real panel does: sticks centred once.
  await send({ roll: 0, pitch: 0, throttle: 0, brake: 0 });
  const armed = await page.evaluate(() => window.__hardwareLink.mapper.state.armed);
  check('axes arm when the sticks are seen centred', armed === true);

  // ── 1. Flight surfaces ───────────────────────────────────────────────────
  console.log('\n--- flight surfaces (JSBSim reported positions) ---');

  await send({ roll: 0.8 });
  let s = await read();
  check('ROLL pot deflects the ailerons',
    Math.abs(s.aileron) > 0.3,
    `commanded ${s.cmd.aileron?.toFixed(2)} -> JSBSim aileron-pos ${s.aileron.toFixed(3)}`);
  check('and the hardware holds the aileron axis', s.owners.aileron === 'velxio-mqtt');

  await send({ roll: -0.8 });
  const left = await read();
  check('reversing the pot reverses the deflection',
    Math.sign(left.aileron) !== Math.sign(s.aileron) && Math.abs(left.aileron) > 0.3,
    `${s.aileron.toFixed(3)} -> ${left.aileron.toFixed(3)}`);

  await send({ pitch: 0.7 });
  s = await read();
  check('PITCH pot moves the elevator',
    Math.abs(s.elevator) > 0.3,
    `commanded ${s.cmd.elevator?.toFixed(2)} -> JSBSim elevator-pos ${s.elevator.toFixed(3)}`);

  await send({ rudder: 0.7 });
  s = await read();
  check('RUDDER pot moves the rudder',
    Math.abs(s.rudder) > 0.3,
    `commanded ${s.cmd.rudder?.toFixed(2)} -> JSBSim rudder-pos ${s.rudder.toFixed(3)}`);

  // Centre everything and confirm the surfaces return AND the axes are freed.
  await send({ roll: 0, pitch: 0, rudder: 0 });
  s = await read();
  check('centring the pots returns every surface to neutral',
    Math.abs(s.aileron) < 0.1 && Math.abs(s.elevator) < 0.1 && Math.abs(s.rudder) < 0.1,
    `a ${s.aileron.toFixed(3)} e ${s.elevator.toFixed(3)} r ${s.rudder.toFixed(3)}`);
  check('and hands all three axes back to the keyboard',
    !s.owners.aileron && !s.owners.elevator && !s.owners.rudder,
    JSON.stringify(s.owners));

  // ── 2. Flaps ─────────────────────────────────────────────────────────────
  console.log('\n--- flaps (momentary button, one detent per press) ---');

  /*
    Two separate questions, and conflating them produced a false failure.

      1. Did the BUTTON cycle the detent?  -> assert on the COMMANDED flap.
      2. Do the flaps physically move?     -> assert on the ACTUATED position.

    The C172S flap motor has deliberate travel lag, so reading the actuated
    position immediately after a press catches it mid-travel: a measurement of
    0.53 on the way down from 1.0 to 0 looks like a wrap that did not happen.
  */
  await send({ flapsButton: 0 }, 200);           // arm
  const cmdSteps = [];
  for (let i = 0; i < 4; i++) {
    await send({ flapsButton: 1 }, 250);
    await send({ flapsButton: 0 }, 250);
    cmdSteps.push(Number((await read()).flapCmd.toFixed(2)));
  }
  console.log(`    commanded detent after each press: ${cmdSteps.join(' -> ')}`);
  check('each press advances the flaps exactly one detent',
    cmdSteps[0] > 0.3 && cmdSteps[0] < 0.4 && cmdSteps[1] > 0.6 && cmdSteps[1] < 0.7 && cmdSteps[2] === 1,
    `0 -> ${cmdSteps.join(' -> ')} (detents are 0, 1/3, 2/3, 1)`);
  check('and the fourth press wraps back to retracted',
    cmdSteps[3] === 0, `${cmdSteps[2]} -> ${cmdSteps[3]}`);

  // Separately: the motor really does drive the surface to the commanded detent.
  await send({ flapsButton: 1 }, 250);
  await send({ flapsButton: 0 }, 4000);          // long enough for the motor
  const travelled = await read();
  check('the flap surface actually travels to the commanded detent',
    Math.abs(travelled.flap - travelled.flapCmd) < 0.05,
    `commanded ${travelled.flapCmd.toFixed(2)}, JSBSim flap-pos ${travelled.flap.toFixed(2)}`);

  /*
    HOLDING the button must cycle exactly ONCE.

    Note the first sample below is a legitimate rising edge, because the
    previous step left the button released — so one cycle is correct and
    expected. What must NOT happen is the remaining eleven also cycling, which
    at a real 28 Hz publish rate would run the flaps through every detent in
    under half a second.
  */
  await send({ flapsButton: 0 }, 200);
  const beforeHold = (await read()).flapCmd;
  await send({ flapsButton: 1 }, 120);              // the one legitimate edge
  const afterFirst = (await read()).flapCmd;
  for (let i = 0; i < 11; i++) await send({ flapsButton: 1 }, 60);
  const afterHold = (await read()).flapCmd;
  check('holding the button cycles exactly once, not on every sample',
    afterFirst !== beforeHold && afterHold === afterFirst,
    `${beforeHold.toFixed(2)} -> ${afterFirst.toFixed(2)} on the edge, then held at `
    + `${afterHold.toFixed(2)} across 11 more samples`);
  await send({ flapsButton: 0 }, 200);

  // ── 3. Brake ─────────────────────────────────────────────────────────────
  console.log('\n--- brake ---');
  await send({ brake: 1 });
  check('BRAKE button commands the wheel brakes', (await read()).cmd.brake === 1);
  await send({ brake: 0 });
  check('and releasing it lets them off', (await read()).cmd.brake === 0);

  // ── 4. Engine controls ───────────────────────────────────────────────────
  console.log('\n--- engine (throttle + mixture) ---');
  await page.evaluate(() => window.__sim.setControls({
    master: 1, fuelSelector: 3, magnetos: 3, mixture: 1, throttle: 0.2, starter: 1,
  }));
  await page.waitForTimeout(5000);
  await page.evaluate(() => window.__sim.setControls({ starter: 0, parkingBrake: 0 }));
  await page.waitForTimeout(1500);
  const running = (await read()).rpm;
  check('engine started for the throttle test', running > 500, `${running.toFixed(0)} RPM`);

  if (running > 500) {
    await send({ throttle: 0 }, 300);          // baseline the knob
    await send({ throttle: 0.9 }, 2500);       // then MOVE it
    s = await read();
    check('THROTTLE pot opens the throttle and the engine responds',
      s.throttlePos > 0.6 && s.rpm > running,
      `throttle-pos ${s.throttlePos.toFixed(2)}, ${running.toFixed(0)} -> ${s.rpm.toFixed(0)} RPM`);

    const highRpm = s.rpm;
    await send({ mixture: 1 }, 300);           // baseline
    await send({ mixture: 0 }, 4000);          // idle cut-off
    s = await read();
    check('MIXTURE pot at idle cut-off stops the engine',
      s.rpm < highRpm * 0.5,
      `${highRpm.toFixed(0)} -> ${s.rpm.toFixed(0)} RPM`);
  }

  // ── 4b. Rotary encoder -> PFD heading bug ────────────────────────────────
  console.log('\n--- rotary encoder -> heading bug ---');
  const bugOf = () => page.evaluate(async () => {
    const { avionics } = await import('/src/instruments/avionicsState.js');
    return avionics.headingBug;
  });

  await send({ encoderPosition: 41 }, 250);     // absolute counter, baseline only
  const bugAfterConnect = await bugOf();
  check('an arbitrary encoder counter on connect does not move the bug',
    bugAfterConnect === null || bugAfterConnect === undefined,
    `heading bug is ${bugAfterConnect}`);

  await send({ encoderPosition: 44 }, 300);     // +3 detents
  const bug3 = await bugOf();
  await send({ encoderPosition: 42 }, 300);     // -2 detents
  const bug1 = await bugOf();
  check('turning the knob moves the heading bug 5 deg per detent',
    Number.isFinite(bug3) && Number.isFinite(bug1)
      && ((bug3 - bug1 + 360) % 360) === 10,
    `+3 detents -> ${bug3} deg, then -2 -> ${bug1} deg`);

  await send({ encoderButton: 0 }, 200);        // arm
  await send({ encoderButton: 1 }, 400);
  const synced = await bugOf();
  const hdg = await page.evaluate(() => Math.round(
    ((window.__sim.current[window.__T.HEADING] * 180) / Math.PI + 360) % 360));
  check('clicking the knob snaps the bug to the current heading',
    Math.abs(((synced - hdg + 540) % 360) - 180) < 2,
    `bug ${synced} deg vs aircraft heading ${hdg} deg`);

  // ── 4c. The starter must never be left cranking ──────────────────────────
  console.log('\n--- starter watchdog ---');
  await send({ starterButton: 0 }, 200);
  await send({ starterButton: 1 }, 300);
  check('the starter cranks while the button is held',
    (await read()).cmd.starter === 1);
  await page.evaluate(() => window.__hardwareLink.mapper.stop());
  await page.waitForTimeout(400);
  check('and a dropped link releases it rather than leaving it engaged',
    (await read()).cmd.starter === 0);
  await send({ roll: 0, pitch: 0 }, 300);       // re-arm for the next section

  // ── 5. Keyboard coexistence, live ────────────────────────────────────────
  console.log('\n--- keyboard coexistence ---');
  await send({ roll: 0, pitch: 0 }, 300);      // hardware idle and released
  await page.keyboard.down('KeyA');
  await page.waitForTimeout(700);
  const kbd = await read();
  await page.keyboard.up('KeyA');
  check('the keyboard still flies while the hardware is connected but idle',
    Math.abs(kbd.aileron) > 0.1 && kbd.owners.aileron === 'keyboard',
    `aileron ${kbd.aileron.toFixed(3)}, owner ${kbd.owners.aileron}`);

  check('no page or console errors', errors.length === 0, errors.slice(0, 3).join(' | ') || 'none');
  await page.screenshot({ path: 'test-results/hardware-control-path.png' });
} catch (err) {
  fail++;
  console.error('\nFATAL:', err.message);
} finally {
  await browser.close();
  await server.stop();
}

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
