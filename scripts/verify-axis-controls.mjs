/**
 * MILESTONE 4C VERIFICATION — the elevator / aileron / rudder axis controls.
 *
 * These were read-only indicator bars with no pointer handler. This proves
 * they are now real controls: that dragging each one reaches JSBSim, that the
 * sign conventions are right, that a drag cannot get stuck, that they spring
 * back, and that they do not fight the camera or the keyboard.
 */
import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');


const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 1500, height: 860 } });
const errs = [];
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
p.on('console', (m) => {
  if (m.type() === 'error' && !/404|Failed to load tile|could not be decoded/.test(m.text())) {
    errs.push('CONSOLE ' + m.text().slice(0, 150));
  }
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
const cmd = (axis) => p.evaluate((a) => window.__sim.controls[a], axis);
const headLook = () => p.evaluate(() => window.__headLook ?? { yaw: 0, pitch: 0 });

/** Drag an axis track to a fraction of its width (0 = full left, 1 = full right). */
async function dragAxis(index, frac, { release = true } = {}) {
  const el = p.locator('.surfaces .track').nth(index);
  // The right-hand rail scrolls; without this the third axis can sit outside
  // the visible area and the synthetic drag lands on nothing.
  await el.scrollIntoViewIfNeeded();
  const box = await el.boundingBox();
  const y = box.y + box.height / 2;
  const x0 = box.x + box.width / 2;
  const x1 = box.x + box.width * frac;
  await p.mouse.move(x0, y);
  await p.mouse.down();
  await p.mouse.move(x1, y, { steps: 8 });
  if (release) await p.mouse.up();
  return box;
}

console.log('=== AXIS CONTROLS (elevator / aileron / rudder) ===\n');

const AXES = ['elevator', 'aileron', 'rudder'];

check('All three axis tracks are present', (await p.locator('.surfaces .track').count()) === 3);

// ── 1. Each axis responds to dragging, in the correct direction ──
for (let i = 0; i < AXES.length; i++) {
  const axis = AXES[i];

  await dragAxis(i, 0.92, { release: false });
  await sleep(120);
  const right = await cmd(axis);
  await p.mouse.up();
  await sleep(700); // allow the spring-back

  await dragAxis(i, 0.08, { release: false });
  await sleep(120);
  const left = await cmd(axis);
  await p.mouse.up();
  await sleep(700);

  check(
    `${axis}: dragging reaches JSBSim and both directions work`,
    right > 0.5 && left < -0.5,
    `right drag → ${right.toFixed(2)}, left drag → ${left.toFixed(2)}`,
  );
}

// ── 2. Spring back to neutral on release ──
await dragAxis(0, 0.95);
await sleep(1400);
check('Releasing an axis springs it back to neutral', Math.abs(await cmd('elevator')) < 0.05,
  `elevator settled at ${(await cmd('elevator')).toFixed(3)}`);

// ── 3. A drag that leaves the element must not get stuck ──
{
  const box = await dragAxis(1, 0.9, { release: false });
  // Move far outside the control, then release outside it.
  await p.mouse.move(box.x + box.width + 400, box.y - 300, { steps: 6 });
  await p.mouse.up();
  await sleep(1400);
  const after = await cmd('aileron');
  check('A drag released outside the control does not stick', Math.abs(after) < 0.05,
    `aileron settled at ${after.toFixed(3)} after releasing off-element`);
  // And the control must still work afterwards.
  await dragAxis(1, 0.9, { release: false });
  await sleep(120);
  const again = await cmd('aileron');
  await p.mouse.up();
  await sleep(900);
  check('…and the control still responds afterwards', again > 0.5, `${again.toFixed(2)}`);
}

// ── 4. Dragging must not move the cockpit camera ──
await p.getByText('cockpit', { exact: true }).click();
await sleep(1200);
const before = await headLook();
await dragAxis(2, 0.9, { release: false });
await sleep(150);
const during = await headLook();
await p.mouse.up();
await sleep(900);
check(
  'Dragging an axis does not swing the pilot head-look',
  Math.abs(during.yaw - before.yaw) < 1e-6 && Math.abs(during.pitch - before.pitch) < 1e-6,
  `head-look yaw ${before.yaw.toFixed(4)} -> ${during.yaw.toFixed(4)}, pitch ${before.pitch.toFixed(4)} -> ${during.pitch.toFixed(4)}`,
);

// ── 5. Keyboard still owns the axes when used ──
await p.getByText('chase', { exact: true }).click();
await sleep(600);
await p.keyboard.down('KeyS');
await sleep(600);
const kbd = await cmd('elevator');
await p.keyboard.up('KeyS');
await sleep(900);
check('Keyboard input still drives the same axis', Math.abs(kbd) > 0.05, `elevator ${kbd.toFixed(3)} while S held`);
check('Keyboard release also returns to neutral', Math.abs(await cmd('elevator')) < 0.1,
  `${(await cmd('elevator')).toFixed(3)}`);

check('No console or page errors', errs.length === 0, errs.slice(0, 3).join(' | '));

await p.screenshot({ path: 'docs/implementation/axis-controls.png' });
console.log(`\n=== ${fails === 0 ? 'ALL CHECKS PASSED' : fails + ' CHECK(S) FAILED'} ===`);
await b.close();
process.exit(fails === 0 ? 0 : 1);
