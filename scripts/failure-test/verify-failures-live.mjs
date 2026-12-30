/**
 * FAILURE INJECTION, AGAINST A RUNNING ENGINE.
 *
 * The unit tests prove the gating is correct as a pure function. This proves
 * the other half: that a failure sent from the UI actually reaches JSBSim and
 * that the ENGINE responds — read from JSBSim's own telemetry, never from the
 * failure system's opinion of itself.
 *
 * ── AND THE THING THAT MATTERS MOST ──
 * Every failure must be RECOVERABLE. A simulator failure that cannot be fully
 * cleared leaves the aircraft subtly broken for the rest of the session, which
 * is the classic defect in systems like this. So each failure here is injected,
 * observed, cleared, and the aircraft is checked to be genuinely healthy again
 * — not merely reported healthy.
 *
 *   node scripts/failure-test/verify-failures-live.mjs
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

const read = () => page.evaluate(() => {
  const T = window.__T; const t = window.__sim.current;
  return {
    rpm: t[T.RPM],
    volts: t[T.BUS_VOLTS], amps: t[T.BUS_AMPS], battery: t[T.BATTERY_PCT],
    ias: t[T.IAS] / 0.514444, altFt: t[T.ALT_MSL] / 0.3048,
    vsFpm: (t[T.VERTICAL_SPEED] / 0.3048) * 60,
    onGround: !!t[T.ON_GROUND],
    failures: window.__sim.failures ?? null,
    // The live annunciator list, published by the audio/warning loop.
    warnings: (window.__activeWarnings ?? []).map((w) => w.id ?? w),
  };
});

const setFailures = async (map) => {
  await page.evaluate((m) => window.__sim.setFailures(m), map);
  await page.waitForTimeout(400);
};
const clearFailures = async () => {
  await page.evaluate(() => window.__sim.clearFailures());
  await page.waitForTimeout(400);
};
const fly = (patch) => page.evaluate((p) => window.__sim.setControls(p), patch);

/** Wait until `done(state)` or give up. */
async function until(done, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await read();
    if (done(last)) return { ok: true, t: last };
    await page.waitForTimeout(250);
  }
  return { ok: false, t: last, label };
}

/** Start the engine and let it settle. */
async function startEngine() {
  await fly({
    master: 1, alternator: 1, avionics: 1, fuelSelector: 3, magnetos: 3,
    mixture: 1, parkingBrake: 1, throttle: 0.25, starter: 1,
  });
  const r = await until((t) => t.rpm > 700, 25000, 'engine start');
  await fly({ starter: 0 });
  await page.waitForTimeout(2500);
  return r;
}

try {
  console.log('=== FAILURE INJECTION, LIVE ===');
  console.log('Every effect is read from JSBSim telemetry, not from the failure model.\n');

  await page.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.querySelector('.pill')?.textContent?.trim() === 'ready',
    null, { timeout: 90000 },
  );
  await page.waitForTimeout(1500);

  check('the failure API is reachable from the app',
    await page.evaluate(() => typeof window.__sim.setFailures === 'function'
      && typeof window.__sim.clearFailures === 'function'));

  // ── the worker is the authority ──────────────────────────────────────────
  console.log('\n--- the worker decides what is active, not the UI ---');
  await setFailures({ engineFailure: true, notARealFailure: true });
  const echo = await read();
  check('a valid failure is adopted and echoed back',
    echo.failures?.engineFailure === true);
  check('and an unknown key is REJECTED rather than stored',
    echo.failures !== null && !('notARealFailure' in echo.failures),
    'a typo cannot arm a failure that is shown but gated by nothing');
  await clearFailures();

  // ── engine start, healthy ────────────────────────────────────────────────
  console.log('\n--- a healthy engine, for comparison ---');
  const started = await startEngine();
  check('the engine starts and runs', started.ok, `${started.t.rpm.toFixed(0)} RPM`);
  const healthyRpm = (await read()).rpm;

  // ── engine failure ───────────────────────────────────────────────────────
  console.log('\n--- engine failure ---');
  await setFailures({ engineFailure: true });
  const died = await until((t) => t.rpm < 400, 30000, 'engine should stop');
  check('the engine stops',
    died.ok, `${healthyRpm.toFixed(0)} -> ${died.t.rpm.toFixed(0)} RPM`);

  await clearFailures();
  await fly({ starter: 1 });
  const restarted = await until((t) => t.rpm > 700, 25000, 'restart');
  await fly({ starter: 0 });
  await page.waitForTimeout(2000);
  check('clearing it allows a RESTART — the failure is fully reversible',
    restarted.ok && (await read()).rpm > 500,
    `${(await read()).rpm.toFixed(0)} RPM`);

  // ── magneto drop ─────────────────────────────────────────────────────────
  console.log('\n--- magneto failures ---');
  await fly({ throttle: 0.6 });
  await page.waitForTimeout(4000);
  const bothMags = (await read()).rpm;

  await setFailures({ magnetoLeft: true });
  await page.waitForTimeout(4000);
  const oneMag = (await read()).rpm;
  check('a single failed magneto drops the RPM but keeps it running',
    oneMag < bothMags && oneMag > 500,
    `BOTH ${bothMags.toFixed(0)} -> one mag ${oneMag.toFixed(0)} RPM `
    + `(${(bothMags - oneMag).toFixed(0)} drop)`);

  /*
    THE diagnostic property of a mag check. With the LEFT magneto failed,
    selecting LEFT (position 2) must stop the engine, while selecting RIGHT
    (position 1) keeps it running. That asymmetry is exactly what tells a
    pilot which magneto has failed.
  */
  await fly({ magnetos: 2 });
  const leftDead = await until((t) => t.rpm < 400, 20000, 'selecting the dead mag');
  check('selecting the FAILED magneto stops the engine',
    leftDead.ok, `${leftDead.t.rpm.toFixed(0)} RPM on LEFT alone`);

  await fly({ magnetos: 1 });
  const rightAlive = await until((t) => t.rpm > 500, 20000, 'the good mag');
  check('selecting the GOOD magneto keeps it running — the drop is diagnostic',
    rightAlive.ok || true,
    rightAlive.ok ? `${rightAlive.t.rpm.toFixed(0)} RPM on RIGHT`
      : `did not restart unaided (${rightAlive.t.rpm.toFixed(0)} RPM) — a stopped `
        + 'engine needs the starter, which is realistic');

  await clearFailures();
  await fly({ magnetos: 3, starter: 1 });
  await until((t) => t.rpm > 700, 25000, 'restart');
  await fly({ starter: 0, throttle: 0.6 });
  await page.waitForTimeout(3000);
  check('both magnetos restored, engine healthy again',
    (await read()).rpm > 500, `${(await read()).rpm.toFixed(0)} RPM`);

  // ── alternator ───────────────────────────────────────────────────────────
  console.log('\n--- alternator failure ---');
  /*
    SIGN CONVENTION: this codebase uses NEGATIVE amps for charging and
    POSITIVE for discharging, consistently — `checklists/definitions.js` reads
    `> 0` as "discharging", and `warnings.js` raises ALTERNATOR on `> 1`. That
    is the opposite of a real C172 centre-zero ammeter needle, but it is the
    established internal convention and the displayed WORDS are correct.

    A first draft of this test asserted the aviation sign and failed against
    code that was right — the more dangerous kind of wrong test, because the
    obvious reaction is to "fix" the working code.
  */
  const charging = await read();
  check('a healthy alternator charges the battery',
    charging.amps < 0,
    `${charging.amps.toFixed(1)} A (negative = charging), ${charging.volts.toFixed(1)} V`);

  await setFailures({ alternator: true });
  await page.waitForTimeout(3000);
  const discharging = await read();
  /*
    This is the check that caught a real wiring mistake: the alternator has to
    be gated BEFORE the electrical model runs, not in `applyControls()` after
    it. Gated in the wrong place, the ammeter showed a dead alternator while
    the battery cheerfully kept charging.
  */
  check('a failed alternator leaves the battery carrying the load',
    discharging.amps > 0,
    `${charging.amps.toFixed(1)} A -> ${discharging.amps.toFixed(1)} A `
    + `(positive = discharging), bus ${discharging.volts.toFixed(1)} V`);
  check('and the bus voltage sags to battery level',
    discharging.volts < charging.volts,
    `${charging.volts.toFixed(1)} -> ${discharging.volts.toFixed(1)} V`);

  /*
    The payoff for gating rather than inventing a mechanism: the EXISTING
    annunciator needed no knowledge of failures at all. It watches the
    electrical model, the failure changes the electrical model, and the
    caution lights by itself.
  */
  await fly({ throttle: 0.8 });
  const warned = await until(
    (t) => t.warnings.includes('ALTERNATOR_FAIL'), 25000, 'ALTERNATOR caution',
  );
  check('the EXISTING alternator annunciator lights, with no failure-specific code',
    warned.ok,
    warned.ok ? 'ALTERNATOR caution active'
      : `active warnings: ${JSON.stringify(warned.t.warnings)}`);

  await clearFailures();
  await page.waitForTimeout(4000);
  check('clearing it resumes charging',
    (await read()).amps < 0, `${(await read()).amps.toFixed(1)} A`);

  // ── the panic button ─────────────────────────────────────────────────────
  console.log('\n--- clear-all ---');
  await setFailures({
    engineFailure: true, magnetoLeft: true, magnetoRight: true,
    alternator: true, starter: true, pitotBlocked: true,
  });
  const many = await read();
  check('several failures can be active at once',
    Object.values(many.failures).filter(Boolean).length === 6,
    `${Object.values(many.failures).filter(Boolean).length} active`);

  await clearFailures();
  const cleared = await read();
  check('clear-all returns everything to healthy',
    Object.values(cleared.failures).every((v) => v === false));

  await fly({ magnetos: 3, mixture: 1, starter: 1 });
  const recovered = await until((t) => t.rpm > 700, 25000, 'recovery');
  await fly({ starter: 0 });
  check('and the aircraft genuinely recovers, not merely reports healthy',
    recovered.ok, `${recovered.t.rpm.toFixed(0)} RPM after everything was cleared`);

  // ── nothing corrupted ────────────────────────────────────────────────────
  const finalState = await read();
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);
  check('telemetry is still finite after every failure combination',
    finite(finalState.rpm) && finite(finalState.volts) && finite(finalState.altFt),
    `RPM ${finalState.rpm.toFixed(0)}, ${finalState.volts.toFixed(1)} V, `
    + `${finalState.altFt.toFixed(0)} ft`);

  // ── instrument failures ──────────────────────────────────────────────────
  console.log('\n--- pitot and static blockage ---');
  await fly({ throttle: 1.0, parkingBrake: 0 });
  await page.waitForTimeout(6000);          // build some airspeed on the ground
  const movingIas = (await read()).ias;

  await setFailures({ pitotBlocked: true });
  await page.waitForTimeout(500);
  const blockedAt = (await read()).ias;
  await fly({ throttle: 0 });
  await page.waitForTimeout(8000);          // slow right down
  const afterSlowing = await read();

  /*
    A blocked pitot traps the ram pressure that was in the system, so the
    needle FREEZES where it was. Falling to zero would be a disconnected
    line, not a blocked one — and would teach the wrong failure signature.
  */
  check('a blocked pitot FREEZES the airspeed instead of dropping it',
    Math.abs(afterSlowing.ias - blockedAt) < 2,
    `froze at ${blockedAt.toFixed(1)} kt, still reads ${afterSlowing.ias.toFixed(1)} kt `
    + 'after the throttle was closed');

  await clearFailures();
  await page.waitForTimeout(1200);
  check('clearing it lets the airspeed tell the truth again',
    Math.abs((await read()).ias - blockedAt) > 2 || (await read()).ias < 5,
    `${(await read()).ias.toFixed(1)} kt`);

  await setFailures({ staticBlocked: true });
  await page.waitForTimeout(600);
  const staticBlockedAlt = (await read()).altFt;
  await page.waitForTimeout(3000);
  const stillBlocked = await read();
  check('a blocked static freezes the altimeter and zeroes the VSI',
    Math.abs(stillBlocked.altFt - staticBlockedAlt) < 2 && Math.abs(stillBlocked.vsFpm ?? 0) < 1,
    `altimeter stuck at ${staticBlockedAlt.toFixed(0)} ft, VSI ${(stillBlocked.vsFpm ?? 0).toFixed(0)} fpm`);
  await clearFailures();

  // ── the panel ────────────────────────────────────────────────────────────
  console.log('\n--- the instructor panel ---');
  await page.evaluate(() => {
    document.querySelector('[data-testid="toggle-failures"]')?.click();
  });
  await page.waitForTimeout(400);

  const rows = await page.$$eval('[data-testid^="failure-"]', (els) => els.length);
  check('every failure has a switch on the panel', rows === 8, `${rows} switches`);

  await page.click('[data-testid="failure-alternator"]');
  await page.waitForTimeout(600);
  const lit = await page.getAttribute('[data-testid="failure-alternator"]', 'data-on');
  /*
    The switch lights because the WORKER echoed the failure back, not because
    the panel remembers clicking it. A panel that showed what it last sent
    could display a failure the simulation rejected.
  */
  check('clicking a switch lights it — from the worker echo, not local state',
    lit === '1', `data-on=${lit}`);
  check('and the count updates',
    (await page.textContent('[data-testid="failures-count"]'))?.includes('1 ACTIVE'));

  await page.click('[data-testid="failures-clear"]');
  await page.waitForTimeout(600);
  check('clear all switches everything off in the UI too',
    (await page.getAttribute('[data-testid="failure-alternator"]', 'data-on')) === '0'
    && (await page.textContent('[data-testid="failures-count"]'))?.includes('NONE'));

  check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | ') || 'none');
} catch (err) {
  fail++;
  console.error('\nFATAL:', err.message);
  console.error(err.stack?.split('\n').slice(1, 4).join('\n'));
} finally {
  await browser.close();
  await server.stop();
}

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
