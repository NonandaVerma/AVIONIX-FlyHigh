/**
 * STAGE 5 VERIFICATION — weather panel and Instructor advisories.
 *
 * Checks what the PILOT can actually see, which is the part that can mislead:
 *   1. The weather card renders in the existing left rail.
 *   2. Every row is tagged with how its value was derived.
 *   3. The source and its age are stated.
 *   4. A fallback is labelled as a fallback, never as weather.
 *   5. Instructor advisories fire on real thresholds, with hysteresis.
 *   6. The existing instructor flight guidance is NOT displaced by weather.
 *
 *   node scripts/weather-test/verify-weather-ui.mjs
 */
import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';

let pass = 0; let fail = 0;
const check = (label, ok, detail = '') => {
  if (ok) pass++; else fail++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ` — ${detail}` : ''}`);
};

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`CONSOLE: ${m.text().slice(0, 200)}`); });

/** Replace the engine snapshot with a constructed one and hold it there. */
async function forceWeather(patch) {
  await page.evaluate((p) => {
    const w = window.__weather;
    w.enabled = false;
    const base = w.__realSnapshot ?? w.snapshot;
    w.__realSnapshot = base;
    w.snapshot = JSON.parse(JSON.stringify(base));
    const s = w.snapshot;
    // Apply the patch by path so a test states only what it changes.
    for (const [path, value] of Object.entries(p)) {
      const keys = path.split('.');
      let node = s;
      for (let i = 0; i < keys.length - 1; i++) node = node[keys[i]];
      node[keys[keys.length - 1]] = value;
    }
  }, patch);
}
async function restoreWeather() {
  await page.evaluate(() => {
    const w = window.__weather;
    if (w.__realSnapshot) w.snapshot = w.__realSnapshot;
    w.__realSnapshot = null;
    w.enabled = true;
  });
}

try {
  console.log(`=== WEATHER UI & INSTRUCTOR VERIFICATION ===\n${server.url}\n`);
  await page.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.querySelector('.pill')?.textContent?.trim() === 'ready',
    null, { timeout: 90000 });
  await page.waitForFunction(() => window.__weather?.snapshot != null, null, { timeout: 45000 });
  await page.waitForTimeout(600);

  // ── 1-3. The panel ──
  check('weather panel renders in the left rail',
    await page.locator('.left-rail .panel.weather-panel').count() === 1);

  const rows = await page.$$eval('.wx-table tr', (trs) => trs.map((tr) => ({
    label: tr.children[0]?.textContent?.trim(),
    value: tr.children[1]?.textContent?.trim(),
    quality: tr.children[2]?.textContent?.trim(),
  })));
  console.log('\n--- weather panel ---');
  for (const r of rows) console.log(`  ${r.label.padEnd(18)} ${String(r.value).padStart(18)}  ${r.quality}`);
  const source = (await page.textContent('.wx-source'))?.trim();
  const pos = (await page.textContent('.wx-pos'))?.trim();
  console.log(`  source: ${source}\n  position: ${pos}\n`);

  check('every row shows a value', rows.length >= 10 && rows.every((r) => r.value && r.value.length > 0),
    `${rows.length} rows`);
  check('every row is tagged with how it was derived',
    rows.every((r) => ['OBS', 'FCST', 'INTP', 'SIM', 'ISA', 'STALE'].includes(r.quality)),
    rows.map((r) => r.quality).join(','));
  check('the data source and its age are stated', !!source && /ago|FALLBACK/.test(source), source);
  check('the evaluation position is shown', !!pos && /\d/.test(pos), pos);
  check('a flight category is shown', (await page.textContent('.wx-cat'))?.trim().length > 0,
    (await page.textContent('.wx-cat'))?.trim());

  // ── 4. A fallback must be unmistakable ──
  await forceWeather({ fallback: true, quality: 'FALLBACK' });
  await page.waitForTimeout(400);
  const fbSource = (await page.textContent('.wx-source'))?.trim();
  const fbCat = (await page.textContent('.wx-cat'))?.trim();
  check('fallback data is labelled as a fallback, not as weather',
    /FALLBACK/i.test(fbSource) && /NO DATA/i.test(fbCat), `"${fbCat}" / "${fbSource}"`);
  await restoreWeather();

  /*
    ── 4b. The observation banner ──

    The single most important line in the panel when it is not empty. Without a
    METAR the cloud base falls back to the model's coarse vertical profile and
    every value loses its observational anchor — a user comparing this panel
    against the real KHAF METAR could not tell why they disagreed, because
    nothing said the observation pipeline was down.
  */
  const liveObs = await page.evaluate(() => {
    const o = window.__weather.snapshot?.observation;
    return o ? { applied: o.applied, code: o.code } : null;
  });
  const bannerNow = (await page.textContent('.wx-obs').catch(() => '') ?? '').trim();
  check('the observation banner matches the engine state',
    liveObs?.applied ? bannerNow === '' : bannerNow.length > 0,
    liveObs?.applied
      ? 'observation applied, banner correctly hidden'
      : `no observation (${liveObs?.code}), banner reads: ${bannerNow.slice(0, 80)}`);

  // Force each failure mode and confirm the banner states it.
  for (const [code, label] of [
    ['UNREACHABLE', 'provider down'],
    ['TOO_FAR', 'nearest station out of range'],
    ['NO_STATION', 'nothing reporting nearby'],
  ]) {
    await forceWeather({
      'observation.applied': false,
      'observation.code': code,
      'observation.label': label,
      'observation.detail': 'forced by the test',
    });
    await page.waitForTimeout(250);
    const text = (await page.textContent('.wx-obs')).trim();
    const cls = await page.getAttribute('.wx-obs', 'class');
    check(`a ${code} observation failure is stated in the panel`,
      /MODEL ONLY/.test(text) && text.includes(label) && text.includes('forced by the test')
      && cls.includes(code.toLowerCase()),
      text.slice(0, 90));
  }

  // And it must disappear again the moment a real observation returns.
  await forceWeather({ 'observation.applied': true, 'observation.code': 'APPLIED' });
  await page.waitForTimeout(250);
  check('the banner clears when an observation IS applied',
    (await page.textContent('.wx-obs')).trim() === '',
    'no warning is shown on the happy path');
  await restoreWeather();

  // ── 5. Instructor advisories ──
  await page.locator('.instructor-panel .tiny-btn', { hasText: 'start' }).click();
  await page.waitForTimeout(500);
  check('instructor panel has a weather section', await page.locator('.inst-wx').count() === 1);

  // A 25 kt direct crosswind on RWY 12 (heading 137T): wind from 047.
  await forceWeather({
    'runway.crossAbsMs': 12.86,
    'runway.gustCrossAbsMs': 12.86,
    'runway.headwindMs': 0.5,
    'runway.fromLeft': true,
    'conditions.surfaceWindDirFromDeg': 47,
    'conditions.surfaceWindSpeedMs': 12.86,
  });
  await page.waitForTimeout(900);
  const advisories = await page.$$eval('.inst-wx-item', (els) => els.map((e) => ({
    severity: e.querySelector('.wx-sev')?.textContent?.trim(),
    text: e.querySelector('.inst-wx-text')?.textContent?.trim(),
    derivation: e.querySelector('.inst-wx-deriv')?.textContent?.trim(),
  })));
  console.log('--- advisories under a forced 25 kt crosswind ---');
  for (const a of advisories) console.log(`  [${a.severity}] ${a.text}  (${a.derivation})`);
  console.log('');

  const xw = advisories.find((a) => /crosswind/i.test(a.text ?? ''));
  check('a crosswind above the demonstrated value raises a warning', !!xw && xw.severity === 'WARNING',
    xw ? `${xw.severity}: ${xw.text}` : 'no crosswind advisory');
  check('the crosswind advisory is tagged DERIVED, not presented as an observation',
    xw?.derivation === 'DERIVED', xw?.derivation);
  check('advisories are capped so the card cannot grow without bound', advisories.length <= 4,
    `${advisories.length} shown`);

  /*
    REGRESSION: an earlier version merged newly-raised advisories on top of
    the previous ones, so a superseded "Crosswind 18 kt" sat beside the
    current "Crosswind 25 kt" — duplicate guidance for one condition. Only the
    most severe member of a family may ever be shown.
  */
  const crosswindCount = advisories.filter((a) => /crosswind/i.test(a.text ?? '')).length;
  check('exactly one crosswind advisory is shown, never a stack of them',
    crosswindCount === 1, `${crosswindCount} crosswind advisories`);

  // ── 5b. Hysteresis: drop just below the exit threshold ──
  // 13 kt crosswind: below the 15 kt entry but ABOVE the 12 kt exit, so a
  // correctly-hysteretic advisory must stay latched rather than flapping.
  await forceWeather({ 'runway.crossAbsMs': 6.7, 'runway.gustCrossAbsMs': 6.7 });
  await page.waitForTimeout(900);
  const afterDrop = await page.$$eval('.inst-wx-item .inst-wx-text', (els) => els.map((e) => e.textContent));
  check('an advisory does not clear the instant the value dips (hysteresis)',
    afterDrop.some((t) => /crosswind/i.test(t)),
    afterDrop.join(' | ') || 'none');

  // ── 6. Flight guidance is not displaced ──
  const flightCue = await page.locator('.inst-callout').count();
  check('instructor flight guidance still occupies its own slot', flightCue === 1,
    `${flightCue} flight callout(s) alongside ${afterDrop.length} weather advisories`);

  await restoreWeather();
  check('no page or console errors', errors.length === 0, errors.slice(0, 3).join(' | ') || 'none');
  await page.screenshot({ path: 'test-results/weather-ui.png' });
} catch (err) {
  fail++;
  console.error('\nFATAL:', err.message);
} finally {
  await browser.close();
  await server.stop();
}

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
