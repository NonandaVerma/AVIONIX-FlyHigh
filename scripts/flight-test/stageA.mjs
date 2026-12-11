/**
 * Stage A — Playwright integration, readiness check & native video recording.
 *
 * Verifies:
 *  - Vite + simulator launch cleanly in Chromium (1920x1080)
 *  - JSBSim WASM + Cessna 172P initialise on ground at KHAF
 *  - RealTerrain / tile requests are monitored
 *  - Native Playwright video recording works and saves to artifacts/flight-tests/
 *  - Screenshot capture & FPS measurement while recording
 */
import { chromium } from 'playwright-core';
import { mkdirSync, renameSync, statSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ensureDevServer } from './lib/devServer.js';

const ARTIFACT_DIR = resolve('artifacts/flight-tests');
mkdirSync(ARTIFACT_DIR, { recursive: true });

const server = await ensureDevServer();
console.log(`[Stage A] Dev server at ${server.url} (owned=${server.owned})`);

const realBrowser = await chromium.launch({ channel: 'chrome', headless: true });
const context = await realBrowser.newContext({
  viewport: { width: 1920, height: 1080 },
  recordVideo: {
    dir: ARTIFACT_DIR,
    size: { width: 1920, height: 1080 },
  },
});

const page = await context.newPage();
const pageErrors = [];
const consoleErrors = [];
const tileStats = { terrariumOk: 0, naipOk: 0, failed: [] };

page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200));
});
page.on('response', (r) => {
  const u = r.url();
  if (!/elevation-tiles-prod|nationalmap/.test(u)) return;
  if (r.status() === 200) {
    if (/elevation-tiles/.test(u)) tileStats.terrariumOk++;
    else tileStats.naipOk++;
  } else {
    tileStats.failed.push(`${r.status()} ${u.slice(0, 120)}`);
  }
});
page.on('requestfailed', (req) => {
  const u = req.url();
  if (/elevation-tiles-prod|nationalmap/.test(u)) {
    tileStats.failed.push(`FAILED ${req.failure()?.errorText} ${u.slice(0, 120)}`);
  }
});

const t0 = Date.now();
await page.goto(server.url, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 60000 });
console.log(`[Stage A] JSBSim ready in ${Date.now() - t0} ms`);

// Wait a few seconds for terrain & model load while recording
await page.waitForTimeout(8000);

const perf = await page.evaluate(async () => {
  const renderStats = window.__renderStats?.() ?? null;
  const T = (await import('/src/simulation/telemetry.js')).T;
  const cur = window.__sim.current;
  return {
    renderStats,
    simTime: cur[T.SIM_TIME],
    latDeg: cur[T.LAT] * (180 / Math.PI),
    lonDeg: cur[T.LON] * (180 / Math.PI),
    altMslFt: cur[T.ALT_MSL] * 3.28084,
    altAglFt: cur[T.ALT_AGL] * 3.28084,
    onGround: cur[T.ON_GROUND],
  };
});

const shotPath = resolve(ARTIFACT_DIR, 'stage-a-khaf-ready.png');
await page.screenshot({ path: shotPath });

const video = page.video();
await context.close();
await realBrowser.close();
await server.stop();

const rawVideoPath = await video.path();
const finalVideoPath = resolve(ARTIFACT_DIR, 'stage-a-smoke.webm');
if (existsSync(rawVideoPath) && rawVideoPath !== finalVideoPath) {
  renameSync(rawVideoPath, finalVideoPath);
}
const videoBytes = existsSync(finalVideoPath) ? statSync(finalVideoPath).size : 0;

console.log('[Stage A] Telemetry:', JSON.stringify(perf, null, 2));
console.log('[Stage A] Tiles:', JSON.stringify(tileStats, null, 2));
console.log('[Stage A] Page errors:', pageErrors.length, pageErrors.slice(0, 3));
console.log('[Stage A] Console errors:', consoleErrors.length, consoleErrors.slice(0, 3));
console.log(`[Stage A] Screenshot: ${shotPath}`);
console.log(`[Stage A] Video: ${finalVideoPath} (${(videoBytes / 1024).toFixed(1)} KB)`);
