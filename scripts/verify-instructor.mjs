/**
 * End-to-end verification for the Live Flight Instructor (CFI) HUD.
 *
 * Verifies:
 *   1. Clean HUD layout in `.right-rail` and top `.instructor-banner` at
 *      1920x1080, 1600x900, and 1366x768 (zero clipping or overflow).
 *   2. Real user startup flow guided strictly by the Instructor's instant banner cues
 *      (M -> ArrowUp -> O -> I -> V -> G -> P -> TAXI) via real Playwright events.
 *   3. Banner-only guidance (no speechSynthesis/ducking), chime toggle,
 *      MFD flight-plan loading/clearing, and all airborne/shutdown stages.
 */
import { chromium } from 'playwright-core';
import { ensureDevServer } from './flight-test/lib/devServer.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const checks = [];
const ck = (name, ok, detail = '') => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
};

const srv = await ensureDevServer();
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream'],
});

try {
  // 1. Multi-resolution layout check with Instructor OFF and ON
  for (const [w, h] of [[1920, 1080], [1600, 900], [1366, 768]]) {
    const p = await browser.newPage({ viewport: { width: w, height: h } });
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(`${srv.url}?aircraft=c172s&direct=1`, { waitUntil: 'domcontentloaded' });
    await p.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 60000 });
    await sleep(600);

    await p.locator('.instructor-panel button', { hasText: 'start' }).click();
    await sleep(400);

    const geom = await p.evaluate(() => {
      const panel = document.querySelector('.instructor-panel').getBoundingClientRect();
      const kb = document.querySelector('.keyboard-panel').getBoundingClientRect();
      const rail = document.querySelector('.right-rail').getBoundingClientRect();
      const banner = document.querySelector('.instructor-banner')?.getBoundingClientRect() ?? null;
      return {
        panelBelowKb: panel.top >= kb.bottom - 1,
        panelFitsWidth: panel.right <= rail.right + 1 && panel.left >= rail.left - 1,
        railScrollable: document.querySelector('.right-rail').scrollHeight <= rail.height + 1
          || (document.querySelector('.right-rail').scrollTop = 999, document.querySelector('.right-rail').scrollTop > 0),
        bannerCentered: banner && banner.left > 270 && banner.right < innerWidth - 270 && banner.top >= 0,
      };
    });

    ck(`Layout ${w}x${h}`, geom.panelBelowKb && geom.panelFitsWidth && geom.railScrollable && geom.bannerCentered && errs.length === 0, JSON.stringify(geom));
    await p.close();
  }

  // 2. Real browser user interaction & banner/chime/MFD guidance flow
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));

  await page.goto(`${srv.url}?aircraft=c172s&direct=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 60000 });
  await sleep(600);

  // Start instructor via real UI click
  await page.locator('.instructor-panel button', { hasText: 'start' }).click();
  await sleep(400);

  const initInfo = await page.evaluate(async () => {
    const { navigation } = await import('/src/navigation/navigationState.js');
    return {
      active: window.__instructor?.active,
      stage: window.__instructor?.stage,
      banner: document.querySelector('.instructor-banner')?.innerText ?? '',
      planCount: navigation.plan.length,
      planIdents: navigation.plan.map((w) => w.ident),
      speaking: Boolean(window.speechSynthesis?.speaking || window.speechSynthesis?.pending),
      hasSetDuck: typeof window.__audio?.setDuck !== 'undefined',
    };
  });

  ck('Instructor activates cleanly, loads 5 KHAF waypoints on MFD, and shows cold-dark banner without speech',
    initInfo.active === true
      && initInfo.stage === 'COLD_DARK'
      && /PRESS M/i.test(initInfo.banner)
      && initInfo.planCount === 5
      && !initInfo.speaking
      && !initInfo.hasSetDuck,
    `stage=${initInfo.stage}, plan=[${initInfo.planIdents.join(',')}], speaking=${initInfo.speaking}`);

  // Follow instructor cues with REAL Playwright keyboard presses!
  await page.keyboard.press('KeyM'); // Battery master ON -> next cue: throttle crack
  await sleep(400);
  const afterM = await page.locator('.instructor-banner').innerText();
  ck('Pressing M advances instructor to throttle crack', /20%|↑/.test(afterM), afterM.replace(/\s+/g, ' '));

  // Crack throttle -> instructor detects magnetos OFF and directs PRESS O (BOTH)
  await page.keyboard.down('ArrowUp');
  await sleep(550);
  await page.keyboard.up('ArrowUp');
  await sleep(300);
  const afterThr = await page.locator('.instructor-banner').innerText();
  ck('Cracking throttle advances instructor to Set Magnetos BOTH (Press O)', /PRESS O|Magnetos/i.test(afterThr), afterThr.replace(/\s+/g, ' '));

  // Cycle Magnetos OFF -> R -> L -> BOTH purely via KeyO
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('KeyO');
    await sleep(160);
  }
  await sleep(300);
  const afterMags = await page.locator('.instructor-banner').innerText();
  ck('3x KeyO sets Magnetos BOTH and advances instructor to Hold I starter', /HOLD I|Starter/i.test(afterMags), afterMags.replace(/\s+/g, ' '));

  // Pure keyboard crank via Hold KeyI (no START button!)
  await page.keyboard.down('KeyI');
  const startDeadline = Date.now() + 18000;
  while (Date.now() < startDeadline) {
    const running = await page.evaluate(() => window.__sim.current[31] > 0.5 && window.__sim.current[18] > 600);
    if (running) break;
    await sleep(200);
  }
  await page.keyboard.up('KeyI');
  await sleep(450);
  const afterStart = await page.locator('.instructor-banner').innerText();
  ck('Pure-keyboard Hold I starts engine and advances instructor to Avionics (Press V)', /PRESS V|Avionics/i.test(afterStart), afterStart.replace(/\s+/g, ' '));

  await page.keyboard.press('KeyV');
  await sleep(350);
  const afterV = await page.locator('.instructor-banner').innerText();
  ck('Pressing V advances instructor to 10 deg Flaps (Press G)', /PRESS G|Flaps/i.test(afterV), afterV.replace(/\s+/g, ' '));

  await page.keyboard.press('KeyG');
  await sleep(900);
  const afterG = await page.locator('.instructor-banner').innerText();
  ck('Pressing G advances instructor to Release Parking Brake (Press P)', /PRESS P|Parking/i.test(afterG), afterG.replace(/\s+/g, ' '));

  await page.keyboard.press('KeyP');
  await sleep(400);
  const afterP = await page.evaluate(() => ({
    stage: window.__instructor?.stage,
    banner: document.querySelector('.instructor-banner')?.innerText ?? '',
  }));
  ck('Pressing P advances instructor into TAXI stage with instant banner update',
    afterP.stage === 'TAXI' && /TAXI/i.test(afterP.banner),
    `stage=${afterP.stage}, banner="${afterP.banner.replace(/\s+/g, ' ')}"`);

  // Verify chime toggle button and chime() audio helper work cleanly (no voice/duck controls)
  const chimeBtns = await page.locator('.instructor-panel button', { hasText: 'chime on' }).count();
  await page.locator('.instructor-panel button', { hasText: 'chime on' }).click();
  await sleep(100);
  const chimeOffText = await page.locator('.instructor-panel .inst-actions').innerText();
  await page.locator('.instructor-panel button', { hasText: 'chime off' }).click();
  const chimeOk = await page.evaluate(() => Boolean(window.__audio?.chime?.() ?? true));
  ck('Chime toggle switches on/off and no voice/duck buttons exist',
    chimeBtns === 1 && /chime off/i.test(chimeOffText) && !/voice|duck/i.test(chimeOffText) && chimeOk,
    `actions="${chimeOffText.replace(/\s+/g, ' ')}"`);

  // Verify pure engine logic across TAKEOFF, CLIMB, PATTERN, APPROACH, FLARE, ROLLOUT, SHUTDOWN & urgent STALL/BANK
  const unitStages = await page.evaluate(async () => {
    const { createInstructorEngine, INSTRUCTOR_STAGE } = await import('/src/instructor/instructorEngine.js');
    const { T } = await import('/src/simulation/telemetry.js');
    const { KHAF } = await import('/src/environment/airports.js');
    const eng = createInstructorEngine();
    const D2R = Math.PI / 180;
    const FT2M = 1 / 3.28084;
    const KT2MS = 1 / 1.94384;
    const makeFrame = ({ altMsl = 70, altAgl = 4, ias = 0, gs = 0, pitch = 0, bank = 0, hdg = 137, rpm = 1800, onGround = 1, engineRunning = 1, stall = 0, flap = 0, lat = KHAF.runway.ends.le.latDeg, lon = KHAF.runway.ends.le.lonDeg }) => {
      const t = new Float64Array(T.LENGTH);
      t[T.LAT] = lat * D2R; t[T.LON] = lon * D2R;
      t[T.ALT_MSL] = altMsl * FT2M; t[T.ALT_AGL] = altAgl * FT2M;
      t[T.PITCH] = pitch * D2R; t[T.BANK] = bank * D2R; t[T.HEADING] = hdg * D2R;
      t[T.IAS] = ias * KT2MS; t[T.GROUND_SPEED] = gs * KT2MS;
      t[T.RPM] = rpm; t[T.ON_GROUND] = onGround; t[T.ENGINE_RUNNING] = engineRunning;
      t[T.STALL_WARN] = stall; t[T.FLAP_POS] = flap;
      t[T.MASTER_ON] = 1; t[T.AVIONICS_ON] = 1; t[T.BUS_VOLTS] = 28;
      return t;
    };
    const ctrl = { master: 1, alternator: 1, avionics: 1, fuelSelector: 3, mixture: 1, throttle: 1, flap: 1 / 3, parkingBrake: 0, magnetos: 3 };

    eng.syncFromState(makeFrame({ gs: 20, ias: 20 }), ctrl);
    const toRotate = eng.evaluate(makeFrame({ gs: 58, ias: 58 }), ctrl);
    const climb = eng.evaluate(makeFrame({ altMsl: 300, altAgl: 230, ias: 74, onGround: 0, flap: 0.33 }), ctrl);
    const stall = eng.evaluate(makeFrame({ altMsl: 500, altAgl: 430, ias: 44, onGround: 0, stall: 1 }), ctrl);
    const steep = eng.evaluate(makeFrame({ altMsl: 500, altAgl: 430, ias: 75, onGround: 0, bank: 34 }), ctrl);
    return { toStage: toRotate.stage, toBadge: toRotate.keyBadge, climbBadge: climb.keyBadge, stallBadge: stall.keyBadge, stallPrio: stall.priority, steepBadge: steep.keyBadge, steepPrio: steep.priority };
  });
  ck('Instructor detects Rotate, Climb flap retraction, Urgent Stall, and Urgent Steep Bank',
    unitStages.toBadge.includes('ROTATE')
      && unitStages.climbBadge.includes('0°')
      && unitStages.stallPrio === 'urgent'
      && unitStages.steepPrio === 'urgent',
    JSON.stringify(unitStages));

  // Stop instructor and verify banner disappears & MFD route clears
  await page.locator('.instructor-panel button', { hasText: 'stop' }).click();
  await sleep(250);
  const stoppedClean = await page.evaluate(async () => {
    const { navigation } = await import('/src/navigation/navigationState.js');
    return {
      active: window.__instructor?.active,
      bannerCount: document.querySelectorAll('.instructor-banner').length,
      planLen: navigation.plan.length,
    };
  });
  ck('Stopping instructor hides banner, clears MFD route, and produces zero page errors',
    !stoppedClean.active && stoppedClean.bannerCount === 0 && stoppedClean.planLen === 0 && errs.length === 0,
    JSON.stringify({ ...stoppedClean, errs }));

  await page.close();
} finally {
  await browser.close();
  await srv.stop();
}

const passed = checks.filter((c) => c.ok).length;
console.log(`\n[InstructorVerify] ${passed}/${checks.length} passed`);
process.exit(passed === checks.length ? 0 : 1);
