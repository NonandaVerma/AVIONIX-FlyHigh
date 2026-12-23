/**
 * GAMEPAD CONTROL PATH — does a USB yoke actually fly the aeroplane, and does
 * it coexist with the keyboard and the MQTT link?
 *
 * The unit tests prove the adapter's logic against synthetic snapshots. This
 * proves the remaining half: that the adapter is actually MOUNTED in the real
 * application, that `navigator.getGamepads()` reaches it, and that what comes
 * out the far end moves JSBSim's control surfaces.
 *
 * No physical device is required. `navigator.getGamepads` is replaced in the
 * page with a controllable stub, which is exactly what the browser would hand
 * the adapter if a yoke were plugged in — the adapter cannot tell the
 * difference, because there is no difference at the API boundary.
 *
 * Every assertion reads JSBSim's own `fcs/*-pos-norm` telemetry and the live
 * `axisOwnership` table, never the adapter's own opinion of what it did.
 *
 *   node scripts/hardware-test/verify-gamepad-control-path.mjs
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
page.on('pageerror', (e) => errors.push(e.message));

/*
  Install the stub BEFORE any application code runs.

  `navigator.getGamepads` is a getter on the prototype, so it is replaced on
  the instance. The adapter calls it fresh on every poll — it never caches a
  Gamepad object, because the real API returns immutable snapshots — so
  mutating `window.__pads` is enough to "move" the device.
*/
await page.addInitScript(() => {
  window.__pads = [];
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => window.__pads,
  });
});

/** Set the synthetic device state and let the adapter poll it. */
async function yoke({ axes = [0, 0, 0, -1], buttons = [] } = {}, settleMs = 300) {
  await page.evaluate(({ axes, buttons }) => {
    window.__pads = [{
      index: 0,
      id: 'Synthetic Yoke (Vendor: 0000 Product: 0000)',
      connected: true,
      mapping: '',
      axes,
      buttons: Array.from({ length: 8 }, (_, i) => ({
        pressed: buttons.includes(i), value: buttons.includes(i) ? 1 : 0,
      })),
    }];
  }, { axes, buttons });
  await page.waitForTimeout(settleMs);
}

/**
 * Hold a key until it actually deflects a surface, or give up.
 *
 * `page.keyboard.down()` delivers the event to whatever has focus, and
 * immediately after a heavy page load that is not always the document — so a
 * fixed `waitForTimeout` after the press reads whatever happens to be there.
 * Observed twice: `aileron 0.000, owner null`, meaning the key never arrived
 * at all, on a run whose neighbours passed.
 *
 * Clicking the page first makes focus deterministic, and polling for the
 * deflection removes the assumption that a key always takes effect within one
 * arbitrary interval. The key is still released by the caller.
 */
async function holdKeyUntilDeflected(key, ready, maxMs = 2500) {
  await page.mouse.click(800, 450);          // deterministic focus
  await page.keyboard.down(key);
  const deadline = Date.now() + maxMs;
  let last = await read();
  while (Date.now() < deadline) {
    last = await read();
    if (ready(last)) break;
    await page.waitForTimeout(100);
  }
  return last;
}

/*
  The predicate must check OWNERSHIP, not just deflection.

  A surface left over from a previous phase already satisfies "deflected", so
  a magnitude-only test returns before the key has had any effect at all —
  which is how this suite once reported `aileron 0.800, owner null` as though
  the keyboard had produced it. Waiting for the keyboard to own the axis is
  what actually proves the key arrived.
*/
const keyboardHas = (axis) => (t) =>
  t.owners[axis] === 'keyboard' && Math.abs(t[axis]) > 0.1;

/** Unplug every device. */
async function unplug(settleMs = 400) {
  await page.evaluate(() => { window.__pads = []; });
  await page.waitForTimeout(settleMs);
}

const read = () => page.evaluate(() => {
  const T = window.__T; const t = window.__sim.current;
  return {
    aileron: t[T.AILERON_POS], elevator: t[T.ELEVATOR_POS], rudder: t[T.RUDDER_POS],
    rpm: t[T.RPM],
    cmd: { ...window.__sim.controls },
    owners: window.__axisOwners(),
    pad: window.__gamepadLink.snapshot(),
  };
});

try {
  console.log('=== GAMEPAD CONTROL PATH ===');
  console.log('A synthetic USB yoke, through the real adapter, into JSBSim.\n');

  await page.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.querySelector('.pill')?.textContent?.trim() === 'ready',
    null, { timeout: 90000 },
  );
  await page.waitForTimeout(1500);

  check('the gamepad adapter is mounted in the real application',
    await page.evaluate(() => typeof window.__gamepadLink?.poll === 'function'));

  // ── 1. Nothing plugged in costs nothing ──────────────────────────────────
  console.log('\n--- with no device plugged in ---');
  const idle = await read();
  check('no device reports ABSENT and commands nothing',
    idle.pad.state === 'ABSENT' && idle.owners.aileron !== 'gamepad',
    `state ${idle.pad.state}`);

  const kbdOnly = await holdKeyUntilDeflected('KeyA', keyboardHas('aileron'));
  await page.keyboard.up('KeyA');
  check('the keyboard is unaffected by the adapter being mounted',
    Math.abs(kbdOnly.aileron) > 0.1 && kbdOnly.owners.aileron === 'keyboard',
    `aileron ${kbdOnly.aileron.toFixed(3)}, owner ${kbdOnly.owners.aileron}`);
  await page.waitForTimeout(600);

  // ── 2. Arming ────────────────────────────────────────────────────────────
  console.log('\n--- plugging in a yoke that is resting against its stop ---');
  await yoke({ axes: [0.9, -0.9, 0, -1] });
  const resting = await read();
  check('a yoke held off-centre at connect commands NOTHING',
    resting.pad.armed === false && Math.abs(resting.aileron) < 0.1,
    `armed ${resting.pad.armed}, aileron ${resting.aileron.toFixed(3)}`);
  check('and says which axis is still out',
    /roll/.test(resting.pad.notices?.[0] ?? '') && /pitch/.test(resting.pad.notices?.[0] ?? ''),
    resting.pad.notices?.[0]?.slice(0, 72) ?? 'no notice');

  await yoke({ axes: [0, 0, 0, -1] });
  check('centring it arms the axes', (await read()).pad.armed === true);

  // ── 3. It flies ──────────────────────────────────────────────────────────
  console.log('\n--- flying it ---');
  await yoke({ axes: [0.8, 0, 0, -1] }, 600);
  const roll = await read();
  check('roll right deflects the ailerons',
    roll.aileron > 0.5 && roll.owners.aileron === 'gamepad',
    `aileron ${roll.aileron.toFixed(3)}, owner ${roll.owners.aileron}`);

  await yoke({ axes: [0, -0.7, 0, -1] }, 600);
  const pitch = await read();
  check('pull back deflects the elevator',
    Math.abs(pitch.elevator) > 0.4,
    `elevator ${pitch.elevator.toFixed(3)}`);

  await yoke({ axes: [0, 0, 0.7, -1] }, 600);
  const rud = await read();
  check('the twist axis deflects the rudder',
    Math.abs(rud.rudder) > 0.3 && rud.owners.rudder === 'gamepad',
    `rudder ${rud.rudder.toFixed(3)}, owner ${rud.owners.rudder}`);

  await yoke({ axes: [0, 0, 0, -1] }, 500);

  // ── 4. Throttle ──────────────────────────────────────────────────────────
  console.log('\n--- the throttle lever ---');
  await page.evaluate(() => window.__sim.setControls({
    master: 1, fuelSelector: 3, magnetos: 3, mixture: 1, parkingBrake: 1, throttle: 0.2,
  }));
  await page.waitForTimeout(400);
  /*
    Unplug first, so this is genuinely a FRESH connection with a lever that has
    not moved since — rather than a continuation in which the lever really did
    travel from fully forward to fully back, which SHOULD command.
  */
  await unplug();
  await page.evaluate(() => window.__sim.setControls({ throttle: 0.2 }));
  await page.waitForTimeout(300);
  const beforeLever = (await read()).cmd.throttle;
  await yoke({ axes: [0, 0, 0, 1] }, 600);         // plugged in, lever parked CLOSED
  const afterConnect = (await read()).cmd.throttle;
  check('a parked throttle lever does not pull the engine to idle',
    Math.abs(afterConnect - beforeLever) < 0.05,
    `throttle ${beforeLever?.toFixed(2)} -> ${afterConnect?.toFixed(2)}`);

  await yoke({ axes: [0, 0, 0, -1] }, 700);        // lever pushed fully forward
  const opened = await read();
  check('pushing the lever opens the throttle',
    opened.cmd.throttle > 0.9,
    `throttle ${opened.cmd.throttle?.toFixed(2)}`);

  // ── 5. Coexistence with the keyboard ─────────────────────────────────────
  console.log('\n--- coexistence with the keyboard ---');
  await yoke({ axes: [0, 0, 0, -1] }, 400);        // yoke centred
  const kWithPad = await holdKeyUntilDeflected('KeyD', keyboardHas('aileron'));
  await page.keyboard.up('KeyD');
  check('A/D still rolls while a centred yoke is connected',
    Math.abs(kWithPad.aileron) > 0.1 && kWithPad.owners.aileron === 'keyboard',
    `aileron ${kWithPad.aileron.toFixed(3)}, owner ${kWithPad.owners.aileron}`);
  await page.waitForTimeout(500);

  // ── 6. Coexistence with the MQTT link ────────────────────────────────────
  console.log('\n--- coexistence with the MQTT hardware link ---');
  await page.evaluate(() => {
    window.__hardwareLink.mapper.apply({ roll: 0, pitch: 0, throttle: 0, brake: 0 });
    window.__hardwareLink.mapper.apply({ roll: 0, pitch: 0, throttle: 0, brake: 0, rudder: 0.7 });
  });
  await page.waitForTimeout(500);
  const bothOwners = (await read()).owners;
  check('MQTT can hold the rudder while the gamepad holds nothing',
    bothOwners.rudder === 'velxio-mqtt',
    `rudder owner ${bothOwners.rudder}`);

  await yoke({ axes: [0.8, 0, 0, -1] }, 600);
  const split = await read();
  check('the two devices can fly DIFFERENT axes at the same time',
    split.owners.aileron === 'gamepad' && split.owners.rudder === 'velxio-mqtt',
    `aileron ${split.owners.aileron}, rudder ${split.owners.rudder}`);

  // ── 7. Unplugging ────────────────────────────────────────────────────────
  console.log('\n--- unplugging mid-flight ---');
  await unplug();
  const gone = await read();
  check('unplugging releases every axis the yoke was holding',
    gone.pad.state === 'ABSENT' && gone.owners.aileron !== 'gamepad',
    `state ${gone.pad.state}, aileron owner ${gone.owners.aileron}`);
  check('and does NOT steal the axis the MQTT link was holding',
    gone.owners.rudder === 'velxio-mqtt',
    `rudder owner ${gone.owners.rudder} (a shared owner id would have freed this)`);

  const afterUnplug = await holdKeyUntilDeflected('KeyA', keyboardHas('aileron'));
  await page.keyboard.up('KeyA');
  check('the keyboard works again immediately after unplugging',
    Math.abs(afterUnplug.aileron) > 0.1 && afterUnplug.owners.aileron === 'keyboard',
    `aileron ${afterUnplug.aileron.toFixed(3)}, owner ${afterUnplug.owners.aileron}`);

  check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | ') || 'none');
} catch (err) {
  fail++;
  console.error('\nFATAL:', err.message);
} finally {
  await browser.close();
  await server.stop();
}

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
