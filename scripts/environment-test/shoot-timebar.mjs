/**
 * Verify the time bar says the right thing at several times of day.
 *
 * Reads the DOM rather than the model, so it proves what the pilot actually
 * sees — including that the phase label agrees with the sky.
 */
import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';
import { sunTimesLocal, solarPosition } from '../../src/environment/solarPosition.js';

const KHAF = { lat: 37.5134, lon: -122.5010 };
const day = Math.floor(Date.now() / 86400000) * 86400000 + 86400000;
const { sunriseMs, sunsetMs, noonMs } = sunTimesLocal(KHAF.lat, KHAF.lon, day + 43200000);

const MOMENTS = [
  ['noon', noonMs, 'DAY'],
  ['sunset', sunsetMs - 2 * 60000, 'DAY'],
  ['civil', sunsetMs + 10 * 60000, 'CIVIL TWILIGHT'],
  ['night', sunsetMs + 160 * 60000, 'NIGHT'],
];

let pass = 0; let fail = 0;
const check = (l, ok, d = '') => {
  if (ok) pass++; else fail++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${l}${d ? ` — ${d}` : ''}`);
};

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => document.querySelector('.pill')?.textContent?.trim() === 'ready', null, { timeout: 90000 },
);
await page.waitForTimeout(3000);

/*
  WAIT for it, do not sample for it.

  The bar renders nothing until the weather engine has reported a position —
  it would rather show no clock than a placeholder one, because a wrong time
  is read as information. An instant check right after "ready" therefore races
  the first snapshot and fails against perfectly correct code.
*/
let barAppeared = true;
try {
  await page.waitForSelector('[data-testid="timebar"]', { timeout: 15000 });
} catch {
  barAppeared = false;
}
check('the time bar appears once the engine reports a position', barAppeared);

for (const [name, ms, expectPhase] of MOMENTS) {
  const r = await page.evaluate((t) => window.__weather.time.setMode('forecast', { targetEpochMs: t }), ms);
  if (!r?.ok) { check(`${name}: clock accepted`, false, r?.reason); continue; }
  await page.waitForTimeout(2200);

  const read = await page.evaluate(() => ({
    local: document.querySelector('[data-testid="timebar-local"]')?.textContent,
    phase: document.querySelector('[data-testid="timebar-phase"]')?.textContent,
    elev: document.querySelector('[data-testid="timebar-elev"]')?.textContent,
    riseset: document.querySelector('[data-testid="timebar-riseset"]')?.textContent?.trim(),
  }));
  const trueElev = solarPosition(KHAF.lat, KHAF.lon, ms).elevationDeg;

  check(`${name}: phase reads ${expectPhase}`, read.phase === expectPhase,
    `shows "${read.phase}" at sun ${trueElev.toFixed(1)} deg`);
  check(`${name}: clock and sunrise/sunset shown`,
    /^\d\d:\d\d$/.test(read.local ?? '') && /↑\d\d:\d\d ↓\d\d:\d\d/.test(read.riseset ?? ''),
    `${read.local} LMT  ${read.riseset}  ${read.elev}`);

  if (name === 'night') await page.screenshot({ path: 'test-results/timebar-night.png' });
  if (name === 'noon') await page.screenshot({ path: 'test-results/timebar-noon.png' });
}

await browser.close();
await server.stop();
console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
