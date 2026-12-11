/**
 * PROPELLER VERIFICATION.
 *
 * Two faults are guarded against here, both previously present:
 *
 *  1. APPARENT ROTATION RATE. This is NOT checked against the true rate, and
 *     deliberately so. At 2,125 rpm the propeller turns 35 times a second; a
 *     60 Hz display samples it 60 times a second, so turning it at the true
 *     rate aliases and the blades appear to crawl or run backwards. The blades
 *     therefore turn at a fixed APPARENT rate once smeared — see
 *     src/aircraft/propellerSpin.js. What is checked is that the rate is fast
 *     enough to read as spinning and slow enough not to alias.
 *
 *  2. NOT SPINNING AT ALL IN THE COCKPIT. The cockpit renders its own instance
 *     of the aircraft, and its propeller blades were neither registered nor
 *     animated — so through the windscreen the propeller sat dead still while
 *     the engine ran. The exterior view hid the problem completely.
 *
 * Both views are therefore measured separately.
 */
import { chromium } from 'playwright-core';

const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 1400, height: 800 } });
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

console.log('=== PROPELLER ===\n');

/* Start the engine through the real controls. */
await p.evaluate(() => window.__sim.setControls({
  master: 1, fuelSelector: 3, mixture: 1, magnetos: 3, throttle: 0.2, starter: 1,
}));
await sleep(10000);
await p.evaluate(() => window.__sim.setControls({ starter: 0 }));
// Run up to a high power setting. "At speed" has to mean at speed: at an 843
// rpm idle the blades are still half visible, which is correct behaviour and
// not something the fade test should be measuring.
await p.evaluate(() => window.__sim.setControls({ parkingBrake: 1, throttle: 1 }));
await sleep(8000);
const rpm = await p.evaluate(() => window.__sim.current[18]);
check('Engine at high power for the measurement', rpm > 1800, `${rpm.toFixed(0)} RPM`);

/* ── exterior ── */
{
  await p.getByText('chase', { exact: true }).click();
  await sleep(2000);
  const angle = () => p.evaluate(() => window.__krExterior?.prop?.[0]?.rotation?.z ?? null);
  const a1 = await angle();
  const t1 = Date.now();
  await sleep(1500);
  const a2 = await angle();
  const elapsed = (Date.now() - t1) / 1000;

  check('Exterior propeller is animated', a1 !== null && a1 !== a2,
    a1 === null ? 'prop pivot not found' : `${a1.toFixed(2)} -> ${a2.toFixed(2)} rad`);

  // The apparent rate must sit in a band that reads as a fast spin without
  // aliasing on a 60 Hz display: comfortably more than one revolution per
  // second, comfortably less than half the refresh rate.
  const actualRadPerSec = Math.abs(a2 - a1) / elapsed;
  const revPerSec = actualRadPerSec / (2 * Math.PI);
  check('Propeller turns fast enough to read as spinning, without aliasing',
    revPerSec > 2 && revPerSec < 12,
    `${revPerSec.toFixed(1)} rev/s (${actualRadPerSec.toFixed(0)} rad/s)`);

  const faded = await p.evaluate(() => {
    const b2 = window.__krExterior?.blades ?? [];
    const m = b2[0] && (Array.isArray(b2[0].material) ? b2[0].material[0] : b2[0].material);
    return { bladeOpacity: m?.opacity ?? null, discOpacity: window.__krExterior?.disc?.material?.opacity ?? null };
  });
  // Blades smear but never vanish. Fading them to zero left only the spinner
  // and a grey disc, which reads as a cone with a dome over it rather than a
  // propeller — the streaks are most of what tells the eye it is turning.
  check('Blades smear at speed but stay visible',
    faded.bladeOpacity !== null && faded.bladeOpacity > 0.1 && faded.bladeOpacity < 0.5,
    `blade opacity ${faded.bladeOpacity?.toFixed(2)}`);
  // Faint. At 0.30 the disc read as a solid grey bubble in front of the nose.
  check('Translucent blur disc is present and subtle',
    faded.discOpacity >= 0.05 && faded.discOpacity <= 0.15,
    `disc opacity ${faded.discOpacity?.toFixed(2)}`);
}

/* ── cockpit: the view where it never moved ── */
{
  await p.getByText('cockpit', { exact: true }).click();
  await sleep(3000);
  const angle = () => p.evaluate(() => {
    const spec = window.__krParts?.moving?.propellerBlades;
    const obj = spec?.objects?.[0];
    return obj?.parent?.rotation?.z ?? null;
  });
  const a1 = await angle();
  await sleep(1200);
  const a2 = await angle();
  check('Cockpit propeller is animated too', a1 !== null && a1 !== a2,
    a1 === null ? 'blades not registered in the cockpit' : `${a1?.toFixed(2)} -> ${a2?.toFixed(2)} rad`);
}

/* ── stopped engine means a stopped propeller ── */
{
  await p.evaluate(() => window.__sim.setControls({ fuelSelector: 0 }));
  await sleep(12000);
  const stoppedRpm = await p.evaluate(() => window.__sim.current[18]);
  const angle = () => p.evaluate(() => {
    const obj = window.__krParts?.moving?.propellerBlades?.objects?.[0];
    return obj?.parent?.rotation?.z ?? null;
  });
  const a1 = await angle();
  await sleep(1200);
  const a2 = await angle();
  check('Propeller stops when the engine stops',
    stoppedRpm < 50 && Math.abs(a2 - a1) < 0.05,
    `${stoppedRpm.toFixed(0)} RPM, angle moved ${Math.abs(a2 - a1).toFixed(3)} rad`);

  const visible = await p.evaluate(() => {
    const obj = window.__krParts?.moving?.propellerBlades?.objects?.[0];
    let op = null;
    obj?.traverse?.((o) => { if (o.isMesh && op === null) op = Array.isArray(o.material) ? o.material[0].opacity : o.material.opacity; });
    return op;
  });
  check('Blades are solid again when stopped', visible > 0.9, `opacity ${visible?.toFixed(2)}`);
}

check('No console or page errors', errs.length === 0, errs.slice(0, 2).join(' | '));
console.log(`\n=== ${fails === 0 ? 'ALL CHECKS PASSED' : fails + ' CHECK(S) FAILED'} ===`);
await b.close();
process.exit(fails === 0 ? 0 : 1);
