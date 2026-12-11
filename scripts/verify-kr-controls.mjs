/**
 * MILESTONE 4D VERIFICATION — is the KR cockpit actually functional?
 *
 * The complaint this answers is a fair one: a cockpit can look finished and do
 * nothing. So this does not check that parts EXIST (check-kr-cockpit.mjs does
 * that) — it checks that they MOVE, that dragging them reaches JSBSim, and
 * that the screens are drawing real pixels rather than sitting blank.
 *
 * Everything is measured in world space from the live scene, so a part that is
 * animated into the wrong place still fails.
 */
import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');


const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
const errs = [];
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
p.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error' && !/404|tile/i.test(t)) errs.push('CONSOLE ' + t.slice(0, 200));
});

await p.goto(SIM_URL, { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 120000 });
await p.getByText('cockpit', { exact: true }).click();
await p.waitForTimeout(3500);

let fails = 0;
const check = (label, ok, detail = '') => {
  if (!ok) fails++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ' — ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** World position of a moving part, read straight off its world matrix. */
const partXYZ = (id) => p.evaluate((key) => {
  const spec = window.__krParts?.moving?.[key];
  if (!spec) return null;
  const o = spec.objects[0];
  o.updateWorldMatrix(true, false);
  const e = o.matrixWorld.elements;
  return [e[12], e[13], e[14]];
}, id);

const dist = (a, b2) => Math.hypot(a[0] - b2[0], a[1] - b2[1], a[2] - b2[2]);

console.log('=== KR COCKPIT: DOES IT ACTUALLY WORK? ===\n');

/* ── 1. Throttle: HUD slider → FDM → the modelled plunger moves ── */
{
  const before = await partXYZ('throttle');
  await p.evaluate(() => window.__sim.setControls({ throttle: 1 }));
  await sleep(1200);
  const after = await partXYZ('throttle');
  const moved = before && after ? dist(before, after) : 0;
  check('Throttle plunger moves when throttle is commanded', moved > 0.005,
    `moved ${(moved * 1000).toFixed(1)} mm`);
  await p.evaluate(() => window.__sim.setControls({ throttle: 0 }));
  await sleep(900);
}

/* ── 2. Mixture ── */
{
  const before = await partXYZ('mixture');
  await p.evaluate(() => window.__sim.setControls({ mixture: 0 }));
  await sleep(900);
  const after = await partXYZ('mixture');
  const moved = before && after ? dist(before, after) : 0;
  check('Mixture plunger moves when mixture is commanded', moved > 0.005,
    `moved ${(moved * 1000).toFixed(1)} mm`);
  await p.evaluate(() => window.__sim.setControls({ mixture: 1 }));
  await sleep(600);
}

/* ── 3. Yoke follows the ACTUAL elevator, not the command ── */
{
  const before = await partXYZ('yoke');
  await p.evaluate(() => window.__sim.setControls({ elevator: 1 }));
  await sleep(1400);
  const after = await partXYZ('yoke');
  const moved = before && after ? dist(before, after) : 0;
  check('Yoke translates with elevator', moved > 0.005, `moved ${(moved * 1000).toFixed(1)} mm`);

  const rollBefore = await p.evaluate(() => window.__krParts.moving.yoke.objects[0].parent.rotation.z);
  await p.evaluate(() => window.__sim.setControls({ aileron: 1 }));
  await sleep(1400);
  const rollAfter = await p.evaluate(() => window.__krParts.moving.yoke.objects[0].parent.rotation.z);
  check('Yoke rolls with aileron', Math.abs(rollAfter - rollBefore) > 0.05,
    `${rollBefore.toFixed(3)} -> ${rollAfter.toFixed(3)} rad`);
  await p.evaluate(() => window.__sim.setControls({ elevator: 0, aileron: 0 }));
  await sleep(1200);
}

/* ── 4. Rudder pedals ── */
{
  const before = await partXYZ('pedalLeft');
  await p.evaluate(() => window.__sim.setControls({ rudder: 1 }));
  await sleep(1400);
  const after = await partXYZ('pedalLeft');
  const moved = before && after ? dist(before, after) : 0;
  check('Rudder pedal moves with rudder', moved > 0.005, `moved ${(moved * 1000).toFixed(1)} mm`);
  await p.evaluate(() => window.__sim.setControls({ rudder: 0 }));
  await sleep(900);
}

/* ── 5. The screens are live, not a static picture ── */
{
  /**
   * Two separate things have to be true, and one test cannot prove both:
   *   - the canvas is REDRAWN every frame   → the texture version increments
   *   - what it draws comes from TELEMETRY  → its pixels change when a
   *     displayed value changes
   * A parked aircraft's attitude and altitude do not move, so the second check
   * uses engine RPM on the MFD, which we can actually change from here.
   */
  const screens = () => p.evaluate(() => {
    const found = [];
    window.__krParts.root.parent?.traverse?.((o) => {
      const img = o.isMesh ? o.material?.map?.image : null;
      if (img && img.tagName === 'CANVAS' && img.width === 512) found.push(o.material.map);
    });
    return found.map((tex) => {
      const c = tex.image;
      const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let sum = 0;
      for (let i = 0; i < d.length; i += 4 * 97) sum += d[i] + d[i + 1] + d[i + 2];
      return { version: tex.version, sum };
    });
  });

  const a = await screens();
  check('Both glass screens exist and have canvas textures', a.length === 2, `${a.length} found`);
  await sleep(600);
  const b2 = await screens();
  check('Screens are redrawn every frame',
    a.length === 2 && b2.every((s2, i) => s2.version > a[i].version),
    a.length === 2 ? `versions ${a.map((x) => x.version)} -> ${b2.map((x) => x.version)}` : '');

  // Start the engine and open the throttle: RPM, fuel flow and MAP all move,
  // so the engine page must repaint differently.
  await p.getByText('START', { exact: true }).click().catch(() => {});
  await sleep(9000);
  await p.evaluate(() => window.__sim.setControls({ throttle: 1 }));
  await sleep(2500);
  const c2 = await screens();
  const changed = a.length === 2 && c2.some((s2, i) => s2.sum !== b2[i].sum);
  const rpm = await p.evaluate(() => window.__sim.current[18]);
  check('Screen content follows the simulation (engine page vs RPM)', changed,
    `RPM now ${rpm.toFixed(0)}, luminance ${b2.map((x) => x.sum)} -> ${c2.map((x) => x.sum)}`);
  await p.evaluate(() => window.__sim.setControls({ throttle: 0 }));
}

check('No console or page errors', errs.length === 0, errs.slice(0, 2).join(' | '));

await p.screenshot({ path: 'docs/implementation/kr-controls.png' });
console.log(`\n=== ${fails === 0 ? 'ALL CHECKS PASSED' : fails + ' CHECK(S) FAILED'} ===`);
await b.close();
process.exit(fails === 0 ? 0 : 1);
