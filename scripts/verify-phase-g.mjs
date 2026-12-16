/**
 * PHASE G VERIFICATION — warnings and audio.
 *
 * The audio checks read REAL AudioNode parameters through `audio.probe()` —
 * gain values, oscillator frequencies — not a flag saying a function ran. A
 * manager that merely logged "playing engine sound" fails every one of them.
 *
 * The warning checks drive the aircraft into each condition through real
 * controls and watch the annunciator latch and release, including the
 * hysteresis gap.
 */
import { chromium } from 'playwright-core';

const SIM_URL = 'http://localhost:5173/?direct=1'
  + (process.env.AIRCRAFT ? `&aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({
  channel: 'chrome',
  headless: true,
  // Headless Chrome has no audio device; this gives a real, inspectable graph.
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream'],
});
const p = await b.newPage({ viewport: { width: 1500, height: 900 } });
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

const set = (patch) => p.evaluate((x) => window.__sim.setControls(x), patch);
const probe = () => p.evaluate(() => window.__audio?.probe() ?? null);
const warn = (id) => p.evaluate((i) => window.__warnings?.isActive(i) ?? null, id);
const activeIds = () => p.evaluate(() =>
  (window.__activeWarnings ?? []).map((c) => c.id));

console.log('=== PHASE G: WARNINGS AND AUDIO ===\n');
console.log('--- audio initialisation ---');

{
  const before = await p.evaluate(() => window.__audio?.running ?? null);
  check('Audio does not start without a user gesture', before === false || before === null,
    `running=${before}`);

  // A real click, the way a user would.
  await p.mouse.click(400, 500);
  await sleep(900);
  const after = await probe();
  check('Audio starts after a real user interaction', after !== null,
    after ? `context ${after.contextState}` : 'not running');
  check('Audio graph has a master and all category buses',
    after && typeof after.masterGain === 'number'
    && ['engine', 'environment', 'warning', 'interaction'].every((c) => c in after.buses),
    after ? Object.keys(after.buses).join(', ') : '');
}

console.log('\n--- engine audio follows RPM ---');

{
  await set({ master: 1, fuelSelector: 3, mixture: 1, magnetos: 3, throttle: 0.2, starter: 1, parkingBrake: 1 });
  await sleep(10000);
  await set({ starter: 0 });
  await sleep(2500);

  const idle = await probe();
  const idleRpm = await p.evaluate(() => window.__sim.current[18]);
  check('Engine voice audible at idle', idle.engineGain > 0.05,
    `gain ${idle.engineGain.toFixed(3)} at ${idleRpm.toFixed(0)} RPM`);

  await set({ throttle: 1 });
  await sleep(6000);
  const high = await probe();
  const highRpm = await p.evaluate(() => window.__sim.current[18]);
  check('Engine voice gets louder with RPM',
    high.engineGain > idle.engineGain + 0.05,
    `gain ${idle.engineGain.toFixed(3)} -> ${high.engineGain.toFixed(3)}`);
  check('Engine FREQUENCY tracks RPM, not throttle position',
    high.engineFreq > idle.engineFreq * 1.3,
    `${idle.engineFreq.toFixed(1)} Hz at ${idleRpm.toFixed(0)} RPM -> `
    + `${high.engineFreq.toFixed(1)} Hz at ${highRpm.toFixed(0)} RPM`);
  // Firing frequency of a four-stroke four is rpm/60 x 2.
  const expected = (highRpm / 60) * 2;
  check('Engine frequency is the four-cylinder firing rate',
    Math.abs(high.engineFreq - expected) / expected < 0.08,
    `${high.engineFreq.toFixed(1)} Hz vs expected ${expected.toFixed(1)} Hz`);
}

console.log('\n--- warnings driven by real system state ---');

{
  check('No spurious warnings on a healthy aircraft',
    !(await warn('OIL_PRESSURE_LOW')) && !(await warn('VOLTS_LOW')),
    (await activeIds()).join(', ') || 'none');

  // FUEL OFF — a real control change, with a real consequence.
  await set({ fuelSelector: 0 });
  await sleep(900);
  check('FUEL OFF annunciates when the valve is closed', await warn('FUEL_OFF'));
  await set({ fuelSelector: 3 });
  await sleep(900);
  check('FUEL OFF clears when the valve is reopened', !(await warn('FUEL_OFF')));

  // Oil pressure falls on its own once the engine is starved and stops.
  await set({ fuelSelector: 0 });
  await sleep(14000);
  const rpm = await p.evaluate(() => window.__sim.current[18]);
  check('Engine stopped by fuel starvation', rpm < 100, `${rpm.toFixed(0)} RPM`);
  check('Low oil pressure is NOT annunciated on a stopped engine',
    !(await warn('OIL_PRESSURE_LOW')),
    'suppressed below 100 RPM — a stopped engine has no oil pressure, and that is not a fault');
  await set({ fuelSelector: 3 });
  await sleep(600);

  // Electrical: master off must blank the powered annunciators entirely.
  await set({ fuelSelector: 0 });
  await sleep(900);
  const litWithPower = await warn('FUEL_OFF');
  await set({ master: 0 });
  await sleep(900);
  const litNoPower = await warn('FUEL_OFF');
  check('Powered annunciators go dark with the master off',
    litWithPower === true && litNoPower === false,
    'lit with power, dark without — an unpowered panel, not a cleared warning');
  await set({ master: 1, fuelSelector: 3 });
  await sleep(900);
}

console.log('\n--- hysteresis ---');

{
  const h = await p.evaluate(async () => {
    const { createWarningSystem } = await import('/src/simulation/systems/warnings.js');
    const { T } = await import('/src/simulation/telemetry.js');
    const w = createWarningSystem();
    const frame = (volts) => {
      const t = new Float64Array(T.LENGTH);
      t[T.MASTER_ON] = 1;
      t[T.BUS_VOLTS] = volts;
      t[T.FUEL_SELECTOR] = 3;
      t[T.FUEL_L] = 50; t[T.FUEL_R] = 50;
      t[T.CHT] = 300;
      return t;
    };
    // Sit exactly in the dead band between set (24.5) and clear (25.5).
    w.update(frame(26));              // healthy
    const atStart = w.isActive('VOLTS_LOW');
    w.update(frame(24.0));            // below set
    const afterSet = w.isActive('VOLTS_LOW');
    w.update(frame(25.0));            // inside the band — must NOT clear
    const inBand = w.isActive('VOLTS_LOW');
    w.update(frame(26.0));            // above clear
    const afterClear = w.isActive('VOLTS_LOW');
    return { atStart, afterSet, inBand, afterClear };
  });
  check('LOW VOLTS sets below its threshold', h.afterSet === true);
  check('LOW VOLTS does NOT flicker inside the hysteresis band',
    h.inBand === true, 'still latched at 25.0 V, between set 24.5 and clear 25.5');
  check('LOW VOLTS clears once genuinely recovered', h.afterClear === false);
  check('No warning active on a healthy frame', h.atStart === false);
}

console.log('\n--- stall warning: annunciator and horn together ---');

{
  const s = await p.evaluate(async () => {
    const { createWarningSystem } = await import('/src/simulation/systems/warnings.js');
    const { T } = await import('/src/simulation/telemetry.js');
    const w = createWarningSystem();
    const frame = (stall) => {
      const t = new Float64Array(T.LENGTH);
      t[T.MASTER_ON] = 1; t[T.FUEL_SELECTOR] = 3;
      t[T.FUEL_L] = 50; t[T.FUEL_R] = 50; t[T.CHT] = 300;
      t[T.STALL_WARN] = stall;
      return t;
    };
    const on = w.update(frame(1)).map((c) => c.id);
    const off = w.update(frame(0)).map((c) => c.id);
    return { on, off };
  });
  check('STALL annunciates from the existing stall flag', s.on.includes('STALL'));
  check('STALL resets when the condition clears', !s.off.includes('STALL'));
  check('STALL is a WARNING, ranked first', s.on[0] === 'STALL', s.on.join(', '));
}

{
  // Take the voices under direct control. The live telemetry loop would
  // otherwise overwrite each injected value within 50 ms, and the check would
  // be measuring the contention rather than the audio.
  await p.evaluate(() => window.__audio.setExternalDrive(true));

  // The horn itself, through the audio graph.
  const horn = await p.evaluate(async () => {
    const before = window.__audio.probe().stallGain;
    window.__audio.update({ rpm: 0, iasKt: 60, stallActive: true, flapMoving: false });
    await new Promise((r) => setTimeout(r, 250));
    const during = window.__audio.probe().stallGain;
    window.__audio.update({ rpm: 0, iasKt: 60, stallActive: false, flapMoving: false });
    await new Promise((r) => setTimeout(r, 300));
    const after = window.__audio.probe().stallGain;
    return { before, during, after };
  });
  check('Stall horn sounds while the condition is active', horn.during > 0.05,
    `gain ${horn.during.toFixed(3)}`);
  check('Stall horn stops when the condition clears', horn.after < 0.02,
    `gain ${horn.after.toFixed(3)}`);
}

console.log('\n--- wind, flap motor, engine shutdown ---');

{
  const w = await p.evaluate(async () => {
    const out = {};
    window.__audio.update({ rpm: 0, iasKt: 0, stallActive: false, flapMoving: false });
    await new Promise((r) => setTimeout(r, 350));
    out.still = window.__audio.probe().windGain;
    window.__audio.update({ rpm: 0, iasKt: 100, stallActive: false, flapMoving: false });
    await new Promise((r) => setTimeout(r, 350));
    out.fast = window.__audio.probe().windGain;
    return out;
  });
  check('Wind is silent at rest', w.still < 0.01, `gain ${w.still.toFixed(3)}`);
  check('Wind rises with airspeed', w.fast > w.still + 0.05,
    `${w.still.toFixed(3)} at 0 kt -> ${w.fast.toFixed(3)} at 100 kt`);

  const f = await p.evaluate(async () => {
    window.__audio.update({ rpm: 0, iasKt: 0, stallActive: false, flapMoving: true });
    await new Promise((r) => setTimeout(r, 250));
    const moving = window.__audio.probe().flapGain;
    window.__audio.update({ rpm: 0, iasKt: 0, stallActive: false, flapMoving: false });
    await new Promise((r) => setTimeout(r, 250));
    const stopped = window.__audio.probe().flapGain;
    return { moving, stopped };
  });
  check('Flap motor sounds only while the surface moves',
    f.moving > 0.05 && f.stopped < 0.02,
    `moving ${f.moving.toFixed(3)}, stopped ${f.stopped.toFixed(3)}`);

  const e = await p.evaluate(async () => {
    window.__audio.update({ rpm: 2400, iasKt: 0, stallActive: false, flapMoving: false });
    await new Promise((r) => setTimeout(r, 350));
    const running = window.__audio.probe().engineGain;
    window.__audio.update({ rpm: 0, iasKt: 0, stallActive: false, flapMoving: false });
    await new Promise((r) => setTimeout(r, 900));
    const stopped = window.__audio.probe().engineGain;
    return { running, stopped };
  });
  check('Engine audio stops after shutdown', e.running > 0.3 && e.stopped < 0.02,
    `${e.running.toFixed(3)} -> ${e.stopped.toFixed(3)}`);
}

console.log('\n--- mixer ---');

{
  const m = await p.evaluate(async () => {
    window.__audio.setVolume('engine', 0.2);
    window.__audio.setVolume('warning', 0.9);
    await new Promise((r) => setTimeout(r, 200));
    const a = window.__audio.probe().buses;
    window.__audio.setMuted(true);
    await new Promise((r) => setTimeout(r, 200));
    const mutedMaster = window.__audio.probe().masterGain;
    window.__audio.setMuted(false);
    await new Promise((r) => setTimeout(r, 200));
    const unmutedMaster = window.__audio.probe().masterGain;
    return { a, mutedMaster, unmutedMaster };
  });
  check('Category volume affects only its own bus',
    Math.abs(m.a.engine - 0.2) < 0.02 && Math.abs(m.a.warning - 0.9) < 0.02,
    `engine ${m.a.engine.toFixed(2)}, warning ${m.a.warning.toFixed(2)}`);
  check('Master mute silences the output', m.mutedMaster < 0.01,
    `master gain ${m.mutedMaster.toFixed(3)}`);
  check('Unmute restores the master level', m.unmutedMaster > 0.1,
    `master gain ${m.unmutedMaster.toFixed(3)}`);
}

console.log('\n--- node lifecycle ---');

{
  const n = await p.evaluate(async () => {
    // Fire many one-shots and many continuous updates; nothing should grow.
    for (let i = 0; i < 60; i++) {
      window.__audio.click({ frequency: 1200 });
      window.__audio.update({ rpm: 1000 + i, iasKt: i, stallActive: false, flapMoving: false });
    }
    await new Promise((r) => setTimeout(r, 700));
    return window.__audio.probe();
  });
  check('Repeated audio events do not break the graph',
    n !== null && Number.isFinite(n.engineGain) && Number.isFinite(n.masterGain),
    'graph intact after 60 one-shots and 60 updates');
}

// Hand the voices back to telemetry.
await p.evaluate(() => window.__audio.setExternalDrive(false));

check('No console or page errors', errs.length === 0, errs.slice(0, 3).join(' | '));

await p.screenshot({ path: 'docs/implementation/phase-g-annunciators.png' });
console.log(`\n=== ${fails === 0 ? 'ALL CHECKS PASSED' : fails + ' CHECK(S) FAILED'} ===`);
await b.close();
process.exit(fails === 0 ? 0 : 1);
