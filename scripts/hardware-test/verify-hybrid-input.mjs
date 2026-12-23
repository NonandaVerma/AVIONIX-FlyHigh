/**
 * HYBRID INPUT — can keyboard, mouse and external hardware all fly at once?
 *
 * The question this answers is not "does the hardware work" (proved by
 * verify-hardware-control-path.mjs) but "does connecting the hardware take
 * anything AWAY". A control panel that silently disables the keyboard would
 * be a regression dressed as a feature.
 *
 * Every check reads JSBSim's own telemetry and `axisOwnership`, so the result
 * is what the flight model actually did, not what an input layer intended.
 *
 *   node scripts/hardware-test/verify-hybrid-input.mjs
 */
import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';

let pass = 0; let fail = 0;
const note = [];
const check = (label, ok, detail = '') => {
  if (ok) pass++; else fail++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ` — ${detail}` : ''}`);
};

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

/** One hardware sample through the real mapper. */
async function hw(sample, settleMs = 300) {
  await page.evaluate((s) => {
    window.__hardwareLink.mapper.apply({ roll: 0, pitch: 0, throttle: 0, brake: 0, ...s });
  }, sample);
  await page.waitForTimeout(settleMs);
}

/** Hold a hardware sample at a fixed rate, the way a real panel publishes. */
async function hwStream(sample, ms, hz = 28) {
  await page.evaluate(async ({ s, ms, hz }) => {
    const step = 1000 / hz;
    const end = performance.now() + ms;
    while (performance.now() < end) {
      window.__hardwareLink.mapper.apply({ roll: 0, pitch: 0, throttle: 0, brake: 0, ...s });
      await new Promise((r) => setTimeout(r, step));
    }
  }, { s: sample, ms, hz });
}

const read = () => page.evaluate(() => {
  const T = window.__T; const t = window.__sim.current;
  return {
    aileron: t[T.AILERON_POS], elevator: t[T.ELEVATOR_POS], rudder: t[T.RUDDER_POS],
    rpm: t[T.RPM], cmd: { ...window.__sim.controls }, owners: window.__axisOwners(),
  };
});

try {
  console.log('=== HYBRID INPUT VERIFICATION ===');
  console.log('Does connecting external hardware take anything away?\n');

  await page.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.querySelector('.pill')?.textContent?.trim() === 'ready',
    null, { timeout: 90000 },
  );
  await page.waitForTimeout(1500);
  await hw({});                       // arm the axes
  check('hardware link armed', await page.evaluate(() => window.__hardwareLink.mapper.state.armed));

  // ── 1. The user's exact example ──────────────────────────────────────────
  console.log('\n--- throttle from hardware + starter from the keyboard ---');
  await page.evaluate(() => window.__sim.setControls({
    master: 1, fuelSelector: 3, magnetos: 3, mixture: 1, parkingBrake: 0,
  }));
  await hw({ throttle: 0 }, 200);            // baseline
  await hw({ throttle: 0.35 }, 300);         // hardware sets throttle
  const tSet = await read();
  check('hardware sets the throttle', Math.abs(tSet.cmd.throttle - 0.35) < 0.02,
    `throttle ${tSet.cmd.throttle?.toFixed(2)}`);

  await page.keyboard.down('KeyI');          // keyboard cranks at the same time
  await page.waitForTimeout(4000);
  const cranking = await read();
  await page.keyboard.up('KeyI');
  check('the keyboard I key cranks while hardware holds the throttle',
    cranking.cmd.starter === 1 || cranking.rpm > 300,
    `starter ${cranking.cmd.starter}, ${cranking.rpm.toFixed(0)} RPM`);
  await page.waitForTimeout(1500);
  const afterStart = await read();
  check('and the hardware throttle setting survived the keyboard action',
    Math.abs(afterStart.cmd.throttle - 0.35) < 0.02,
    `throttle still ${afterStart.cmd.throttle?.toFixed(2)}`);

  // ── 2. Keyboard axes with hardware connected but centred ─────────────────
  console.log('\n--- keyboard axes while the hardware sits centred ---');
  await hw({ roll: 0, pitch: 0, rudder: 0 }, 300);
  await page.keyboard.down('KeyA');
  await page.waitForTimeout(700);
  const kA = await read();
  await page.keyboard.up('KeyA');
  check('A/D still rolls the aircraft', Math.abs(kA.aileron) > 0.1 && kA.owners.aileron === 'keyboard',
    `aileron ${kA.aileron.toFixed(3)}, owner ${kA.owners.aileron}`);

  await page.keyboard.down('KeyE');
  await page.waitForTimeout(700);
  const kE = await read();
  await page.keyboard.up('KeyE');
  check('Q/E still works the rudder', Math.abs(kE.rudder) > 0.05 && kE.owners.rudder === 'keyboard',
    `rudder ${kE.rudder.toFixed(3)}, owner ${kE.owners.rudder}`);

  // ── 3. Keyboard throttle while the hardware knob is idle ─────────────────
  console.log('\n--- keyboard throttle while the hardware knob is untouched ---');
  const before = (await read()).cmd.throttle;
  await page.keyboard.down('ArrowUp');
  await page.waitForTimeout(900);
  await page.keyboard.up('ArrowUp');
  // Keep the idle hardware publishing throughout, as a real panel would.
  await hwStream({ throttle: 0.35 }, 900);
  const kbdThrottle = (await read()).cmd.throttle;
  check('the keyboard can raise the throttle and an idle knob does not undo it',
    kbdThrottle > before + 0.05,
    `${before?.toFixed(2)} -> ${kbdThrottle?.toFixed(2)} with the knob publishing 0.35 at 28 Hz`);

  // ── 4. THE REAL LIMITATION: a pot left off-centre ────────────────────────
  console.log('\n--- an off-centre pot vs the keyboard (the honest limit) ---');
  await hwStream({ roll: 0.6 }, 400);        // pot parked off-centre, publishing
  const parked = await read();
  check('an off-centre pot holds the aileron axis', parked.owners.aileron === 'velxio-mqtt',
    `aileron ${parked.aileron.toFixed(2)}, owner ${parked.owners.aileron}`);

  /*
    Who wins a CONTESTED axis?

    `claimAxis` is last-claim-wins, and the two inputs run at different rates:
    the keyboard's InputManager on requestAnimationFrame (~60 Hz) against the
    hardware's publish rate (~28 Hz). So the prediction was that neither
    cleanly owns it. Rather than assert a guess, this samples the axis
    throughout the contest and reports what actually happens.
  */
  await page.keyboard.down('KeyA');
  const contestSamples = await page.evaluate(async ({ hz }) => {
    const T = window.__T;
    const out = [];
    const step = 1000 / hz;
    const end = performance.now() + 1200;
    while (performance.now() < end) {
      window.__hardwareLink.mapper.apply({ roll: 0.6, pitch: 0, throttle: 0.35, brake: 0 });
      out.push({
        a: window.__sim.current[T.AILERON_POS],
        o: window.__axisOwners().aileron,
      });
      await new Promise((r) => setTimeout(r, step));
    }
    return out;
  }, { hz: 28 });
  await page.keyboard.up('KeyA');

  const neg = contestSamples.filter((x) => x.a < -0.1).length;
  const pos = contestSamples.filter((x) => x.a > 0.1).length;
  const kbOwned = contestSamples.filter((x) => x.o === 'keyboard').length;
  console.log(`    ${contestSamples.length} samples while A was held against a pot at +0.6:`);
  console.log(`      keyboard direction (negative): ${neg}   pot direction (positive): ${pos}`);
  console.log(`      axis owned by keyboard: ${kbOwned}/${contestSamples.length}`);

  const keyboardDominates = neg > pos * 3;
  check('a held key WINS a contested axis against a parked pot',
    keyboardDominates,
    `${neg} samples deflected the keyboard's way vs ${pos} the pot's way `
    + '(keyboard polls at ~60 Hz, hardware publishes at ~28 Hz, and the later claim wins)');
  note.push('A parked pot does NOT lock you out of its axis: the keyboard polls faster and '
    + 'wins the contest. But the pot still fights — expect the surface to flicker while both '
    + 'are commanding, and re-centre the pot for clean keyboard control.');

  // ── 5. Recovery ──────────────────────────────────────────────────────────
  await hwStream({ roll: 0 }, 400);          // re-centre the pot
  await page.keyboard.down('KeyA');
  await page.waitForTimeout(700);
  const recovered = await read();
  await page.keyboard.up('KeyA');
  check('re-centring the pot hands the axis straight back to the keyboard',
    recovered.owners.aileron === 'keyboard' && Math.abs(recovered.aileron) > 0.1,
    `aileron ${recovered.aileron.toFixed(3)}, owner ${recovered.owners.aileron}`);

  // ── 6. Mouse / HUD sliders ───────────────────────────────────────────────
  console.log('\n--- mouse HUD controls while hardware is connected ---');
  const flapBtn = page.locator('.panel.controls button', { hasText: '20°' }).first();
  if (await flapBtn.count()) {
    await flapBtn.click();
    await page.waitForTimeout(600);
    const m = await read();
    check('clicking a HUD control still works with hardware connected',
      Math.abs(m.cmd.flap - 2 / 3) < 0.05, `flap commanded ${m.cmd.flap?.toFixed(2)}`);
  } else {
    check('HUD flap control present', false, 'control not found — panel may be collapsed');
  }

  check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | ') || 'none');
} catch (err) {
  fail++;
  console.error('\nFATAL:', err.message);
} finally {
  await browser.close();
  await server.stop();
}

if (note.length) {
  console.log('\n--- documented limitation ---');
  for (const n of note) console.log(`  * ${n}`);
}
console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
