/**
 * Screenshot the sky through a full day, for a human eye.
 *
 * The unit tests prove the NUMBERS are right — published sunrise times,
 * monotonic brightness, no steps. They cannot prove it LOOKS like dusk, which
 * is the half only a person can judge.
 *
 * ── TWO THINGS THIS SCRIPT LEARNED THE HARD WAY ──
 *
 *  1. `forecast` mode REFUSES a time in the past, because that would be
 *     historical weather and no historical dataset is integrated. The first
 *     version of this script asked for dates in 2024, every request was
 *     declined, and all six screenshots came out identical — at the real
 *     wall-clock time.
 *
 *  2. It ignored the `{ok, reason}` that said so. The mode change is now
 *     checked and the script stops rather than quietly producing six
 *     pictures of the same moment.
 *
 * Moments are derived from the REAL sunrise and sunset for the field, on a
 * day in the near future, so they are meaningful wherever and whenever this
 * is run rather than being hardcoded to one date.
 *
 *   node scripts/environment-test/shoot-daynight.mjs
 */
import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';
import { solarPosition, sunTimes, solarNoon } from '../../src/environment/solarPosition.js';

const KHAF = { lat: 37.5134, lon: -122.5010 };

/** Tomorrow, so every moment is comfortably in the future. */
const dayMs = Math.floor(Date.now() / 86400000) * 86400000 + 86400000;
const { sunriseMs, sunsetMs } = sunTimes(KHAF.lat, KHAF.lon, dayMs + 43200000);
if (sunriseMs == null || sunsetMs == null) {
  console.error('no sunrise/sunset for this field and date');
  process.exit(1);
}

const MIN = 60000;
/*
  Solar noon is FOUND, not averaged. KHAF is 122 degrees west, so the sunrise
  and sunset inside one UTC day belong to different LOCAL days and their
  midpoint lands near local midnight — the first run of this script duly
  produced a "noon" picture of a black sky with the sun 75 degrees down.
*/
const { noonMs } = solarNoon(KHAF.lat, KHAF.lon, sunriseMs + 6 * 3600000);
const nextSunsetMs = sunTimes(KHAF.lat, KHAF.lon, noonMs + 6 * 3600000).sunsetMs ?? sunsetMs;

const MOMENTS = [
  ['1-night', sunriseMs - 180 * MIN],
  ['2-dawn', sunriseMs - 12 * MIN],
  ['3-sunrise', sunriseMs + 4 * MIN],
  ['4-morning', sunriseMs + 150 * MIN],
  ['5-noon', noonMs],
  ['6-sunset', nextSunsetMs - 3 * MIN],
  ['7-dusk', nextSunsetMs + 16 * MIN],
  ['8-night', nextSunsetMs + 150 * MIN],
];

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('PAGEERROR:', e.message));

await page.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => document.querySelector('.pill')?.textContent?.trim() === 'ready', null, { timeout: 90000 },
);
await page.waitForTimeout(3000);
await page.evaluate(() => window.__sim.setControls({ master: 1, avionics: 1 }));

console.log('    moment       sun elev    az   sim time (UTC)        local');
for (const [name, ms] of MOMENTS) {
  const { elevationDeg, azimuthDeg } = solarPosition(KHAF.lat, KHAF.lon, ms);

  const applied = await page.evaluate((target) => {
    const r = window.__weather.time.setMode('forecast', { targetEpochMs: target });
    return r;
  }, ms);
  if (!applied?.ok) {
    console.error(`  ${name}: weather clock REFUSED — ${applied?.reason}`);
    process.exitCode = 1;
    continue;
  }

  /*
    Long enough for the EASING to finish, not just the snapshot.

    Colour and intensity ease with a 4-second time constant so weather
    changes glide rather than snap. Waiting 2.8 s caught every picture
    half-way through the transition — the night shots came out grey and I
    spent a while blaming the sky shader for it.
  */
  await page.waitForTimeout(14000);

  const seen = await page.evaluate(() => window.__weather?.snapshot?.time?.validTimeIso ?? null);
  // KHAF is UTC-8 in winter; shown only so the picture can be sanity-checked.
  const local = new Date(ms - 8 * 3600000).toISOString().slice(11, 16);
  console.log(`  ${name.padEnd(12)}${elevationDeg.toFixed(1).padStart(7)}   ${
    azimuthDeg.toFixed(0).padStart(3)}   ${seen?.slice(0, 16) ?? 'n/a'}   ${local} PST`);

  await page.screenshot({ path: `test-results/daynight-${name}.png` });
}

await browser.close();
await server.stop();
console.log('\nwrote test-results/daynight-*.png');
