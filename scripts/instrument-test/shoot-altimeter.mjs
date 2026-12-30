/**
 * Screenshot the altimeters at several Kollsman settings, for a human eye.
 *
 * The unit tests prove the NUMBERS agree. They cannot prove the subscale is
 * legible, sits where a pilot looks, or does not cover a needle — which is
 * the half of an instrument fix that only a person can judge.
 *
 *   node scripts/instrument-test/shoot-altimeter.mjs
 */
import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
// High DPI so the subscale digits are legible when the gauge is cropped out.
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 4 });
await page.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => document.querySelector('.pill')?.textContent?.trim() === 'ready', null, { timeout: 90000 },
);
await page.waitForTimeout(2500);

for (const baro of [29.92, 30.42, 28.92]) {
  await page.evaluate((b) => window.__avionics.setBaro(b), baro);
  await page.waitForTimeout(900);
  const reading = await page.evaluate(() => {
    const T = window.__T; const t = window.__sim.current;
    const trueFt = t[T.ALT_MSL] / 0.3048;
    return { baro: window.__avionics.baroInHg, trueFt, indicatedFt: trueFt + (window.__avionics.baroInHg - 29.92) * 1000 };
  });
  console.log(`  baro ${reading.baro.toFixed(2)}  true ${reading.trueFt.toFixed(0)} ft  `
    + `-> indicated ${reading.indicatedFt.toFixed(0)} ft`);
  // The ALTITUDE tile alone — the whole strip renders the subscale too small
  // to judge, which defeats the point of a screenshot meant for a human eye.
  const cells = await page.$$('.gauge-cell');
  let shot = null;
  for (const c of cells) {
    const label = (await c.innerText()).trim().toUpperCase();
    if (label.includes('ALTITUDE')) { shot = c; break; }
  }
  await (shot ?? page).screenshot({ path: `test-results/altimeter-${baro.toFixed(2)}.png` });
}
await browser.close();
await server.stop();
console.log('\nwrote test-results/altimeter-*.png');
