/**
 * PHASE C.1 BROWSER VERIFICATION — Light-Theme Airport Selection UI & Terrain Imagery.
 *
 * Verifies:
 *   1. Light theme colours (#F5F7FA background, #FFFFFF cards, #172B3A text).
 *   2. Zero runway diagrams or overlaid badges inside main cards.
 *   3. All 4 real airport 3D terrain overview images load cleanly and match each airport.
 *   4. EGHI disputed length is disclosed unobtrusively; Field Details modal displays full specs & licences.
 *   5. Selection mutual exclusion (mouse & keyboard), disabled->enabled Continue, KHAF/EGHI entry handoff.
 *   6. Responsive layout (desktop 1920x1080 & 1366x768, tablet 768x1024, mobile 390x844), zero overflow/errors.
 *   7. Production `vite preview` ignores `?direct=1`.
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';
import { ensureDevServer } from '../flight-test/lib/devServer.js';
import { listAirports } from '../../src/environment/airportCatalogue.js';

let pass = 0;
let fail = 0;
const check = (label, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ` — ${detail}` : ''}`);
};

mkdirSync(resolve(process.cwd(), 'test-results'), { recursive: true });

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] });

try {
  // ── 1. Desktop (1920x1080) Light Theme, Imagery, Selection & Details ──
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];
  const failedRequests = [];
  page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(`CONSOLE: ${m.text().slice(0, 180)}`);
  });
  page.on('requestfailed', (req) => failedRequests.push(`${req.url()} (${req.failure()?.errorText || 'failed'})`));
  page.on('response', (res) => {
    if (res.status() >= 400 && !res.url().includes('/wx/')) {
      failedRequests.push(`${res.status()} ${res.url()}`);
    }
  });

  await page.goto(server.url, { waitUntil: 'networkidle' });
  await page.waitForSelector('[data-testid="airport-selection-screen"]');

  const simBefore = await page.evaluate(() => Boolean(window.__sim));
  check('selection screen renders before simulator starts', !simBefore);

  // Light theme & clean card visual checks
  const themeCheck = await page.evaluate(() => {
    const screen = document.querySelector('.airport-screen');
    const card = document.querySelector('.airport-card');
    const title = document.querySelector('.airport-title');
    const svgsInCards = document.querySelectorAll('.airport-card svg').length;
    const overlaysInThumbs = document.querySelectorAll('.airport-thumb > :not(img)').length;
    const imgs = [...document.querySelectorAll('.airport-thumb img')].map((img) => ({
      src: img.getAttribute('src'),
      alt: img.getAttribute('alt'),
      complete: img.complete,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
    }));
    return {
      screenBg: getComputedStyle(screen).backgroundColor,
      cardBg: getComputedStyle(card).backgroundColor,
      titleColor: getComputedStyle(title).color,
      svgsInCards,
      overlaysInThumbs,
      imgs,
    };
  });

  check('light theme applied (#F5F7FA background, #FFFFFF cards, #172B3A text)',
    themeCheck.screenBg === 'rgb(245, 247, 250)'
    && themeCheck.cardBg === 'rgb(255, 255, 255)'
    && themeCheck.titleColor === 'rgb(23, 43, 58)',
    JSON.stringify({ bg: themeCheck.screenBg, card: themeCheck.cardBg, title: themeCheck.titleColor }));

  check('no SVG runway diagrams or image overlay badges remain in cards',
    themeCheck.svgsInCards === 0 && themeCheck.overlaysInThumbs === 0,
    `svgs=${themeCheck.svgsInCards}, overlays=${themeCheck.overlaysInThumbs}`);

  check('all 5 airport terrain images loaded with valid dimensions and matching paths',
    themeCheck.imgs.length === 5
    && themeCheck.imgs.every((i, idx) => i.complete && i.naturalWidth >= 400 && i.naturalHeight >= 225)
    && themeCheck.imgs[0].src.endsWith('/khaf.jpg')
    && themeCheck.imgs[1].src.endsWith('/ksql.jpg')
    && themeCheck.imgs[2].src.endsWith('/kpao.jpg')
    && themeCheck.imgs[3].src.endsWith('/eghi.jpg')
    && themeCheck.imgs[4].src.endsWith('/omdb.jpg'),
    themeCheck.imgs.map((i) => `${i.src} (${i.naturalWidth}x${i.naturalHeight})`).join(', '));

  const catalogue = listAirports();
  for (const ap of catalogue) {
    const text = await page.locator(`[data-testid="airport-card-${ap.icao}"]`).innerText();
    check(`${ap.icao} card shows catalogue name, ICAO, and runway`,
      text.includes(ap.icao) && text.includes(ap.name) && text.includes(ap.runway.designator));
  }

  const eghiText = await page.locator('[data-testid="airport-card-EGHI"]').innerText();
  check('EGHI card discloses disputed length unobtrusively',
    /Unconfirmed/i.test(eghiText) && /1,887 m/.test(eghiText));

  const continueBtn = page.locator('[data-testid="continue-to-simulator"]');
  check('Continue button is disabled before selection', await continueBtn.isDisabled());

  await page.screenshot({ path: 'test-results/airport-selection-desktop.png' });

  // Keyboard selection test on KHAF, then mouse click on EGHI & KSQL
  await page.locator('[data-testid="airport-card-KHAF"]').focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(180);
  check('keyboard Enter selects focused airport card',
    (await page.locator('[data-testid="airport-card-KHAF"]').getAttribute('aria-pressed')) === 'true'
    && !(await continueBtn.isDisabled()));

  // Field details modal check on EGHI
  await page.locator('[data-testid="airport-details-EGHI"]').click();
  await page.waitForSelector('[data-testid="airport-details-dialog"]');
  const detailsText = await page.locator('[data-testid="airport-details-dialog"]').innerText();
  check('Field details dialog displays full specs, attribution & EGHI DISPUTED note',
    /50\.9503° N/.test(detailsText) && /ORTHOMETRIC_MSL/.test(detailsText) && /DISPUTED/.test(detailsText) && /EOX Sentinel-2/.test(detailsText));
  await page.screenshot({ path: 'test-results/airport-selection-details.png' });
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid="airport-details-dialog"]', { state: 'detached' });

  // Field details modal check on OMDB (multi-runway & displaced-threshold disclosure)
  await page.locator('[data-testid="airport-details-OMDB"]').click();
  await page.waitForSelector('[data-testid="airport-details-dialog"]');
  const omdbDetailsText = await page.locator('[data-testid="airport-details-dialog"]').innerText();
  check('Field details dialog on OMDB lists both runways, displaced thresholds & CC BY 4.0',
    /12L\/30R/.test(omdbDetailsText) && /12R\/30L/.test(omdbDetailsText)
    && /DISPLACED_THRESHOLDS/.test(omdbDetailsText) && /CC BY 4\.0/.test(omdbDetailsText));
  await page.keyboard.press('Escape');
  await page.waitForSelector('[data-testid="airport-details-dialog"]', { state: 'detached' });

  // Click EGHI and capture selected screenshot
  await page.locator('[data-testid="airport-card-EGHI"]').click();
  await page.waitForTimeout(200);
  check('clicking EGHI switches selection cleanly',
    (await page.locator('[data-testid="airport-card-EGHI"]').getAttribute('aria-pressed')) === 'true'
    && (await page.locator('.airport-card.selected').count()) === 1);
  await page.screenshot({ path: 'test-results/airport-selection-selected-eghi.png' });

  // Confirm KHAF entry workflow
  await page.locator('[data-testid="airport-card-KHAF"]').click();
  await continueBtn.click();
  await page.waitForFunction(() => window.__sim?.ready === true && Boolean(window.__T), null, { timeout: 60000 });

  const khafBoot = await page.evaluate(() => ({
    selectedIcao: window.__selectedAirport?.icao,
    title: document.querySelector('.titlebar')?.textContent,
    altM: window.__sim?.current?.[window.__T.ALT_MSL],
  }));
  check('confirming KHAF enters simulator with catalogue record & live telemetry',
    khafBoot.selectedIcao === 'KHAF' && /KHAF/.test(khafBoot.title || '') && Number.isFinite(khafBoot.altM) && khafBoot.altM > 15,
    JSON.stringify(khafBoot));

  await page.getByText('cockpit', { exact: true }).click();
  await page.waitForTimeout(800);
  check('cockpit view and dark HUD theme remain intact after selection',
    (await page.locator('.left-rail').count()) === 1 && (await page.locator('.right-rail').count()) === 1);
  await page.close();

  // ── 2. Confirm EGHI passes EGHI record safely while scene stays at KHAF ──
  const eghiPage = await browser.newPage({ viewport: { width: 1366, height: 768 } });
  eghiPage.on('pageerror', (e) => errors.push(`EGHI_PAGEERROR: ${e.message}`));
  await eghiPage.goto(server.url, { waitUntil: 'networkidle' });
  await eghiPage.waitForSelector('[data-testid="airport-selection-screen"]');
  await eghiPage.locator('[data-testid="airport-card-EGHI"]').click();
  await eghiPage.locator('[data-testid="continue-to-simulator"]').click();
  await eghiPage.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 60000 });

  const eghiBoot = await eghiPage.evaluate(() => ({
    selectedIcao: window.__selectedAirport?.icao,
    spawnIcao: window.__spawnPosition?.icao,
    selectedLengthQuality: window.__selectedAirport?.runway?.quality?.length,
    envTitle: document.querySelector('.titlebar')?.textContent,
  }));
  check('confirming EGHI boots SimulatorSession with EGHI catalogue record & spawn position',
    eghiBoot.selectedIcao === 'EGHI' && eghiBoot.spawnIcao === 'EGHI' && eghiBoot.selectedLengthQuality === 'DISPUTED' && /EGHI/.test(eghiBoot.envTitle || ''),
    JSON.stringify(eghiBoot));
  await eghiPage.close();

  // ── 3. Responsive Layout & Viewport Screenshots ──
  for (const vp of [
    { name: 'laptop-1366x768', width: 1366, height: 768, expectedCols: 4 },
    { name: 'tablet-768x1024', width: 768, height: 1024, expectedCols: 2 },
    { name: 'mobile-390x844', width: 390, height: 844, expectedCols: 1 },
  ]) {
    const vpPage = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
    vpPage.on('pageerror', (e) => errors.push(`${vp.name}: ${e.message}`));
    await vpPage.goto(server.url, { waitUntil: 'networkidle' });
    await vpPage.waitForSelector('[data-testid="airport-selection-screen"]');

    /*
      Scroll the whole page before counting images.

      The airport thumbnails use `loading="lazy"`, so one that is below the
      fold has correctly NOT started loading — and the `brokenImgs` check
      below counts `naturalWidth === 0` as broken. Measuring without scrolling
      therefore reported a perfectly healthy image as broken purely because it
      was off-screen, and the result shifted whenever anything above the grid
      changed height.

      Scrolling first makes the assertion STRONGER, not weaker: every image
      must genuinely load at every viewport, rather than only the ones that
      happened to be visible.
    */
    await vpPage.evaluate(async () => {
      const el = document.querySelector('.airport-screen') ?? document.scrollingElement;
      for (let y = 0; y <= el.scrollHeight; y += 400) {
        el.scrollTop = y;
        await new Promise((r) => setTimeout(r, 60));
      }
      el.scrollTop = 0;
    });
    await vpPage.waitForFunction(
      () => [...document.querySelectorAll('img')].every((i) => i.complete),
      null, { timeout: 15000 },
    ).catch(() => { /* fall through: the assertion below reports it properly */ });

    const layout = await vpPage.evaluate(() => {
      const cards = [...document.querySelectorAll('.airport-card')].map((el) => {
        const r = el.getBoundingClientRect();
        return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
      });
      const footer = document.querySelector('[data-testid="airport-selection-footer"]')?.getBoundingClientRect();
      const scrollEl = document.querySelector('.airport-screen');
      const brokenImgs = [...document.querySelectorAll('img')].filter((img) => !img.complete || img.naturalWidth === 0).length;
      const rowCounts = {};
      for (const c of cards) {
        const row = Math.round(c.y / 60);
        rowCounts[row] = (rowCounts[row] || 0) + 1;
      }
      return {
        clientWidth: scrollEl.clientWidth,
        scrollWidth: scrollEl.scrollWidth,
        cardCount: cards.length,
        minWidth: Math.min(...cards.map((c) => c.w)),
        maxColsInRow: Math.max(...Object.values(rowCounts)),
        footerPresent: Boolean(footer && footer.width > 200 && footer.height > 40),
        brokenImgs,
      };
    });

    check(`responsive ${vp.name}: no overflow, ${vp.expectedCols}-col layout, 0 broken imgs`,
      layout.scrollWidth <= layout.clientWidth + 1
      && layout.cardCount === 5
      && layout.minWidth >= 240
      && layout.maxColsInRow === vp.expectedCols
      && layout.footerPresent
      && layout.brokenImgs === 0,
      JSON.stringify(layout));

    if (vp.name === 'tablet-768x1024') {
      await vpPage.screenshot({ path: 'test-results/airport-selection-tablet.png' });
    } else if (vp.name === 'mobile-390x844') {
      await vpPage.screenshot({ path: 'test-results/airport-selection-mobile.png', fullPage: true });
    }
    await vpPage.close();
  }

  check('zero browser console/page errors', errors.length === 0, errors.join(' | '));
  check('zero failed network/image requests', failedRequests.length === 0, failedRequests.join(' | '));

  // ── 4. Production build ignores `?direct=1` ──
  const previewProc = spawn(
    process.execPath,
    [resolve(process.cwd(), 'node_modules/vite/bin/vite.js'), 'preview', '--port', '4176', '--strictPort'],
    { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  try {
    let up = false;
    for (let i = 0; i < 30; i++) {
      try {
        const res = await fetch('http://localhost:4176/');
        if (res.ok) { up = true; break; }
      } catch {}
      await new Promise((r) => setTimeout(r, 250));
    }
    check('vite preview starts for production bypass check', up);
    if (up) {
      const prodPage = await browser.newPage({ viewport: { width: 1366, height: 768 } });
      await prodPage.goto('http://localhost:4176/?direct=1', { waitUntil: 'networkidle' });
      await prodPage.waitForSelector('[data-testid="airport-selection-screen"]', { timeout: 15000 });
      const prodCards = await prodPage.locator('.airport-card').count();
      const prodSim = await prodPage.evaluate(() => Boolean(window.__sim));
      check('production build ignores ?direct=1 and renders light selection screen', prodCards === 5 && !prodSim,
        `cards=${prodCards}, sim=${prodSim}`);
      await prodPage.close();
    }
  } finally {
    previewProc.kill();
  }
} finally {
  await browser.close();
  await server.stop();
}

console.log(`\n=== PHASE C.1 SUMMARY: ${pass} passed, ${fail} failed ===`);
if (fail > 0) process.exit(1);
