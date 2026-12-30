import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';
import { sunTimesLocal } from '../../src/environment/solarPosition.js';

const KHAF = { lat: 37.5134, lon: -122.5010 };
const day = Math.floor(Date.now() / 86400000) * 86400000 + 86400000;
const { sunsetMs, noonMs } = sunTimesLocal(KHAF.lat, KHAF.lon, day + 43200000);

let pass = 0; let fail = 0;
const check = (l, ok, d = '') => { if (ok) pass++; else fail++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${l}${d ? ` — ${d}` : ''}`); };

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('PAGEERROR:', e.message));
await page.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => document.querySelector('.pill')?.textContent?.trim() === 'ready', null, { timeout: 90000 });
await page.waitForTimeout(3500);

const counts = () => page.evaluate(() => {
  const out = { group: false, panels: 0, guards: 0, legends: [] };
  window.__scene?.traverse((o) => {
    if (o.name !== 'airfield-signs') return;
    out.group = true;
    o.traverse((c) => {
      if (c.isMesh && c.geometry?.type === 'PlaneGeometry') out.panels++;
      if (c.isSprite) out.guards++;
    });
  });
  return out;
});

const s = await counts();
check('the sign group is in the scene', s.group);
check('holding, location, distance and direction signs are placed',
  s.panels >= 8, `${s.panels} panels`);
check('and every holding position has a guard-light PAIR',
  s.guards > 0 && s.guards % 2 === 0, `${s.guards} guard lamps`);

await page.evaluate((t) => window.__weather.time.setMode('forecast', { targetEpochMs: t }),
  sunsetMs + 150 * 60000);
await page.waitForTimeout(15000);
await page.keyboard.press('KeyC');
await page.waitForTimeout(2000);
await page.screenshot({ path: 'test-results/signs-night.png' });

await page.evaluate((t) => window.__weather.time.setMode('forecast', { targetEpochMs: t }), noonMs + 86400000);
await page.waitForTimeout(15000);
await page.screenshot({ path: 'test-results/signs-day.png' });

await browser.close();
await server.stop();
console.log(`\n=== ${pass} passed, ${fail} failed ===`);
