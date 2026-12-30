import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';
import { sunTimesLocal } from '../../src/environment/solarPosition.js';

const KHAF = { lat: 37.5134, lon: -122.5010 };
const day = Math.floor(Date.now() / 86400000) * 86400000 + 86400000;
const { sunsetMs } = sunTimesLocal(KHAF.lat, KHAF.lon, day + 43200000);
const nightMs = sunsetMs + 150 * 60000;

let pass = 0; let fail = 0;
const check = (l, ok, d = '') => {
  if (ok) pass++; else fail++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${l}${d ? ` — ${d}` : ''}`);
};

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('PAGEERROR:', e.message));
await page.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => document.querySelector('.pill')?.textContent?.trim() === 'ready', null, { timeout: 90000 });
await page.waitForTimeout(3000);

const filterOf = () => page.evaluate(() =>
  getComputedStyle(document.querySelector('[data-testid="instrument-panel"]')).filter);
const brightness = async () => {
  const f = await filterOf();
  return Number(/brightness\(([\d.]+)\)/.exec(f)?.[1] ?? NaN);
};

const dayB = await brightness();
check('in daylight the panel is at full brightness', Math.abs(dayB - 1) < 0.02, `${dayB}`);

await page.evaluate((t) => window.__weather.time.setMode('forecast', { targetEpochMs: t }), nightMs);
await page.waitForTimeout(3000);

await page.evaluate(() => window.__sim.setControls({ master: 0, panelLights: 0 }));
await page.waitForTimeout(1200);
const darkB = await brightness();
check('at night with no power the panel is dim', darkB < 0.3, `brightness ${darkB}`);
check('and it says so', await page.locator('[data-testid="panel-dark-hint"]').count() === 1);
await page.screenshot({ path: 'test-results/cockpit-dark.png' });

// Lights on, but no electrical power.
await page.evaluate(() => window.__sim.setControls({ panelLights: 1 }));
await page.waitForTimeout(1200);
check('the knob does NOTHING without the bus', (await brightness()) < 0.3,
  `brightness ${await brightness()}`);

await page.evaluate(() => window.__sim.setControls({ master: 1 }));
await page.waitForTimeout(1500);
const litB = await brightness();
check('master on and lights up: the panel is readable', litB > 0.8, `brightness ${litB}`);
check('and the hint is gone', await page.locator('[data-testid="panel-dark-hint"]').count() === 0);
await page.screenshot({ path: 'test-results/cockpit-lit.png' });

check('the L key toggles them', await page.evaluate(async () => {
  const before = window.__sim.controls.panelLights;
  window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyL', bubbles: true }));
  await new Promise((r) => setTimeout(r, 300));
  return window.__sim.controls.panelLights !== before;
}));

await browser.close();
await server.stop();
console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
