/**
 * MILESTONE 1 SMOKE TEST — JSBSim WASM + Cessna 172P, headless (Node).
 *
 * Proves the flight dynamics engine itself before any browser/React work exists.
 * Node first because a failure here is a failure of JSBSim, not of our plumbing;
 * the browser test (index.html) reuses this exact sequence.
 *
 * Answers, with real output rather than assertion-free logging:
 *   1. Does the WASM module load?
 *   2. Can we create FGFDMExec and load c172p from MEMFS?
 *   3. Does the initial condition put us on the ground, stationary?
 *   4. Does the engine start sequence actually start the engine?
 *   5. Does throttle produce acceleration?
 *   6. Does the aircraft rotate and fly when we pull elevator?
 *   7. How fast is a step? (the 120 Hz budget is 8.33 ms)
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';


import { JSBSimSdk } from '@0x62/jsbsim-wasm';

// The SDK defaults moduleUrl to "/wasm/jsbsim_wasm.mjs" — a browser-absolute
// path that resolves to "D:\wasm\..." on Windows/Node. Point it at the package's
// own files instead. (Logged as a finding; it also tells us exactly what the
// browser build will need to serve.)
// The package exposes these via its "exports" map, so resolve through that.
const WASM_OPTS = {
  moduleUrl: import.meta.resolve('@0x62/jsbsim-wasm/wasm/module'),
  wasmUrl: import.meta.resolve('@0x62/jsbsim-wasm/wasm/binary'),
};

/*
 * The c172p + engine XMLs this test loads.
 *
 * Previously an ABSOLUTE path into `research/JSBSim`, a vendored upstream
 * checkout. Two problems with that: the hardcoded `d:/Aircraft-simulator-3d`
 * broke on any other machine or checkout location, and it tied this test to a
 * 91 MB reference repository that nothing else needed.
 *
 * `public/aircraft-configs/` already ships byte-identical copies of every file
 * in DATA_FILES below, at the same relative paths, because the application
 * serves them to the browser. Pointing here removes the dependency entirely
 * and resolves relative to this script rather than to one developer's disk.
 */
const JSBSIM_SRC = fileURLToPath(new URL('../../public/aircraft-configs/', import.meta.url));
const DT = 1 / 120;

// c172p's full dependency set. Discovered by reading c172p.xml, not guessed:
//   <engine file="eng_io320"> and <thruster file="prop_75in2f">
// c172p.xml declares no <system file=...>, so systems/ stays empty.
const DATA_FILES = [
  ['aircraft/c172p/c172p.xml', 'aircraft/c172p/c172p.xml'],
  ['aircraft/c172p/reset00.xml', 'aircraft/c172p/reset00.xml'],
  ['aircraft/c172p/reset01.xml', 'aircraft/c172p/reset01.xml'],
  ['engine/eng_io320.xml', 'engine/eng_io320.xml'],
  ['engine/prop_75in2f.xml', 'engine/prop_75in2f.xml'],
];

const ok = (c) => (c ? '  OK  ' : ' FAIL ');
let failures = 0;
function check(label, condition, detail = '') {
  if (!condition) failures++;
  console.log(`[${ok(condition)}] ${label}${detail ? ` — ${detail}` : ''}`);
  return condition;
}

const f2m = (ft) => ft * 0.3048;

console.log('=== MILESTONE 1: JSBSim WASM + Cessna 172P ===\n');

// ── 1. Load the WASM runtime ────────────────────────────────────────────────
const tLoad = performance.now();
const sdk = await JSBSimSdk.create(WASM_OPTS);
const loadMs = performance.now() - tLoad;
check('WASM module loads and FGFDMExec is created', !!sdk, `${loadMs.toFixed(0)} ms`);

const errors = [];
sdk.on('stderr', (e) => errors.push(e.message ?? String(e)));

// ── 2. Populate MEMFS and load the aircraft ─────────────────────────────────
sdk.mkdir('aircraft/c172p');
sdk.mkdir('engine');
sdk.mkdir('systems');
for (const [src, dest] of DATA_FILES) {
  sdk.writeDataFile(dest, readFileSync(join(JSBSIM_SRC, src)));
}
check('c172p data files written to MEMFS', true, `${DATA_FILES.length} files`);

sdk.configurePaths({ aircraftPath: 'aircraft', enginePath: 'engine', systemsPath: 'systems' });
const loaded = sdk.loadModelWithOptions('c172p');
check('loadModel("c172p")', loaded);
if (!loaded) {
  console.error('\nJSBSim stderr:\n' + errors.join('\n'));
  process.exit(1);
}

// ── 3. Initial condition: on the runway, stationary, engine off ─────────────
const P = (k) => sdk.getPropertyValue(k);
const set = (k, v) => sdk.setPropertyValue(k, v);

set('ic/lat-gc-deg', 47.0);
set('ic/long-gc-deg', -122.0);
set('ic/terrain-elevation-ft', 20);
set('ic/h-agl-ft', 4.43); // gear-compressed height; JSBSim settles it on the first steps
set('ic/psi-true-deg', 150);
set('ic/phi-deg', 0);
set('ic/theta-deg', 0);
set('ic/u-fps', 0);
set('ic/v-fps', 0);
set('ic/w-fps', 0);

sdk.setDt(DT);
check('runIc()', sdk.runIc());

// Settle onto the gear springs with the parking brake set.
set('fcs/center-brake-cmd-norm', 1);
set('fcs/left-brake-cmd-norm', 1);
set('fcs/right-brake-cmd-norm', 1);
for (let i = 0; i < 240; i++) sdk.run();

const wow = P('gear/unit[0]/WOW') + P('gear/unit[1]/WOW') + P('gear/unit[2]/WOW');
check('Aircraft is on the ground (weight on all 3 wheels)', wow === 3, `WOW sum = ${wow}`);
check('Aircraft is stationary', P('velocities/vg-fps') < 1, `${P('velocities/vg-fps').toFixed(3)} fps groundspeed`);
check('Engine is NOT running at start', P('propulsion/engine[0]/set-running') === 0);
console.log(
  `        altitude ${P('position/h-sl-ft').toFixed(1)} ft MSL / ${P('position/h-agl-ft').toFixed(2)} ft AGL, ` +
    `heading ${P('attitude/psi-deg').toFixed(1)}°, pitch ${P('attitude/theta-deg').toFixed(2)}°\n`,
);

// ── 4. Engine start sequence ────────────────────────────────────────────────
// This is a real sequence, not a flag: mixture, magnetos, then the starter
// cranks until the engine catches.
set('fcs/mixture-cmd-norm', 1.0);
set('fcs/throttle-cmd-norm', 0.2);
set('propulsion/magneto_cmd', 3); // BOTH
set('propulsion/starter_cmd', 1);

let startedAt = -1;
for (let i = 0; i < 120 * 15; i++) {
  sdk.run();
  if (startedAt < 0 && P('propulsion/engine[0]/engine-rpm') > 500) startedAt = i * DT;
  if (startedAt >= 0 && i * DT > startedAt + 1.0) break;
}
set('propulsion/starter_cmd', 0);
for (let i = 0; i < 120 * 3; i++) sdk.run();

const idleRpm = P('propulsion/engine[0]/engine-rpm');
check('Engine starts from the start sequence', idleRpm > 500, `${idleRpm.toFixed(0)} RPM after ${startedAt.toFixed(1)}s crank`);
check('Idle RPM is plausible for an O-320 (500–1500)', idleRpm > 500 && idleRpm < 1500, `${idleRpm.toFixed(0)} RPM`);
console.log(
  `        fuel flow ${P('propulsion/engine[0]/fuel-flow-rate-pps').toFixed(4)} pps, ` +
    `thrust ${P('propulsion/engine[0]/thrust-lbs').toFixed(1)} lbs\n`,
);

// ── 5. Does throttle actually accelerate the aircraft? ──────────────────────
set('fcs/center-brake-cmd-norm', 0);
set('fcs/left-brake-cmd-norm', 0);
set('fcs/right-brake-cmd-norm', 0);
set('fcs/throttle-cmd-norm', 1.0);

const rollStart = P('position/distance-from-start-mag-mt');
let maxGroundSpeed = 0;
for (let i = 0; i < 120 * 12; i++) {
  sdk.run();
  maxGroundSpeed = Math.max(maxGroundSpeed, P('velocities/vg-fps'));
}
const fullRpm = P('propulsion/engine[0]/engine-rpm');
const iasAfterRoll = P('velocities/vc-kts');
check('Full throttle raises RPM above idle', fullRpm > idleRpm + 500, `${idleRpm.toFixed(0)} → ${fullRpm.toFixed(0)} RPM`);
check('Aircraft accelerates on the ground', iasAfterRoll > 30, `${iasAfterRoll.toFixed(1)} kt IAS after 12 s`);
check(
  'Aircraft has physically moved',
  P('position/distance-from-start-mag-mt') - rollStart > 50,
  `${(P('position/distance-from-start-mag-mt') - rollStart).toFixed(0)} m rolled`,
);
console.log('');

// ── 6. Rotate and fly ───────────────────────────────────────────────────────
// A real takeoff is a CLOSED LOOP. An earlier version of this test held full
// back-elevator open-loop for 30 s; the aircraft duly over-rotated, stalled and
// tumbled — and every assertion still passed, because they only asked "did it
// leave the ground" and "is h-dot positive at some instant". That is exactly the
// fake-success the brief forbids, so the autopilot below is the test harness
// standing in for a pilot: hold a target pitch with the elevator, hold the
// centreline with the rudder. It is NOT part of the simulator.
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/** Proportional-derivative pitch hold. Returns elevator cmd (negative = nose up). */
function pitchHold(targetDeg) {
  const err = targetDeg - P('attitude/theta-deg');
  const rate = (P('velocities/q-rad_sec') * 180) / Math.PI;
  return clamp(-(0.06 * err - 0.04 * rate), -1, 1);
}
/** Wings-level + heading hold via rudder and aileron. */
function wingsLevel(targetHdg) {
  let hdgErr = ((targetHdg - P('attitude/psi-deg') + 540) % 360) - 180;
  set('fcs/rudder-cmd-norm', clamp(-0.05 * hdgErr, -0.6, 0.6));
  const bank = P('attitude/phi-deg');
  const rollRate = (P('velocities/p-rad_sec') * 180) / Math.PI;
  set('fcs/aileron-cmd-norm', clamp(-(0.04 * bank + 0.02 * rollRate), -0.6, 0.6));
}

const HDG = 150;
let liftOffAt = -1;
let liftOffIas = 0;
let stalled = false;
let maxBank = 0;
let maxAlpha = 0;
const t0 = P('simulation/sim-time-sec');

for (let i = 0; i < 120 * 60; i++) {
  const ias = P('velocities/vc-kts');
  const agl = P('position/h-agl-ft');

  // Ground roll: keep the nosewheel planted until Vr, then rotate to 8°,
  // then climb at 10° which is roughly Vy for this aircraft at full power.
  const targetPitch = ias < 50 ? 0 : agl < 50 ? 8 : 10;
  set('fcs/elevator-cmd-norm', pitchHold(targetPitch));
  wingsLevel(HDG);

  sdk.run();

  if (liftOffAt < 0 && agl > 15) {
    liftOffAt = P('simulation/sim-time-sec') - t0;
    liftOffIas = ias;
  }
  if (liftOffAt > 0) {
    maxBank = Math.max(maxBank, Math.abs(P('attitude/phi-deg')));
    maxAlpha = Math.max(maxAlpha, (P('aero/alpha-rad') * 180) / Math.PI);
    if (P('aero/alpha-rad') * 57.3 > 18) stalled = true;
  }
}

const aglEnd = P('position/h-agl-ft');
const iasEnd = P('velocities/vc-kts');
const bankEnd = P('attitude/phi-deg');
const alphaEnd = (P('aero/alpha-rad') * 180) / Math.PI;

check('Aircraft leaves the ground aerodynamically', liftOffAt > 0, liftOffAt > 0 ? `at ${liftOffIas.toFixed(0)} kt IAS, ${liftOffAt.toFixed(0)}s` : 'never left the ground');
check('Rotation speed is realistic for a C172 (40–70 kt)', liftOffIas > 40 && liftOffIas < 70, `${liftOffIas.toFixed(1)} kt`);
// The assertions that the previous version lacked — these catch a tumble.
check('Aircraft is still airborne after 60 s', aglEnd > 200, `${aglEnd.toFixed(0)} ft AGL`);
check('Aircraft is still climbing', P('velocities/h-dot-fps') > 0, `${(P('velocities/h-dot-fps') * 60).toFixed(0)} ft/min`);
check('Airborne: no weight on wheels', P('gear/unit[0]/WOW') + P('gear/unit[1]/WOW') + P('gear/unit[2]/WOW') === 0);
check('Never stalled during the climb', !stalled, `max alpha ${maxAlpha.toFixed(1)}°`);
check('Stayed upright (bank within ±20°)', maxBank < 20, `max bank ${maxBank.toFixed(1)}°`);
check('Airspeed is sane for a climbing C172 (50–100 kt)', iasEnd > 50 && iasEnd < 100, `${iasEnd.toFixed(1)} kt IAS`);
check('Attitude is sane', Math.abs(bankEnd) < 15 && alphaEnd < 15, `bank ${bankEnd.toFixed(1)}°, alpha ${alphaEnd.toFixed(1)}°`);

console.log(
  `\n        AIRBORNE STATE\n` +
    `        altitude      ${P('position/h-sl-ft').toFixed(0)} ft MSL (${f2m(P('position/h-sl-ft')).toFixed(0)} m)\n` +
    `        IAS / TAS     ${P('velocities/vc-kts').toFixed(1)} / ${P('velocities/vtrue-kts').toFixed(1)} kt\n` +
    `        vertical spd  ${(P('velocities/h-dot-fps') * 60).toFixed(0)} ft/min\n` +
    `        pitch / bank  ${P('attitude/theta-deg').toFixed(1)}° / ${P('attitude/phi-deg').toFixed(1)}°\n` +
    `        heading       ${P('attitude/psi-deg').toFixed(1)}°\n` +
    `        alpha         ${((P('aero/alpha-rad') * 180) / Math.PI).toFixed(2)}°\n` +
    `        RPM           ${P('propulsion/engine[0]/engine-rpm').toFixed(0)}\n` +
    `        lat / lon     ${P('position/lat-gc-deg').toFixed(5)}, ${P('position/long-gc-deg').toFixed(5)}\n`,
);

// ── 7. Control response: does aileron roll it? ──────────────────────────────
const bankBefore = P('attitude/phi-deg');
set('fcs/aileron-cmd-norm', 0.5);
for (let i = 0; i < 120 * 3; i++) sdk.run();
const bankAfter = P('attitude/phi-deg');
check('Aileron input rolls the aircraft', Math.abs(bankAfter - bankBefore) > 5, `${bankBefore.toFixed(1)}° → ${bankAfter.toFixed(1)}°`);
set('fcs/aileron-cmd-norm', 0);

const headingBefore = P('attitude/psi-deg');
set('fcs/rudder-cmd-norm', 0.5);
for (let i = 0; i < 120 * 2; i++) sdk.run();
check('Rudder input yaws the aircraft', Math.abs(P('attitude/psi-deg') - headingBefore) > 1, `${headingBefore.toFixed(1)}° → ${P('attitude/psi-deg').toFixed(1)}°`);
set('fcs/rudder-cmd-norm', 0);

// ── 8. Step cost — the 120 Hz budget is 8.33 ms ─────────────────────────────
const N = 12000;
const tStep = performance.now();
for (let i = 0; i < N; i++) sdk.run();
const perStep = (performance.now() - tStep) / N;
check('Step cost fits the 120 Hz budget (8.33 ms)', perStep < 8.33, `${perStep.toFixed(4)} ms/step (${(8.33 / perStep).toFixed(0)}× headroom)`);
check('100 s of sim time costs under 1 s of wall clock', perStep * 12000 < 1000, `${(perStep * 12000).toFixed(0)} ms for 100 s`);

// ── 9. Property read cost ───────────────────────────────────────────────────
const PROPS = [
  'position/lat-gc-rad', 'position/long-gc-rad', 'position/h-sl-meters', 'position/h-agl-ft',
  'attitude/phi-rad', 'attitude/theta-rad', 'attitude/psi-rad',
  'velocities/vc-kts', 'velocities/vtrue-kts', 'velocities/h-dot-fps',
  'aero/alpha-rad', 'aero/beta-rad', 'accelerations/Nz',
  'propulsion/engine[0]/engine-rpm', 'propulsion/engine[0]/thrust-lbs',
];
const tRead = performance.now();
for (let i = 0; i < 10000; i++) for (const p of PROPS) sdk.getPropertyValue(p);
const readMs = (performance.now() - tRead) / 10000;
check('Reading a 15-property telemetry set is cheap', readMs < 1, `${readMs.toFixed(4)} ms per full read`);

sdk.destroy();

console.log(`\n=== ${failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`} ===`);
if (errors.length) console.log(`\nJSBSim stderr (${errors.length} lines):\n` + errors.slice(0, 20).join('\n'));
process.exit(failures === 0 ? 0 : 1);
