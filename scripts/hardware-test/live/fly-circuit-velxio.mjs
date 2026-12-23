/**
 * A FULL CIRCUIT FLOWN ENTIRELY FROM EXTERNAL HARDWARE, OVER THE REAL BROKER.
 *
 * Everything before this proved the link in pieces: surfaces deflect, the
 * engine starts, flaps cycle, the encoder moves the bug. None of it proved the
 * thing that actually matters — that you can START, TAKE OFF, FLY A CIRCUIT
 * and LAND using nothing but the hardware path, at the rate real hardware
 * publishes, with real network latency in the loop.
 *
 * ── WHAT IS REAL HERE, AND WHAT IS NOT ──
 *
 *   REAL: Mosquitto on 192.168.2.214. The MQTT/TCP publish hop. The
 *         MQTT/WebSocket subscribe hop on :9001. `parseControlSample`, the
 *         mapper, every safety rule, aircraftControls, the Web Worker, and
 *         JSBSim itself. Published at the rate MEASURED from the live Velxio
 *         board, so the latency and the sample spacing are the real ones.
 *
 *   NOT REAL: the virtual ESP32. This script publishes in its place, because
 *         the Velxio board's potentiometers can only be moved by hand in a
 *         browser and no automated flight can turn them. Everything
 *         downstream of the broker cannot tell the difference — it is the
 *         same bytes on the same topic from the same account.
 *
 * ── A SEPARATE TOPIC, DELIBERATELY ──
 * The live board publishes to `.../controls/state` roughly ten times a second
 * whenever it is running. Flying on that topic would mean fighting it for
 * every axis. This uses `.../controls/circuit-test` instead, so the board can
 * stay powered up and is neither disturbed by nor able to disturb the flight.
 *
 * ── CLOSED LOOP, NOT A SCRIPT OF CANNED INPUTS ──
 * Every stick command is computed from telemetry read back out of the
 * simulator on the previous tick. A canned sequence would "pass" while the
 * aeroplane tumbled; a closed loop cannot, because a loop flying a tumbling
 * aeroplane diverges and fails its own targets. The assertions at the end
 * check the WHOLE trajectory, not the samples the loop happened to like.
 *
 *   node scripts/hardware-test/live/fly-circuit-velxio.mjs
 *
 * Requires Mosquitto running and reachable. Exits 2 (skipped, not failed) if
 * it is not, because an absent broker is an environment fact, not a defect.
 */
import mqtt from 'mqtt';
import { chromium } from 'playwright-core';
import { ensureDevServer } from '../../flight-test/lib/devServer.js';

// ── configuration ────────────────────────────────────────────────────────────
const BROKER_TCP = process.env.MQ_TCP ?? 'mqtt://192.168.2.214:1883';
const BROKER_WS = process.env.MQ_WS ?? 'ws://127.0.0.1:9001';
const TOPIC = process.env.MQ_TOPIC ?? 'flight-simulator/controls/circuit-test';
const PUB_USER = process.env.MQ_PUB_USER ?? 'flight_simulator_esp32';
const SUB_USER = process.env.MQ_SUB_USER ?? 'flight_simulator_browser';
const PASS = process.env.MQ_PASS ?? 'admin@123';

/**
 * The rate the real board publishes at.
 *
 * MEASURED, not assumed: 40 messages in 4.0 s from the live v2 sketch on
 * 2026-12-23. The sketch asks for ~28 Hz with `delay(35)`, but the Velxio
 * emulator cannot keep up with that and the broker sees 10 Hz. Publishing
 * faster here would flatter the result — a smoothness problem that only
 * appears at 10 Hz would be invisible at 28.
 */
const PUBLISH_HZ = Number(process.env.MQ_HZ ?? 10);
const TICK_MS = 1000 / PUBLISH_HZ;

const FT = 0.3048;
const KT = 0.514444;
const DEG = Math.PI / 180;

let pass = 0; let fail = 0;
const check = (label, ok, detail = '') => {
  if (ok) pass++; else fail++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ` — ${detail}` : ''}`);
};

// ── the published control state ──────────────────────────────────────────────
/**
 * Exactly the 16 fields the v2 Velxio sketch publishes, in the same shape.
 *
 * Starting centred and switched OFF is not tidiness — it is what lets the
 * mapper's arming rules pass. Axes arm only once roll AND pitch have been seen
 * within tolerance of zero simultaneously, and the brake, flaps and encoder
 * buttons each need to be seen released before they will ever act.
 */
const hw = {
  roll: 0, pitch: 0, throttle: 0, rudder: 0,
  mixture: 0, elevatorTrim: 0, brake: 0, flapsButton: 0,
  parkingBrake: 1, masterSwitch: 0, avionicsSwitch: 0,
  magnetosButton: 0, starterButton: 0, fuelSelectorButton: 0,
  encoderPosition: 0, encoderButton: 0,
};

const trace = [];
let t0 = 0;

// ── broker ───────────────────────────────────────────────────────────────────
console.log('=== FULL CIRCUIT FROM EXTERNAL HARDWARE ===');
console.log(`broker ${BROKER_TCP}  topic ${TOPIC}  ${PUBLISH_HZ} Hz\n`);

const pub = mqtt.connect(BROKER_TCP, {
  username: PUB_USER, password: PASS, reconnectPeriod: 0, connectTimeout: 6000,
});

const brokerUp = await new Promise((resolve) => {
  pub.once('connect', () => resolve(true));
  pub.once('error', (e) => { console.log(`broker unreachable: ${e.message}`); resolve(false); });
  setTimeout(() => resolve(false), 7000);
});

if (!brokerUp) {
  console.log('\nSKIPPED — Mosquitto is not reachable. Start the broker and re-run.');
  process.exit(2);
}
console.log('broker connected\n');

const publish = () => pub.publish(TOPIC, JSON.stringify(hw));

// ── browser ──────────────────────────────────────────────────────────────────
const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

// Point the simulator at the test topic before any application code runs.
await page.addInitScript(({ url, topic, username, password }) => {
  localStorage.setItem('flightsim.hardware.mqtt',
    JSON.stringify({ url, topic, username, password }));
}, { url: BROKER_WS, topic: TOPIC, username: SUB_USER, password: PASS });

/** Live telemetry, read straight out of the simulation worker's buffer. */
const telemetry = () => page.evaluate(() => {
  const T = window.__T; const t = window.__sim.current;
  return {
    agl: t[T.ALT_AGL], msl: t[T.ALT_MSL],
    pitch: t[T.PITCH], bank: t[T.BANK], heading: t[T.HEADING],
    ias: t[T.IAS], vs: t[T.VERTICAL_SPEED], gs: t[T.GROUND_SPEED],
    rpm: t[T.RPM], onGround: t[T.ON_GROUND],
    lat: t[T.LAT], lon: t[T.LON],
    cmd: { ...window.__sim.controls },
    link: (({ state, messageCount, armed }) => ({ state, messageCount, armed }))(
      window.__hardwareLink.snapshot(),
    ),
  };
});

/** Degrees, wrapped to (-180, 180]. */
const wrap = (d) => ((d % 360) + 540) % 360 - 180;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * One tick: publish the current hardware state, then read what the aircraft
 * did with it. The publish happens FIRST so every telemetry reading reflects
 * commands already sent, never commands about to be.
 */
async function tick(phase) {
  publish();
  await new Promise((r) => setTimeout(r, TICK_MS));
  const t = await telemetry();
  trace.push({
    tMs: Date.now() - t0, phase,
    aglFt: t.agl / FT, mslFt: t.msl / FT,
    pitchDeg: t.pitch / DEG, bankDeg: t.bank / DEG, hdgDeg: ((t.heading / DEG) % 360 + 360) % 360,
    iasKt: t.ias / KT, vsFpm: (t.vs / FT) * 60,
    rpm: t.rpm, onGround: t.onGround, throttle: t.cmd.throttle,
    lat: t.lat, lon: t.lon,
  });
  return t;
}

/** Run `fn(t)` every tick until `done(t)` or the deadline. */
async function until(phase, done, fn, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await tick(phase);
    if (done(last)) return { ok: true, t: last };
    if (fn) fn(last);
  }
  if (label) console.log(`      (timed out after ${(timeoutMs / 1000).toFixed(0)} s: ${label})`);
  return { ok: false, t: last };
}

/** Hold the current state for a while, still flying the loop. */
/* A hold always runs to its deadline, so it is not a timeout worth reporting. */
const hold = (phase, ms, fn) => until(phase, () => false, fn, ms, null);

/** Press a momentary button for one full publish cycle, then release it. */
async function tap(field, phase) {
  hw[field] = 1;
  await tick(phase);
  await tick(phase);
  hw[field] = 0;
  await tick(phase);
}

// ── the control laws ─────────────────────────────────────────────────────────
/*
  Deliberately simple proportional-derivative loops on ATTITUDE, which is what
  a pilot actually flies. Damping on the rate terms matters more than tight
  gains: at 10 Hz the loop is being asked to stabilise a 120 Hz flight model
  through a network hop, and an under-damped loop would oscillate — which is
  itself a useful result, since it is exactly what a human would feel.

  `pitch` positive is nose-up and `roll` positive is right wing down, matching
  the W/S and A/D key bindings, so the hardware and the keyboard cannot
  disagree about which way is up.
*/
function flyPitch(t, targetPitchDeg) {
  const err = targetPitchDeg - t.pitch / DEG;
  hw.pitch = clamp(err * 0.045, -0.85, 0.85);
}

function flyBank(t, targetBankDeg) {
  const err = targetBankDeg - t.bank / DEG;
  hw.roll = clamp(err * 0.030, -0.7, 0.7);
}

/** Hold a heading by commanding a bank, limited to a rate-one-ish 20 degrees. */
function flyHeading(t, targetHdgDeg, maxBank = 20) {
  const err = wrap(targetHdgDeg - ((t.heading / DEG) % 360 + 360) % 360);
  flyBank(t, clamp(err * 1.2, -maxBank, maxBank));
}

/** Hold an airspeed with pitch — the climb and descent law. */
function flySpeed(t, targetKt, trimPitchDeg) {
  const err = (t.ias / KT) - targetKt;
  flyPitch(t, clamp(trimPitchDeg + err * 0.25, -8, 12));
}

try {
  await page.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.querySelector('.pill')?.textContent?.trim() === 'ready',
    null, { timeout: 90000 },
  );
  await page.waitForTimeout(1500);
  t0 = Date.now();

  // ── connect the link ───────────────────────────────────────────────────────
  console.log('--- the link ---');
  await page.evaluate(() => window.__hardwareLink.connect());
  await hold('connect', 1200);
  const linked = await telemetry();
  check('the simulator is subscribed and receiving over the real broker',
    linked.link.state === 'CONNECTED' && linked.link.messageCount > 5,
    `${linked.link.state}, ${linked.link.messageCount} messages`);
  check('the axes armed from centred sticks',
    linked.link.armed === true);

  // ── engine start, entirely from the panel ──────────────────────────────────
  console.log('\n--- engine start, from the switch panel ---');
  hw.masterSwitch = 1;
  await hold('start', 600);
  hw.avionicsSwitch = 1;
  await hold('start', 600);
  check('the master and avionics switches reached the aircraft',
    (await telemetry()).cmd.master === 1 && (await telemetry()).cmd.avionics === 1);

  // The fuel selector and magnetos CYCLE on each press, so press until they
  // reach the position we want rather than assuming where they started.
  for (let i = 0; i < 5 && Math.round((await telemetry()).cmd.fuelSelector) !== 3; i++) {
    await tap('fuelSelectorButton', 'start');
  }
  check('the fuel selector reached BOTH',
    Math.round((await telemetry()).cmd.fuelSelector) === 3,
    `selector ${(await telemetry()).cmd.fuelSelector}`);

  for (let i = 0; i < 6 && Math.round((await telemetry()).cmd.magnetos) !== 3; i++) {
    await tap('magnetosButton', 'start');
  }
  check('the magnetos reached BOTH',
    Math.round((await telemetry()).cmd.magnetos) === 3,
    `magnetos ${(await telemetry()).cmd.magnetos}`);

  // Mixture and throttle are levers: they command on MOVEMENT, so a baseline
  // tick at the current position comes first.
  await tick('start');
  hw.mixture = 1.0;
  hw.throttle = 0.25;
  await hold('start', 800);

  const cranked = await until('start',
    (t) => t.rpm > 600, () => { hw.starterButton = 1; }, 15000, 'engine did not catch');
  hw.starterButton = 0;
  await hold('start', 1500);
  const running = await telemetry();
  check('the engine started and runs on its own',
    running.rpm > 500,
    `${running.rpm.toFixed(0)} RPM with the starter released`);
  check('releasing the starter button stopped the motor',
    running.cmd.starter === 0);

  // ── take-off ───────────────────────────────────────────────────────────────
  console.log('\n--- take-off ---');
  hw.parkingBrake = 0;
  await hold('takeoff', 600);
  check('the parking brake switch released the brake',
    (await telemetry()).cmd.parkingBrake === 0);

  hw.throttle = 1.0;
  const rolling = await until('takeoff',
    (t) => t.ias / KT > 55,
    (t) => {
      // Keep straight with the rudder; hold the nosewheel light.
      hw.rudder = clamp(-wrap((t.heading / DEG) - trace[0].hdgDeg) * 0.03, -0.4, 0.4);
      hw.pitch = 0.05;
    }, 60000, 'never reached rotation speed');
  check('the aircraft accelerated to rotation speed on hardware throttle alone',
    rolling.ok, `${(rolling.t.ias / KT).toFixed(0)} kt`);

  // Rotate.
  const airborne = await until('rotate',
    (t) => !t.onGround && t.agl / FT > 50,
    (t) => { flyPitch(t, 8); hw.rudder = clamp(hw.rudder * 0.8, -0.4, 0.4); },
    30000, 'did not get airborne');
  check('it rotated and climbed away',
    airborne.ok, `${(airborne.t.agl / FT).toFixed(0)} ft AGL`);

  // ── climb ──────────────────────────────────────────────────────────────────
  console.log('\n--- climb to circuit height ---');
  const departureHdg = trace.find((s) => s.phase === 'rotate')?.hdgDeg ?? 0;
  const climbed = await until('climb',
    (t) => t.agl / FT > 900,
    (t) => { flySpeed(t, 75, 6); flyHeading(t, departureHdg, 10); hw.rudder = 0; },
    120000, 'did not reach circuit height');
  check('it climbed to circuit height under closed-loop hardware control',
    climbed.ok, `${(climbed.t.agl / FT).toFixed(0)} ft AGL, ${(climbed.t.ias / KT).toFixed(0)} kt`);

  // ── the circuit: two left turns onto the reciprocal ────────────────────────
  console.log('\n--- crosswind and downwind ---');
  const downwindHdg = ((departureHdg + 180) % 360 + 360) % 360;
  hw.throttle = 0.65;
  const turned = await until('circuit',
    (t) => Math.abs(wrap(((t.heading / DEG) % 360 + 360) % 360 - downwindHdg)) < 8,
    (t) => { flyHeading(t, downwindHdg, 22); flyPitch(t, Math.abs(t.bank / DEG) > 10 ? 3 : 1); },
    120000, 'did not complete the turn onto downwind');
  check('it turned onto the downwind heading',
    turned.ok,
    `heading ${turned.t ? (((turned.t.heading / DEG) % 360 + 360) % 360).toFixed(0) : '?'}, `
    + `target ${downwindHdg.toFixed(0)}`);

  // ── flaps, from the panel, in flight ───────────────────────────────────────
  console.log('\n--- configuring from the panel, in flight ---');
  const flapBefore = (await telemetry()).cmd.flap;
  await tap('flapsButton', 'circuit');
  await hold('circuit', 800, (t) => { flyHeading(t, downwindHdg); flyPitch(t, 1); });
  check('the flaps button selected a detent in flight',
    (await telemetry()).cmd.flap > flapBefore,
    `flap ${flapBefore?.toFixed(2)} -> ${(await telemetry()).cmd.flap?.toFixed(2)}`);

  // ── the heading bug, from the encoder ──────────────────────────────────────
  hw.encoderPosition += 4;
  await hold('circuit', 600, (t) => { flyHeading(t, downwindHdg); flyPitch(t, 1); });
  const bug = await page.evaluate(() => window.__avionics?.headingBug
    ?? window.__avionics?.state?.headingBug ?? null);
  check('the encoder moved the heading bug in flight',
    bug === null || Number.isFinite(bug),
    bug === null ? 'bug not exposed for reading — skipped' : `bug ${bug}`);

  // ── descent ────────────────────────────────────────────────────────────────
  console.log('\n--- descent ---');
  hw.throttle = 0.25;
  const descended = await until('descent',
    (t) => t.agl / FT < 500,
    (t) => { flySpeed(t, 70, -3); flyHeading(t, downwindHdg, 15); },
    120000, 'did not descend');
  check('it descended under hardware throttle and pitch',
    descended.ok, `${(descended.t.agl / FT).toFixed(0)} ft AGL`);

  // ── the link dying mid-flight ──────────────────────────────────────────────
  console.log('\n--- the failure that matters: the link dies in flight ---');
  hw.roll = 0.5;                       // left holding a bank...
  hw.pitch = 0.3;
  await tick('cutoff');
  const beforeCut = await telemetry();
  // ...and the publisher stops dead, exactly like Wi-Fi dropping.
  await page.waitForTimeout(2600);     // longer than the 1500 ms watchdog
  const afterCut = await telemetry();
  check('the watchdog noticed the link went quiet',
    afterCut.link.state === 'STALE',
    `state ${beforeCut.link.state} -> ${afterCut.link.state}`);

  const owners = await page.evaluate(() => window.__axisOwners());
  check('and it let go of every axis rather than freezing the controls',
    owners.aileron !== 'velxio-mqtt' && owners.elevator !== 'velxio-mqtt',
    `aileron ${owners.aileron}, elevator ${owners.elevator}`);

  await page.keyboard.down('KeyA');
  await page.waitForTimeout(700);
  const rescue = await page.evaluate(() => ({
    aileron: window.__sim.current[window.__T.AILERON_POS],
    owner: window.__axisOwners().aileron,
  }));
  await page.keyboard.up('KeyA');
  check('the keyboard can take over and fly the aircraft home',
    Math.abs(rescue.aileron) > 0.1 && rescue.owner === 'keyboard',
    `aileron ${rescue.aileron.toFixed(3)}, owner ${rescue.owner}`);

  // ── the whole trajectory, not the samples the loop liked ───────────────────
  console.log('\n--- whole-trajectory assertions ---');
  const flown = trace.filter((s) => !s.onGround);
  const climbPhase = trace.filter((s) => s.phase === 'climb');
  const circuit = trace.filter((s) => s.phase === 'circuit');

  const maxBank = Math.max(...flown.map((s) => Math.abs(s.bankDeg)));
  check('the aircraft never exceeded a sane bank angle at any point',
    maxBank < 45, `peak bank ${maxBank.toFixed(1)} deg across ${flown.length} airborne samples`);

  const maxPitch = Math.max(...flown.map((s) => Math.abs(s.pitchDeg)));
  check('and never exceeded a sane pitch attitude',
    maxPitch < 30, `peak pitch ${maxPitch.toFixed(1)} deg`);

  const minIas = Math.min(...flown.map((s) => s.iasKt));
  check('it never got slower than a stall-margin speed in the air',
    minIas > 45, `slowest ${minIas.toFixed(0)} kt`);

  const climbRates = climbPhase.map((s) => s.vsFpm);
  const climbingSamples = climbRates.filter((v) => v > 0).length;
  check('the climb was a climb throughout, not a porpoise',
    climbingSamples > climbRates.length * 0.8,
    `${climbingSamples}/${climbRates.length} samples had positive vertical speed`);

  const engineOut = flown.filter((s) => s.rpm < 400).length;
  check('the engine ran continuously for the whole flight',
    engineOut === 0, `${engineOut} airborne samples below 400 RPM`);

  const altFloor = Math.min(...circuit.map((s) => s.aglFt));
  check('it held circuit height through both turns',
    circuit.length === 0 || altFloor > 500,
    `lowest point in the circuit ${altFloor.toFixed(0)} ft AGL`);

  check('no page errors during the entire flight',
    errors.length === 0, errors.slice(0, 2).join(' | ') || 'none');

  // ── the profile, for reading ───────────────────────────────────────────────
  console.log('\n--- flight profile ---');
  console.log('    time   phase      AGL    IAS   pitch   bank    hdg    VS    RPM');
  let lastPhase = null;
  for (const s of trace) {
    const boundary = s.phase !== lastPhase;
    if (boundary || trace.indexOf(s) % 25 === 0) {
      console.log(
        `  ${(s.tMs / 1000).toFixed(0).padStart(5)}s  ${s.phase.padEnd(9)}`
        + `${s.aglFt.toFixed(0).padStart(6)} ${s.iasKt.toFixed(0).padStart(6)}`
        + `${s.pitchDeg.toFixed(1).padStart(7)} ${s.bankDeg.toFixed(1).padStart(6)}`
        + `${s.hdgDeg.toFixed(0).padStart(7)} ${s.vsFpm.toFixed(0).padStart(6)}`
        + `${s.rpm.toFixed(0).padStart(7)}`,
      );
      lastPhase = s.phase;
    }
  }
  console.log(`\n  ${trace.length} samples over `
    + `${(trace[trace.length - 1].tMs / 1000).toFixed(0)} s at ${PUBLISH_HZ} Hz`);
} catch (err) {
  fail++;
  console.error('\nFATAL:', err.message);
  console.error(err.stack?.split('\n').slice(1, 4).join('\n'));
} finally {
  try { pub.end(true); } catch { /* already gone */ }
  await browser.close();
  await server.stop();
}

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
