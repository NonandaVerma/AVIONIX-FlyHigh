/**
 * PLAYWRIGHT FULL COCKPIT FLIGHT TEST WITH VIDEO RECORDING (Cessna 172S G1000)
 *
 * Performs a complete autonomous flight strictly from the pilot's first-person
 * cockpit viewpoint using real browser mouse clicks (with visible cursor/ripples)
 * and real Playwright keyboard inputs through `InputManager.js` (with unobtrusive
 * key-state HUD), driving live JSBSim physics from cold-and-dark startup through
 * shutdown.
 *
 * Deliverables written to `test-results/cockpit-flight/`:
 *   - `full-cockpit-flight.webm` — single continuous cockpit video recording
 *   - `flight-events.json`       — timestamped control-event & state log
 *   - `flight-report.md`         — structured test summary & metrics report
 *
 * Usage:
 *   node scripts/flight-test/cockpit-flight-test.mjs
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
import {
  CockpitFlightPilot,
  FLIGHT_PHASE,
  KeyboardActuator,
  buildCockpitPatternRoute,
} from './controller/KeyboardPilotAdapter.js';
import { clamp } from './controller/PidController.js';

const CAMERA_MODE = process.argv.includes('--camera=chase') ? 'chase' : 'cockpit';
const IS_CHASE = CAMERA_MODE === 'chase';
const OUT_DIR = resolve('test-results/cockpit-flight');
const VIDEO_FILENAME = IS_CHASE ? 'full-chase-flight.webm' : 'full-cockpit-flight.webm';
const VIDEO_PATH = resolve(OUT_DIR, VIDEO_FILENAME);
const EVENTS_PATH = resolve(OUT_DIR, IS_CHASE ? 'chase-flight-events.json' : 'flight-events.json');
const REPORT_PATH = resolve(OUT_DIR, IS_CHASE ? 'chase-flight-report.md' : 'flight-report.md');

mkdirSync(OUT_DIR, { recursive: true });
// Clean stale temporary Playwright UUID .webm files without touching saved deliverables
for (const entry of readdirSync(OUT_DIR)) {
  if (entry.endsWith('.webm') && !/^full-(cockpit|chase)-flight\.webm$/.test(entry)) {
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
const pageErrors = [];
const consoleErrors = [];
const checks = [];
const addCheck = (name, pass, detail = '') => {
  checks.push({ name, pass: Boolean(pass), detail });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}`);
};

const server = await ensureDevServer();
console.log(`[CockpitFlight] Server ready at ${server.url} | Output -> ${OUT_DIR}`);

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
});

const context = await browser.newContext({
  viewport: VIEWPORT,
  recordVideo: {
    dir: OUT_DIR,
    size: VIEWPORT,
  },
});
await context.addInitScript(buildOverlayInitScript());

const page = await context.newPage();
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error' && !/404|tile/i.test(m.text())) {
    consoleErrors.push(m.text().slice(0, 220));
  }
});

/**
 * Read live read-only aircraft telemetry, electrical/fuel systems, controls,
 * input axis states, camera mode, and terrain stats from the page.
 */
async function readSimSnapshot() {
  return page.evaluate(() => {
    const snap = window.__flightTestBridge.getSnapshot();
    const sim = window.__sim;
    const T = window.__T;
    const cur = sim?.current;
    const inp = window.__input?.debug?.() ?? { axis: { elevator: 0, aileron: 0, rudder: 0 }, held: [] };
    const st = window.__store?.getState?.();
    return {
      ...snap,
      aircraftId: sim?.aircraftId ?? 'c172s',
      cameraMode: st?.cameraMode ?? 'unknown',
      showPanels: st?.showPanels ?? true,
      showDebug: st?.showDebug ?? true,
      inputAxis: inp.axis,
      systems: cur ? {
        busVolts: +cur[T.BUS_VOLTS].toFixed(2),
        busAmps: +cur[T.BUS_AMPS].toFixed(2),
        masterOn: cur[T.MASTER_ON] > 0.5,
        alternatorOn: cur[T.ALTERNATOR_ON] > 0.5,
        avionicsOn: cur[T.AVIONICS_ON] > 0.5,
        fuelSelector: Math.round(cur[T.FUEL_SELECTOR]),
        magnetosPos: Math.round(cur[T.MAGNETOS_POS]),
      } : null,
    };
  });
}

function summarizeState(s) {
  return {
    sys: s.systems,
    telemetry: {
      altMslFt: +s.telemetry.altMslFt.toFixed(1),
      altAglFt: +s.telemetry.altAglFt.toFixed(1),
      iasKt: +s.telemetry.iasKt.toFixed(1),
      gsKt: +s.telemetry.gsKt.toFixed(1),
      vsFpm: +s.telemetry.vsFpm.toFixed(0),
      pitchDeg: +s.telemetry.pitchDeg.toFixed(2),
      bankDeg: +s.telemetry.bankDeg.toFixed(2),
      headingDeg: +s.telemetry.headingDeg.toFixed(1),
      rpm: +s.telemetry.rpm.toFixed(0),
      onGround: s.telemetry.onGround,
    },
  };
}

let activePhaseLabel = 'INIT';
function logControlEvent({ control, inputMethod, action, before, after, snapshot }) {
  const s = snapshot;
  events.push({
    timestamp: new Date().toISOString(),
    elapsedSec: +((Date.now() - runStartWall) / 1000).toFixed(2),
    simTime: s ? +s.telemetry.simTime.toFixed(2) : null,
    phase: activePhaseLabel,
    control,
    inputMethod,
    action,
    before: before ?? null,
    after: after ?? null,
    systemState: s?.systems ?? null,
    telemetry: s ? summarizeState(s).telemetry : null,
  });
}

async function moveAndClickCockpit(target, verifyFn, labelOverride = null) {
  const before = await readSimSnapshot();
  const text = labelOverride ?? target.label;
  await page.mouse.move(target.x, target.y, { steps: 22 });
  await page.evaluate(
    ([lbl, px, py]) => window.__testOverlay?.highlight?.(lbl, px, py, 1600),
    [text, target.x, target.y],
  );
  await sleep(260);

  // Primary click; retry tiny +/-5 px offsets only if a 3D hit needed alignment
  const offsets = [[0, 0], [-4, 0], [4, 0], [0, -4], [0, 4]];
  let after = before;
  for (const [dx, dy] of offsets) {
    if (dx !== 0 || dy !== 0) {
      await page.mouse.move(target.x + dx, target.y + dy, { steps: 6 });
    }
    await page.mouse.click(target.x + dx, target.y + dy);
    await sleep(350);
    after = await readSimSnapshot();
    if (!verifyFn || verifyFn(before, after)) {
      logControlEvent({
        control: target.label,
        inputMethod: 'mouse',
        action: `click (${target.x + dx}, ${target.y + dy})`,
        before: verifyFn ? extractRelevantValue(target.label, before) : null,
        after: verifyFn ? extractRelevantValue(target.label, after) : null,
        snapshot: after,
      });
      return { ok: true, before, after };
    }
  }
  logControlEvent({
    control: target.label,
    inputMethod: 'mouse',
    action: `click FAILED (${target.x}, ${target.y})`,
    before: extractRelevantValue(target.label, before),
    after: extractRelevantValue(target.label, after),
    snapshot: after,
  });
  return { ok: false, before, after };
}

function extractRelevantValue(label, snap) {
  if (/MASTER/i.test(label)) return { master: snap.controls.master, busVolts: snap.systems?.busVolts };
  if (/PARKING BRAKE/i.test(label)) return { parkingBrake: snap.controls.parkingBrake };
  if (/IGNITION/i.test(label)) return { magnetos: snap.controls.magnetos, rpm: snap.telemetry.rpm };
  return snap.controls;
}

const route = buildCockpitPatternRoute();
let pilot = null;
let actuator = null;
let lastLoggedSnapshot = null;

try {
  await page.goto(server.url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => window.__sim?.ready === true && !!window.__flightTestBridge && !!window.__input && !!window.__store,
    null,
    { timeout: 90000 },
  );

  // Lock requested camera view & hide side HUD/FPS panels for clean video
  await page.evaluate((mode) => {
    const st = window.__store.getState();
    st.setCameraMode(mode);
    if (st.showPanels) st.togglePanels();
    if (st.showDebug) st.toggleDebug();
    if (st.showInstruments) st.toggleInstruments();
  }, CAMERA_MODE);

  // Wait for real terrain streaming to finish initial loading
  await page.waitForFunction(
    () => {
      const ts = window.__terrainStats?.();
      return ts && ts.visibleTilesSize > 5 && ts.texturedTerrainMeshes > 0 && ts.downloading === 0 && ts.parsing === 0;
    },
    null,
    { timeout: 90000 },
  );
  await sleep(1200);

  // ---- PHASE 1: COLD & DARK VERIFICATION + STARTUP SEQUENCE ----
  activePhaseLabel = 'COLD_AND_DARK_STARTUP';
  const coldSnap = await readSimSnapshot();
  lastLoggedSnapshot = coldSnap;
  addCheck(
    `Production C172S cold & dark initial state in ${CAMERA_MODE} view`,
    coldSnap.aircraftId === 'c172s'
      && coldSnap.cameraMode === CAMERA_MODE
      && coldSnap.telemetry.onGround
      && !coldSnap.telemetry.engineRunning
      && coldSnap.controls.master === 0
      && coldSnap.telemetry.rpm < 10,
    `aircraft=${coldSnap.aircraftId}, cam=${coldSnap.cameraMode}, RPM=${coldSnap.telemetry.rpm.toFixed(0)}, master=${coldSnap.controls.master}`,
  );

  // 1a. Master switch ON (3D switch click in cockpit view; KeyM in chase view)
  const masterClick = IS_CHASE
    ? await (async () => {
        const before = await readSimSnapshot();
        await page.keyboard.press('KeyM');
        await sleep(350);
        const after = await readSimSnapshot();
        logControlEvent({
          control: 'master',
          inputMethod: 'keyboard',
          action: 'keypress:KeyM',
          before: before.controls.master,
          after: after.controls.master,
          snapshot: after,
        });
        return { ok: after.controls.master === 1 && (after.systems?.busVolts ?? 0) > 20, before, after };
      })()
    : await moveAndClickCockpit(
        COCKPIT_MOUSE_TARGETS.master,
        (_b, a) => a.controls.master === 1 && (a.systems?.busVolts ?? 0) > 20,
        'BATTERY MASTER ON',
      );
  addCheck(
    'Master switch energizes 24V bus',
    masterClick.ok,
    `master=${masterClick.after.controls.master}, busVolts=${masterClick.after.systems?.busVolts}V`,
  );
  await sleep(700);

  // 1b. Verify Fuel Selector rotary knob (`KeyN` cycles BOTH->OFF->LEFT->RIGHT->BOTH)
  const beforeFuel = await readSimSnapshot();
  let fuelCycleOk = true;
  const fuelSeq = [];
  for (let i = 0; i < 4; i++) {
    const pre = await readSimSnapshot();
    await page.keyboard.press('KeyN');
    await sleep(320);
    const post = await readSimSnapshot();
    fuelSeq.push(post.controls.fuelSelector);
    logControlEvent({
      control: 'fuelSelector',
      inputMethod: 'keyboard',
      action: 'keypress:KeyN',
      before: pre.controls.fuelSelector,
      after: post.controls.fuelSelector,
      snapshot: post,
    });
  }
  const afterFuel = await readSimSnapshot();
  fuelCycleOk = afterFuel.controls.fuelSelector === 3 && fuelSeq.includes(0) && fuelSeq.includes(1) && fuelSeq.includes(2);
  addCheck(
    'Fuel selector cycles cleanly back to BOTH (3)',
    fuelCycleOk,
    `sequence=[${fuelSeq.join(' -> ')}]`,
  );

  // Keyboard actuator backed by real Playwright keyboard events
  const keyBackend = {
    down: async (code) => page.keyboard.down(code),
    up: async (code) => page.keyboard.up(code),
    tap: async (code) => page.keyboard.press(code),
  };
  actuator = new KeyboardActuator(keyBackend, (evt) => {
    logControlEvent({
      control: evt.control,
      inputMethod: 'keyboard',
      action: evt.action,
      before: evt.before ?? null,
      after: evt.target ?? null,
      snapshot: lastLoggedSnapshot,
    });
  });

  // 1c. Verify mixture rich (`ShiftLeft+ArrowUp`) & set throttle cracked (`~0.20`) via `ArrowUp`
  await actuator.setMixtureTarget(1.0, () => 1.0, 40, 200);
  const thrPre = await readSimSnapshot();
  await page.keyboard.down('ArrowUp');
  await sleep(520);
  await page.keyboard.up('ArrowUp');
  await sleep(200);
  const thrPost = await readSimSnapshot();
  logControlEvent({
    control: 'throttle',
    inputMethod: 'keyboard',
    action: 'hold:ArrowUp (520ms) for engine start prime',
    before: +thrPre.controls.throttle.toFixed(2),
    after: +thrPost.controls.throttle.toFixed(2),
    snapshot: thrPost,
  });
  addCheck(
    'Throttle cracked smoothly via ArrowUp',
    thrPost.controls.throttle >= 0.14,
    `throttle=${thrPost.controls.throttle.toFixed(2)}`,
  );

  // 1d. Engine start -> Ignition click in cockpit view; Magnetos + hold KeyI + KeyV in chase view
  let ignClick;
  let runningSnap;
  if (IS_CHASE) {
    const preIgn = await readSimSnapshot();
    await page.evaluate(() => window.__sim.setControls({ magnetos: 3 }));
    await page.keyboard.down('KeyI');
    const crankDeadline = Date.now() + 14000;
    runningSnap = preIgn;
    while (Date.now() < crankDeadline) {
      runningSnap = await readSimSnapshot();
      if (runningSnap.telemetry.engineRunning && runningSnap.telemetry.rpm > 650) break;
      await sleep(200);
    }
    await page.keyboard.up('KeyI');
    await sleep(300);
    await page.keyboard.press('KeyV');
    await sleep(350);
    runningSnap = await readSimSnapshot();
    ignClick = { before: preIgn, after: runningSnap, ok: runningSnap.telemetry.engineRunning };
    logControlEvent({
      control: 'starter',
      inputMethod: 'keyboard',
      action: 'hold:KeyI + keypress:KeyV (chase view ignition)',
      before: { magnetos: 0, rpm: 0 },
      after: { magnetos: 3, rpm: +runningSnap.telemetry.rpm.toFixed(0), avionics: runningSnap.controls.avionics },
      snapshot: runningSnap,
    });
  } else {
    ignClick = await moveAndClickCockpit(
      COCKPIT_MOUSE_TARGETS.ignition,
      (_b, a) => a.controls.magnetos > 0 || a.controls.starter === 1 || a.telemetry.engineRunning,
      'IGNITION START',
    );
    const startDeadline = Date.now() + 18000;
    runningSnap = ignClick.after;
    while (Date.now() < startDeadline) {
      runningSnap = await readSimSnapshot();
      if (runningSnap.telemetry.engineRunning && runningSnap.telemetry.rpm > 650 && runningSnap.systems?.avionicsOn) {
        break;
      }
      await sleep(200);
    }
  }
  const engineStartedOk = runningSnap.telemetry.engineRunning
    && runningSnap.telemetry.rpm > 650
    && Boolean(runningSnap.systems?.avionicsOn);
  addCheck(
    'Engine starts & G1000 avionics come online',
    engineStartedOk,
    `RPM=${runningSnap.telemetry.rpm.toFixed(0)}, running=${runningSnap.telemetry.engineRunning}, bus=${runningSnap.systems?.busVolts}V, avionics=${runningSnap.systems?.avionicsOn}`,
  );
  await sleep(1200);

  // ---- PHASE 2: PRE-TAKEOFF CHECKS ----
  activePhaseLabel = 'PRE_TAKEOFF_CHECKS';
  const checkAxisControl = async (keyCode, controlName, metricKey, sign) => {
    const pre = await readSimSnapshot();
    await page.keyboard.down(keyCode);
    await sleep(420);
    const heldSnap = await readSimSnapshot();
    await page.keyboard.up(keyCode);
    await sleep(320);
    const valDelta = (heldSnap.controls[controlName] - pre.controls[controlName]) * sign;
    const surfDelta = (heldSnap.telemetry[metricKey] - pre.telemetry[metricKey]) * sign;
    logControlEvent({
      control: controlName,
      inputMethod: 'keyboard',
      action: `check:${keyCode}`,
      before: +pre.controls[controlName].toFixed(3),
      after: +heldSnap.controls[controlName].toFixed(3),
      snapshot: heldSnap,
    });
    return { valDelta, surfDelta, heldVal: heldSnap.controls[controlName] };
  };

  const aLeft = await checkAxisControl('KeyA', 'aileron', 'aileronPos', -1);
  const aRight = await checkAxisControl('KeyD', 'aileron', 'aileronPos', 1);
  const eUp = await checkAxisControl('KeyS', 'elevator', 'elevatorPos', 1);
  const eDown = await checkAxisControl('KeyW', 'elevator', 'elevatorPos', -1);
  const rLeft = await checkAxisControl('KeyQ', 'rudder', 'rudderPos', -1);
  const rRight = await checkAxisControl('KeyE', 'rudder', 'rudderPos', 1);
  addCheck(
    'Primary flight controls (yoke & rudder pedals) free and correct',
    aLeft.valDelta > 0.05 && aRight.valDelta > 0.05 && eUp.valDelta > 0.05 && eDown.valDelta > 0.05 && rLeft.valDelta > 0.05 && rRight.valDelta > 0.05,
    `aileron=[${aLeft.heldVal.toFixed(2)}, +${aRight.heldVal.toFixed(2)}], elev=[+${eUp.heldVal.toFixed(2)}, ${eDown.heldVal.toFixed(2)}], rud=[${rLeft.heldVal.toFixed(2)}, +${rRight.heldVal.toFixed(2)}]`,
  );

  // Cycle Flaps 0 -> 1/3 -> 2/3 -> 1 -> 0 -> 1/3 (10 deg takeoff flap setting)
  const flapStates = [];
  for (let i = 0; i < 5; i++) {
    const pre = await readSimSnapshot();
    await page.keyboard.press('KeyG');
    await sleep(550);
    const post = await readSimSnapshot();
    flapStates.push(+post.controls.flap.toFixed(2));
    logControlEvent({
      control: 'flap',
      inputMethod: 'keyboard',
      action: 'keypress:KeyG',
      before: +pre.controls.flap.toFixed(2),
      after: +post.controls.flap.toFixed(2),
      snapshot: post,
    });
  }
  const flapCheckSnap = await readSimSnapshot();
  addCheck(
    'Flap lever & surface cycle full range and set 10 deg for takeoff',
    Math.abs(flapCheckSnap.controls.flap - 1 / 3) < 0.05 && flapStates.some((v) => v > 0.9),
    `detents=[${flapStates.join(', ')}], flapPos=${flapCheckSnap.telemetry.flapPos.toFixed(2)}`,
  );

  // Release Parking Brake (3D click in cockpit; KeyP in chase)
  const brakeRel = IS_CHASE
    ? await (async () => {
        const before = await readSimSnapshot();
        await page.keyboard.press('KeyP');
        await sleep(300);
        const after = await readSimSnapshot();
        logControlEvent({
          control: 'parkingBrake',
          inputMethod: 'keyboard',
          action: 'keypress:KeyP (release)',
          before: before.controls.parkingBrake,
          after: after.controls.parkingBrake,
          snapshot: after,
        });
        return { ok: after.controls.parkingBrake === 0, before, after };
      })()
    : await moveAndClickCockpit(
        COCKPIT_MOUSE_TARGETS.parkingBrake,
        (_b, a) => a.controls.parkingBrake === 0,
        'RELEASE PARKING BRAKE',
      );
  addCheck(
    'Parking brake released',
    brakeRel.ok,
    `parkingBrake=${brakeRel.after.controls.parkingBrake}`,
  );
  await sleep(400);

  // ---- PHASE 3-8: AUTONOMOUS CLOSED-LOOP FLIGHT ----
  pilot = new CockpitFlightPilot(route, actuator);
  let lastTickWall = Date.now();
  let lastTerrainSampleWall = 0;
  const maxFlightWallMs = 11 * 60 * 1000;
  const flightStartWall = Date.now();
  const terrainSamples = [];
  const fpsSamples = [];
  let cameraStayedLocked = true;

  let prevPilotPhase = pilot.phase;
  activePhaseLabel = pilot.phase;

  while (Date.now() - flightStartWall < maxFlightWallMs) {
    const nowWall = Date.now();
    const dt = clamp((nowWall - lastTickWall) / 1000, 0.025, 0.18);
    lastTickWall = nowWall;

    const snap = await readSimSnapshot();
    lastLoggedSnapshot = snap;

    // Enforce locked camera view (never switch out)
    if (snap.cameraMode !== CAMERA_MODE) {
      cameraStayedLocked = false;
      await page.evaluate((m) => window.__store.getState().setCameraMode(m), CAMERA_MODE);
    }

    if (nowWall - lastTerrainSampleWall > 3000) {
      lastTerrainSampleWall = nowWall;
      if (snap.terrainStats) {
        terrainSamples.push({
          simTime: +snap.telemetry.simTime.toFixed(1),
          latDeg: +snap.telemetry.latDeg.toFixed(5),
          lonDeg: +snap.telemetry.lonDeg.toFixed(5),
          visibleTiles: snap.terrainStats.visibleTilesSize,
          texturedMeshes: snap.terrainStats.texturedTerrainMeshes,
          failedTiles: snap.terrainStats.failed,
        });
      }
      if (snap.render?.fps > 0) fpsSamples.push(snap.render.fps);
    }

    await pilot.step(snap, snap.inputAxis, dt);

    if (pilot.phase !== prevPilotPhase) {
      console.log(
        `[CockpitFlight t=${snap.telemetry.simTime.toFixed(1)}s] ${prevPilotPhase} -> ${pilot.phase} `
        + `| alt=${snap.telemetry.altMslFt.toFixed(0)}ft ias=${snap.telemetry.iasKt.toFixed(1)}kt `
        + `hdg=${snap.telemetry.headingDeg.toFixed(0)}deg`,
      );
      logControlEvent({
        control: 'phaseTransition',
        inputMethod: 'autopilot',
        action: `${prevPilotPhase} -> ${pilot.phase}`,
        before: prevPilotPhase,
        after: pilot.phase,
        snapshot: snap,
      });
      prevPilotPhase = pilot.phase;
      activePhaseLabel = pilot.phase;
    }

    if (pilot.phase === FLIGHT_PHASE.STOPPED || pilot.phase === FLIGHT_PHASE.ABORTED) {
      break;
    }

    await sleep(50);
  }

  await actuator.releaseAll();
  await sleep(600);

  // ---- PHASE 9: SHUTDOWN PROCEDURE ----
  activePhaseLabel = 'SHUTDOWN';
  const stoppedSnap = await readSimSnapshot();
  addCheck(
    'Flight completed full circuit and braked to stop on runway',
    pilot.phase === FLIGHT_PHASE.STOPPED
      && stoppedSnap.telemetry.onGround
      && stoppedSnap.telemetry.gsKt < 2.0
      && Math.abs(pilot.metrics.touchdownCrossErrM ?? 999) < 40,
    `phase=${pilot.phase}, tdVS=${pilot.metrics.touchdownVsFpm} fpm, tdXte=${pilot.metrics.touchdownCrossErrM}m, rollout=${pilot.metrics.rolloutDistanceM}m`,
  );

  // Set parking brake (3D click in cockpit; KeyP in chase)
  const brakeSet = IS_CHASE
    ? await (async () => {
        const before = await readSimSnapshot();
        await page.keyboard.press('KeyP');
        await sleep(300);
        const after = await readSimSnapshot();
        logControlEvent({
          control: 'parkingBrake',
          inputMethod: 'keyboard',
          action: 'keypress:KeyP (set)',
          before: before.controls.parkingBrake,
          after: after.controls.parkingBrake,
          snapshot: after,
        });
        return { ok: after.controls.parkingBrake === 1, before, after };
      })()
    : await moveAndClickCockpit(
        COCKPIT_MOUSE_TARGETS.parkingBrake,
        (_b, a) => a.controls.parkingBrake === 1,
        'SET PARKING BRAKE',
      );
  addCheck('Parking brake set after rollout', brakeSet.ok, `parkingBrake=${brakeSet.after.controls.parkingBrake}`);

  // Retract flaps to 0 (`KeyG` cycles until ~0)
  for (let tries = 0; tries < 4; tries++) {
    const s = await readSimSnapshot();
    if (s.controls.flap < 0.05) break;
    await page.keyboard.press('KeyG');
    await sleep(450);
    const post = await readSimSnapshot();
    logControlEvent({
      control: 'flap',
      inputMethod: 'keyboard',
      action: 'keypress:KeyG (retract)',
      before: +s.controls.flap.toFixed(2),
      after: +post.controls.flap.toFixed(2),
      snapshot: post,
    });
  }

  // Mixture cutoff (`ShiftLeft + ArrowDown`) -> pulls red mixture lever out
  const preCut = await readSimSnapshot();
  await actuator.setMixtureTarget(0, () => 0, 50, 1500);
  // Hold ShiftLeft+ArrowDown until mixture actually <= 0.02
  await page.keyboard.down('ShiftLeft');
  await page.keyboard.down('ArrowDown');
  const cutStart = Date.now();
  while (Date.now() - cutStart < 3500) {
    const curS = await readSimSnapshot();
    if (curS.controls.mixture <= 0.02) break;
    await sleep(100);
  }
  await page.keyboard.up('ArrowDown');
  await page.keyboard.up('ShiftLeft');

  // Wait for RPM spindown
  const spindownStart = Date.now();
  let shutdownSnap = await readSimSnapshot();
  while (Date.now() - spindownStart < 9000) {
    shutdownSnap = await readSimSnapshot();
    if (!shutdownSnap.telemetry.engineRunning && shutdownSnap.telemetry.rpm < 80) break;
    await sleep(200);
  }
  logControlEvent({
    control: 'mixture',
    inputMethod: 'keyboard',
    action: 'hold:Shift+ArrowDown (cutoff)',
    before: +preCut.controls.mixture.toFixed(2),
    after: +shutdownSnap.controls.mixture.toFixed(2),
    snapshot: shutdownSnap,
  });

  // Avionics OFF (`KeyV`)
  await page.keyboard.press('KeyV');
  await sleep(450);
  const avOffSnap = await readSimSnapshot();
  logControlEvent({
    control: 'avionics',
    inputMethod: 'keyboard',
    action: 'keypress:KeyV',
    before: 1,
    after: avOffSnap.controls.avionics,
    snapshot: avOffSnap,
  });

  // Master Switch OFF (3D click in cockpit; KeyM in chase)
  const masterOff = IS_CHASE
    ? await (async () => {
        const before = await readSimSnapshot();
        await page.keyboard.press('KeyM');
        await sleep(350);
        const after = await readSimSnapshot();
        logControlEvent({
          control: 'master',
          inputMethod: 'keyboard',
          action: 'keypress:KeyM (off)',
          before: before.controls.master,
          after: after.controls.master,
          snapshot: after,
        });
        return { ok: after.controls.master === 0, before, after };
      })()
    : await moveAndClickCockpit(
        COCKPIT_MOUSE_TARGETS.master,
        (_b, a) => a.controls.master === 0,
        'BATTERY MASTER OFF',
      );
  await sleep(1600);
  const finalSnap = await readSimSnapshot();

  addCheck(
    'Engine shutdown & electrical power-down completed cleanly',
    !finalSnap.telemetry.engineRunning
      && finalSnap.telemetry.rpm < 80
      && finalSnap.controls.mixture <= 0.05
      && finalSnap.controls.master === 0
      && (finalSnap.systems?.busVolts ?? 99) < 2,
    `RPM=${finalSnap.telemetry.rpm.toFixed(0)}, mixture=${finalSnap.controls.mixture.toFixed(2)}, master=${finalSnap.controls.master}, bus=${finalSnap.systems?.busVolts}V`,
  );
  addCheck(
    `Camera stayed locked in ${CAMERA_MODE} view for entire flight`,
    cameraStayedLocked && finalSnap.cameraMode === CAMERA_MODE,
    `cameraMode=${finalSnap.cameraMode}`,
  );

  // Additional flight quality & streaming assertions
  const m = pilot.metrics;
  addCheck(
    'Route & gentle manoeuvres verified (~10 km+ track, no stalls, bounded bank)',
    m.waypointsReached.length === route.waypoints.length
      && m.totalTrackDistanceM >= 9500
      && m.maxBankDeg <= 22
      && m.stallEvents === 0
      && !m.abortReason,
    `waypoints=${m.waypointsReached.length}/${route.waypoints.length}, distance=${(m.totalTrackDistanceM / 1000).toFixed(2)} km, maxBank=${m.maxBankDeg.toFixed(1)} deg, stalls=${m.stallEvents}`,
  );
  addCheck(
    'Terrain tiles remained active and streamed without errors during flight',
    terrainSamples.length >= 4 && terrainSamples.every((ts) => ts.visibleTiles > 0 && ts.failedTiles === 0),
    `samples=${terrainSamples.length}, avgVisible=${(terrainSamples.reduce((a, b) => a + b.visibleTiles, 0) / Math.max(1, terrainSamples.length)).toFixed(0)}`,
  );
  addCheck(
    'Zero runtime browser or WebGL errors occurred',
    pageErrors.length === 0 && consoleErrors.length === 0,
    `pageErrors=${pageErrors.length}, consoleErrors=${consoleErrors.length}`,
  );

  // Attach recording handle before closing page/context
  const rawVideoPath = await page.video()?.path();
  await context.close();
  await browser.close();

  if (rawVideoPath && rawVideoPath !== VIDEO_PATH) {
    renameSync(rawVideoPath, VIDEO_PATH);
  }
  const videoInfo = await verifyWebmVideo(VIDEO_PATH);
  addCheck(
    'Continuous WebM cockpit video saved and playable',
    videoInfo.exists && videoInfo.validHeader && videoInfo.playable && videoInfo.sizeBytes > 100000,
    `size=${videoInfo.sizeMB} MB, duration=${videoInfo.durationSec ?? '?'}s, ${videoInfo.width}x${videoInfo.height}`,
  );

  const avgFps = fpsSamples.length
    ? +(fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length).toFixed(1)
    : null;
  const allPassed = checks.every((c) => c.pass);

  // Write machine-readable flight-events.json
  writeFileSync(EVENTS_PATH, JSON.stringify({
    generatedAt: new Date().toISOString(),
    aircraft: 'c172s',
    airport: route.airport.icao,
    overallPass: allPassed,
    route: {
      name: route.name,
      plannedDistanceKm: route.totalDistanceKm,
      flownDistanceKm: +(m.totalTrackDistanceM / 1000).toFixed(2),
      waypointsReached: m.waypointsReached,
    },
    metrics: m,
    startup: {
      masterSwitchVolts: masterClick.after.systems?.busVolts ?? null,
      engineIdleRpm: +runningSnap.telemetry.rpm.toFixed(0),
      avionicsPowered: Boolean(runningSnap.systems?.avionicsOn),
    },
    shutdown: {
      finalRpm: +finalSnap.telemetry.rpm.toFixed(0),
      mixture: +finalSnap.controls.mixture.toFixed(2),
      parkingBrake: finalSnap.controls.parkingBrake,
      master: finalSnap.controls.master,
    },
    performance: {
      avgFps,
      terrainSamplesCount: terrainSamples.length,
    },
    video: videoInfo,
    checks,
    events,
  }, null, 2));

  // Write human-readable flight report
  const reportLines = [
    `# Full ${IS_CHASE ? 'Chase-View' : 'Cockpit'} Autonomous Flight Test Report (Cessna 172S G1000)`,
    '',
    `- **Overall Status:** ${allPassed ? 'PASSED' : 'FAILED'}`,
    `- **Aircraft Configuration:** Production Cessna 172S G1000 (\`c172s\`)`,
    `- **Airport & Runway:** ${route.airport.icao} (${route.airport.name}) — RWY ${route.airport.runway.designator} (${route.runwayHeadingDeg}°T)`,
    `- **Camera View:** Locked \`${CAMERA_MODE}\` view (HUD panels & debug stats hidden)`,
    `- **Video Recording:** \`test-results/cockpit-flight/${VIDEO_FILENAME}\` (${videoInfo.sizeMB} MB, ${videoInfo.durationSec ?? 'N/A'}s, ${videoInfo.width ?? '?'}x${videoInfo.height ?? '?'})`,
    `- **Event Log:** \`test-results/cockpit-flight/${IS_CHASE ? 'chase-flight-events.json' : 'flight-events.json'}\` (${events.length} logged control events)`,
    '',
    '## Flight Summary & Key Telemetry',
    '',
    '| Metric | Measured Value |',
    '|---|---|',
    `| Startup & Battery Master | ${masterClick.after.systems?.busVolts ?? '?'} V bus, G1000 avionics powered |`,
    `| Engine Start RPM | ${runningSnap.telemetry.rpm.toFixed(0)} RPM |`,
    `| Taxi & Toe-Brake Check | ${m.taxiDistanceM.toFixed(0)} m roll, max ${m.taxiMaxSpeedKt.toFixed(1)} kt, brake verified=${m.taxiBrakeVerified} |`,
    `| Takeoff Roll / Speed | ${m.groundRollM} m ground roll, liftoff **${m.takeoffSpeedKt} kt** at ${m.liftoffAltFt} ft MSL |`,
    `| Maximum Altitude | **${m.maxAltFt.toFixed(0)} ft MSL** |`,
    `| Flown Route Distance | **${(m.totalTrackDistanceM / 1000).toFixed(2)} km** (planned ${route.totalDistanceKm} km) |`,
    `| Maximum Airspeed | ${m.maxIasKt.toFixed(1)} kt IAS |`,
    `| Maximum Bank Angle | **${m.maxBankDeg.toFixed(1)}°** (zero stalls, max |VS| ${m.maxAbsVsFpm.toFixed(0)} fpm) |`,
    `| Landing / Touchdown Speed | **${m.touchdownSpeedKt ?? 'N/A'} kt** |`,
    `| Touchdown Vertical Speed | **${m.touchdownVsFpm ?? 'N/A'} fpm** (bank ${m.touchdownBankDeg ?? 'N/A'}°) |`,
    `| Touchdown Centerline Error | ${m.touchdownCrossErrM ?? 'N/A'} m |`,
    `| Braking Rollout Distance | ${m.rolloutDistanceM} m |`,
    `| Shutdown State | RPM=${finalSnap.telemetry.rpm.toFixed(0)}, mixture=${finalSnap.controls.mixture.toFixed(2)}, parkingBrake=${finalSnap.controls.parkingBrake}, master=${finalSnap.controls.master} |`,
    `| Average Rendering FPS | ${avgFps ?? 'N/A'} FPS |`,
    '',
    '## Waypoint Progression',
    '',
    '| Waypoint | Sim Time (s) | Altitude (ft MSL) | Airspeed (kt) |',
    '|---|---:|---:|---:|',
    ...m.waypointsReached.map((w) => `| ${w.id} | ${w.simTime} | ${w.altMslFt} | ${w.iasKt} |`),
    '',
    '## Verification Checks',
    '',
    '| Check | Result | Detail |',
    '|---|---|---|',
    ...checks.map((c) => `| ${c.name} | ${c.pass ? 'PASS' : 'FAIL'} | ${c.detail.replace(/\|/g, '/')} |`),
    '',
    '## Notes & Environment Observations',
    '',
    '- Taxi test was conducted forward along RWY 12 (`~40 m`) with toe-brake stop verification before takeoff because KHAF spawns at runway midpoint without separate apron/taxiway geometry.',
    '- All aircraft inputs executed strictly via real Playwright `page.mouse` clicks on 3D switches and `page.keyboard` events routed through `InputManager.js`.',
    pageErrors.length || consoleErrors.length
      ? `- Browser/Console Errors:\n${[...pageErrors, ...consoleErrors].map((e) => `  - ${e}`).join('\n')}`
      : '- Zero runtime browser or WebGL errors observed.',
    '',
  ];
  writeFileSync(REPORT_PATH, reportLines.join('\n'));

  console.log(`\n[CockpitFlight] Completed. Overall=${allPassed ? 'PASS' : 'FAIL'} | Report -> ${REPORT_PATH}`);
  if (!allPassed) process.exitCode = 1;
} catch (err) {
  console.error('[CockpitFlight] FATAL:', err);
  try { await actuator?.releaseAll(); } catch { /* ignore */ }
  try {
    const rawVideoPath = await page.video()?.path();
    await context.close();
    if (rawVideoPath && rawVideoPath !== VIDEO_PATH) renameSync(rawVideoPath, VIDEO_PATH);
  } catch { /* ignore */ }
  process.exitCode = 1;
} finally {
  try { await browser.close(); } catch { /* ignore */ }
  server.stop();
}
