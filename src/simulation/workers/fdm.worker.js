/**
 * FLIGHT DYNAMICS WORKER — the authoritative aircraft state.
 *
 * Runs JSBSim (WASM) at a fixed 120 Hz on its own thread. The main thread can
 * never reach in: the only channel is a control message in and a packed
 * telemetry array out. That makes the brief's Rule 4 ("the rendering engine
 * never determines flight physics") structurally true rather than merely
 * intended.
 *
 * Verified end to end in Milestone 1 — see docs/implementation/milestone-1-jsbsim-wasm.md
 */
import { JSBSimSdk } from '@0x62/jsbsim-wasm';
import { T, TELEMETRY_SOURCES, CONTROL_DEFAULTS, ENVIRONMENT_DEFAULTS } from '../telemetry.js';
import { createElectricalFuelSystem } from '../systems/electricalFuel.js';
import {
  createFailureSystem, applyFailuresToCommands, applyFailuresToInstruments,
} from '../systems/failures.js';

const SIM_RATE = 120;
const DT = 1 / SIM_RATE;
const STEP_MS = DT * 1000;
const MAX_CATCHUP_MS = 250; // after a stall, drop time rather than spiral

const BASE = '/aircraft-configs/';

/**
 * Selectable aircraft configurations.
 *
 * `c172s` is PRODUCTION (promoted in Phase 1d). `c172p` is retained as the
 * LEGACY regression baseline — it is the configuration every pre-Phase-1d test
 * result was measured against, so deleting it would destroy the ability to
 * reproduce them.
 *
 * Either is reachable by explicit request from the client (`?aircraft=c172p`);
 * nothing switches implicitly.
 */
const AIRCRAFT = {
  c172p: {
    model: 'c172p',
    dir: 'aircraft/c172p',
    files: [
      'aircraft/c172p/c172p.xml',
      'aircraft/c172p/reset00.xml',
      'aircraft/c172p/reset01.xml',
      'engine/eng_io320.xml',
      'engine/prop_75in2f.xml',
    ],
  },
  c172s: {
    model: 'c172s',
    dir: 'aircraft/c172s',
    files: [
      'aircraft/c172s/c172s.xml',
      'aircraft/c172s/reset00.xml',
      'aircraft/c172s/reset01.xml',
      'engine/engIO360C.xml',
      'engine/prop_Clark_Y7570.xml',
    ],
  },
};

/**
 * The production default.
 *
 * Promoted from `c172p` to `c172s` in Phase 1d, after the candidate was
 * measured against the POH in Phases 1b and 1c:
 *   correct engine (IO-360, 360 in3, 180 hp), correct fuel (56 gal), correct
 *   empty weight (1680 lb), stalls within 4-6% of the POH, and it out-climbs
 *   and out-cruises the old configuration while carrying 616 lb more.
 *
 * KNOWN LIMITATION, deliberately shipped: best rate of climb measures 498 fpm
 * against a POH 730 fpm. Phase 1c proved this is NOT drag — the airframe's L/D
 * is a correct 10.5 — but the inherited JSBSim piston model delivering 121.6 hp
 * of its 180 hp rating. The old configuration suffers the same fault more
 * severely. See docs/research/c172s-phase1c-drag-calibration.md.
 *
 * `c172p` remains loadable as the legacy regression baseline. Rolling back is
 * a one-word change to this constant.
 */
const DEFAULT_AIRCRAFT = 'c172s';
let aircraft = AIRCRAFT[DEFAULT_AIRCRAFT];

let sdk = null;
let initPromise = null;
let timer = null;
let accumulator = 0;
let lastWall = 0;
let paused = true;
let origin = null;
let stepCount = 0;
let worstStepMs = 0;

const controls = { ...CONTROL_DEFAULTS };

/**
 * ── ENVIRONMENT IN ──
 *
 * The weather engine's output, received on the `environment` message. Held
 * here and applied once per message rather than once per step: these are
 * atmospheric properties that change on a scale of seconds, and JSBSim
 * recalculates its entire pressure column every time `delta-T` or `P-sl-psf`
 * is written, so writing them 120 times a second would be both wasteful and
 * pointless.
 *
 * Starts at ENVIRONMENT_DEFAULTS — a calm standard day — so the aircraft flies
 * exactly as it did before the weather engine existed until real weather
 * arrives. There is no state in which the aeroplane waits for weather.
 */
let environment = { ...ENVIRONMENT_DEFAULTS };
/** Last values actually written to JSBSim, so unchanged values are not rewritten. */
const appliedEnvironment = {};

/**
 * Electrical and fuel-valve systems, which JSBSim's c172 configuration does
 * not model. Lives here, inside the worker, so it can GATE what JSBSim
 * receives — a master switch that does not disable the starter would be a
 * decoration, not a system. See simulation/systems/electricalFuel.js.
 */
const systems = createElectricalFuelSystem();
/*
  Injected failures. Booleans only — see `systems/failures.js` for why this
  is state the worker GATES on rather than values written into JSBSim.
*/
const failures = createFailureSystem();

/**
 * The readings trapped in the system when a blockage began.
 *
 * A blocked pitot or static port traps the pressure that was there at the
 * moment it blocked, so the needle FREEZES where it was — it does not fall to
 * zero. These are captured on the healthy frames and held once a blockage is
 * active, which is why they live outside `failures.js`: that module is
 * stateless booleans by design.
 */
const frozenInstruments = { iasKt: 0, altFt: 0 };

/**
 * The commands the ELECTRICAL model should see.
 *
 * The alternator has to be gated here rather than in `applyControls()`,
 * because `systems.step()` runs first and its output (bus volts, battery
 * charge, mixture) is what `applyControls()` then consumes. Gating it after
 * the fact would show a dead alternator on the ammeter while the battery
 * cheerfully kept charging.
 *
 * Returns the live `controls` object unchanged when nothing has failed, so
 * the healthy path — which runs 120 times a second — allocates nothing.
 */
function electricalCommands() {
  if (!failures.is('alternator')) return controls;
  return { ...controls, alternator: 0 };
}
/** Latest systems output, published into telemetry each batch. */
let systemsState = {
  starterAllowed: false, mixture: 1, busVolts: 0, busAmps: 0,
  batteryCharge: 1, avionicsPowered: false,
};
/** Previous values of the discrete flags, for edge detection. */
const prevFlags = { onGround: null, engineRunning: null, stallWarn: null };

// A fresh buffer per batch. Transferring detaches the array, so reusing a pool
// would hand back detached memory; at 264 bytes and ~125 batches/s the
// allocation is irrelevant, and correctness beats cleverness here.

const post = (type, payload = {}) => self.postMessage({ type, ...payload });
const P = (k) => sdk.getPropertyValue(k);
const S = (k, v) => sdk.setPropertyValue(k, v);

// ── Initialisation ──────────────────────────────────────────────────────────

async function init(startPosition, aircraftId, loadId = 0) {
  // An unknown id must fail loudly rather than silently flying the default: a
  // test that believes it measured the candidate but measured production
  // would be worse than no test at all.
  if (aircraftId) {
    if (!AIRCRAFT[aircraftId]) throw new Error(`Unknown aircraft configuration "${aircraftId}"`);
    aircraft = AIRCRAFT[aircraftId];
  }

  sdk = await JSBSimSdk.create({
    // Must be explicit: the SDK's default "/wasm/jsbsim_wasm.mjs" breaks under
    // Node on Windows, and being explicit documents what has to be served.
    moduleUrl: new URL('/wasm/jsbsim_wasm.mjs', self.location.origin).href,
    wasmUrl: new URL('/wasm/jsbsim_wasm.wasm', self.location.origin).href,
  });

  sdk.mkdir(aircraft.dir);
  sdk.mkdir('engine');
  sdk.mkdir('systems'); // no systems file is needed, but the path must exist

  for (const file of aircraft.files) {
    const res = await fetch(BASE + file);
    if (!res.ok) throw new Error(`Failed to fetch ${file}: HTTP ${res.status}`);
    sdk.writeDataFile(file, new Uint8Array(await res.arrayBuffer()));
  }

  sdk.configurePaths({ aircraftPath: 'aircraft', enginePath: 'engine', systemsPath: 'systems' });
  if (!sdk.loadModelWithOptions(aircraft.model)) {
    throw new Error(`JSBSim could not load the ${aircraft.model} model`);
  }

  origin = startPosition;
  sdk.setDt(DT);
  resetToStart();

  post('ready', { simRate: SIM_RATE, telemetry: snapshot(), aircraft: aircraft.model, loadId });
}

/** Place the aircraft at the runway threshold, cold and dark, brakes set. */
function resetToStart() {
  S('ic/lat-gc-deg', origin.latDeg);
  S('ic/long-gc-deg', origin.lonDeg);
  S('ic/terrain-elevation-ft', origin.fieldElevationFt);
  S('ic/h-agl-ft', 4.43); // gear-extended height; JSBSim settles onto the springs
  S('ic/psi-true-deg', origin.runwayHeadingDeg);
  S('ic/phi-deg', 0);
  S('ic/theta-deg', 0);
  S('ic/u-fps', 0);
  S('ic/v-fps', 0);
  S('ic/w-fps', 0);
  if (!sdk.runIc()) throw new Error('JSBSim runIc() failed');

  // runIc() re-initialises the atmosphere, so the cached "already applied"
  // values are no longer true and every property must be written again.
  for (const k of Object.keys(appliedEnvironment)) delete appliedEnvironment[k];
  applyEnvironment();

  Object.assign(controls, CONTROL_DEFAULTS);
  systems.reset();
  systemsState = systems.step(electricalCommands(), 0, 0);
  applyControls();
  // Let the gear springs settle before anyone looks at the state.
  for (let i = 0; i < 240; i++) sdk.run();

  prevFlags.onGround = null;
  prevFlags.engineRunning = null;
  prevFlags.stallWarn = null;
}

// ── Controls in ─────────────────────────────────────────────────────────────

function applyControls() {
  const c = controls;
  /*
    Failures gate the commands on their way out, in the one place commands
    cross into JSBSim.

    Gating here rather than giving failures their own write path means a
    failure cannot be bypassed by another code path, cannot be forgotten when
    a new control is added, and is trivially reversible — clearing the flag
    makes the very next frame healthy again. A failure with its own write path
    can leave the aircraft subtly broken after the instructor has cleared it,
    which is the classic defect in simulator failure systems.
  */
  const failed = applyFailuresToCommands(c, systemsState, failures);
  // JSBSim's elevator command is negative for nose-up, and its rudder command
  // is negative for nose-right (Cndr < 0). Invert both once here so +1 = nose up / nose right.
  S('fcs/elevator-cmd-norm', -c.elevator);
  S('fcs/aileron-cmd-norm', c.aileron);
  S('fcs/rudder-cmd-norm', -c.rudder);
  S('fcs/pitch-trim-cmd-norm', -c.elevatorTrim);
  S('fcs/throttle-cmd-norm', c.throttle);
  // Mixture comes from the SYSTEMS model, not straight from the command: a
  // closed fuel valve starves the engine regardless of where the red knob is.
  // An engine failure or fuel starvation closes that same valve.
  S('fcs/mixture-cmd-norm', failed.mixture);
  S('fcs/flap-cmd-norm', c.flap);
  S('gear/gear-cmd-norm', c.gear);

  const brake = Math.max(c.brake, c.parkingBrake);
  S('fcs/left-brake-cmd-norm', brake);
  S('fcs/right-brake-cmd-norm', brake);
  S('fcs/center-brake-cmd-norm', brake);

  // A failed magneto removes its own bit from whatever the pilot selected,
  // so the standard mag check stays diagnostic: the drop is on ONE side.
  S('propulsion/magneto_cmd', failed.magnetos);
  // The starter only turns if the electrical system can turn it. Without the
  // master on, or with a flat battery, cranking does nothing — which is the
  // whole point of having a master switch.
  S('propulsion/starter_cmd', systemsState.starterAllowed ? failed.starter : 0);
}

/**
 * Apply the environment to JSBSim.
 *
 * ── THE RULES THIS FUNCTION OBEYS ──
 *  1. It writes ONLY `atmosphere/*` properties. It never touches position,
 *     velocity, attitude or any force. Weather is an input to the flight
 *     model, not a substitute for it.
 *  2. Every property is written AT MOST ONCE per update, and only when its
 *     value has actually changed — so no quantity is ever applied twice and
 *     no feedback loop can form.
 *  3. Only the STEADY wind is written. JSBSim adds its own turbulence to it
 *     (`total-wind-*` = steady + gust + turbulence). Writing the total back
 *     into the steady wind would compound it every update, which is exactly
 *     the feedback loop rule 2 exists to prevent.
 *  4. `atmosphere/gust-*-fps` is deliberately left alone. Gustiness reaches
 *     the aircraft through the milspec turbulence model instead, so the same
 *     unsteadiness is never applied through two channels at once.
 */
function applyEnvironment() {
  const e = environment;
  const write = (prop, value) => {
    if (value == null || !Number.isFinite(value)) return;
    if (appliedEnvironment[prop] === value) return;
    appliedEnvironment[prop] = value;
    S(prop, value);
  };

  write('atmosphere/wind-north-fps', e.windNorthFps);
  write('atmosphere/wind-east-fps', e.windEastFps);
  write('atmosphere/wind-down-fps', e.windDownFps);

  write('atmosphere/delta-T', e.deltaTRankine);
  write('atmosphere/P-sl-psf', e.pressureSlPsf);
  if (e.relativeHumidityPct != null) write('atmosphere/RH', e.relativeHumidityPct);

  write('atmosphere/turb-type', e.turbType);
  write('atmosphere/turbulence/milspec/severity', e.turbSeverityIndex);
  write('atmosphere/turbulence/milspec/windspeed_at_20ft_AGL-fps', e.windspeed20ftFps);
}

// ── Telemetry out ───────────────────────────────────────────────────────────

/** Telemetry stores SI; the instrument gating works in pilot units. */
const KT_PER_MS = 0.514444;
const FT_PER_M = 0.3048;

function snapshot() {
  const buf = new Float64Array(T.LENGTH);

  // Systems state. Not from JSBSim — it does not model any of this — but from
  // our own systems model, which is just as authoritative for these values
  // and, crucially, is what gates the FDM inputs above.
  buf[T.BUS_VOLTS] = systemsState.busVolts;
  buf[T.BUS_AMPS] = systemsState.busAmps;
  buf[T.BATTERY_PCT] = systemsState.batteryCharge;
  buf[T.MASTER_ON] = controls.master ? 1 : 0;
  buf[T.ALTERNATOR_ON] = controls.alternator ? 1 : 0;
  buf[T.AVIONICS_ON] = systemsState.avionicsPowered ? 1 : 0;
  buf[T.FUEL_SELECTOR] = controls.fuelSelector ?? 3;
  buf[T.MAGNETOS_POS] = controls.magnetos ?? 0;

  for (let i = 0; i < TELEMETRY_SOURCES.length; i++) {
    const [slot, prop, scale] = TELEMETRY_SOURCES[i];
    buf[slot] = P(prop) * scale;
  }
  // EGT and CHT come out of JSBSim in degF; convert to K here. Oil
  // TEMPERATURE is deliberately not read: c172p returns a constant 0 for it,
  // so there is nothing to display and we will not invent a value.
  const f2k = (f) => ((f - 32) * 5) / 9 + 273.15;
  buf[T.EGT] = f2k(P('propulsion/engine[0]/egt-degF'));
  buf[T.CHT] = f2k(P('propulsion/engine[0]/cht-degF'));

  const wow = P('gear/unit[0]/WOW') + P('gear/unit[1]/WOW') + P('gear/unit[2]/WOW');
  buf[T.ON_GROUND] = wow > 0 ? 1 : 0;
  // "Running" must mean COMBUSTION, not "the crankshaft is turning". The
  // starter motors this engine to ~530 RPM with the magnetos off, so an
  // RPM threshold reports a running engine while it is merely being cranked —
  // which made the UI cut the starter early and the engine die every time.
  // Shaft power is the clean discriminator: it is -1.5 hp while motoring
  // (the engine is a drag) and about +11.5 hp once it is actually firing.
  // JSBSim's own propulsion/engine[0]/running flag is not updated for this
  // model, so it cannot be used. Measured in scripts/fdm-test/magneto-test.mjs.
  // JSBSim's own Running flag. NOT power-hp and NOT rpm: while the starter
  // cranks, the engine is being turned by the motor and already shows ~2.3 hp
  // and a few hundred RPM without having fired. Measured on c172p: set-running
  // stays 0 through the crank and flips to 1 the instant it catches (t=3 s,
  // 1207 RPM). Using power-hp made the start sequence think it had succeeded
  // immediately, release the starter, and the engine died every time.
  buf[T.ENGINE_RUNNING] = P('propulsion/engine[0]/set-running') > 0.5 ? 1 : 0;
  // c172p has no stall-warner property; derive it. ~15° is the C172 stall alpha,
  // warn a couple of degrees early as the real vane-operated horn does.
  /*
    INSTRUMENT failures, applied last.

    These break the SENSING side, not the flying side: the aeroplane performs
    exactly as it did a moment ago and the pilot is simply told something
    untrue. Applying them to the telemetry rather than to the physics is what
    keeps that distinction honest.

    The autopilot and the instructor read these same values, which is correct
    — they are fed by the same pitot-static system a pilot reads, so a static
    blockage should fool a coupled altitude hold exactly as it fools the
    pilot.
  */
  const liveIas = buf[T.IAS] / KT_PER_MS;
  const liveAlt = buf[T.ALT_MSL] / FT_PER_M;
  if (!failures.is('pitotBlocked')) frozenInstruments.iasKt = liveIas;
  if (!failures.is('staticBlocked')) frozenInstruments.altFt = liveAlt;

  if (failures.is('pitotBlocked') || failures.is('staticBlocked')) {
    const shown = applyFailuresToInstruments(
      {
        iasKt: liveIas,
        altFt: liveAlt,
        // Telemetry stores m/s; the gating works in fpm, as the VSI is read.
        // Converting both ways is not ceremony: a static blockage drives this
        // to zero, where the units happen not to matter, and a later failure
        // that froze a NON-zero rate would have been silently wrong.
        vsFpm: (buf[T.VERTICAL_SPEED] / FT_PER_M) * 60,
      },
      frozenInstruments,
      failures,
    );
    buf[T.IAS] = shown.iasKt * KT_PER_MS;
    buf[T.ALT_MSL] = shown.altFt * FT_PER_M;
    buf[T.VERTICAL_SPEED] = (shown.vsFpm / 60) * FT_PER_M;
  }

  buf[T.STALL_WARN] = buf[T.ALPHA] > 0.227 && buf[T.ON_GROUND] === 0 ? 1 : 0;

  return buf;
}

/** Emit only on change, so React re-renders stay rare. */
function emitEdges(buf) {
  const flags = {
    onGround: buf[T.ON_GROUND] === 1,
    engineRunning: buf[T.ENGINE_RUNNING] === 1,
    stallWarn: buf[T.STALL_WARN] === 1,
  };
  for (const key of Object.keys(flags)) {
    if (prevFlags[key] !== flags[key]) {
      if (prevFlags[key] !== null) post('event', { event: key, value: flags[key] });
      prevFlags[key] = flags[key];
    }
  }
}

// ── The fixed-step loop ─────────────────────────────────────────────────────

function tick() {
  if (paused || !sdk) return;

  const now = performance.now();
  accumulator = Math.min(accumulator + (now - lastWall), MAX_CATCHUP_MS);
  lastWall = now;

  const t0 = performance.now();
  let steps = 0;
  while (accumulator >= STEP_MS) {
    // Systems first: they decide what JSBSim is allowed to see this step.
    systemsState = systems.step(electricalCommands(), P('propulsion/engine[0]/engine-rpm'), DT);
    applyControls();
    sdk.run();
    accumulator -= STEP_MS;
    stepCount++;
    steps++;
  }
  if (steps === 0) return;

  worstStepMs = Math.max(worstStepMs, (performance.now() - t0) / steps);

  const buf = snapshot();
  emitEdges(buf);
  self.postMessage(
    {
      type: 'telemetry',
      buffer: buf,
      alpha: accumulator / STEP_MS,
      stepCount,
      worstStepMs,
    },
    [buf.buffer],
  );
}

// ── Message handling ────────────────────────────────────────────────────────

self.onmessage = async ({ data }) => {
  try {
    switch (data.type) {
      case 'init':
        initPromise = init(data.payload, data.aircraft, data.loadId ?? 0);
        await initPromise;
        break;

      case 'relocate':
        if (initPromise) await initPromise;
        if (!sdk) throw new Error('Cannot relocate before JSBSim SDK initialised');
        paused = true;
        clearInterval(timer);
        timer = null;
        accumulator = 0;
        lastWall = 0;
        Object.assign(environment, ENVIRONMENT_DEFAULTS);
        origin = data.payload;
        resetToStart();
        post('relocated', {
          loadId: data.loadId ?? null,
          origin,
          telemetry: snapshot(),
        });
        break;

      case 'start':
        if (paused) {
          paused = false;
          lastWall = performance.now();
          accumulator = 0;
          // 8 ms: faster than the 120 Hz batch so the accumulator stays small.
          timer = setInterval(tick, 8);
        }
        break;

      case 'pause':
        paused = true;
        clearInterval(timer);
        timer = null;
        break;

      case 'controls':
        Object.assign(controls, data.payload);
        break;

      /*
        Failure injection. `payload` is a map of failure key -> boolean; any
        key the model does not recognise is rejected and reported back rather
        than stored, so a typo in a scenario cannot arm a failure that is
        shown in the UI and gated by nothing.
      */
      case 'failures': {
        const rejected = data.payload?.clearAll
          ? (failures.clearAll(), [])
          : failures.apply(data.payload ?? {});
        post('failures', { active: failures.snapshot(), rejected });
        break;
      }

      // Environmental conditions from the weather engine. Atmospheric inputs
      // only — see applyEnvironment() for the constraints this obeys.
      case 'environment':
        Object.assign(environment, data.payload);
        applyEnvironment();
        break;

      case 'reset':
        resetToStart();
        post('event', { event: 'reset', value: true });
        break;

      // Debug aid: read arbitrary JSBSim properties by name. Invaluable when
      // the aircraft misbehaves, because it shows what JSBSim actually thinks
      // rather than what we believe we commanded.
      case 'probe':
        post('probe', {
          values: Object.fromEntries(data.payload.map((k) => [k, P(k)])),
          controls: { ...controls },
        });
        break;
    }
  } catch (err) {
    paused = true;
    clearInterval(timer);
    post('error', { message: err?.message ?? String(err), stack: err?.stack });
  }
};
