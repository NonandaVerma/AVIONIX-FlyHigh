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
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
page.on('pageerror', (e) => console.log('PAGEERROR:', e.message));
await page.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => document.querySelector('.pill')?.textContent?.trim() === 'ready', null, { timeout: 90000 });
await page.waitForTimeout(3000);
await page.evaluate((t) => window.__weather.time.setMode('forecast', { targetEpochMs: t }),
  sunsetMs + 150 * 60000);
await page.waitForTimeout(15000);

check('there are six light switches on the HUD',
  await page.locator('[data-testid^="light-"]').count() === 6);

const hint = () => page.textContent('[data-testid="panel-dark-hint"]').catch(() => null);
check('with no power the hint names the MASTER, not the L key',
  (await hint())?.includes('master'), `"${(await hint() ?? '').trim()}"`);

// Click the switches rather than using keys — this is the discoverable path.
for (const k of ['beacon', 'navLights', 'strobe', 'taxiLight', 'landingLight', 'panelLights']) {
  await page.click(`[data-testid="light-${k}"]`);
}
await page.waitForTimeout(800);
const onCount = await page.locator('[data-testid^="light-"][data-on="1"]').count();
check('clicking them turns them on', onCount === 6, `${onCount}/6 lit`);
check('and they show as UNPOWERED while the master is off',
  await page.locator('.lights-seg button.unpowered').count() === 6);

/*
  The MASTER is set through the real input path, not `window.__sim`.

  `simulation.setControls` writes straight to the worker; the store mirror
  that the HUD renders from is updated by `aircraftControls.setControls`. A
  first version of this test used the worker path, so the aeroplane really was
  powered while the HUD still showed every switch unpowered — a failure of the
  test, not of the panel.
*/
await page.mouse.click(800, 450);
await page.keyboard.press('KeyM');
await page.waitForTimeout(1500);
check('master on clears the unpowered styling',
  await page.locator('.lights-seg button.unpowered').count() === 0);
check('and the dark-panel hint is gone',
  await page.locator('[data-testid="panel-dark-hint"]').count() === 0);

await page.screenshot({ path: 'test-results/lights-ui-night.png' });

// Orbit, close in, to judge the aeroplane's own lights rather than the runway.
await page.keyboard.press('KeyC');
await page.keyboard.press('KeyC');
await page.waitForTimeout(2500);
await page.screenshot({ path: 'test-results/lights-aircraft-orbit.png' });
await browser.close();
await server.stop();
console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
