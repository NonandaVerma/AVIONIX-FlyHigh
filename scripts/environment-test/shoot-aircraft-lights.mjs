import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';
import { sunTimesLocal } from '../../src/environment/solarPosition.js';

const KHAF = { lat: 37.5134, lon: -122.5010 };
const day = Math.floor(Date.now() / 86400000) * 86400000 + 86400000;
const { sunsetMs } = sunTimesLocal(KHAF.lat, KHAF.lon, day + 43200000);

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
await page.waitForTimeout(3000);
await page.evaluate((t) => window.__weather.time.setMode('forecast', { targetEpochMs: t }),
  sunsetMs + 150 * 60000);
await page.waitForTimeout(15000);

const amps = () => page.evaluate(() => window.__sim.current[window.__T.BUS_AMPS]);

await page.evaluate(() => window.__sim.setControls({ master: 1, panelLights: 1 }));
await page.waitForTimeout(1500);
const base = await amps();

await page.evaluate(() => window.__sim.setControls({
  beacon: 1, navLights: 1, strobe: 1, taxiLight: 1, landingLight: 1 }));
await page.waitForTimeout(2000);
const lit = await amps();
check('exterior lights draw real current from the bus',
  lit > base + 15, `${base.toFixed(1)} A -> ${lit.toFixed(1)} A with all lights on`);

await page.screenshot({ path: 'test-results/aircraft-lights-night.png' });

// An orbit view, to see the ramp lighting and the beacon rather than only
// what is in front of the nose.
await page.evaluate(() => window.__sim.setControls({ landingLight: 0, taxiLight: 0 }));
await page.keyboard.press('KeyC');
await page.keyboard.press('KeyC');
await page.waitForTimeout(2500);
await page.screenshot({ path: 'test-results/airport-night-ramp.png' });

await page.evaluate(() => window.__sim.setControls({ master: 0 }));
await page.waitForTimeout(1500);
check('master off kills them all', (await amps()) === 0 || (await amps()) < base,
  `${(await amps()).toFixed(1)} A`);

await browser.close();
await server.stop();
console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
