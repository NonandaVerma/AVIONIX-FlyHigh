/**
 * MILESTONE 1b — JSBSim running in a dedicated module Web Worker.
 *
 * This is the shape the real simulator will use (see
 * docs/architecture/simulation-data-flow.md):
 *   - fixed 120 Hz step, accumulator-driven, independent of the render loop
 *   - telemetry leaves as ONE packed Float64Array per batch, not as objects
 *   - controls arrive as a plain object of commanded values
 * The main thread can never reach into the FDM, which is the point.
 */
import { JSBSimSdk } from './sdk/index.js';

const DT = 1 / 120;
const STEP_MS = DT * 1000;

// Telemetry layout. Index-addressed so there is no per-step allocation and no
// string keys crossing the thread boundary.
const T = {
  SIM_TIME: 0, LAT: 1, LON: 2, ALT_MSL: 3, ALT_AGL: 4,
  PITCH: 5, BANK: 6, HEADING: 7,
  IAS: 8, TAS: 9, VSPEED: 10, GROUND_SPEED: 11,
  ALPHA: 12, BETA: 13, LOAD_FACTOR: 14,
  RPM: 15, THRUST: 16, FUEL_FLOW: 17,
  ON_GROUND: 18, ENGINE_RUNNING: 19,
  ELEVATOR: 20, AILERON: 21, RUDDER: 22, FLAP: 23, THROTTLE: 24,
  LENGTH: 25,
};

const PROPS = {
  [T.SIM_TIME]: 'simulation/sim-time-sec',
  [T.LAT]: 'position/lat-gc-deg',
  [T.LON]: 'position/long-gc-deg',
  [T.ALT_MSL]: 'position/h-sl-meters',
  [T.ALT_AGL]: 'position/h-agl-ft',
  [T.PITCH]: 'attitude/theta-rad',
  [T.BANK]: 'attitude/phi-rad',
  [T.HEADING]: 'attitude/psi-rad',
  [T.IAS]: 'velocities/vc-kts',
  [T.TAS]: 'velocities/vtrue-kts',
  [T.VSPEED]: 'velocities/h-dot-fps',
  [T.GROUND_SPEED]: 'velocities/vg-fps',
  [T.ALPHA]: 'aero/alpha-rad',
  [T.BETA]: 'aero/beta-rad',
  [T.LOAD_FACTOR]: 'accelerations/Nz',
  [T.RPM]: 'propulsion/engine[0]/engine-rpm',
  [T.THRUST]: 'propulsion/engine[0]/thrust-lbs',
  [T.FUEL_FLOW]: 'propulsion/engine[0]/fuel-flow-rate-pps',
  [T.ENGINE_RUNNING]: 'propulsion/engine[0]/set-running',
  [T.ELEVATOR]: 'fcs/elevator-pos-norm',
  [T.AILERON]: 'fcs/aileron-pos-norm',
  [T.RUDDER]: 'fcs/rudder-pos-norm',
  [T.FLAP]: 'fcs/flap-pos-norm',
  [T.THROTTLE]: 'fcs/throttle-pos-norm[0]',
};
const PROP_ENTRIES = Object.entries(PROPS).map(([i, p]) => [Number(i), p]);

let sdk = null;
let running = false;
let timer = null;
let accumulator = 0;
let lastWall = 0;
let stepsRun = 0;
let worstStepMs = 0;

const post = (type, payload) => self.postMessage({ type, ...payload });

async function init() {
  sdk = await JSBSimSdk.create({
    moduleUrl: new URL('./wasm/jsbsim_wasm.mjs', self.location.href).href,
    wasmUrl: new URL('./wasm/jsbsim_wasm.wasm', self.location.href).href,
  });

  // JSBSim data files are fetched over HTTP and written into Emscripten MEMFS.
  const files = [
    'aircraft/c172p/c172p.xml',
    'aircraft/c172p/reset00.xml',
    'aircraft/c172p/reset01.xml',
    'engine/eng_io320.xml',
    'engine/prop_75in2f.xml',
  ];
  sdk.mkdir('aircraft/c172p');
  sdk.mkdir('engine');
  sdk.mkdir('systems');
  for (const f of files) {
    const res = await fetch(new URL('./' + f, self.location.href));
    if (!res.ok) throw new Error(`fetch ${f}: ${res.status}`);
    sdk.writeDataFile(f, new Uint8Array(await res.arrayBuffer()));
  }

  sdk.configurePaths({ aircraftPath: 'aircraft', enginePath: 'engine', systemsPath: 'systems' });
  if (!sdk.loadModelWithOptions('c172p')) throw new Error('loadModel("c172p") failed');

  const set = (k, v) => sdk.setPropertyValue(k, v);
  set('ic/lat-gc-deg', 47.0);
  set('ic/long-gc-deg', -122.0);
  set('ic/terrain-elevation-ft', 20);
  set('ic/h-agl-ft', 4.43);
  set('ic/psi-true-deg', 150);
  set('ic/u-fps', 0);
  sdk.setDt(DT);
  if (!sdk.runIc()) throw new Error('runIc failed');

  // Settle on the gear with the brakes on, engine off.
  set('fcs/left-brake-cmd-norm', 1);
  set('fcs/right-brake-cmd-norm', 1);
  set('fcs/center-brake-cmd-norm', 1);
  for (let i = 0; i < 240; i++) sdk.run();

  post('ready', { dt: DT, layout: T });
}

function applyControls(c) {
  const set = (k, v) => sdk.setPropertyValue(k, v);
  if (c.elevator !== undefined) set('fcs/elevator-cmd-norm', c.elevator);
  if (c.aileron !== undefined) set('fcs/aileron-cmd-norm', c.aileron);
  if (c.rudder !== undefined) set('fcs/rudder-cmd-norm', c.rudder);
  if (c.throttle !== undefined) set('fcs/throttle-cmd-norm', c.throttle);
  if (c.mixture !== undefined) set('fcs/mixture-cmd-norm', c.mixture);
  if (c.flap !== undefined) set('fcs/flap-cmd-norm', c.flap);
  if (c.brake !== undefined) {
    set('fcs/left-brake-cmd-norm', c.brake);
    set('fcs/right-brake-cmd-norm', c.brake);
    set('fcs/center-brake-cmd-norm', c.brake);
  }
  if (c.magnetos !== undefined) set('propulsion/magneto_cmd', c.magnetos);
  if (c.starter !== undefined) set('propulsion/starter_cmd', c.starter);
}

function sample() {
  const buf = new Float64Array(T.LENGTH);
  for (const [i, p] of PROP_ENTRIES) buf[i] = sdk.getPropertyValue(p);
  buf[T.ON_GROUND] =
    sdk.getPropertyValue('gear/unit[0]/WOW') +
    sdk.getPropertyValue('gear/unit[1]/WOW') +
    sdk.getPropertyValue('gear/unit[2]/WOW') > 0 ? 1 : 0;
  return buf;
}

function tick() {
  const now = performance.now();
  accumulator += now - lastWall;
  lastWall = now;
  if (accumulator > 250) accumulator = 250; // don't spiral after a stall

  const t0 = performance.now();
  let n = 0;
  while (accumulator >= STEP_MS) {
    sdk.run();
    accumulator -= STEP_MS;
    stepsRun++;
    n++;
  }
  if (n > 0) {
    const batchMs = performance.now() - t0;
    worstStepMs = Math.max(worstStepMs, batchMs / n);
    const buf = sample();
    self.postMessage(
      { type: 'telemetry', buffer: buf, steps: stepsRun, worstStepMs, alpha: accumulator / STEP_MS },
      [buf.buffer],
    );
  }
}

self.onmessage = async (e) => {
  const { type, payload } = e.data;
  try {
    switch (type) {
      case 'init':
        await init();
        break;
      case 'start':
        if (!running) {
          running = true;
          lastWall = performance.now();
          accumulator = 0;
          timer = setInterval(tick, 8);
        }
        break;
      case 'stop':
        running = false;
        clearInterval(timer);
        break;
      case 'controls':
        applyControls(payload);
        break;
    }
  } catch (err) {
    post('error', { message: err?.message ?? String(err), stack: err?.stack });
  }
};
