/**
 * RENDER PROFILING BASELINE — measure before optimising, and before adding
 * anything that moves.
 *
 * ── WHY THIS RUNS BEFORE AI TRAFFIC ──
 * Traffic is the first feature that adds continuously-moving, continuously-
 * drawn objects to the scene. Adding it without a baseline means that if the
 * frame rate is bad afterwards, nobody can say whether traffic caused it or
 * merely revealed something that was already there.
 *
 * ── THE NUMBERS THIS PRODUCES ARE RELATIVE, NOT ABSOLUTE ──
 * Playwright drives Chromium with `--use-angle=swiftshader`, which is a
 * SOFTWARE rasteriser. It has no GPU behind it at all.
 *
 * That makes the absolute FPS here meaningless as a prediction of what the
 * user sees — it will be far lower. What it IS good for:
 *
 *   - comparing airports to each other (OMDB vs KHAF) on identical hardware
 *   - comparing day to night, cockpit to chase
 *   - counting draw calls, triangles, materials and programs, which are
 *     hardware-independent and are what actually drive GPU cost
 *   - finding CPU-side per-frame work, which software rendering exaggerates
 *     but does not invent
 *
 * Any claim of the form "the user gets N FPS" must NOT be made from this.
 *
 *   node scripts/perf-test/profile-render.mjs
 */
import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';

const AIRPORTS = ['KHAF', 'LOWI', 'OMDB'];
const CAMERAS = ['chase', 'cockpit'];

/** Seconds of settled running to average over, per condition. */
const SAMPLE_SEC = 6;

/** UTC hours to force for the day and night passes. */
const CONDITIONS = [
  { name: 'day', utcHour: null },      // whatever local noon is, set per airport
  { name: 'night', utcHour: null },
];

const rows = [];

/**
 * Force the scene's clock by rewriting the weather snapshot's valid time.
 *
 * The sun, the daylight model and every light in the simulator read that one
 * field, so moving it moves the whole world's idea of what time it is. It is
 * a dev-harness liberty — nothing in production mutates a snapshot — but it
 * is the only way to measure the night path without waiting for night.
 */
async function forceLocalHour(page, localHour) {
  return page.evaluate((hour) => {
    const snap = window.__weather?.snapshot;
    if (!snap?.position || !snap?.time) return null;

    // Local mean time from longitude, so "14:00" means 14:00 AT THE FIELD.
    const lonOffsetMs = (snap.position.lonDeg / 15) * 3_600_000;
    const d = new Date(Date.now());
    d.setUTCHours(0, 0, 0, 0);
    const target = d.getTime() + hour * 3_600_000 - lonOffsetMs;

    snap.time.validTimeMs = target;
    return target;
  }, localHour);
}

async function measure(page, label) {
  await page.evaluate(() => window.__resetFrameSamples?.());
  await page.waitForTimeout(SAMPLE_SEC * 1000);
  const stats = await page.evaluate(() => window.__renderStats?.() ?? null);
  if (!stats) return null;

  const extra = await page.evaluate(() => ({
    nightness: window.__nightness ?? null,
    terrainMeshes: window.__terrainStats?.()?.terrainMeshes ?? null,
  }));

  return { label, ...stats, ...extra };
}

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: [
    '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl',
    '--ignore-gpu-blocklist', '--mute-audio',
  ],
});

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  for (const icao of AIRPORTS) {
    process.stdout.write(`\n[PERF] ${icao} — loading…\n`);

    await page.goto(server.url, { waitUntil: 'domcontentloaded' });

    /*
      The landing screen comes first. Clicking through it rather than
      bypassing it keeps this measuring the path a user actually takes —
      and if the entry button ever moves, this fails loudly instead of
      quietly profiling an empty scene.
    */
    const enter = page.locator('[data-testid="play-in-browser"]');
    if (await enter.count()) await enter.click();

    await page.locator(`[data-testid="airport-card-${icao}"]`).click({ timeout: 30_000 });
    await page.locator('[data-testid="continue-to-simulator"]').click();

    await page.waitForFunction(
      (target) => window.__selectedAirport?.icao === target && window.__sim?.ready === true,
      icao,
      { timeout: 90_000 },
    );

    // Let terrain and weather settle, or the first sample measures loading.
    await page.waitForFunction(() => window.__weather?.snapshot != null, null, { timeout: 40_000 })
      .catch(() => {});
    await page.waitForFunction(
      () => (window.__terrainStats?.()?.terrainMeshes ?? 0) >= 6,
      null,
      { timeout: 40_000 },
    ).catch(() => {});
    await page.waitForTimeout(4000);

    for (const condition of CONDITIONS) {
      const localHour = condition.name === 'day' ? 13 : 1;
      await forceLocalHour(page, localHour);
      // The lighting easing has a multi-second time constant; let it arrive.
      await page.waitForTimeout(6000);

      for (const camera of CAMERAS) {
        await page.evaluate((m) => window.__flightTestBridge?.setCamera(m), camera);
        await page.waitForTimeout(1500);

        const r = await measure(page, `${icao} ${condition.name} ${camera}`);
        if (r) {
          rows.push({ icao, condition: condition.name, camera, ...r });
          process.stdout.write(
            `  ${condition.name.padEnd(5)} ${camera.padEnd(7)} `
            + `fps ${r.fpsMedian.toFixed(1).padStart(5)} (1% low ${r.fps1pcLow.toFixed(1).padStart(5)})  `
            + `draws ${String(r.drawCalls).padStart(4)}  `
            + `tris ${String(Math.round(r.triangles / 1000)).padStart(5)}k  `
            + `meshes ${r.meshesVisible}/${r.meshesInScene}  `
            + `mats ${r.distinctMaterials}  progs ${r.programs}\n`,
          );
        }
      }
    }
  }

  // ── summary ───────────────────────────────────────────────────────────────
  process.stdout.write('\n');
  process.stdout.write('AIRPORT  COND   CAMERA   FPS med  1% low  DRAWS   TRIS   MESHES  MATS  PROGS\n');
  process.stdout.write('-------  -----  -------  -------  ------  -----  -----  ------  ----  -----\n');
  for (const r of rows) {
    process.stdout.write(
      `${r.icao.padEnd(8)} ${r.condition.padEnd(6)} ${r.camera.padEnd(8)} `
      + `${r.fpsMedian.toFixed(1).padStart(7)} ${r.fps1pcLow.toFixed(1).padStart(7)} `
      + `${String(r.drawCalls).padStart(6)} ${String(Math.round(r.triangles / 1000)).padStart(5)}k `
      + `${String(r.meshesVisible).padStart(7)} ${String(r.distinctMaterials).padStart(5)} `
      + `${String(r.programs).padStart(6)}\n`,
    );
  }

  if (pageErrors.length) {
    process.stdout.write(`\n[PERF] page errors:\n${pageErrors.slice(0, 5).map((e) => `  ${e}`).join('\n')}\n`);
  }

  process.stdout.write(
    '\n[PERF] NOTE: rendered by SwiftShader (software). Absolute FPS is NOT\n'
    + '       what a user with a GPU sees. Draw calls, triangles, materials and\n'
    + '       programs are hardware-independent and are the figures to act on.\n',
  );

  console.log(`\n__PERF_JSON__${JSON.stringify(rows)}`);
} finally {
  await browser.close();
  await server.stop();
}
