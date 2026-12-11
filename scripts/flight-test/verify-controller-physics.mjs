/**
 * Fast headless JSBSim WASM closed-loop test for FlightController.
 * Runs 120 Hz physics directly in Node (no browser) to verify takeoff,
 * climb, cruise altitude hold, waypoint tracking, approach, flare, and landing
 * in a few seconds of wall time.
 */
import { JSBSimSdk } from '@0x62/jsbsim-wasm';
import { readFileSync } from 'node:fs';
import { KHAF, startPositionFor } from '../../src/environment/airports.js';
import { T, TELEMETRY_SOURCES } from '../../src/simulation/telemetry.js';
import { createKhafShortPatternRoute, createKhafCoastalMountainRoute } from './controller/Route.js';
import { FlightController, PHASE } from './controller/FlightController.js';
import { msToKt, mToFt, msToFpm, radToDeg, wrap360 } from '../../src/utils/units.js';

const mode = process.argv.includes('--full') ? 'full' : 'pattern';
const delayTicks = Number(process.argv.find((a) => a.startsWith('--delay='))?.split('=')[1] ?? 3);
const route = mode === 'full' ? createKhafCoastalMountainRoute() : createKhafShortPatternRoute();
const controller = new FlightController(route, { skipTaxi: false });
const ctrlQueue = [];

const sdk = await JSBSimSdk.create({
  moduleUrl: new URL('../../node_modules/@0x62/jsbsim-wasm/dist/wasm/jsbsim_wasm.mjs', import.meta.url).href,
  wasmUrl: new URL('../../node_modules/@0x62/jsbsim-wasm/dist/wasm/jsbsim_wasm.wasm', import.meta.url).href,
});
/**
 * Which JSBSim configuration to fly. `c172p` is production; `c172s` is the
 * unpromoted candidate. Selecting it here is what lets the two be compared
 * under the SAME verified controller, on the same route, with the same gains —
 * so any difference in the results is the aircraft, not the pilot.
 *   node scripts/flight-test/verify-controller-physics.mjs --aircraft=c172s
 */
const AIRCRAFT_CONFIGS = {
  c172p: {
    dir: 'aircraft/c172p',
    files: ['aircraft/c172p/c172p.xml', 'aircraft/c172p/reset00.xml',
      'aircraft/c172p/reset01.xml', 'engine/eng_io320.xml', 'engine/prop_75in2f.xml'],
  },
  c172s: {
    dir: 'aircraft/c172s',
    files: ['aircraft/c172s/c172s.xml', 'aircraft/c172s/reset00.xml',
      'aircraft/c172s/reset01.xml', 'engine/engIO360C.xml', 'engine/prop_Clark_Y7570.xml'],
  },
  // Diagnostic variant: the candidate airframe with the PRODUCTION propeller.
  // Exists to answer one question — is the candidate's climb shortfall coming
  // from the propeller or from the airframe/engine? Not a shipping config.
  'c172s-p75': {
    dir: 'aircraft/c172s-p75',
    files: ['aircraft/c172s-p75/c172s-p75.xml', 'aircraft/c172s-p75/reset00.xml',
      'aircraft/c172s-p75/reset01.xml', 'engine/engIO360C.xml', 'engine/prop_75in2f.xml'],
  },
};
const aircraftId = process.argv.find((a) => a.startsWith('--aircraft='))?.split('=')[1] ?? 'c172s'; // production default (Phase 1d)
const cfg = AIRCRAFT_CONFIGS[aircraftId];
if (!cfg) throw new Error(`Unknown aircraft "${aircraftId}" (have: ${Object.keys(AIRCRAFT_CONFIGS)})`);
console.log(`aircraft configuration: ${aircraftId}`);

sdk.mkdir(cfg.dir);
sdk.mkdir('engine');
sdk.mkdir('systems');
for (const f of cfg.files) {
  sdk.writeDataFile(f, new Uint8Array(readFileSync('public/aircraft-configs/' + f)));
}
sdk.configurePaths({ aircraftPath: 'aircraft', enginePath: 'engine', systemsPath: 'systems' });
if (!sdk.loadModelWithOptions(aircraftId)) throw new Error(`could not load ${aircraftId}`);

const origin = startPositionFor(KHAF);
sdk.setPropertyValue('ic/lat-gc-deg', origin.latDeg);
sdk.setPropertyValue('ic/long-gc-deg', origin.lonDeg);
sdk.setPropertyValue('ic/terrain-elevation-ft', origin.fieldElevationFt);
sdk.setPropertyValue('ic/h-agl-ft', 4.43);
sdk.setPropertyValue('ic/psi-true-deg', origin.runwayHeadingDeg);
/**
 * Optional fuel load, pounds PER TANK: `--fuel=100`.
 *
 * Needed because the two configurations ship different default loads — the
 * production c172p starts at 54% of 185 lb tanks (100 lb/side) while the
 * candidate starts with full 168 lb tanks. Comparing them as shipped compares
 * a light aeroplane against one near max gross, and attributes to the engine
 * what is really 136 lb of fuel. Forcing the same load isolates the airframe.
 */
const fuelPerTank = process.argv.find((a) => a.startsWith('--fuel='))?.split('=')[1];
if (fuelPerTank !== undefined) {
  sdk.setPropertyValue('propulsion/tank[0]/contents-lbs', Number(fuelPerTank));
  sdk.setPropertyValue('propulsion/tank[1]/contents-lbs', Number(fuelPerTank));
}

sdk.runIc();
sdk.setDt(1 / 120);
for (let i = 0; i < 240; i++) sdk.run();

console.log(`START WEIGHT: ${sdk.getPropertyValue('inertia/weight-lbs').toFixed(0)} lb`
  + `  (fuel ${sdk.getPropertyValue('propulsion/total-fuel-lbs').toFixed(0)} lb,`
  + ` empty ${sdk.getPropertyValue('inertia/empty-weight-lbs').toFixed(0)} lb)`);

const P = (k) => sdk.getPropertyValue(k);
const S = (k, v) => sdk.setPropertyValue(k, v);

let controls = {
  elevator: 0, aileron: 0, rudder: 0, elevatorTrim: 0,
  throttle: 0, mixture: 1, flap: 0, gear: 1, brake: 0, parkingBrake: 1, magnetos: 0, starter: 0,
};
let starterUntil = -1;
let lastPhase = controller.phase;

function buildSnapshot() {
  const buf = new Float64Array(T.LENGTH);
  for (const [slot, prop, scale] of TELEMETRY_SOURCES) buf[slot] = P(prop) * scale;
  const wow = P('gear/unit[0]/WOW') + P('gear/unit[1]/WOW') + P('gear/unit[2]/WOW');
  const onGround = wow > 0;
  const engineRunning = P('propulsion/engine[0]/set-running') > 0.5;
  return {
    ready: true,
    workerError: null,
    bridge: { manualOverride: false },
    telemetry: {
      simTime: buf[T.SIM_TIME],
      latDeg: radToDeg(buf[T.LAT]),
      lonDeg: radToDeg(buf[T.LON]),
      altMslFt: mToFt(buf[T.ALT_MSL]),
      altAglFt: mToFt(buf[T.ALT_AGL]),
      pitchDeg: radToDeg(buf[T.PITCH]),
      bankDeg: radToDeg(buf[T.BANK]),
      headingDeg: wrap360(radToDeg(buf[T.HEADING])),
      iasKt: msToKt(buf[T.IAS]),
      tasKt: msToKt(buf[T.TAS]),
      gsKt: msToKt(buf[T.GROUND_SPEED]),
      vsFpm: msToFpm(buf[T.VERTICAL_SPEED]),
      rollRateDeg: radToDeg(buf[T.ROLL_RATE]),
      pitchRateDeg: radToDeg(buf[T.PITCH_RATE]),
      yawRateDeg: radToDeg(buf[T.YAW_RATE]),
      alphaDeg: radToDeg(buf[T.ALPHA]),
      betaDeg: radToDeg(buf[T.BETA]),
      loadFactor: buf[T.LOAD_FACTOR],
      rpm: buf[T.RPM],
      elevatorPos: buf[T.ELEVATOR_POS],
      aileronPos: buf[T.AILERON_POS],
      rudderPos: buf[T.RUDDER_POS],
      flapPos: buf[T.FLAP_POS],
      gearPos: buf[T.GEAR_POS],
      throttlePos: buf[T.THROTTLE_POS],
      onGround,
      engineRunning,
      stallWarn: buf[T.ALPHA] > 0.227 && !onGround,
    },
    controls,
  };
}

function apply() {
  S('fcs/elevator-cmd-norm', -controls.elevator);
  S('fcs/aileron-cmd-norm', controls.aileron);
  S('fcs/rudder-cmd-norm', -controls.rudder);
  S('fcs/throttle-cmd-norm', controls.throttle);
  S('fcs/mixture-cmd-norm', controls.mixture);
  S('fcs/flap-cmd-norm', controls.flap);
  const b = Math.max(controls.brake, controls.parkingBrake);
  S('fcs/left-brake-cmd-norm', b);
  S('fcs/right-brake-cmd-norm', b);
  S('fcs/center-brake-cmd-norm', b);
  S('propulsion/magneto_cmd', controls.magnetos);
  S('propulsion/starter_cmd', controls.starter);
}

const maxSimSec = mode === 'full' ? 2400 : 1200;
const dt = 0.06; // 7 steps of 1/120 = 0.0583s
for (let step = 0; step < maxSimSec / (7 / 120); step++) {
  const snap = buildSnapshot();
  if (starterUntil > 0 && snap.telemetry.engineRunning && snap.telemetry.simTime > starterUntil) {
    controls.starter = 0;
    starterUntil = -1;
  }
  const res = controller.step(snap, 7 / 120);
  if (res.phase !== lastPhase) {
    console.log(`[t=${snap.telemetry.simTime.toFixed(1)}s] ${lastPhase} -> ${res.phase} alt=${snap.telemetry.altMslFt.toFixed(0)}ft ias=${snap.telemetry.iasKt.toFixed(0)}kt hdg=${snap.telemetry.headingDeg.toFixed(0)}°`);
    lastPhase = res.phase;
  }
  for (const a of res.actions) {
    if (a === 'startEngine') {
      controls.mixture = 1; controls.magnetos = 3; controls.throttle = 0.2; controls.starter = 1;
      starterUntil = snap.telemetry.simTime + 3.5;
    } else if (a === 'stopEngine') {
      controls.mixture = 0; controls.magnetos = 0; controls.starter = 0;
    } else if (a.startsWith('waypoint:')) {
      console.log(`  [WP] ${a} at t=${snap.telemetry.simTime.toFixed(1)}s alt=${snap.telemetry.altMslFt.toFixed(0)}ft ias=${snap.telemetry.iasKt.toFixed(0)}kt`);
    }
  }
  if (res.phase !== PHASE.ENGINE_START) {
    ctrlQueue.push({ ...res.controls });
    const delayed = ctrlQueue.length > delayTicks ? ctrlQueue.shift() : res.controls;
    Object.assign(controls, delayed);
  }
  if (step % 350 === 0) {
    const t = snap.telemetry;
    console.log(`  t=${t.simTime.toFixed(0)}s phase=${res.phase} wp=${res.waypoint?.id ?? '-'} (${res.nav.wpDistanceM?.toFixed(0) ?? '-'}m) alt=${t.altMslFt.toFixed(0)}ft vs=${t.vsFpm.toFixed(0)}fpm ias=${t.iasKt.toFixed(0)}kt thr=${t.throttlePos.toFixed(2)} pitch=${t.pitchDeg.toFixed(1)}° elev=${controls.elevator.toFixed(2)} hdg=${t.headingDeg.toFixed(0)}° xte=${res.nav.aimRel.crossM.toFixed(0)}m`);
  }
  if (res.phase === PHASE.COMPLETED || res.phase === PHASE.ABORTED) break;
  apply();
  for (let k = 0; k < 7; k++) sdk.run();
}

console.log('FINAL PHASE:', controller.phase);
console.log('MEASUREMENTS:', JSON.stringify(controller.measurements, null, 2));
console.log('SAFETY METRICS:', JSON.stringify(controller.safety.metrics, null, 2));
console.log('EVENTS:', JSON.stringify(controller.safety.events, null, 2));
