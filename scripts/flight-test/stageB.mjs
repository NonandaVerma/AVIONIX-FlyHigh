/**
 * Stage B — Test control bridge & terrain observability verification.
 *
 * Verifies:
 *  - `window.__flightTestBridge` and `window.__terrainStats` are mounted in DEV
 *  - Real terrain reaches genuine readiness (visibleTiles > 0, terrain raycast hits)
 *  - Bridge acquires axis ownership, commands inputs via existing adapter,
 *    and JSBSim reflects actual responses
 *  - Emergency abort & release restore normal manual control without fighting
 */
import { chromium } from 'playwright-core';
import { ensureDevServer } from './lib/devServer.js';

const server = await ensureDevServer();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });

const errors = [];
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push('CONSOLE: ' + m.text().slice(0, 200));
});

let fails = 0;
const check = (label, ok, detail = '') => {
  if (!ok) fails++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ' — ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await page.goto(server.url, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => window.__sim?.ready === true && !!window.__flightTestBridge && !!window.__terrainStats,
  null,
  { timeout: 60000 },
);

// Wait for real terrain tiles to actually load & become visible (non-arbitrary check)
await page.waitForFunction(
  () => {
    const ts = window.__terrainStats?.();
    return ts && ts.visibleTilesSize > 4 && ts.texturedTerrainMeshes > 0 && ts.downloading === 0 && ts.parsing === 0;
  },
  null,
  { timeout: 60000 },
);

const initial = await page.evaluate(() => ({
  snap: window.__flightTestBridge.getSnapshot(),
  probe: window.__flightTestBridge.probeTerrainAroundAircraft(),
}));

check('Initial aircraft on ground at KHAF', initial.snap.telemetry.onGround && Math.abs(initial.snap.telemetry.latDeg - 37.5134) < 0.01,
  `lat=${initial.snap.telemetry.latDeg.toFixed(5)}, lon=${initial.snap.telemetry.lonDeg.toFixed(5)}, AGL=${initial.snap.telemetry.altAglFt.toFixed(1)} ft`);
check('Real terrain tiles visible and textured', initial.snap.terrainStats.visibleTilesSize > 4 && initial.snap.terrainStats.texturedTerrainMeshes > 0,
  `visible=${initial.snap.terrainStats.visibleTilesSize}, texturedMeshes=${initial.snap.terrainStats.texturedTerrainMeshes}, failed=${initial.snap.terrainStats.failed}`);
check('Terrain raycast hits directly beneath aircraft', initial.probe.samples[0].hit && initial.probe.hits >= 3,
  `${initial.probe.hits}/5 raycasts hit: ${JSON.stringify(initial.probe.samples)}`);

// Acquire autonomous control
const acq = await page.evaluate(() => window.__flightTestBridge.acquire('stage-b-test'));
check('Bridge acquires axis ownership', acq.axisOwners.elevator === 'stage-b-test' && acq.axisOwners.aileron === 'stage-b-test' && acq.axisOwners.rudder === 'stage-b-test');

// Command axes & verify JSBSim actual surface response
await page.evaluate(() => window.__flightTestBridge.setControls({ elevator: 0.5, aileron: -0.4, rudder: 0.3, flap: 1 / 3 }));
await sleep(2500);
const mid = await page.evaluate(() => window.__flightTestBridge.getSnapshot());
check('JSBSim elevator surface responds to bridge command', Math.abs(mid.telemetry.elevatorPos) > 0.2,
  `cmd=${mid.controls.elevator}, actual=${mid.telemetry.elevatorPos.toFixed(3)}`);
check('JSBSim aileron surface responds to bridge command', Math.abs(mid.telemetry.aileronPos) > 0.2,
  `cmd=${mid.controls.aileron}, actual=${mid.telemetry.aileronPos.toFixed(3)}`);
check('JSBSim rudder surface responds to bridge command', Math.abs(mid.telemetry.rudderPos) > 0.15,
  `cmd=${mid.controls.rudder}, actual=${mid.telemetry.rudderPos.toFixed(3)}`);
check('JSBSim flap position responds', mid.telemetry.flapPos > 0.25,
  `cmd=${mid.controls.flap.toFixed(2)}, actual=${mid.telemetry.flapPos.toFixed(3)}`);

// Test manual override protection: simulate a manual HUD slider claim on elevator
await page.evaluate(async () => {
  const { claimAxis } = await import('/src/controls/axisOwnership.js');
  claimAxis('elevator', 'hud-slider');
});
const overrideRes = await page.evaluate(() => window.__flightTestBridge.setControls({ elevator: 0.8, aileron: 0.1 }));
check('Bridge detects manual override and refuses to fight manual axis', overrideRes.manualOverride === true && overrideRes.blockedAxes.includes('elevator'),
  JSON.stringify(overrideRes));

// Test abort & release
const ab = await page.evaluate(() => window.__flightTestBridge.abort('stage-b-abort-check'));
const afterAbort = await page.evaluate(() => window.__flightTestBridge.setControls({ throttle: 0.9 }));
check('Aborted bridge rejects further control commands', ab.aborted && !afterAbort.ok);

const rel = await page.evaluate(() => window.__flightTestBridge.release());
check('Release restores free axis ownership for manual flight', rel.axisOwners.aileron === null && rel.axisOwners.rudder === null);
check('Zero console/page errors', errors.length === 0, errors.join(' | '));

await browser.close();
await server.stop();

console.log(`\n=== STAGE B: ${fails === 0 ? 'ALL CHECKS PASSED' : fails + ' FAILED'} ===`);
process.exit(fails ? 1 : 0);
