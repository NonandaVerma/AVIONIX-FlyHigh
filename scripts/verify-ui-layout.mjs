/**
 * UI layout verification — the flight deck.
 *
 * Asserts GEOMETRY and BEHAVIOUR, not appearance: real bounding boxes read
 * from the live page, and the panels re-exercised after every layout change,
 * because a move that quietly detaches a handler looks perfect in a
 * screenshot.
 *
 * ── REWRITTEN FOR THE DOCK (2026-12-31) ──
 * The HUD used to be two full-height rails of eleven cards. It is now two
 * floating icon docks with exactly one drawer open at a time, so the old
 * assertions — "the left rail scrolls to the end", "no panel escapes the
 * viewport" across eleven simultaneously-mounted cards — describe a screen
 * that no longer exists.
 *
 * Everything they were PROTECTING is kept and extended:
 *   - nothing overlaps the instruments, the titlebar or the time bar
 *   - nothing escapes the viewport, at any size
 *   - no horizontal page overflow
 *   - flap detents, the parking brake, the audio sliders, the checklist and
 *     the telemetry all still work after being moved into drawers
 *
 * And two viewports are added that the rails could never have passed:
 * a tablet in portrait and a phone.
 */
import { chromium } from 'playwright-core';
import { ensureDevServer } from './flight-test/lib/devServer.js';

const SIZES = [
  { w: 1920, h: 1080, name: 'desktop' },
  { w: 1600, h: 900, name: 'laptop-l' },
  { w: 1366, h: 768, name: 'laptop' },
  { w: 768, h: 1024, name: 'tablet' },
  { w: 390, h: 844, name: 'phone' },
];

/** Every dock button, with the drawer it opens. */
const DOCK = [
  ['dock-telemetry', 'drawer-telemetry'],
  ['dock-weather', 'drawer-weather'],
  ['dock-audio', 'drawer-audio'],
  ['dock-checklist', 'drawer-checklist'],
  ['dock-controls', 'drawer-controls'],
  ['dock-airfield', 'drawer-airfield'],
  ['dock-autopilot', 'drawer-autopilot'],
  ['dock-failures', 'drawer-failures'],
  ['dock-keyboard', 'drawer-keyboard'],
  ['dock-instructor', 'drawer-instructor'],
];

const server = await ensureDevServer({ cwd: process.cwd() });
const b = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl',
    '--ignore-gpu-blocklist', '--mute-audio'],
});

let failures = 0;
const ck = (tag, name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${tag}] ${name}${detail ? ` — ${detail}` : ''}`);
};

/** Do two rectangles overlap by more than a rounding error? */
const overlaps = (a, c) => a && c
  && a.x < c.x + c.width - 1 && a.x + a.width > c.x + 1
  && a.y < c.y + c.height - 1 && a.y + a.height > c.y + 1;

for (const { w, h, name } of SIZES) {
  const tag = `${w}x${h}`;
  const p = await b.newPage({ viewport: { width: w, height: h } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));

  await p.goto(`${server.url}/?direct=1`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 90_000 });
  await p.waitForTimeout(3500);

  const box = async (sel) => p.locator(sel).first().boundingBox().catch(() => null);
  const open = async (id) => {
    await p.locator(`[data-testid="${id}"]`).click();
    await p.waitForTimeout(260);
  };
  const closeAny = async () => {
    await p.keyboard.press('Escape');
    await p.waitForTimeout(200);
  };

  /*
    Expand a panel's own disclosure, if it still has one.

    Several cards keep an internal show/hide from when they were free-
    standing on a rail — inside a drawer that is a second disclosure in
    front of the first. The test clicks it exactly as a user has to, which
    both exercises the real path and records that the extra click exists.
  */
  const expandInner = async (drawer) => {
    /*
      Matched by TEXT, not by role. These toggles are plain buttons whose
      accessible name Playwright computes as empty, so `getByRole` found
      nothing while the element was plainly there.
    */
    const btn = p.locator(`[data-testid="${drawer}"] button`)
      .filter({ hasText: /^(show|mix)$/i });
    if (await btn.count()) {
      await btn.first().click();
      await p.waitForTimeout(260);
    }
  };

  // ── the dock itself ──────────────────────────────────────────────────
  const dockL = await box('[data-testid="hud-dock-left"]');
  const dockR = await box('[data-testid="hud-dock-right"]');
  ck(tag, 'both docks are present', Boolean(dockL && dockR));
  ck(tag, 'docks are inside the viewport',
    dockL && dockR
    && dockL.x >= -1 && dockL.y >= -1 && dockL.y + dockL.height <= h + 1
    && dockR.x + dockR.width <= w + 1 && dockR.y + dockR.height <= h + 1,
    dockL && dockR ? `L ${Math.round(dockL.y)}..${Math.round(dockL.y + dockL.height)}  R ${Math.round(dockR.y)}..${Math.round(dockR.y + dockR.height)}` : '');
  ck(tag, 'the docks are narrow — the sky is not boxed in',
    dockL && dockR && dockL.width < 70 && dockR.width < 70,
    dockL && dockR ? `${Math.round(dockL.width)}px / ${Math.round(dockR.width)}px` : '');

  // ── nothing is open by default ───────────────────────────────────────
  const openAtRest = await p.locator('.hud-drawer').count();
  ck(tag, 'no drawer is open until one is asked for', openAtRest === 0,
    `${openAtRest} open`);

  // ── one drawer at a time, and all of them reachable ──────────────────
  let allOpened = true;
  let everMultiple = false;
  for (const [btn, drawer] of DOCK) {
    if (!(await p.locator(`[data-testid="${btn}"]`).count())) continue;
    await open(btn);
    const n = await p.locator('.hud-drawer').count();
    if (n !== 1) everMultiple = true;
    if (!(await p.locator(`[data-testid="${drawer}"]`).count())) allOpened = false;
  }
  ck(tag, 'every dock button opens its drawer', allOpened);
  ck(tag, 'never more than one drawer at a time', !everMultiple);

  await closeAny();
  ck(tag, 'Escape closes the drawer',
    (await p.locator('.hud-drawer').count()) === 0);

  // ── geometry: an open drawer must not cover the flight instruments ───
  const instruments = await box('.instruments');
  const titlebar = await box('.titlebar');
  const timebar = await box('.timebar');

  for (const [btn, drawer] of [['dock-weather', 'drawer-weather'],
    ['dock-controls', 'drawer-controls'], ['dock-airfield', 'drawer-airfield']]) {
    await open(btn);
    const d = await box(`[data-testid="${drawer}"]`);
    ck(tag, `${drawer} stays inside the viewport`,
      d && d.x >= -1 && d.y >= -1 && d.x + d.width <= w + 1 && d.y + d.height <= h + 1,
      d ? `${Math.round(d.x)},${Math.round(d.y)} ${Math.round(d.width)}x${Math.round(d.height)}` : 'missing');
    ck(tag, `${drawer} does not cover the instruments`, !overlaps(d, instruments));
    ck(tag, `${drawer} does not cover the titlebar`, !overlaps(d, titlebar));
    ck(tag, `${drawer} does not cover the time bar`, !overlaps(d, timebar));
    await closeAny();
  }

  // ── nothing escapes the viewport, with a drawer open ─────────────────
  await open('dock-keyboard');
  const escaped = await p.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('.hud-drawer, .hud-dock, .titlebar, .timebar, .instruments')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0) continue;
      if (r.left < -1 || r.top < -1 || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) {
        out.push(`${el.className}:${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.right)},${Math.round(r.bottom)}`);
      }
    }
    return out;
  });
  ck(tag, 'nothing escapes the viewport with a drawer open',
    escaped.length === 0, escaped.join(' | '));

  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ck(tag, 'no horizontal page overflow', overflow <= 0, `${overflow}px`);
  await closeAny();

  // ── the instruments stay centred and uncovered ───────────────────────
  if (instruments) {
    const centre = instruments.x + instruments.width / 2;
    ck(tag, 'six-pack is centred on the viewport',
      Math.abs(centre - w / 2) < Math.max(14, w * 0.02),
      `centre ${Math.round(centre)} vs ${w / 2}`);
    ck(tag, 'six-pack fits across the screen',
      instruments.x >= -1 && instruments.x + instruments.width <= w + 1,
      `${Math.round(instruments.width)}px wide in ${w}px`);
    ck(tag, 'six gauges in one row', (await p.locator('.gauge').count()) === 6);
  }

  /*
    The dark-panel hint used to sit INSIDE the instrument frame, across the
    attitude indicator — a message about the gauges being unreadable,
    covering the gauge a pilot reads first.
  */
  const hint = await box('[data-testid="panel-dark-hint"]');
  if (hint && instruments) {
    ck(tag, 'the dark-panel hint sits ABOVE the gauges, not across them',
      hint.y + hint.height <= instruments.y + 1,
      `hint ends ${Math.round(hint.y + hint.height)}, gauges start ${Math.round(instruments.y)}`);
  }

  // ── the panels still WORK after being moved into drawers ─────────────
  await open('dock-controls');

  await p.locator('[data-testid="drawer-controls"]').getByRole('button', { name: '20°' }).click();
  await p.waitForTimeout(260);
  const flap = await p.evaluate(() => window.__sim.controls.flap);
  ck(tag, 'flap detent still commands the aircraft', Math.abs(flap - 2 / 3) < 0.02,
    `flap ${flap.toFixed(3)}`);
  await p.locator('[data-testid="drawer-controls"]').getByRole('button', { name: '0°', exact: true }).click();

  const pbBefore = await p.evaluate(() => window.__sim.controls.parkingBrake);
  await p.locator('[data-testid="drawer-controls"]').getByRole('button', { name: /PARK SET|RELEASED/ }).click();
  await p.waitForTimeout(260);
  const pbAfter = await p.evaluate(() => window.__sim.controls.parkingBrake);
  ck(tag, 'parking brake still toggles', pbBefore !== pbAfter, `${pbBefore} -> ${pbAfter}`);
  await closeAny();

  await open('dock-audio');
  await expandInner('drawer-audio');
  const sliders = await p.locator('[data-testid="drawer-audio"] input[type="range"]').count();
  ck(tag, 'audio mixer sliders are present', sliders >= 3, `${sliders} sliders`);
  await closeAny();

  await open('dock-checklist');
  await expandInner('drawer-checklist');
  await p.waitForFunction(
    () => document.querySelectorAll('.checklist-items > li').length > 0,
    null, { timeout: 10_000 },
  ).catch(() => {});
  const items = await p.locator('.checklist-items > li').count();
  ck(tag, 'checklist still evaluates', items > 0, `${items} items`);
  await closeAny();

  await open('dock-telemetry');
  await expandInner('drawer-telemetry');
  // Wait for a number rather than sleeping for one.
  await p.waitForFunction(() => {
    const d = document.querySelector('[data-testid="drawer-telemetry"]');
    return d && /\d/.test(d.innerText);
  }, null, { timeout: 8000 }).catch(() => {});
  const teleText = await p.locator('[data-testid="drawer-telemetry"]').innerText();
  ck(tag, 'telemetry still reading', /\d/.test(teleText));
  ck(tag, 'no text is clipped out of the drawer', await p.evaluate(() => {
    const d = document.querySelector('.hud-drawer-body');
    return !d || d.scrollWidth <= d.clientWidth + 1;
  }));
  await closeAny();

  // ── the tooltip must never be clipped ────────────────────────────────
  await p.locator('[data-testid="dock-weather"]').hover();
  await p.waitForTimeout(320);
  const tipVisible = await p.evaluate(() => {
    const t = document.querySelector('.hud-dock-btn:hover .hud-dock-tip');
    if (!t) return 'none';
    if (getComputedStyle(t).display === 'none') return 'hidden-by-design';
    const r = t.getBoundingClientRect();
    return (r.left >= -1 && r.right <= innerWidth + 1) ? 'ok' : 'clipped';
  });
  /*
    Tooltips are deliberately suppressed below 760 px — beside a 36 px
    button there is nowhere for them to go — so "hidden-by-design" passes.
  */
  ck(tag, 'tooltip is readable and not clipped',
    tipVisible === 'ok' || tipVisible === 'hidden-by-design', tipVisible);

  ck(tag, 'no page errors', errs.length === 0, errs.slice(0, 2).join(' | '));

  await p.screenshot({ path: `test-results/layout-${name}-${w}x${h}.png` });
  await p.close();
  console.log('');
}

await b.close();
await server.stop();
console.log(failures ? `${failures} FAILURES` : 'ALL LAYOUT CHECKS PASSED');
process.exit(failures ? 1 : 0);
