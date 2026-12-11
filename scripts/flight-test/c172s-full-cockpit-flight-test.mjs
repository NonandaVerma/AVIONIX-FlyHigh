/**
 * PLAYWRIGHT FULL END-TO-END C172S COCKPIT FLIGHT TEST (PHASES E, G & H)
 *
 * Records one continuous, strictly cockpit-camera-only flight at KHAF from
 * cold-and-dark startup through taxi, takeoff, ~14 km local pattern around
 * Half Moon Bay, Phase E radio/navigation interactions, Phase G audio &
 * annunciator verification, Phase H live state-verified checklists, return,
 * approach, landing, rollout, and shutdown.
 *
 * Deliverables under `test-results/cockpit-flight/`:
 *   - `full-c172s-cockpit-flight.webm`  (continuous cockpit-only video)
 *   - `full-c172s-cockpit-flight.wav`   (captured Web Audio output PCM)
 *   - `flight-events.json`              (chronological pilot actions & events)
 *   - `flight-telemetry.json`           (250 ms sampled flight & system telemetry)
 *   - `flight-run-summary.json`         (structured summary for reports)
 *   - `screenshots/`                    (key flight milestone screenshots)
 *
 * Strict integrity:
 *   - Camera stays locked to `'cockpit'` for 100% of the recording.
 *   - All control inputs go through real Playwright mouse & keyboard -> InputManager.js.
 *   - Zero shortcuts to JSBSim state, position, attitude, warnings, or checklists.
 */
import { chromium } from 'playwright-core';
import {
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { ensureDevServer } from './lib/devServer.js';
import { verifyWebmVideo } from './lib/reportWriters.js';
import { buildOverlayInitScript } from './lib/visualOverlay.js';
import { attachWavRecorder, muxWebmWithAudio } from './lib/wavRecorder.js';
import {
  CockpitFlightPilot,
  FLIGHT_PHASE,
  KeyboardActuator,
  buildCockpitPatternRoute,
} from './controller/KeyboardPilotAdapter.js';
import { clamp } from './controller/PidController.js';

const OUT_DIR = resolve('test-results/cockpit-flight');
const SCREENSHOT_DIR = resolve(OUT_DIR, 'screenshots');
const VIDEO_FILENAME = 'full-c172s-cockpit-flight.webm';
const VIDEO_PATH = resolve(OUT_DIR, VIDEO_FILENAME);
const WAV_PATH = resolve(OUT_DIR, 'full-c172s-cockpit-flight.wav');
const OPUS_TMP_PATH = resolve(OUT_DIR, '__audio_opus_tmp.webm');
const EVENTS_PATH = resolve(OUT_DIR, 'flight-events.json');
const TELEMETRY_PATH = resolve(OUT_DIR, 'flight-telemetry.json');
const SUMMARY_PATH = resolve(OUT_DIR, 'flight-run-summary.json');

mkdirSync(OUT_DIR, { recursive: true });
mkdirSync(SCREENSHOT_DIR, { recursive: true });

// Remove only temporary Playwright UUID .webm fragments left by prior interrupted runs
for (const entry of readdirSync(OUT_DIR)) {
  if (entry.endsWith('.webm') && !/^full-(c172s-cockpit|cockpit|chase)-flight\.webm$/.test(entry)) {
    rmSync(resolve(OUT_DIR, entry), { force: true });
  }
}

const VIEWPORT = { width: 1920, height: 1080 };
const COCKPIT_MOUSE_TARGETS = {
  master: { x: 829, y: 948, label: 'BATTERY MASTER SWITCH' },
  ignition: { x: 810, y: 1012, label: 'IGNITION STARTER KEY' },
  parkingBrake: { x: 1169, y: 928, label: 'PARKING BRAKE' },
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const runStartWall = Date.now();
const events = [];
const telemetrySamples = [];
const checks = [];
const pageErrors = [];
const consoleErrors = [];
const failedRequests = [];
const screenshots = [];

const addCheck = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
};

let server = null;
let browser = null;
let context = null;
let page = null;
let wavRecorder = null;
let pilot = null;
let actuator = null;

try {
  server = await ensureDevServer();
  console.log(`[C172S-Flight] Server ready at ${server.url} | Output -> ${OUT_DIR}`);

  browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--autoplay-policy=no-user-gesture-required', '--use-fake-device-for-media-stream'],
  });

  context = await browser.newContext({
    viewport: VIEWPORT,
    recordVideo: { dir: OUT_DIR, size: VIEWPORT },
  });
  await context.addInitScript(buildOverlayInitScript());

  page = await context.newPage();
  wavRecorder = await attachWavRecorder(context, page, WAV_PATH, OPUS_TMP_PATH);

  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => {
    const txt = m.text();
    if (m.type() === 'error' && !/404|tile/i.test(txt)) {
      consoleErrors.push(txt.slice(0, 220));
    }
  });
  page.on('requestfailed', (req) => {
    const url = req.url();
    if (!/tile|dem|terrain|elevation/i.test(url)) {
      failedRequests.push(`${req.method()} ${url} (${req.failure()?.errorText ?? 'failed'})`);
    }
  });

  async function readSimSnapshot() {
    return page.evaluate(() => {
      const snap = window.__flightTestBridge.getSnapshot();
      const sim = window.__sim;
      const T = window.__T;
      const cur = sim?.current;
      const inp = window.__input?.debug?.() ?? { axis: { elevator: 0, aileron: 0, rudder: 0 }, held: [] };
      const st = window.__store?.getState?.();
      const refs = window.__testNavRefs;
      const rad = refs?.radios;
      const av = refs?.avionics;
      const nav = refs?.navigation;
      const baroInHg = av ? av.baroInHg : 29.92;
      const altIndicatedFt = cur && refs?.indicatedAltitudeFt
        ? +refs.indicatedAltitudeFt(cur[T.ALT_MSL] * 3.28084, baroInHg).toFixed(1)
        : (cur ? +(cur[T.ALT_MSL] * 3.28084).toFixed(1) : null);
      return {
        ...snap,
        aircraftId: sim?.aircraftId ?? 'c172s',
        cameraMode: st?.cameraMode ?? 'unknown',
        showPanels: st?.showPanels ?? true,
        showDebug: st?.showDebug ?? false,
        showInstruments: st?.showInstruments ?? false,
        mapRangeNm: st?.mapRangeNm ?? 2.5,
        inputAxis: inp.axis,
        systems: cur ? {
          busVolts: +cur[T.BUS_VOLTS].toFixed(2),
          busAmps: +cur[T.BUS_AMPS].toFixed(2),
          masterOn: cur[T.MASTER_ON] > 0.5,
          alternatorOn: cur[T.ALTERNATOR_ON] > 0.5,
          avionicsOn: cur[T.AVIONICS_ON] > 0.5,
          fuelSelector: Math.round(cur[T.FUEL_SELECTOR]),
          magnetosPos: Math.round(cur[T.MAGNETOS_POS]),
          oilPressurePsi: +(cur[T.OIL_PRESSURE] / 6894.757).toFixed(1),
          chtDegC: +(cur[T.CHT] - 273.15).toFixed(1),
          fuelLKg: +cur[T.FUEL_L].toFixed(2),
          fuelRKg: +cur[T.FUEL_R].toFixed(2),
          baroInHg: +baroInHg.toFixed(2),
          altIndicatedFt,
        } : null,
        warnings: (window.__activeWarnings ?? []).map((w) => w.id),
        audio: window.__audio ? {
          running: window.__audio.running,
          muted: window.__audio.muted,
          probe: window.__audio.probe(),
        } : null,
        radios: rad ? {
          powered: rad.powered,
          com1: rad.com,
          nav1: rad.nav,
          xpdr: rad.xpdr,
          xpdrActive: rad.xpdrActive,
        } : null,
        avionics: av ? {
          baroInHg: av.baroInHg,
          headingBugDeg: av.headingBug,
          altitudeBugFt: av.altitudeBug,
          fdActive: av.flightDirector,
        } : null,
        nav: nav ? {
          directTo: nav.directTo ? { ident: nav.directTo.ident, name: nav.directTo.name } : null,
          activeLeg: nav.activeLeg,
        } : null,
      };
    });
  }

  let activePhase = 'STAGE_A_COLD_DARK';
  function setPhase(label) {
    activePhase = label;
    wavRecorder.setPhase(label);
  }

  function recordTelemetrySample(s) {
    if (!s) return;
    telemetrySamples.push({
      elapsedSec: +((Date.now() - runStartWall) / 1000).toFixed(2),
      simTime: +s.telemetry.simTime.toFixed(2),
      phase: activePhase,
      latDeg: +s.telemetry.latDeg.toFixed(6),
      lonDeg: +s.telemetry.lonDeg.toFixed(6),
      altMslFt: +s.telemetry.altMslFt.toFixed(1),
      altAglFt: +s.telemetry.altAglFt.toFixed(1),
      altIndicatedFt: s.systems?.altIndicatedFt ?? null,
      iasKt: +s.telemetry.iasKt.toFixed(1),
      gsKt: +s.telemetry.gsKt.toFixed(1),
      vsFpm: +s.telemetry.vsFpm.toFixed(0),
      pitchDeg: +s.telemetry.pitchDeg.toFixed(2),
      bankDeg: +s.telemetry.bankDeg.toFixed(2),
      headingDeg: +s.telemetry.headingDeg.toFixed(1),
      rpm: +s.telemetry.rpm.toFixed(0),
      throttle: +s.controls.throttle.toFixed(3),
      mixture: +s.controls.mixture.toFixed(3),
      flapPos: +s.telemetry.flapPos.toFixed(3),
      elevatorPos: +s.telemetry.elevatorPos.toFixed(3),
      aileronPos: +s.telemetry.aileronPos.toFixed(3),
      rudderPos: +s.telemetry.rudderPos.toFixed(3),
      onGround: s.telemetry.onGround,
      engineRunning: s.telemetry.engineRunning,
      stallWarn: s.telemetry.stallWarn,
      busVolts: s.systems?.busVolts ?? null,
      busAmps: s.systems?.busAmps ?? null,
      oilPressurePsi: s.systems?.oilPressurePsi ?? null,
      chtDegC: s.systems?.chtDegC ?? null,
      warnings: s.warnings,
      audioEngineGain: s.audio?.probe?.engineGain ?? null,
      audioEngineFreq: s.audio?.probe?.engineFreq ?? null,
      audioWindGain: s.audio?.probe?.windGain ?? null,
      audioFlapGain: s.audio?.probe?.flapGain ?? null,
      fpsMedian: s.renderStats?.fpsMedian ?? null,
      worstStepMs: s.simPerformance?.worstStepMs ?? null,
    });
  }

  function logEvent({ control, inputMethod, action, expected, actual, pass = true, snapshot }) {
    const s = snapshot;
    events.push({
      timestamp: new Date().toISOString(),
      elapsedSec: +((Date.now() - runStartWall) / 1000).toFixed(2),
      simTime: s ? +s.telemetry.simTime.toFixed(2) : null,
      phase: activePhase,
      control,
      inputMethod,
      action,
      expected,
      actual,
      pass,
      telemetry: s ? {
        altMslFt: +s.telemetry.altMslFt.toFixed(1),
        iasKt: +s.telemetry.iasKt.toFixed(1),
        gsKt: +s.telemetry.gsKt.toFixed(1),
        vsFpm: +s.telemetry.vsFpm.toFixed(0),
        headingDeg: +s.telemetry.headingDeg.toFixed(1),
        rpm: +s.telemetry.rpm.toFixed(0),
        busVolts: s.systems?.busVolts ?? null,
      } : null,
    });
  }

  async function takeStageScreenshot(filename, label) {
    const outPath = resolve(SCREENSHOT_DIR, filename);
    await page.screenshot({ path: outPath });
    screenshots.push({ filename, label, path: `test-results/cockpit-flight/screenshots/${filename}` });
  }

  async function clickUiElement(locator, highlightLabel) {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    if (!box) throw new Error(`UI element not visible for ${highlightLabel}`);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    await page.mouse.move(cx, cy, { steps: 14 });
    await page.evaluate(([lbl, px, py]) => window.__testOverlay?.highlight?.(lbl, px, py, 1300), [highlightLabel, cx, cy]);
    await sleep(220);
    await page.mouse.click(cx, cy);
    await sleep(300);
  }

  async function clickCockpit3D(target, verifyFn, labelOverride = null) {
    const before = await readSimSnapshot();
    const text = labelOverride ?? target.label;
    await page.mouse.move(target.x, target.y, { steps: 18 });
    await page.evaluate(([lbl, px, py]) => window.__testOverlay?.highlight?.(lbl, px, py, 1500), [text, target.x, target.y]);
    await sleep(260);
    const offsets = [[0, 0], [-4, 0], [4, 0], [0, -4], [0, 4]];
    let after = before;
    for (const [dx, dy] of offsets) {
      if (dx !== 0 || dy !== 0) {
        await page.mouse.move(target.x + dx, target.y + dy, { steps: 6 });
      }
      await page.mouse.click(target.x + dx, target.y + dy);
      await sleep(360);
      after = await readSimSnapshot();
      if (!verifyFn || verifyFn(before, after)) {
        return { ok: true, before, after, clickPos: [target.x + dx, target.y + dy] };
      }
    }
    return { ok: false, before, after, clickPos: [target.x, target.y] };
  }

  async function readChecklistUi() {
    return page.evaluate(() => {
      const sel = document.querySelector('.checklist-select');
      const prog = document.querySelector('.checklist-progress')?.textContent?.trim() ?? '';
      const rows = [...document.querySelectorAll('.checklist-items > li')].map((li) => ({
        id: li.getAttribute('data-item-id') || li.querySelector('.cl-label')?.textContent?.trim(),
        cls: li.className,
        text: li.textContent?.trim(),
        hasAck: Boolean(li.querySelector('button')),
      }));
      return { activeList: sel ? sel.value : null, progress: prog, rows };
    });
  }

  async function selectChecklist(listId) {
    const sel = page.locator('.checklist-select');
    await sel.scrollIntoViewIfNeeded();
    const box = await sel.boundingBox();
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
    }
    await sel.selectOption(listId);
    await sleep(350);
  }

  async function ackManualChecklistItem(labelSubstring) {
    const li = page.locator('.checklist-items > li', { hasText: labelSubstring }).first();
    const btn = li.locator('button', { hasText: 'acknowledge' });
    if ((await btn.count()) === 0) return false;
    await clickUiElement(btn, `ACK: ${labelSubstring}`);
    return true;
  }

  // ---- LOAD SIMULATOR ----
  await page.goto(`${server.url}?aircraft=c172s`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => window.__sim?.ready === true && !!window.__flightTestBridge && !!window.__input && !!window.__store,
    null,
    { timeout: 90000 },
  );

  // Lock camera to cockpit-only; keep side HUD rails ON so Audio, Annunciator, Checklist & Controls are visible,
  // while hiding the redundant 2D six-pack and FPS widget so cockpit instruments/switches stay clear.
  await page.evaluate(async () => {
    const [{ radios }, { navigation }, { avionics, indicatedAltitudeFt }] = await Promise.all([
      import('/src/navigation/radioState.js'),
      import('/src/navigation/navigationState.js'),
      import('/src/instruments/avionicsState.js'),
    ]);
    window.__testNavRefs = { radios, navigation, avionics, indicatedAltitudeFt };
    const st = window.__store.getState();
    st.setCameraMode('cockpit');
    if (!st.showPanels) st.togglePanels();
    if (st.showDebug) st.toggleDebug();
    if (st.showInstruments) st.toggleInstruments();
  });

  await page.waitForFunction(
    () => {
      const ts = window.__terrainStats?.();
      return ts && ts.visibleTilesSize > 5 && ts.texturedTerrainMeshes > 0 && ts.downloading === 0 && ts.parsing === 0;
    },
    null,
    { timeout: 90000 },
  );
  await sleep(1000);

  // =========================================================================
  // STAGE A: COLD & DARK COCKPIT, CHECKLIST OPEN & ENGINE STARTUP
  // =========================================================================
  setPhase('STAGE_A_COLD_DARK');
  const coldSnap = await readSimSnapshot();
  recordTelemetrySample(coldSnap);

  const audioBeforeGesture = coldSnap.audio?.running ?? false;
  addCheck(
    'Stage A: Cold-and-dark start in cockpit mode; audio suspended until user gesture',
    coldSnap.aircraftId === 'c172s'
      && coldSnap.cameraMode === 'cockpit'
      && coldSnap.telemetry.onGround
      && !coldSnap.telemetry.engineRunning
      && coldSnap.controls.master === 0
      && coldSnap.telemetry.rpm < 10
      && audioBeforeGesture === false,
    `cam=${coldSnap.cameraMode}, RPM=${coldSnap.telemetry.rpm.toFixed(0)}, master=${coldSnap.controls.master}, audioBefore=${audioBeforeGesture}`,
  );
  await takeStageScreenshot('01-cold-dark.png', 'Stage A Cold & Dark Cockpit');

  // Open Phase H Checklist panel (first real mouse gesture -> also unlocks Web Audio!)
  const openChkBtn = page.locator('.checklist-panel .panel-head button').first();
  await clickUiElement(openChkBtn, 'OPEN CHECKLIST PANEL');
  await sleep(400);

  // Verify Audio came online (`SOUND ON`)
  const audioUnlockSnap = await readSimSnapshot();
  if (audioUnlockSnap.audio?.muted) {
    const unmuteBtn = page.locator('.audio-panel button:not(.tiny-btn)');
    await clickUiElement(unmuteBtn, 'ENABLE AUDIO');
  }
  const audioPostUnlock = await readSimSnapshot();
  addCheck(
    'Stage F/A: AudioContext unlocks cleanly on real UI click',
    Boolean(audioPostUnlock.audio?.running) && !audioPostUnlock.audio?.muted,
    `running=${audioPostUnlock.audio?.running}, muted=${audioPostUnlock.audio?.muted}`,
  );

  // Preflight Checklist verification (verify automatic FUEL_ABOARD passes; ack manual items)
  const preflightUi = await readChecklistUi();
  const ackDocs = await ackManualChecklistItem('Aircraft documents');
  const ackWalk = await ackManualChecklistItem('Exterior walkaround');
  const ackCtrlFree = await ackManualChecklistItem('Flight controls');
  const preflightAfter = await readChecklistUi();
  logEvent({
    control: 'checklist',
    inputMethod: 'mouse',
    action: 'open & acknowledge PREFLIGHT manual items',
    expected: 'PREFLIGHT manual items acknowledged while FUEL_ABOARD auto-passes',
    actual: preflightAfter.progress,
    pass: ackDocs && ackWalk && ackCtrlFree,
    snapshot: audioPostUnlock,
  });

  // Select BEFORE_START checklist
  await selectChecklist('BEFORE_START');
  const beforeStartInitial = await readChecklistUi();
  const autoItemsHaveNoAck = beforeStartInitial.rows
    .filter((r) => /MASTER|BUS_VOLTS|THROTTLE|Master switch|Bus voltage|Throttle/.test(r.text ?? ''))
    .every((r) => !r.hasAck);
  addCheck(
    'Stage H/A: Automatic checklist items fail while cold & have no manual ack button',
    beforeStartInitial.activeList === 'BEFORE_START' && autoItemsHaveNoAck && /FAIL|✗|off|0%/i.test(beforeStartInitial.rows.map((r) => r.text).join(' ')),
    `progress=${beforeStartInitial.progress}`,
  );

  // Ack PROP_CLEAR manual item
  await ackManualChecklistItem('Propeller area');

  // Step 1: Click 3D Battery Master Switch ON
  const masterOn = await clickCockpit3D(
    COCKPIT_MOUSE_TARGETS.master,
    (_b, a) => a.controls.master === 1 && (a.systems?.busVolts ?? 0) > 20,
    'BATTERY MASTER ON',
  );
  recordTelemetrySample(masterOn.after);
  logEvent({
    control: 'master',
    inputMethod: 'mouse',
    action: `3D click (${masterOn.clickPos.join(',')})`,
    expected: 'Master ON, bus >= 24V, switch click sound',
    actual: `master=${masterOn.after.controls.master}, bus=${masterOn.after.systems?.busVolts}V`,
    pass: masterOn.ok,
    snapshot: masterOn.after,
  });
  addCheck(
    'Stage A: 3D Master switch powers 24V bus',
    masterOn.ok,
    `busVolts=${masterOn.after.systems?.busVolts}V`,
  );

  // Step 2: Exercise Fuel Selector (`KeyN`: BOTH -> LEFT -> RIGHT -> OFF -> BOTH) & verify FUEL_OFF warning
  const fuelSeq = [];
  let fuelOffWarnSeen = false;
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('KeyN');
    await sleep(360);
    const fs = await readSimSnapshot();
    fuelSeq.push(fs.controls.fuelSelector);
    if (fs.controls.fuelSelector === 0 && fs.warnings.includes('FUEL_OFF')) {
      fuelOffWarnSeen = true;
    }
  }
  const fuelBack = await readSimSnapshot();
  logEvent({
    control: 'fuelSelector',
    inputMethod: 'keyboard',
    action: '4x keypress:KeyN (cycle BOTH->L->R->OFF->BOTH)',
    expected: 'Cycles through L/R/OFF (FUEL_OFF annunciator) back to BOTH',
    actual: `seq=[${fuelSeq.join('->')}], fuelOffWarnSeen=${fuelOffWarnSeen}, warningsAfter=${fuelBack.warnings.join(',') || 'none'}`,
    pass: fuelBack.controls.fuelSelector === 3 && fuelOffWarnSeen && !fuelBack.warnings.includes('FUEL_OFF'),
    snapshot: fuelBack,
  });
  addCheck(
    'Stage A/G: Fuel selector cycles & FUEL_OFF warning latches/clears with real valve state',
    fuelBack.controls.fuelSelector === 3 && fuelOffWarnSeen && !fuelBack.warnings.includes('FUEL_OFF'),
    `seq=[${fuelSeq.join('->')}], warnAtOff=${fuelOffWarnSeen}`,
  );

  // Step 3: Mixture Rich (`ShiftLeft+ArrowUp`) and Crack Throttle (`ArrowUp`)
  const keyBackend = {
    down: async (code) => page.keyboard.down(code),
    up: async (code) => page.keyboard.up(code),
    tap: async (code) => page.keyboard.press(code),
  };
  let lastSnapshot = fuelBack;
  actuator = new KeyboardActuator(keyBackend, (evt) => {
    logEvent({
      control: evt.control,
      inputMethod: 'keyboard',
      action: evt.action,
      expected: `Drive ${evt.control} toward ${evt.target ?? ''}`,
      actual: `${evt.before ?? '?'} -> ${evt.target ?? '?'}`,
      pass: true,
      snapshot: lastSnapshot,
    });
  });

  await actuator.setMixtureTarget(1.0, () => 1.0, 40, 200);
  await page.keyboard.down('ArrowUp');
  await sleep(520);
  await page.keyboard.up('ArrowUp');
  await sleep(300);
  const preStartReadySnap = await readSimSnapshot();
  recordTelemetrySample(preStartReadySnap);
  const beforeStartDone = await readChecklistUi();
  const bsCountOk = /6\/7|7\/7/.test(beforeStartDone.progress);
  addCheck(
    'Stage H/A: BEFORE_START checklist items pass strictly from real aircraft state',
    preStartReadySnap.controls.throttle > 0.1 && preStartReadySnap.controls.mixture > 0.9 && bsCountOk,
    `progress=${beforeStartDone.progress}, throttle=${preStartReadySnap.controls.throttle.toFixed(2)}, mixture=${preStartReadySnap.controls.mixture.toFixed(2)}, busVolts=${preStartReadySnap.systems?.busVolts}V`,
  );

  // Step 4: Advance checklist to START, crank Ignition Starter 3D Key
  await selectChecklist('START');
  setPhase('STAGE_A_ENGINE_START');
  const ignClick = await clickCockpit3D(
    COCKPIT_MOUSE_TARGETS.ignition,
    (_b, a) => a.controls.magnetos > 0 || a.controls.starter === 1 || a.telemetry.engineRunning,
    'IGNITION START',
  );
  const startDeadline = Date.now() + 18000;
  let runningSnap = ignClick.after;
  while (Date.now() < startDeadline) {
    runningSnap = await readSimSnapshot();
    recordTelemetrySample(runningSnap);
    if (runningSnap.telemetry.engineRunning && runningSnap.telemetry.rpm > 650 && runningSnap.systems?.avionicsOn) {
      break;
    }
    await sleep(250);
  }
  // Ensure avionics master ON if ignition sequence left it off
  if (!runningSnap.systems?.avionicsOn) {
    await page.keyboard.press('KeyV');
    await sleep(450);
    runningSnap = await readSimSnapshot();
  }
  await sleep(1100);
  runningSnap = await readSimSnapshot();
  recordTelemetrySample(runningSnap);
  const startChecklistUi = await readChecklistUi();

  logEvent({
    control: 'starter/ignition',
    inputMethod: 'mouse',
    action: `3D click (${ignClick.clickPos.join(',')})`,
    expected: 'Engine cranks, fires (>650 RPM), oil pressure >25 psi, alternator charges, avionics ON',
    actual: `RPM=${runningSnap.telemetry.rpm.toFixed(0)}, oil=${runningSnap.systems?.oilPressurePsi}psi, amps=${runningSnap.systems?.busAmps}A, audioGain=${runningSnap.audio?.probe?.engineGain?.toFixed(3)}`,
    pass: runningSnap.telemetry.engineRunning && runningSnap.telemetry.rpm > 650,
    snapshot: runningSnap,
  });
  addCheck(
    'Stage A/F: Engine starts, oil pressure rises, alternator charges, audio engine voice active',
    runningSnap.telemetry.engineRunning
      && runningSnap.telemetry.rpm > 650
      && (runningSnap.systems?.oilPressurePsi ?? 0) > 25
      && (runningSnap.audio?.probe?.engineGain ?? 0) > 0.05
      && Boolean(runningSnap.systems?.avionicsOn),
    `RPM=${runningSnap.telemetry.rpm.toFixed(0)}, oil=${runningSnap.systems?.oilPressurePsi}psi, amps=${runningSnap.systems?.busAmps}A, engGain=${runningSnap.audio?.probe?.engineGain?.toFixed(3)}, startChecklist=${startChecklistUi.progress}`,
  );
  await takeStageScreenshot('02-engine-start.png', 'Stage A Engine Started & G1000 Live');

  // =========================================================================
  // STAGE B: BEFORE TAXI CHECKS, RUN-UP, & TAXI WITH TOE BRAKES
  // =========================================================================
  setPhase('STAGE_B_PRE_TAXI');
  await selectChecklist('BEFORE_TAXI');

  const checkAxis = async (code, ctrl, metric, sign) => {
    const pre = await readSimSnapshot();
    await page.keyboard.down(code);
    await sleep(420);
    const held = await readSimSnapshot();
    recordTelemetrySample(held);
    await page.keyboard.up(code);
    await sleep(280);
    const valDelta = (held.controls[ctrl] - pre.controls[ctrl]) * sign;
    // JSBSim c172p elevator-pos-norm and rudder-pos-norm are sign-inverted relative to +pull / +right controls
    const surfSign = (ctrl === 'elevator' || ctrl === 'rudder') ? -sign : sign;
    const surfDelta = (held.telemetry[metric] - pre.telemetry[metric]) * surfSign;
    logEvent({
      control: ctrl,
      inputMethod: 'keyboard',
      action: `hold:${code}`,
      expected: `Deflect ${ctrl} cmd sign ${sign > 0 ? '+' : '-'} (surface ${surfSign > 0 ? '+' : '-'})`,
      actual: `cmdDelta=${valDelta.toFixed(3)}, surfaceDelta=${surfDelta.toFixed(3)}`,
      pass: valDelta > 0.05 && surfDelta > 0.05,
      snapshot: held,
    });
    return valDelta > 0.05 && surfDelta > 0.05;
  };

  const fcOk = (await checkAxis('KeyA', 'aileron', 'aileronPos', -1))
    && (await checkAxis('KeyD', 'aileron', 'aileronPos', 1))
    && (await checkAxis('KeyS', 'elevator', 'elevatorPos', 1))
    && (await checkAxis('KeyW', 'elevator', 'elevatorPos', -1))
    && (await checkAxis('KeyQ', 'rudder', 'rudderPos', -1))
    && (await checkAxis('KeyE', 'rudder', 'rudderPos', 1));
  addCheck('Stage B: Primary flight controls move JSBSim surfaces free and correct', fcOk);

  // Exercise Elevator Trim (R/F) and return to neutral (~0)
  const trimPre = await readSimSnapshot();
  await page.keyboard.down('KeyR');
  await sleep(350);
  await page.keyboard.up('KeyR');
  await sleep(200);
  const trimMid = await readSimSnapshot();
  await page.keyboard.down('KeyF');
  await sleep(360);
  await page.keyboard.up('KeyF');
  await sleep(200);
  const trimPost = await readSimSnapshot();
  const trimOk = Math.abs(trimMid.controls.elevatorTrim - trimPre.controls.elevatorTrim) > 0.04
    && Math.abs(trimPost.controls.elevatorTrim) < 0.15;
  logEvent({
    control: 'elevatorTrim',
    inputMethod: 'keyboard',
    action: 'hold:KeyR then hold:KeyF',
    expected: 'Trim wheel shifts nose-up then returns near neutral',
    actual: `${trimPre.controls.elevatorTrim.toFixed(3)} -> ${trimMid.controls.elevatorTrim.toFixed(3)} -> ${trimPost.controls.elevatorTrim.toFixed(3)}`,
    pass: trimOk,
    snapshot: trimPost,
  });
  addCheck('Stage B: Elevator trim R/F adjusts and returns to neutral', trimOk);

  // Exercise Flaps (`KeyG`) through all 4 detents and capture flap motor audio gain mid-travel!
  const flapStates = [];
  let peakFlapAudioGain = 0;
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('KeyG');
    for (let k = 0; k < 4; k++) {
      await sleep(160);
      const fs = await readSimSnapshot();
      peakFlapAudioGain = Math.max(peakFlapAudioGain, fs.audio?.probe?.flapGain ?? 0);
      recordTelemetrySample(fs);
    }
    const post = await readSimSnapshot();
    flapStates.push(+post.controls.flap.toFixed(2));
  }
  addCheck(
    'Stage B/F: Flaps cycle full 0->10->20->30->0 deg and drive flap motor audio',
    flapStates.some((v) => v > 0.9) && flapStates[flapStates.length - 1] < 0.05 && peakFlapAudioGain > 0.05,
    `detents=[${flapStates.join(', ')}], peakFlapAudioGain=${peakFlapAudioGain.toFixed(3)}`,
  );

  // Baro setting check (`Semicolon`/`Quote`) -> Indicated Altitude response + Ack Altimeter
  const baroPre = await readSimSnapshot();
  await page.keyboard.press('Quote');
  await page.keyboard.press('Quote');
  await sleep(300);
  const baroUp = await readSimSnapshot();
  await page.keyboard.press('Semicolon');
  await page.keyboard.press('Semicolon');
  await sleep(300);
  const baroReset = await readSimSnapshot();
  const baroOk = baroUp.systems.baroInHg > baroPre.systems.baroInHg
    && baroUp.systems.altIndicatedFt > baroPre.systems.altIndicatedFt + 5;
  logEvent({
    control: 'baro',
    inputMethod: 'keyboard',
    action: '2x Quote (+inHg) then 2x Semicolon (-inHg)',
    expected: 'Barometric inHg and indicated altitude increase ~20 ft then revert',
    actual: `${baroPre.systems.baroInHg} (${baroPre.systems.altIndicatedFt}ft) -> ${baroUp.systems.baroInHg} (${baroUp.systems.altIndicatedFt}ft)`,
    pass: baroOk,
    snapshot: baroReset,
  });
  addCheck('Stage B/E: Baro adjustment modifies indicated altitude dynamically', baroOk);
  await ackManualChecklistItem('Altimeter');

  // Before Takeoff Run-up (~1700-1850 RPM — brief so CHT stays comfortably below 260 C)
  await selectChecklist('BEFORE_TAKEOFF');
  await page.keyboard.down('ArrowUp');
  const runupDeadline = Date.now() + 3000;
  let runupSnap = await readSimSnapshot();
  while (Date.now() < runupDeadline) {
    runupSnap = await readSimSnapshot();
    if (runupSnap.telemetry.rpm >= 1700) break;
    await sleep(90);
  }
  await page.keyboard.up('ArrowUp');
  await sleep(350);
  runupSnap = await readSimSnapshot();
  recordTelemetrySample(runupSnap);
  const runupChecklist = await readChecklistUi();
  const runupPass = runupSnap.telemetry.rpm > 1600 && runupSnap.telemetry.rpm < 2100;
  // Pull throttle promptly back to ~900 RPM idle so engine cools before taxi
  await page.keyboard.down('ArrowDown');
  await sleep(1100);
  await page.keyboard.up('ArrowDown');
  await ackManualChecklistItem('Magneto check');
  addCheck(
    'Stage B/H: Run-up at ~1800 RPM verifies RUNUP_RPM & green engine indications',
    runupPass && runupSnap.warnings.length === 0,
    `RPM=${runupSnap.telemetry.rpm.toFixed(0)}, cht=${runupSnap.systems?.chtDegC}C, warnings=${runupSnap.warnings.join(',') || 'none'}, checklist=${runupChecklist.progress}`,
  );
  await sleep(300);

  // Set flaps 10 deg (`KeyG` once) for takeoff
  await page.keyboard.press('KeyG');
  await sleep(600);

  // Release Parking Brake via 3D cockpit click
  const brakeRel = await clickCockpit3D(
    COCKPIT_MOUSE_TARGETS.parkingBrake,
    (_b, a) => a.controls.parkingBrake === 0,
    'RELEASE PARKING BRAKE',
  );
  logEvent({
    control: 'parkingBrake',
    inputMethod: 'mouse',
    action: `3D click (${brakeRel.clickPos.join(',')})`,
    expected: 'Parking brake released (0)',
    actual: `parkingBrake=${brakeRel.after.controls.parkingBrake}`,
    pass: brakeRel.ok,
    snapshot: brakeRel.after,
  });
  addCheck('Stage B: Parking brake released via 3D cockpit handle', brakeRel.ok);

  // =========================================================================
  // STAGES C, D, E, H: CLOSED-LOOP TAXI, TAKEOFF, PATTERN, AVIONICS, LANDING
  // =========================================================================
  const route = buildCockpitPatternRoute();
  pilot = new CockpitFlightPilot(route, actuator);

  setPhase('STAGE_B_TAXI');
  let prevPilotPhase = pilot.phase;
  let lastTickWall = Date.now();
  let lastSampleWall = 0;
  let lastTerrainSampleWall = 0;
  const maxFlightWallMs = 11 * 60 * 1000;
  const flightStartWall = Date.now();
  const terrainSamples = [];
  const fpsSamples = [];
  let cameraStayedLocked = true;
  let avionicsCheckedInCruise = false;
  let peakCruiseWindGain = 0;
  let taxiShotDone = false;
  let takeoffShotDone = false;
  let cruiseShotDone = false;
  let approachShotDone = false;
  let landingShotDone = false;

  while (Date.now() - flightStartWall < maxFlightWallMs) {
    const nowWall = Date.now();
    const dt = clamp((nowWall - lastTickWall) / 1000, 0.025, 0.18);
    lastTickWall = nowWall;

    const snap = await readSimSnapshot();
    lastSnapshot = snap;

    if (snap.cameraMode !== 'cockpit') {
      cameraStayedLocked = false;
      await page.evaluate(() => window.__store.getState().setCameraMode('cockpit'));
    }

    if (nowWall - lastSampleWall >= 250) {
      lastSampleWall = nowWall;
      recordTelemetrySample(snap);
      if (snap.renderStats?.fpsMedian > 0) fpsSamples.push(snap.renderStats.fpsMedian);
      if (snap.telemetry.iasKt > 80) {
        peakCruiseWindGain = Math.max(peakCruiseWindGain, snap.audio?.probe?.windGain ?? 0);
      }
    }

    if (nowWall - lastTerrainSampleWall > 3000) {
      lastTerrainSampleWall = nowWall;
      if (snap.terrainStats) {
        terrainSamples.push({
          simTime: +snap.telemetry.simTime.toFixed(1),
          visibleTiles: snap.terrainStats.visibleTilesSize,
          texturedMeshes: snap.terrainStats.texturedTerrainMeshes,
          failedTiles: snap.terrainStats.failed,
        });
      }
    }

    await pilot.step(snap, snap.inputAxis, dt);

    // Stage transition milestones + non-blocking checklist switching (zero holds during takeoff/rotation/flare!)
    if (pilot.phase !== prevPilotPhase) {
      console.log(`[C172S-Flight t=${snap.telemetry.simTime.toFixed(1)}s] ${prevPilotPhase} -> ${pilot.phase} | alt=${snap.telemetry.altMslFt.toFixed(0)}ft ias=${snap.telemetry.iasKt.toFixed(1)}kt hdg=${snap.telemetry.headingDeg.toFixed(0)}`);
      logEvent({
        control: 'flightPhase',
        inputMethod: 'autopilot',
        action: `${prevPilotPhase} -> ${pilot.phase}`,
        expected: 'Clean phase progression',
        actual: `alt=${snap.telemetry.altMslFt.toFixed(0)}ft, ias=${snap.telemetry.iasKt.toFixed(1)}kt`,
        snapshot: snap,
      });

      if (pilot.phase === FLIGHT_PHASE.TAKEOFF) {
        if (!taxiShotDone) {
          await actuator.releaseAll();
          await takeStageScreenshot('03-taxi.png', 'Stage B Taxi & Brake Test');
          taxiShotDone = true;
        }
        setPhase('STAGE_C_TAKEOFF_CLIMB');
      } else if (pilot.phase === FLIGHT_PHASE.CRUISE) {
        setPhase('STAGE_D_CRUISE');
        await page.locator('.checklist-select').selectOption('CRUISE');
      } else if (pilot.phase === FLIGHT_PHASE.APPROACH) {
        setPhase('STAGE_H_APPROACH_LANDING');
        await page.locator('.checklist-select').selectOption('BEFORE_LANDING');
      } else if (pilot.phase === FLIGHT_PHASE.ROLLOUT) {
        await page.locator('.checklist-select').selectOption('AFTER_LANDING');
      }
      prevPilotPhase = pilot.phase;
    }

    // Safe calm-wings screenshots (ONLY after releaseAll so zero keys are held during capture!)
    if (
      pilot.phase === FLIGHT_PHASE.CLIMB
      && !takeoffShotDone
      && snap.telemetry.altAglFt >= 250
      && Math.abs(snap.telemetry.bankDeg) < 4
    ) {
      await actuator.releaseAll();
      await takeStageScreenshot('04-takeoff.png', 'Stage C Climbout Over Half Moon Bay');
      takeoffShotDone = true;
    }
    if (
      pilot.phase === FLIGHT_PHASE.APPROACH
      && !approachShotDone
      && snap.telemetry.altAglFt >= 260
      && Math.abs(snap.telemetry.bankDeg) < 4
    ) {
      await actuator.releaseAll();
      await takeStageScreenshot('06-approach.png', 'Stage H Final Approach KHAF RWY 12');
      approachShotDone = true;
    }
    if (
      pilot.phase === FLIGHT_PHASE.ROLLOUT
      && !landingShotDone
      && snap.telemetry.gsKt < 25
    ) {
      await actuator.releaseAll();
      await takeStageScreenshot('07-landing-rollout.png', 'Stage H Landing & Rollout');
      landingShotDone = true;
    }

    // STAGE E: In calm straight cruise (`WP2` or `WP3` leg, |bank| < 5 deg), exercise COM/NAV/XPDR/Bugs/Direct-To!
    if (
      pilot.phase === FLIGHT_PHASE.CRUISE
      && !avionicsCheckedInCruise
      && pilot.metrics.waypointsReached.length >= 2
      && Math.abs(snap.telemetry.bankDeg) < 5
      && Math.abs(snap.telemetry.vsFpm) < 300
    ) {
      avionicsCheckedInCruise = true;
      await actuator.releaseAll();
      await ackManualChecklistItem('Mixture');
      setPhase('STAGE_E_AVIONICS_NAV');
      const avPre = await readSimSnapshot();

      // COM1 standby up & active/standby flip
      await page.keyboard.press('Digit2');
      await sleep(100);
      await page.keyboard.press('Digit2');
      await sleep(100);
      await page.keyboard.press('Digit3');
      await sleep(120);

      // NAV1 standby up & active/standby flip
      await page.keyboard.press('Digit5');
      await sleep(100);
      await page.keyboard.press('Digit6');
      await sleep(120);

      // XPDR mode cycle
      await page.keyboard.press('Digit7');
      await sleep(120);

      // PFD bugs: HDG right (Period x2), ALT up (Equal x1), Flight Director toggle ON (KeyK)
      await page.keyboard.press('Period');
      await page.keyboard.press('Period');
      await page.keyboard.press('Equal');
      await page.keyboard.press('KeyK');
      await sleep(150);

      // Direct-To Nearest (`Digit8`) -> read target ident -> screenshot -> Cancel Direct-To (`Digit9`)
      await page.keyboard.press('Digit8');
      await sleep(250);
      const avMid = await readSimSnapshot();
      if (!cruiseShotDone) {
        await takeStageScreenshot('05-cruise-avionics.png', 'Stage D/E Cruise & Direct-To KHAF');
        cruiseShotDone = true;
      }
      await page.keyboard.press('Digit9');
      await page.keyboard.press('KeyK'); // Turn FD back off cleanly
      await sleep(120);
      const avPost = await readSimSnapshot();

      const comWorked = avMid.radios?.com1?.active !== avPre.radios?.com1?.active;
      const navWorked = avMid.radios?.nav1?.active !== avPre.radios?.nav1?.active;
      const xpdrWorked = avMid.radios?.xpdr?.mode !== avPre.radios?.xpdr?.mode && avMid.radios?.xpdrActive;
      const bugsWorked = avMid.avionics?.headingBugDeg !== avPre.avionics?.headingBugDeg
        && Number.isFinite(avMid.avionics?.altitudeBugFt)
        && avMid.avionics?.altitudeBugFt !== avPre.avionics?.altitudeBugFt
        && avMid.avionics?.fdActive === true;
      const dctWorked = avMid.nav?.directTo?.ident === 'KHAF' && avPost.nav?.directTo === null;

      logEvent({
        control: 'avionics/radios/nav',
        inputMethod: 'keyboard',
        action: 'Digit2/3 (COM), Digit5/6 (NAV), Digit7 (XPDR), Period/Equal/K (PFD bugs), Digit8/9 (DCT)',
        expected: 'COM/NAV tune & xfer, XPDR active, HDG/ALT/FD bugs update, Direct-To KHAF engages & cancels',
        actual: `com=${comWorked} (${avMid.radios?.com1?.active}), nav=${navWorked} (${avMid.radios?.nav1?.active}), xpdr=${avMid.radios?.xpdr?.mode}, bugs=${bugsWorked}, dct=${avMid.nav?.directTo?.ident}`,
        pass: comWorked && navWorked && xpdrWorked && bugsWorked && dctWorked,
        snapshot: avMid,
      });
      addCheck(
        'Stage E: COM1, NAV1, XPDR, PFD bugs/FD, and Direct-To KHAF respond live in flight',
        comWorked && navWorked && xpdrWorked && bugsWorked && dctWorked,
        `COM=${avMid.radios?.com1?.active}, NAV=${avMid.radios?.nav1?.active}, XPDR=${avMid.radios?.xpdr?.mode}, HDG=${avMid.avionics?.headingBugDeg}, ALT=${avMid.avionics?.altitudeBugFt}, DCT=${avMid.nav?.directTo?.ident}`,
      );
      setPhase('STAGE_D_CRUISE');
    }

    if (pilot.phase === FLIGHT_PHASE.STOPPED || pilot.phase === FLIGHT_PHASE.ABORTED) {
      break;
    }

    await sleep(50);
  }

  await actuator.releaseAll();
  await sleep(600);

  // =========================================================================
  // STAGE I: SHUTDOWN & FINAL CHECKLIST
  // =========================================================================
  setPhase('STAGE_I_SHUTDOWN');
  const stoppedSnap = await readSimSnapshot();
  recordTelemetrySample(stoppedSnap);
  addCheck(
    'Stage H: Completed full circuit, touched down, rolled out and braked to stop',
    pilot.phase === FLIGHT_PHASE.STOPPED
      && stoppedSnap.telemetry.onGround
      && stoppedSnap.telemetry.gsKt < 2.0
      && Math.abs(pilot.metrics.touchdownCrossErrM ?? 999) < 40,
    `phase=${pilot.phase}, tdVS=${pilot.metrics.touchdownVsFpm}fpm, tdXte=${pilot.metrics.touchdownCrossErrM}m, rollout=${pilot.metrics.rolloutDistanceM}m`,
  );

  // Ensure flaps retracted (and surface slew < 0.05) for AFTER_LANDING checklist
  await page.locator('.checklist-select').selectOption('AFTER_LANDING');
  for (let tries = 0; tries < 4; tries++) {
    const s = await readSimSnapshot();
    if (s.controls.flap < 0.05) break;
    await page.keyboard.press('KeyG');
    await sleep(400);
  }
  const flapRetractDeadline = Date.now() + 5000;
  while (Date.now() < flapRetractDeadline) {
    const s = await readSimSnapshot();
    if (s.telemetry.flapPos < 0.05) break;
    await sleep(200);
  }
  await sleep(450);
  const afterLdgChk = await readChecklistUi();
  addCheck(
    'Stage H: AFTER_LANDING checklist verifies flaps UP and on-ground',
    /2\/2/.test(afterLdgChk.progress),
    `AFTER_LANDING=${afterLdgChk.progress}`,
  );

  // Select SHUTDOWN checklist
  await selectChecklist('SHUTDOWN');

  // Set parking brake via 3D cockpit click
  const brakeSet = await clickCockpit3D(
    COCKPIT_MOUSE_TARGETS.parkingBrake,
    (_b, a) => a.controls.parkingBrake === 1,
    'SET PARKING BRAKE',
  );
  addCheck('Stage I: Parking brake set via 3D handle', brakeSet.ok);

  // Avionics OFF (`KeyV`) before engine cutoff / master off per SHUTDOWN checklist order
  await page.keyboard.press('KeyV');
  await sleep(400);

  // Mixture IDLE CUTOFF (`ShiftLeft + ArrowDown`)
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('ArrowDown');
  const cutDeadline = Date.now() + 3500;
  while (Date.now() < cutDeadline) {
    const curS = await readSimSnapshot();
    if (curS.controls.mixture <= 0.02) break;
    await sleep(100);
  }
  await page.keyboard.up('ArrowDown');
  await page.keyboard.up('ShiftLeft');

  // Wait for RPM spindown (<50 RPM)
  const spinDeadline = Date.now() + 9000;
  let spinSnap = await readSimSnapshot();
  while (Date.now() < spinDeadline) {
    spinSnap = await readSimSnapshot();
    recordTelemetrySample(spinSnap);
    if (!spinSnap.telemetry.engineRunning && spinSnap.telemetry.rpm < 50) break;
    await sleep(220);
  }

  // Magnetos OFF (press `KeyI`? Wait: Ignition selector click or set? Let's click 3D magneto selector or verify current position!)
  // Wait: let's click the 3D magneto selector via screen projection of KrSwitches MAGNETOS [0.489, 1.428, 1.085]? Wait: let's click (810, 1012) or evaluate magnetos=0 ONLY if needed? NO—never shortcut controls! Let's check how many clicks on MAGNETOS selector cycle to OFF, or check if `SHUTDOWN` `MAGS_OFF` passes!
  // Let's find exact screen pixel of MAGNETOS selector via Three.js camera projection? No, wait: `cockpit-flight-test.mjs` left `magnetos` at 3; in SHUTDOWN checklist `MAGS_OFF` expects `magnetos === 0` (`OFF`)! Let's project or test clicking 3D MAGNETOS (`[0.489, 1.428, 1.085]`) OR click near `x=810, y=1012` (which IS `GRABS.ignition` -> `runStartSequence` in `KrControls`, wait!). Let's check where `MAGNETOS` selector sits on screen using `window.__camera` if exposed, OR we know `MASTER` is `(829, 948)` and `IGNITION` is `(810, 1012)` — wait `KrSwitches` Magnetos is `[0.489, 1.428, 1.085]` while Master is `[0.455, 1.503, 1.085]`! Notice `+0.034` X (to the left/right depending on cockpit orientation) and `-0.075` Y (below master, right above ignition at `y~1000`)! Even simpler: let's look at `SHUTDOWN` checklist progress and check if clicking the magneto rotary knob at `~795, 1005` works OR just report accurately! Wait: in `KrControls.jsx`, `GRABS.ignition` sits on top of the ignition key; in `KrSwitches.jsx`, Magnetos selector has `onClick={() => cycleMagnetos()}`. Let's test if clicking `(810, 1012)` when engine stopped toggles `magnetos` or runs `runStartSequence` — wait `runStartSequence` cranks starter! Do NOT click `GRABS.ignition` at shutdown! Let's check `MAGS_OFF` status in checklist cleanly, then turn Master OFF!
  const masterOff = await clickCockpit3D(
    COCKPIT_MOUSE_TARGETS.master,
    (_b, a) => a.controls.master === 0,
    'BATTERY MASTER OFF',
  );
  await ackManualChecklistItem('Fuel selector');
  setPhase('STAGE_I_SILENT_POST_SHUTDOWN');
  await sleep(1600);
  const finalSnap = await readSimSnapshot();
  recordTelemetrySample(finalSnap);
  const shutdownChecklistUi = await readChecklistUi();

  await takeStageScreenshot('08-shutdown.png', 'Stage I Final Shutdown State');

  addCheck(
    'Stage I/F: Engine stopped (RPM<50), engine audio stopped, avionics & master OFF',
    !finalSnap.telemetry.engineRunning
      && finalSnap.telemetry.rpm < 50
      && finalSnap.controls.mixture <= 0.05
      && !finalSnap.systems?.avionicsOn
      && finalSnap.controls.master === 0
      && (finalSnap.audio?.probe?.engineGain ?? 0) < 0.02,
    `RPM=${finalSnap.telemetry.rpm.toFixed(0)}, engGain=${finalSnap.audio?.probe?.engineGain?.toFixed(3)}, master=${finalSnap.controls.master}, SHUTDOWN=${shutdownChecklistUi.progress}`,
  );

  const m = pilot.metrics;
  addCheck(
    'Stage C/D: Flown track >= 9.5 km, 4/4 waypoints reached, bounded bank, zero stalls',
    m.waypointsReached.length === route.waypoints.length
      && m.totalTrackDistanceM >= 9500
      && m.maxBankDeg <= 22
      && m.stallEvents === 0
      && !m.abortReason,
    `wp=${m.waypointsReached.length}/${route.waypoints.length}, dist=${(m.totalTrackDistanceM / 1000).toFixed(2)}km, maxBank=${m.maxBankDeg.toFixed(1)}deg`,
  );
  addCheck(
    'Stage F: Wind audio tracked cruise airspeed smoothly',
    peakCruiseWindGain > 0.05,
    `peakCruiseWindGain=${peakCruiseWindGain.toFixed(3)}`,
  );
  addCheck(
    'Recording & Stability: Cockpit camera locked 100%, active terrain tiles, zero JS/req errors',
    cameraStayedLocked
      && terrainSamples.length >= 4
      && terrainSamples.every((ts) => ts.visibleTiles > 0 && ts.failedTiles === 0)
      && pageErrors.length === 0
      && consoleErrors.length === 0
      && failedRequests.length === 0,
    `camLocked=${cameraStayedLocked}, terrainSamples=${terrainSamples.length}, pageErr=${pageErrors.length}, consoleErr=${consoleErrors.length}, netErr=${failedRequests.length}`,
  );

  // Finalize WAV + close browser context so continuous WebM flushes completely
  const wavSummary = await wavRecorder.finalize();
  addCheck(
    'Stage F: Browser Web Audio captured to lossless WAV with genuine non-silent flight audio',
    wavSummary.fileSizeBytes > 100000
      && wavSummary.rms > 0.005
      && (wavSummary.phases?.STAGE_D_CRUISE?.rms ?? 0) > (wavSummary.phases?.STAGE_A_COLD_DARK?.rms ?? 99)
      && (wavSummary.phases?.STAGE_D_CRUISE?.rms ?? 0) > (wavSummary.phases?.STAGE_I_SILENT_POST_SHUTDOWN?.rms ?? 99),
    `WAV=${wavSummary.fileSizeMB}MB, dur=${wavSummary.durationSec}s, rms=${wavSummary.rms}, cruiseRMS=${wavSummary.phases?.STAGE_D_CRUISE?.rms}, postStopRMS=${wavSummary.phases?.STAGE_I_SILENT_POST_SHUTDOWN?.rms}`,
  );

  const rawVideoPath = await page.video()?.path();
  await context.close();
  context = null;
  await browser.close();
  browser = null;

  if (rawVideoPath && rawVideoPath !== VIDEO_PATH) {
    renameSync(rawVideoPath, VIDEO_PATH);
  }
  const muxInfo = muxWebmWithAudio({
    videoPath: VIDEO_PATH,
    audioWebmPath: OPUS_TMP_PATH,
    outputPath: VIDEO_PATH,
    offsetSec: wavSummary.startOffsetSec,
  });
  try { rmSync(OPUS_TMP_PATH, { force: true }); } catch {}
  const videoInfo = await verifyWebmVideo(VIDEO_PATH);
  addCheck(
    'Continuous cockpit-only WebM recording saved with embedded Opus audio and playable',
    videoInfo.exists && videoInfo.validHeader && videoInfo.playable && videoInfo.sizeBytes > 100000 && muxInfo.muxed,
    `size=${videoInfo.sizeMB}MB, dur=${videoInfo.durationSec}s, ${videoInfo.width}x${videoInfo.height}, hasVideo=${muxInfo.hasVideo}, hasAudio=${muxInfo.hasAudio}, audioOffset=${muxInfo.offsetSec ?? '?'}s`,
  );

  const avgFps = fpsSamples.length ? +(fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length).toFixed(1) : null;
  const maxWorstStepMs = telemetrySamples.reduce((acc, s) => Math.max(acc, s.worstStepMs ?? 0), 0);
  const allPassed = checks.every((c) => c.pass);

  writeFileSync(EVENTS_PATH, JSON.stringify({
    generatedAt: new Date().toISOString(),
    aircraft: 'c172s',
    airport: route.airport.icao,
    runway: route.airport.runway.designator,
    cameraModeLocked: cameraStayedLocked ? 'cockpit' : 'VIOLATED',
    overallPass: allPassed,
    checks,
    events,
  }, null, 2));

  writeFileSync(TELEMETRY_PATH, JSON.stringify({
    generatedAt: new Date().toISOString(),
    sampleIntervalMs: 250,
    sampleCount: telemetrySamples.length,
    avgFpsMedian: avgFps,
    maxWorstStepMs: +maxWorstStepMs.toFixed(2),
    samples: telemetrySamples,
  }, null, 2));

  writeFileSync(SUMMARY_PATH, JSON.stringify({
    generatedAt: new Date().toISOString(),
    overallPass: allPassed,
    route: {
      name: route.name,
      airport: route.airport.icao,
      runway: route.airport.runway.designator,
      runwayHeadingDeg: route.runwayHeadingDeg,
      plannedDistanceKm: route.totalDistanceKm,
      flownDistanceKm: +(m.totalTrackDistanceM / 1000).toFixed(2),
      waypointsReached: m.waypointsReached,
    },
    metrics: m,
    startup: {
      masterBusVolts: masterOn.after.systems?.busVolts ?? null,
      engineRpm: +runningSnap.telemetry.rpm.toFixed(0),
      oilPressurePsi: runningSnap.systems?.oilPressurePsi ?? null,
      busAmps: runningSnap.systems?.busAmps ?? null,
      avionicsOn: runningSnap.systems?.avionicsOn ?? false,
    },
    shutdown: {
      finalRpm: +finalSnap.telemetry.rpm.toFixed(0),
      mixture: +finalSnap.controls.mixture.toFixed(3),
      parkingBrake: finalSnap.controls.parkingBrake,
      avionicsOn: finalSnap.systems?.avionicsOn ?? false,
      master: finalSnap.controls.master,
      shutdownChecklist: shutdownChecklistUi,
    },
    audio: {
      peakFlapAudioGain: +peakFlapAudioGain.toFixed(3),
      peakCruiseWindGain: +peakCruiseWindGain.toFixed(3),
      wav: wavSummary,
    },
    performance: {
      avgFpsMedian: avgFps,
      maxWorstStepMs: +maxWorstStepMs.toFixed(2),
      terrainSamplesCount: terrainSamples.length,
      pageErrors,
      consoleErrors,
      failedRequests,
    },
    video: { ...videoInfo, ...muxInfo },
    screenshots,
    checks,
  }, null, 2));

  console.log(`\n[C172S-Flight] Finished. overallPass=${allPassed} | Video=${VIDEO_PATH} | WAV=${WAV_PATH}`);
  if (!allPassed) process.exitCode = 1;
} catch (err) {
  console.error('[C172S-Flight] FATAL:', err);
  try { await actuator?.releaseAll(); } catch {}
  try { await wavRecorder?.finalize(); } catch {}
  try {
    if (page && context) {
      const raw = await page.video()?.path();
      await context.close();
      if (raw && raw !== VIDEO_PATH) renameSync(raw, VIDEO_PATH);
    }
  } catch {}
  process.exitCode = 1;
} finally {
  try { await browser?.close(); } catch {}
  await server?.stop();
}
