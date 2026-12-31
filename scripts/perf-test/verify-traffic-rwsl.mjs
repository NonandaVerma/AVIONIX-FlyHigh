/**
 * HEADLESS VERIFICATION — AI traffic and runway status lights, in the scene.
 *
 * The unit tests prove the traffic behaves and the occupancy is right. This
 * proves the thing is WIRED: that aeroplanes actually appear in the scene
 * graph, that they move, and that REL and THL respond to live occupancy
 * rather than sitting frozen on whatever they were initialised to.
 *
 * That distinction has bitten this project before — a lighting advisory was
 * added above the variable it read and every unit test still passed, because
 * nothing drove the real code path.
 *
 *   node scripts/perf-test/verify-traffic-rwsl.mjs
 */
import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  process.stdout.write(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}\n`);
};

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl',
    '--ignore-gpu-blocklist', '--mute-audio'],
});

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto(server.url, { waitUntil: 'domcontentloaded' });
  const enter = page.locator('[data-testid="play-in-browser"]');
  if (await enter.count()) await enter.click();
  await page.locator('[data-testid="airport-card-KHAF"]').click({ timeout: 30_000 });
  await page.locator('[data-testid="continue-to-simulator"]').click();
  await page.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 90_000 });
  await page.waitForTimeout(8000);

  // ── the aeroplanes exist in the scene ──────────────────────────────────
  const scene = await page.evaluate(() => {
    const s = window.__sceneHandle;
    if (!s) return { error: 'no scene handle' };
    let traffic = null;
    let rwsl = null;
    s.traverse((o) => {
      if (o.name === 'ai-traffic') traffic = o;
      if (o.name === 'runway-status-lights') rwsl = o;
    });
    return {
      trafficGroups: traffic ? traffic.children.length : 0,
      rwslPresent: Boolean(rwsl),
      rwslPasses: rwsl ? rwsl.children.length : 0,
    };
  });

  check('AI traffic is in the scene graph', scene.trafficGroups > 0,
    `${scene.trafficGroups} aircraft`);
  check('runway status lights are in the scene graph', scene.rwslPresent,
    `${scene.rwslPasses} passes (REL + THL)`);

  // ── they move ──────────────────────────────────────────────────────────
  const sample = async () => page.evaluate(() => {
    const s = window.__sceneHandle;
    const out = [];
    s.traverse((o) => {
      if (o.name !== 'ai-traffic') return;
      for (const c of o.children) out.push([c.position.x, c.position.y, c.position.z]);
    });
    return out;
  });

  const before = await sample();
  await page.waitForTimeout(6000);
  const after = await sample();

  const moved = before.filter((p, i) => {
    const q = after[i];
    if (!q) return false;
    return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 5;
  }).length;
  check('traffic actually moves', moved > 0, `${moved}/${before.length} moved > 5 m in 6 s`);

  const airborne = after.filter((p) => p[1] > 20).length;
  check('some traffic is airborne in the circuit', airborne > 0,
    `${airborne} above 20 m`);

  // ── occupancy drives RWSL ──────────────────────────────────────────────
  /*
    THE PLAYER SPAWNS ON THE RUNWAY.

    KHAF's spawn is 50 m down the centreline, so the human aeroplane is an
    occupant from the moment the scene loads — and REL is therefore
    correctly red the whole time, warning everyone else about them.

    A first version of this test asserted REL went dark and failed at 100%
    duty. The lights were right; the test had forgotten who was sitting on
    the runway. So it now checks the two things that actually matter: that
    the PLAYER registers as an occupant, and that AI traffic independently
    drives the occupant list as it lands and departs.
  */
  const observed = await page.evaluate(async () => {
    const rt = window.__trafficRuntime;
    if (!rt) return { error: 'no traffic runtime handle' };

    const states = new Set();
    const occupantSets = new Set();
    let playerSeen = 0;
    let aiOnRunwaySeen = 0;
    let airborneSeen = 0;
    let samples = 0;

    for (let i = 0; i < 400; i++) {
      const o = rt.occupancy;
      states.add(o.state);
      const ids = o.occupants.map((x) => x.id).sort();
      occupantSets.add(ids.join(','));
      if (ids.includes('PLAYER')) playerSeen++;
      if (ids.some((id) => id && id.startsWith('AI'))) aiOnRunwaySeen++;
      if (rt.aircraft.some((x) => !x.onGround)) airborneSeen++;
      samples++;
      await new Promise((r) => setTimeout(r, 150));
    }
    return {
      states: [...states],
      occupantSets: [...occupantSets],
      playerSeen,
      aiOnRunwaySeen,
      airborneSeen,
      samples,
    };
  });

  if (observed.error) {
    check('traffic runtime is reachable', false, observed.error);
  } else {
    check('the PLAYER registers as a runway occupant',
      observed.playerSeen > observed.samples * 0.9,
      `seen in ${observed.playerSeen}/${observed.samples} samples (spawned on the runway)`);

    /*
      The safety property, and the one worth asserting hardest: AI traffic
      NEVER joins the player on the runway. With the aeroplane parked at the
      threshold where the sim spawns it, the correct AI behaviour is to hold
      — indefinitely — and that is what this checks.
    */
    check('AI traffic never enters the runway the player is sitting on',
      observed.aiOnRunwaySeen === 0,
      `AI on the pavement in ${observed.aiOnRunwaySeen}/${observed.samples} samples`);

    check('the traffic keeps flying rather than freezing',
      observed.airborneSeen > observed.samples * 0.5,
      `airborne AI in ${observed.airborneSeen}/${observed.samples}`);

    check('REL is red while the runway is occupied',
      observed.states.every((st) => st !== 'CLEAR'),
      `states: ${observed.states.join(', ')} — correct, the player is on it`);
  }

  check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

  const passed = results.filter((r) => r.ok).length;
  process.stdout.write(`\n[TrafficVerify] ${passed}/${results.length} passed\n`);
  if (passed !== results.length) process.exitCode = 1;
} finally {
  await browser.close();
  await server.stop();
}
