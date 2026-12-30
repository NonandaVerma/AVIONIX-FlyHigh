import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';
import { sunTimesLocal } from '../../src/environment/solarPosition.js';

const FIELD = process.env.ICAO === 'OMDB'
  ? { icao: 'OMDB', lat: 25.2528, lon: 55.3644 }
  : { icao: 'KHAF', lat: 37.5134, lon: -122.5010 };
const KHAF = FIELD;
const day = Math.floor(Date.now() / 86400000) * 86400000 + 86400000;
const { sunsetMs } = sunTimesLocal(KHAF.lat, KHAF.lon, day + 43200000);

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('PAGEERROR:', e.message));
await page.goto(`${server.url}?direct=1&airport=${FIELD.icao}`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => document.querySelector('.pill')?.textContent?.trim() === 'ready', null, { timeout: 90000 });
await page.waitForTimeout(3000);

for (const [name, ms] of [['dusk', sunsetMs + 12 * 60000], ['night', sunsetMs + 150 * 60000]]) {
  const r = await page.evaluate((t) => window.__weather.time.setMode('forecast', { targetEpochMs: t }), ms);
  if (!r?.ok) { console.log(name, 'REFUSED', r.reason); continue; }
  await page.waitForTimeout(15000);
  await page.screenshot({ path: `test-results/rwylights-${FIELD.icao}-${name}.png` });
  console.log(`  ${name}: shot`);
}
await browser.close();
await server.stop();
