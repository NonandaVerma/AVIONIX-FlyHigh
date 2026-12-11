/**
 * Autonomous Flight Test Runner (Stages D, E, F).
 *
 * Orchestrates the Chromium browser via Playwright, acquires the dev-only
 * flight test bridge, runs the closed-loop FlightController against live
 * JSBSim telemetry, monitors geographical tile streaming, records the entire
 * flight to WebM via Playwright `recordVideo`, saves screenshots, telemetry CSV,
 * flight-log JSON, test-report.html, and updates the Markdown report.
 *
 * Output directory per run:
 *   artifacts/flight-tests/cessna-172p/<timestamp>/
 *     flight-test.webm
 *     screenshots/
 *     telemetry.csv
 *     flight-log.json
 *     test-report.html
 *
 * Usage:
 *   node scripts/flight-test/run-autonomous-flight.mjs --mode=pattern
 *   node scripts/flight-test/run-autonomous-flight.mjs --mode=full
 */
import { chromium } from 'playwright-core';
import { mkdirSync, renameSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ensureDevServer } from './lib/devServer.js';
import {
  createKhafCoastalMountainRoute,
  createKhafShortPatternRoute,
} from './controller/Route.js';
import { FlightController, PHASE } from './controller/FlightController.js';
import { distanceMeters } from './controller/GeoNav.js';
import {
  verifyWebmVideo,
  writeHtmlReportFile,
  writeMarkdownReportFile,
} from './lib/reportWriters.js';

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v ?? 'true'];
  }),
);

const MODE = args.mode === 'full' ? 'full' : 'scenic';
const RECORD_VIDEO = args['no-video'] !== 'true';
const STAMP = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const RUN_DIR = resolve('artifacts/flight-tests/cessna-172p', `${STAMP}-${MODE}`);
const SHOT_DIR = resolve(RUN_DIR, 'screenshots');
mkdirSync(RUN_DIR, { recursive: true });
mkdirSync(SHOT_DIR, { recursive: true });

const route = MODE === 'full'
  ? createKhafCoastalMountainRoute()
  : createKhafShortPatternRoute();

const controller = new FlightController(route, { skipTaxi: false });

const MAX_WALL_MS = MODE === 'full' ? 42 * 60 * 1000 : 12 * 60 * 1000;
const TICK_MS = 60; // ~16.7 Hz closed-loop guidance
const LOG_EVERY_MS = 500; // 2 Hz telemetry CSV sampling

const server = await ensureDevServer();
console.log(`[FlightTest] Mode=${MODE} (${route.name}, ${route.totalDistanceKm} km) | Server=${server.url}`);
console.log(`[FlightTest] Run Dir=${RUN_DIR}`);

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const contextOptions = {
  viewport: { width: 1920, height: 1080 },
};
if (RECORD_VIDEO) {
  contextOptions.recordVideo = {
    dir: RUN_DIR,
    size: { width: 1920, height: 1080 },
  };
}
const context = await browser.newContext(contextOptions);
const page = await context.newPage();

const pageErrors = [];
const consoleErrors = [];
const networkStats = {
  terrariumUrls: new Set(),
  naipUrls: new Set(),
  terrariumCount: 0,
  naipCount: 0,
  failedTiles: [],
};

page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 220));
});
page.on('response', (r) => {
  const u = r.url();
  if (!/elevation-tiles-prod|nationalmap/.test(u)) return;
  if (r.status() === 200) {
    if (/elevation-tiles/.test(u)) {
      networkStats.terrariumCount++;
      networkStats.terrariumUrls.add(u);
    } else {
      networkStats.naipCount++;
      networkStats.naipUrls.add(u);
    }
  } else {
    networkStats.failedTiles.push(`${r.status()} ${u}`);
  }
});
page.on('requestfailed', (req) => {
  const u = req.url();
  if (/elevation-tiles-prod|nationalmap/.test(u)) {
    networkStats.failedTiles.push(`FAILED ${req.failure()?.errorText} ${u}`);
  }
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const screenshots = {};
async function snapShotFile(name) {
  const path = resolve(SHOT_DIR, name);
  await page.screenshot({ path });
  screenshots[name] = path;
  return path;
}

// ── Phase 1: Application & Terrain Readiness ──
await page.goto(server.url, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => window.__sim?.ready === true && !!window.__flightTestBridge && !!window.__terrainStats,
  null,
  { timeout: 90000 },
);

// Clean video layout: hide FPS debug widget, keep telemetry/controls/instruments visible
await page.evaluate(() => {
  window.__flightTestBridge.setCamera('chase');
  window.__flightTestBridge.setHud({ panels: true, instruments: true, debug: false });
});

// Wait for real terrain tiles to load & become visible (non-arbitrary readiness)
await page.waitForFunction(
  () => {
    const ts = window.__terrainStats?.();
    return ts && ts.visibleTilesSize > 6 && ts.texturedTerrainMeshes > 0 && ts.downloading === 0 && ts.parsing === 0;
  },
  null,
  { timeout: 60000 },
);
await sleep(1000);

const initialSnap = await page.evaluate(() => ({
  snap: window.__flightTestBridge.getSnapshot(),
  probe: window.__flightTestBridge.probeTerrainAroundAircraft(),
}));
const initialTerrariumTiles = networkStats.terrariumUrls.size;
const initialNaipTiles = networkStats.naipUrls.size;
await snapShotFile('01-khaf-ready.png');

console.log(
  `[Phase 1] Ready at KHAF (${initialSnap.snap.telemetry.latDeg.toFixed(5)}, ${initialSnap.snap.telemetry.lonDeg.toFixed(5)}) | ` +
  `visibleTiles=${initialSnap.snap.terrainStats?.visibleTilesSize} | ` +
  `terrarium=${initialTerrariumTiles} | naip=${initialNaipTiles} | ` +
  `FPS=${initialSnap.snap.renderStats?.fpsMedian?.toFixed(1) ?? 'n/a'}`,
);

// Acquire autonomous control ownership
await page.evaluate(() => window.__flightTestBridge.acquire('autonomous-pilot'));

// ── Main Closed-Loop Flight Execution ──
const telemetryLog = [];
const controlActionsLog = [];
const terrainProbes = [];
const fpsSamples = [];
let prevSnap = initialSnap.snap;
let prevWall = Date.now();
let lastLogAt = 0;
let lastActionLogAt = 0;
let lastProbeAt = 0;
let lastProgressAt = 0;
let engineTask = null;
let cockpitDemoDone = false;
let cockpitDemoActive = false;
let cockpitDemoUntilSimTime = 0;
let activeControls = null;
let lastPhase = controller.phase;
const takenPhaseShots = new Set();

const tRunStart = Date.now();
while (Date.now() - tRunStart < MAX_WALL_MS) {
  const wallNow = Date.now();
  const dtWall = (wallNow - prevWall) / 1000;
  prevWall = wallNow;

  // Single IPC call: apply previous step's commands + read fresh snapshot
  const snapshot = await page.evaluate((ctrl) => {
    if (ctrl) window.__flightTestBridge.setControls(ctrl);
    return window.__flightTestBridge.getSnapshot();
  }, activeControls);

  const simDt = Math.max(0.01, Math.min(snapshot.telemetry.simTime - prevSnap.telemetry.simTime, 0.25)) || dtWall;
  prevSnap = snapshot;

  const res = controller.step(snapshot, simDt);
  activeControls = res.controls;

  // Log control commands & discrete events for flight-log.json (at 1 Hz + on every phase/action change)
  if (res.actions.length > 0 || res.phase !== lastPhase || wallNow - lastActionLogAt >= 1000) {
    lastActionLogAt = wallNow;
    controlActionsLog.push({
      simTime: +snapshot.telemetry.simTime.toFixed(2),
      phase: res.phase,
      waypoint: res.waypoint?.id ?? null,
      actions: res.actions,
      commanded: {
        elevator: +res.controls.elevator.toFixed(3),
        aileron: +res.controls.aileron.toFixed(3),
        rudder: +res.controls.rudder.toFixed(3),
        throttle: +res.controls.throttle.toFixed(3),
        mixture: +res.controls.mixture.toFixed(3),
        flap: +res.controls.flap.toFixed(3),
        brake: +res.controls.brake.toFixed(3),
        parkingBrake: res.controls.parkingBrake ? 1 : 0,
      },
      actual: {
        altMslFt: +snapshot.telemetry.altMslFt.toFixed(1),
        iasKt: +snapshot.telemetry.iasKt.toFixed(1),
        headingDeg: +snapshot.telemetry.headingDeg.toFixed(1),
        pitchDeg: +snapshot.telemetry.pitchDeg.toFixed(2),
        bankDeg: +snapshot.telemetry.bankDeg.toFixed(2),
        rpm: +snapshot.telemetry.rpm.toFixed(0),
      },
    });
  }

  // Handle discrete action requests from controller
  for (const act of res.actions) {
    if (act === 'startEngine' && !engineTask) {
      engineTask = page.evaluate(() => window.__flightTestBridge.startEngine()).then(async () => {
        await snapShotFile('02-engine-running.png');
      });
    } else if (act === 'stopEngine') {
      await page.evaluate(() => window.__flightTestBridge.stopEngine());
    } else if (act === 'abort') {
      await page.evaluate((reason) => window.__flightTestBridge.abort(reason), controller.safety.abortReason);
    } else if (act.startsWith('waypoint:')) {
      const wpId = act.split(':')[1];
      const wpObj = route.waypoints.find((w) => w.id === wpId);
      console.log(
        `[Nav] Reached ${wpId} (${wpObj?.name}) at t=${snapshot.telemetry.simTime.toFixed(1)}s | ` +
        `alt=${snapshot.telemetry.altMslFt.toFixed(0)}ft | IAS=${snapshot.telemetry.iasKt.toFixed(1)}kt | ` +
        `terrariumTiles=${networkStats.terrariumUrls.size} | naipTiles=${networkStats.naipUrls.size}`,
      );
      if (wpObj?.captureScreenshot) {
        await snapShotFile(`wp-${wpId.toLowerCase()}.png`);
      }
      const probe = await page.evaluate(() => window.__flightTestBridge.probeTerrainAroundAircraft());
      terrainProbes.push({
        simTime: +snapshot.telemetry.simTime.toFixed(1),
        phase: res.phase,
        waypoint: wpId,
        visibleTiles: snapshot.terrainStats?.visibleTilesSize ?? 0,
        texturedMeshes: snapshot.terrainStats?.texturedTerrainMeshes ?? 0,
        terrariumTiles: networkStats.terrariumUrls.size,
        naipTiles: networkStats.naipUrls.size,
        hits: probe.hits,
        samples: probe.samples,
      });
    }
  }

  // Phase transition logging & key screenshots
  if (res.phase !== lastPhase) {
    console.log(
      `[Phase] ${lastPhase} -> ${res.phase} (t=${snapshot.telemetry.simTime.toFixed(1)}s, ` +
      `alt=${snapshot.telemetry.altMslFt.toFixed(0)}ft, IAS=${snapshot.telemetry.iasKt.toFixed(1)}kt, ` +
      `hdg=${snapshot.telemetry.headingDeg.toFixed(0)}°)`,
    );
    lastPhase = res.phase;
    if (res.phase === PHASE.TAXI_OUT && !takenPhaseShots.has('taxi')) {
      takenPhaseShots.add('taxi');
      await sleep(2500);
      await snapShotFile('03-taxi.png');
    } else if (res.phase === PHASE.CLIMB && !takenPhaseShots.has('climb')) {
      takenPhaseShots.add('climb');
      await snapShotFile('04-takeoff-climb.png');
    } else if (res.phase === PHASE.FINAL_APPROACH && !takenPhaseShots.has('final')) {
      takenPhaseShots.add('final');
      if (cockpitDemoActive) {
        cockpitDemoActive = false;
        await page.evaluate(() => window.__flightTestBridge.setCamera('chase'));
      }
      await snapShotFile('08-final-approach.png');
    } else if (res.phase === PHASE.ROLLOUT && !takenPhaseShots.has('rollout')) {
      takenPhaseShots.add('rollout');
      await snapShotFile('09-touchdown-rollout.png');
    } else if (res.phase === PHASE.COMPLETED && !takenPhaseShots.has('shutdown')) {
      takenPhaseShots.add('shutdown');
      await sleep(1500); // keep final stopped cockpit/exterior frame in video
      await snapShotFile('10-shutdown.png');
    }
  }

  // Brief cockpit-view segment during cruise to showcase live 3D G1000/standby panel & yoke
  if (
    res.phase === PHASE.CRUISE_WAYPOINTS &&
    !cockpitDemoDone &&
    controller.waypointIndex >= (MODE === 'full' ? 1 : 2) &&
    Math.abs(snapshot.telemetry.bankDeg) < 8
  ) {
    cockpitDemoDone = true;
    cockpitDemoActive = true;
    cockpitDemoUntilSimTime = snapshot.telemetry.simTime + 12;
    await page.evaluate(() => window.__flightTestBridge.setCamera('cockpit'));
    await sleep(900);
    await snapShotFile('06-cockpit-inflight.png');
  } else if (cockpitDemoActive && snapshot.telemetry.simTime >= cockpitDemoUntilSimTime) {
    cockpitDemoActive = false;
    await page.evaluate(() => window.__flightTestBridge.setCamera('chase'));
  }

  // Telemetry & FPS logging
  if (wallNow - lastLogAt >= LOG_EVERY_MS) {
    lastLogAt = wallNow;
    const t = snapshot.telemetry;
    const fps = snapshot.renderStats?.fpsMedian ?? 0;
    if (fps > 0) fpsSamples.push(fps);

    telemetryLog.push({
      simTime: +t.simTime.toFixed(2),
      latDeg: +t.latDeg.toFixed(6),
      lonDeg: +t.lonDeg.toFixed(6),
      altMslFt: +t.altMslFt.toFixed(1),
      altAglFt: +t.altAglFt.toFixed(1),
      iasKt: +t.iasKt.toFixed(2),
      tasKt: +t.tasKt.toFixed(2),
      gsKt: +t.gsKt.toFixed(2),
      headingDeg: +t.headingDeg.toFixed(1),
      pitchDeg: +t.pitchDeg.toFixed(2),
      bankDeg: +t.bankDeg.toFixed(2),
      vsFpm: +t.vsFpm.toFixed(0),
      alphaDeg: +t.alphaDeg.toFixed(2),
      loadFactor: +t.loadFactor.toFixed(3),
      rpm: +t.rpm.toFixed(0),
      throttle: +t.throttlePos.toFixed(3),
      mixture: +snapshot.controls.mixture.toFixed(3),
      flaps: +t.flapPos.toFixed(3),
      gear: +t.gearPos.toFixed(3),
      elevatorPos: +t.elevatorPos.toFixed(3),
      aileronPos: +t.aileronPos.toFixed(3),
      rudderPos: +t.rudderPos.toFixed(3),
      phase: res.phase,
      waypoint: res.waypoint?.id ?? '',
      waypointDistM: res.nav.wpDistanceM !== null ? +res.nav.wpDistanceM.toFixed(0) : null,
      terrainTileCount: networkStats.terrariumUrls.size,
      imageryTileCount: networkStats.naipUrls.size,
      visibleTiles: snapshot.terrainStats?.visibleTilesSize ?? 0,
      fps: +fps.toFixed(1),
    });
  }

  // Periodic terrain probe in cruise
  if (res.phase === PHASE.CRUISE_WAYPOINTS && wallNow - lastProbeAt >= 45000) {
    lastProbeAt = wallNow;
    const probe = await page.evaluate(() => window.__flightTestBridge.probeTerrainAroundAircraft());
    terrainProbes.push({
      simTime: +snapshot.telemetry.simTime.toFixed(1),
      phase: res.phase,
      waypoint: res.waypoint?.id ?? '',
      visibleTiles: snapshot.terrainStats?.visibleTilesSize ?? 0,
      texturedMeshes: snapshot.terrainStats?.texturedTerrainMeshes ?? 0,
      terrariumTiles: networkStats.terrariumUrls.size,
      naipTiles: networkStats.naipUrls.size,
      hits: probe.hits,
    });
  }

  // Console progress summary every 20s
  if (wallNow - lastProgressAt >= 20000) {
    lastProgressAt = wallNow;
    const t = snapshot.telemetry;
    console.log(
      `[Status t=${t.simTime.toFixed(0)}s] phase=${res.phase} | wp=${res.waypoint?.id ?? '-'} ` +
      `(${res.nav.wpDistanceM ? (res.nav.wpDistanceM / 1000).toFixed(1) + 'km' : '-'}) | ` +
      `alt=${t.altMslFt.toFixed(0)}ft | IAS=${t.iasKt.toFixed(0)}kt | hdg=${t.headingDeg.toFixed(0)}° | ` +
      `FPS=${snapshot.renderStats?.fpsMedian?.toFixed(1) ?? '?'} | tiles=${networkStats.terrariumUrls.size}/${networkStats.naipUrls.size}`,
    );
  }

  if (res.phase === PHASE.COMPLETED || res.phase === PHASE.ABORTED) {
    break;
  }

  await sleep(TICK_MS);
}

// Release autonomous control cleanly so manual flying is restored
await page.evaluate(() => window.__flightTestBridge.release());

if (controller.phase !== PHASE.COMPLETED && controller.phase !== PHASE.ABORTED) {
  controller.safety.recordEvent('TIMEOUT', controller.phase, prevSnap.telemetry.simTime, 'Max wall timeout reached');
}

// Finalize video recording by closing Playwright context before moving/verifying the video file
const video = RECORD_VIDEO ? page.video() : null;
await context.close();
await browser.close();
await server.stop();

let videoPath = null;
let videoVerification = { exists: false, sizeBytes: 0, sizeMB: 0, validHeader: false, playable: false, durationSec: 0, width: 0, height: 0 };
if (video) {
  const rawPath = await video.path();
  videoPath = resolve(RUN_DIR, 'flight-test.webm');
  if (existsSync(rawPath) && rawPath !== videoPath) {
    renameSync(rawPath, videoPath);
  }
  videoVerification = await verifyWebmVideo(videoPath);
}

// ── Evaluate Pass/Fail Criteria (Documented Acceptance Thresholds) ──
const m = controller.measurements;
const s = controller.safety.metrics;
const finalSnap = prevSnap;
const finalDistToKhafM = distanceMeters(
  { latDeg: finalSnap.telemetry.latDeg, lonDeg: finalSnap.telemetry.lonDeg },
  { latDeg: route.airport.latDeg, lonDeg: route.airport.lonDeg },
);
const avgFps = fpsSamples.length ? fpsSamples.reduce((a, b) => a + b, 0) / fpsSamples.length : 0;
const minFps = fpsSamples.length ? Math.min(...fpsSamples) : 0;

const phases = [
  {
    name: 'Phase 1: Readiness & Terrain Load',
    passed: initialSnap.snap.telemetry.onGround && initialSnap.snap.terrainStats?.visibleTilesSize > 6 && initialNaipTiles > 0,
    detail: `visibleTiles=${initialSnap.snap.terrainStats?.visibleTilesSize}, terrarium=${initialTerrariumTiles}, naip=${initialNaipTiles}`,
  },
  {
    name: 'Phase 2: Engine Start',
    passed: m.engineStartedAtSimTime !== null,
    detail: `startedAt=${m.engineStartedAtSimTime?.toFixed(1) ?? 'never'}s`,
  },
  {
    name: 'Phase 3: Taxi & Brake Check',
    passed: m.taxi.maxGsKt > 5 && m.taxi.stoppedWithBrakes && m.taxi.parkingBrakeTested,
    detail: `maxGS=${m.taxi.maxGsKt.toFixed(1)}kt, stopped=${m.taxi.stoppedWithBrakes}, parkHold=${m.taxi.parkingBrakeTested}`,
  },
  {
    name: 'Phase 4: Takeoff & Rotation',
    passed: m.takeoff.liftoffSimTime !== null && m.takeoff.rotationIasKt >= 45 && m.takeoff.rotationIasKt <= 75 && m.takeoff.maxHeadingDevDeg < 15,
    detail: `rotIAS=${m.takeoff.rotationIasKt?.toFixed(1)}kt, rollDist=${m.takeoff.groundRollM?.toFixed(0)}m, maxHdgDev=${m.takeoff.maxHeadingDevDeg.toFixed(1)}°`,
  },
  {
    name: 'Phase 5: Climb & Stabilisation',
    passed: m.takeoff.climbRateFpm !== null && m.takeoff.climbRateFpm >= 300 && m.takeoff.climbRateFpm <= 1400 && s.maxAltMslFt >= route.cruiseAltFt - 250,
    detail: `climbRate=${m.takeoff.climbRateFpm?.toFixed(0)}fpm, peakAlt=${s.maxAltMslFt.toFixed(0)}ft`,
  },
  {
    name: `Phase 6 & 7: Route Navigation (${route.totalDistanceKm} km) & Terrain Streaming`,
    passed: m.waypoints.every((w) => w.reached) &&
      networkStats.terrariumUrls.size > initialTerrariumTiles &&
      networkStats.naipUrls.size > initialNaipTiles &&
      terrainProbes.some((p) => p.hits > 0),
    detail: `waypoints=${m.waypoints.filter((w) => w.reached).length}/${m.waypoints.length}, terrarium=${initialTerrariumTiles}->${networkStats.terrariumUrls.size}, naip=${initialNaipTiles}->${networkStats.naipUrls.size}`,
  },
  {
    name: 'Phase 8: Approach & Landing',
    passed: m.landing.touchdownSimTime !== null &&
      Math.abs(m.landing.touchdownVsFpm) < 550 &&
      Math.abs(m.landing.touchdownBankDeg) < 12 &&
      Math.abs(m.landing.centerlineDevM) < 23,
    detail: `touchdownVS=${m.landing.touchdownVsFpm?.toFixed(0)}fpm, bank=${m.landing.touchdownBankDeg?.toFixed(1)}°, centerlineDev=${m.landing.centerlineDevM?.toFixed(1)}m`,
  },
  {
    name: 'Phase 9: Rollout & Shutdown',
    passed: controller.phase === PHASE.COMPLETED && m.shutdown.finalRpm < 20 && finalDistToKhafM < 2000,
    detail: `finalRpm=${m.shutdown.finalRpm?.toFixed(1)}, distFromKhaf=${finalDistToKhafM.toFixed(0)}m`,
  },
  {
    name: 'Video Recording Verification',
    passed: !RECORD_VIDEO || (videoVerification.exists && videoVerification.sizeBytes > 0 && videoVerification.validHeader && videoVerification.playable),
    detail: RECORD_VIDEO
      ? `${videoVerification.width}x${videoVerification.height}, ${videoVerification.durationSec}s, ${videoVerification.sizeMB} MB, playable=${videoVerification.playable}`
      : 'recording disabled',
  },
  {
    name: 'Safety & Errors',
    passed: controller.phase === PHASE.COMPLETED && s.stallCount === 0 && pageErrors.length === 0 && consoleErrors.length === 0 && !controller.safety.aborted,
    detail: `stalls=${s.stallCount}, maxBank=${s.maxBankDeg.toFixed(1)}°, pageErrs=${pageErrors.length}, consoleErrs=${consoleErrors.length}`,
  },
];

const overallPassed = phases.every((p) => p.passed);

// Save telemetry.csv
const telemetryCsvPath = resolve(RUN_DIR, 'telemetry.csv');
if (telemetryLog.length > 0) {
  const cols = Object.keys(telemetryLog[0]);
  const csvLines = [cols.join(','), ...telemetryLog.map((row) => cols.map((c) => row[c] ?? '').join(','))];
  writeFileSync(telemetryCsvPath, csvLines.join('\n'));
}

const flightLogPath = resolve(RUN_DIR, 'flight-log.json');
const htmlReportPath = resolve(RUN_DIR, 'test-report.html');

const report = {
  mode: MODE,
  routeName: route.name,
  routeDistanceKm: route.totalDistanceKm,
  timestamp: new Date().toISOString(),
  overallPassed,
  finalPhase: controller.phase,
  phases,
  measurements: m,
  safetyMetrics: s,
  safetyEvents: controller.safety.events,
  safetyWarnings: controller.safety.warnings,
  controlActions: controlActionsLog,
  terrainStreaming: {
    initialTerrariumTiles,
    initialNaipTiles,
    totalUniqueTerrariumTiles: networkStats.terrariumUrls.size,
    totalUniqueNaipTiles: networkStats.naipUrls.size,
    terrariumRequests: networkStats.terrariumCount,
    naipRequests: networkStats.naipCount,
    failedTileRequests: networkStats.failedTiles.length,
    probes: terrainProbes,
  },
  performance: {
    viewport: '1920x1080',
    recordingEnabled: RECORD_VIDEO,
    avgFps: +avgFps.toFixed(1),
    minFps: +minFps.toFixed(1),
    simWorstStepMs: +finalSnap.simPerformance.worstStepMs.toFixed(3),
    simSteps: finalSnap.simPerformance.stepCount,
    videoSizeMB: videoVerification.sizeMB,
  },
  videoVerification,
  errors: {
    pageErrors,
    consoleErrors,
    failedTiles: networkStats.failedTiles.slice(0, 20),
  },
  artifacts: {
    runDir: RUN_DIR,
    videoPath,
    telemetryCsvPath,
    flightLogPath,
    htmlReportPath,
    screenshotsDir: SHOT_DIR,
    screenshots,
  },
};

writeFileSync(flightLogPath, JSON.stringify(report, null, 2));

let controlReport = null;
const ctrlReportPath = resolve('artifacts/flight-tests/control-tests-report.json');
if (existsSync(ctrlReportPath)) {
  try { controlReport = JSON.parse(readFileSync(ctrlReportPath, 'utf8')); } catch {}
}

writeHtmlReportFile(htmlReportPath, report, controlReport);
writeMarkdownReportFile(resolve('docs/implementation/autonomous-flight-test-report.md'), report, controlReport);

console.log('\n=== FLIGHT TEST SUMMARY ===');
for (const p of phases) {
  console.log(`[${p.passed ? ' PASS ' : ' FAIL '}] ${p.name} — ${p.detail}`);
}
console.log(`Overall: ${overallPassed ? 'PASSED' : 'FAILED'}`);
console.log(`Run Dir: ${RUN_DIR}`);
console.log(`Flight Log JSON: ${flightLogPath}`);
console.log(`Telemetry CSV: ${telemetryCsvPath}`);
console.log(`HTML Report: ${htmlReportPath}`);
if (videoPath) {
  console.log(`Video: ${videoPath} (${videoVerification.sizeMB} MB, ${videoVerification.width}x${videoVerification.height}, ${videoVerification.durationSec}s, playable=${videoVerification.playable})`);
}

process.exit(overallPassed ? 0 : 1);
