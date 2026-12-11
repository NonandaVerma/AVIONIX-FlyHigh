/**
 * Measure rendering cost per camera mode, from the renderer itself.
 *
 * Counting meshes in an asset tells you what the asset contains; it does not
 * tell you what the GPU was asked to draw. Only `WebGLRenderer.info` does, and
 * that is what this reports — alongside a median and 1%-low frame time
 * sampled over several seconds of real rendering, because a mean FPS hides
 * exactly the stutter that makes a simulator feel bad.
 *
 * Run before and after any optimisation. The numbers go in
 * docs/implementation/cockpit-performance-and-inputs.md.
 */
import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');


const MODES = ['cockpit', 'chase', 'orbit', 'free'];
const SAMPLE_MS = 6000;

const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });

await p.goto(SIM_URL, { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 120000 });
await p.waitForFunction(() => typeof window.__renderStats === 'function', null, { timeout: 30000 });
// Let terrain tiles settle, so we measure the cockpit and not the streamer.
await p.waitForTimeout(12000);

const rows = [];
for (const mode of MODES) {
  await p.getByText(mode, { exact: true }).click();
  await p.waitForTimeout(2500);
  await p.evaluate(() => window.__resetFrameSamples());
  await p.waitForTimeout(SAMPLE_MS);
  const s = await p.evaluate(() => window.__renderStats());
  rows.push({ mode, ...s });
}

const col = (v, w) => String(v).padStart(w);
console.log('mode      draws   tris(k)  progs  meshes vis/all  mats   FPS med  FPS 1%low');
for (const r of rows) {
  console.log(
    r.mode.padEnd(9) +
    col(r.drawCalls, 5) + col((r.triangles / 1000).toFixed(0), 10) + col(r.programs, 7) +
    col(`${r.meshesVisible}/${r.meshesInScene}`, 13) + col(r.distinctMaterials, 6) +
    col(r.fpsMedian.toFixed(1), 10) + col(r.fps1pcLow.toFixed(1), 11),
  );
}
console.log('\ngeometries', rows[0].geometries, '· textures', rows[0].textures);

await b.close();
