/**
 * Fast headless JSBSim WASM closed-loop test for KeyboardPilotAdapter + c172s.
 * Emulates `InputManager.js` spring return (1.1/s hold, 2.4/s return, 0.65 expo)
 * and `c172s` flight dynamics in Node (~3s wall time for the entire flight).
 */
import { JSBSimSdk } from '@0x62/jsbsim-wasm';
import { readFileSync } from 'node:fs';
import { KHAF, startPositionFor } from '../../src/environment/airports.js';
import { T, TELEMETRY_SOURCES } from '../../src/simulation/telemetry.js';
import { AXIS_KEYS, FLAP_DETENTS, RATES } from '../../src/controls/keyBindings.js';
import { msToKt, mToFt, msToFpm, radToDeg, wrap360 } from '../../src/utils/units.js';
import {
  KeyboardActuator,
  CockpitFlightPilot,
  buildCockpitPatternRoute,
  rawAxisToNorm,
  FLIGHT_PHASE,
} from './controller/KeyboardPilotAdapter.js';
import { runwayRelativePosition } from './controller/GeoNav.js';

const sdk = await JSBSimSdk.create({
  moduleUrl: new URL('../../node_modules/@0x62/jsbsim-wasm/dist/wasm/jsbsim_wasm.mjs', import.meta.url).href,
  wasmUrl: new URL('../../node_modules/@0x62/jsbsim-wasm/dist/wasm/jsbsim_wasm.wasm', import.meta.url).href,
});

const files = [
  'aircraft/c172s/c172s.xml',
  'aircraft/c172s/reset00.xml',
  'aircraft/c172s/reset01.xml',
  'engine/engIO360C.xml',
  'engine/prop_Clark_Y7570.xml',
];
sdk.mkdir('aircraft/c172s');
sdk.mkdir('engine');
sdk.mkdir('systems');
for (const f of files) sdk.writeDataFile(f, new Uint8Array(readFileSync('public/aircraft-configs/' + f)));
sdk.configurePaths({ aircraftPath: 'aircraft', enginePath: 'engine', systemsPath: 'systems' });
sdk.loadModelWithOptions('c172s');

const origin = startPositionFor(KHAF);
sdk.setPropertyValue('ic/lat-gc-deg', origin.latDeg);
sdk.setPropertyValue('ic/long-gc-deg', origin.lonDeg);
sdk.setPropertyValue('ic/terrain-elevation-ft', origin.fieldElevationFt);
sdk.setPropertyValue('ic/h-agl-ft', 4.43);
sdk.setPropertyValue('ic/psi-true-deg', origin.runwayHeadingDeg);
sdk.runIc();
sdk.setDt(1 / 120);

const P = (k) => sdk.getPropertyValue(k);
const S = (k, v) => sdk.setPropertyValue(k, v);

// Simulate InputManager + control store
const held = new Set();
const inputAxis = { elevator: 0, aileron: 0, rudder: 0 };
const controls = {
  elevator: 0, aileron: 0, rudder: 0, elevatorTrim: 0,
  throttle: 0.18, mixture: 1, flap: 1 / 3, gear: 1, brake: 0, parkingBrake: 0, magnetos: 3, starter: 0,
};

// Crank and start engine first
S('propulsion/magneto_cmd', 3);
S('propulsion/starter_cmd', 1);
S('fcs/mixture-cmd-norm', 1);
S('fcs/throttle-cmd-norm', 0.18);
for (let i = 0; i < 480; i++) sdk.run(); // 4s crank
S('propulsion/starter_cmd', 0);
for (let i = 0; i < 120; i++) sdk.run();
console.log(`Engine started: RPM=${P('propulsion/engine[0]/engine-rpm').toFixed(0)}, running=${P('propulsion/engine[0]/set-running')}`);

const backend = {
  down: async (code) => held.add(code),
  up: async (code) => held.delete(code),
  tap: async (code) => {
    if (code === 'KeyG') {
      const idx = FLAP_DETENTS.findIndex((d) => Math.abs(d - controls.flap) < 0.05);
      controls.flap = FLAP_DETENTS[(idx + 1) % FLAP_DETENTS.length];
    }
  },
};

function stepInputManager(dt) {
  const spring = (name) => {
    const b = AXIS_KEYS[name];
    let a = inputAxis[name];
    if (held.has(b.positive)) a = Math.min(1, a + RATES.axis * dt);
    else if (held.has(b.negative)) a = Math.max(-1, a - RATES.axis * dt);
    else {
      const drop = RATES.axisReturn * dt;
      a = Math.abs(a) <= drop ? 0 : a - Math.sign(a) * drop;
    }
    inputAxis[name] = a;
    controls[name] = rawAxisToNorm(a, name);
  };
  spring('elevator');
  spring('aileron');
  spring('rudder');

  const shift = held.has('ShiftLeft') || held.has('ShiftRight');
  if (!shift) {
    if (held.has('ArrowUp')) controls.throttle = Math.min(1, controls.throttle + RATES.throttle * dt);
    if (held.has('ArrowDown')) controls.throttle = Math.max(0, controls.throttle - RATES.throttle * dt);
  }
  if (held.has('KeyR')) controls.elevatorTrim = Math.min(1, controls.elevatorTrim + RATES.elevatorTrim * dt);
  if (held.has('KeyF')) controls.elevatorTrim = Math.max(-1, controls.elevatorTrim - RATES.elevatorTrim * dt);
  controls.brake = held.has('KeyB') ? 1 : 0;
}

function applyFdm() {
  S('fcs/elevator-cmd-norm', -controls.elevator);
  S('fcs/aileron-cmd-norm', controls.aileron);
  S('fcs/rudder-cmd-norm', -controls.rudder);
  S('fcs/pitch-trim-cmd-norm', -controls.elevatorTrim);
  S('fcs/throttle-cmd-norm', controls.throttle);
  S('fcs/mixture-cmd-norm', controls.mixture);
  S('fcs/flap-cmd-norm', controls.flap);
  const b = Math.max(controls.brake, controls.parkingBrake);
  S('fcs/left-brake-cmd-norm', b);
  S('fcs/right-brake-cmd-norm', b);
  S('fcs/center-brake-cmd-norm', b);
}

function snap() {
  const buf = new Float64Array(T.LENGTH);
  for (const [slot, prop, scale] of TELEMETRY_SOURCES) buf[slot] = P(prop) * scale;
  const wow = P('gear/unit[0]/WOW') + P('gear/unit[1]/WOW') + P('gear/unit[2]/WOW');
  const onGround = wow > 0;
  return {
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
      gsKt: msToKt(buf[T.GROUND_SPEED]),
      vsFpm: msToFpm(buf[T.VERTICAL_SPEED]),
      rollRateDeg: radToDeg(buf[T.ROLL_RATE]),
      pitchRateDeg: radToDeg(buf[T.PITCH_RATE]),
      yawRateDeg: radToDeg(buf[T.YAW_RATE]),
      alphaDeg: radToDeg(buf[T.ALPHA]),
      betaDeg: radToDeg(buf[T.BETA]),
      rpm: buf[T.RPM],
      onGround,
      stallWarn: buf[T.ALPHA] > 0.227 && !onGround,
    },
    controls: { ...controls },
  };
}

const route = buildCockpitPatternRoute(KHAF);
console.log(`Route: ${route.name}, planned=${route.totalDistanceKm} km`);
const actuator = new KeyboardActuator(backend);
const pilot = new CockpitFlightPilot(route, actuator);

let keyUpdates = 0;
const dtTick = 7 / 120; // ~58.3 ms (matching ~17 Hz pilot loop)
let lastPhase = pilot.phase;

for (let i = 0; i < 12000; i++) {
  const s = snap();
  await pilot.step(s, { ...inputAxis }, dtTick);
  if (pilot.phase !== lastPhase) {
    const t = s.telemetry;
    console.log(`[t=${t.simTime.toFixed(1)}s] ${lastPhase} -> ${pilot.phase} | alt=${t.altMslFt.toFixed(0)}ft agl=${t.altAglFt.toFixed(0)}ft ias=${t.iasKt.toFixed(1)}kt hdg=${t.headingDeg.toFixed(0)}° trim=${controls.elevatorTrim.toFixed(2)}`);
    lastPhase = pilot.phase;
  }
  if (i % 180 === 0) {
    const t = s.telemetry;
    const rel = runwayRelativePosition({ latDeg: t.latDeg, lonDeg: t.lonDeg }, route.threshold, route.runwayHeadingDeg);
    console.log(`  t=${t.simTime.toFixed(0)}s phase=${pilot.phase} wp=${pilot.wpIndex} alt=${t.altMslFt.toFixed(0)}ft vs=${t.vsFpm.toFixed(0)}fpm ias=${t.iasKt.toFixed(0)}kt thr=${controls.throttle.toFixed(2)} trim=${controls.elevatorTrim.toFixed(2)} p=${t.pitchDeg.toFixed(1)}° b=${t.bankDeg.toFixed(1)}° xte=${rel.crossM.toFixed(0)}m`);
  }
  if (pilot.phase === FLIGHT_PHASE.STOPPED || pilot.phase === FLIGHT_PHASE.ABORTED) break;
  // Sub-step InputManager at 60 Hz & FDM at 120 Hz inside the 58 ms pilot tick
  stepInputManager(dtTick / 2);
  applyFdm();
  for (let k = 0; k < 3; k++) sdk.run();
  stepInputManager(dtTick / 2);
  applyFdm();
  for (let k = 0; k < 4; k++) sdk.run();
}

console.log('FINAL PHASE:', pilot.phase);
console.log('METRICS:', JSON.stringify(pilot.metrics, null, 2));
