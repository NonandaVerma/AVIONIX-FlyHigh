/**
 * Failure injection — what has broken, and nothing about how it breaks.
 *
 * ── THE RULE THIS FILE EXISTS TO ENFORCE ──
 * A failure is EXPLICIT STATE. It is never simulated by writing an unusual
 * value into a JSBSim property and hoping the result looks like a failure.
 *
 * That is not stylistic. A value that reaches the flight model and is not a
 * number the integrator can handle is UNRECOVERABLE — it corrupts the state
 * permanently, the aeroplane disappears and every instrument reads NaN, and no
 * reset short of reloading brings it back. That has happened once on this
 * project already (see `R-09`), from a unit mismatch in autopilot guidance.
 *
 * A failures system is, by definition, in the business of making things go
 * wrong. It is the single most likely place to produce a value nobody expected,
 * so it gets the strict boundary from the first commit rather than after the
 * first incident:
 *
 *   - this module holds BOOLEANS and nothing else;
 *   - the worker reads them and GATES values it was going to send anyway,
 *     exactly as `electricalFuel.js` already gates the starter and mixture;
 *   - no failure ever introduces a new number into the physics.
 *
 * ── WHY GATING, RATHER THAN A SEPARATE FAILURE PATH ──
 * `applyControls()` is the one place commands cross into JSBSim. Gating there
 * means a failure cannot be bypassed by some other code path, cannot be
 * forgotten when a new control is added, and is trivially reversible: clear
 * the flag and the next frame is healthy again. A failure that needed its own
 * write path could leave the aircraft stuck in a broken state after being
 * cleared, which is the classic defect in simulator failure systems.
 */

/**
 * Every failure this simulator can inject.
 *
 * `system` groups them for the UI. `label` is what the instructor sees.
 * `effect` is a one-line statement of what the pilot will observe — written
 * for the person flying, not the person coding, because an instructor
 * selecting a failure needs to know what the student is about to experience.
 */
export const FAILURES = {
  engineFailure: {
    system: 'powerplant',
    label: 'Engine failure',
    effect: 'The engine stops producing power immediately. Fuel is cut at the valve.',
  },
  fuelStarvation: {
    system: 'powerplant',
    label: 'Fuel starvation',
    effect: 'Fuel stops reaching the engine; it dies within seconds as the lines drain.',
  },
  magnetoLeft: {
    system: 'powerplant',
    label: 'Left magneto failure',
    effect: 'Running on the right magneto only — a modest RPM drop and rougher running.',
  },
  magnetoRight: {
    system: 'powerplant',
    label: 'Right magneto failure',
    effect: 'Running on the left magneto only — a modest RPM drop and rougher running.',
  },
  alternator: {
    system: 'electrical',
    label: 'Alternator failure',
    effect: 'No charging. The battery now carries the whole load and will run down.',
  },
  starter: {
    system: 'electrical',
    label: 'Starter failure',
    effect: 'The starter will not crank. Relevant only to a restart attempt.',
  },
  pitotBlocked: {
    system: 'instruments',
    label: 'Pitot blockage',
    effect: 'The airspeed indicator freezes at its last reading and stops responding.',
  },
  staticBlocked: {
    system: 'instruments',
    label: 'Static blockage',
    effect: 'Altimeter and vertical speed freeze. The ASI under-reads in a climb.',
  },
  /*
    NOT LISTED YET: vacuum pump failure.

    Partial-panel training is a classic exercise and it belongs here, but the
    attitude and heading indicators read `T.PITCH`, `T.BANK` and `T.HEADING`,
    which the autopilot and the instructor read too. Freezing those would
    disable the autopilot as a side effect, and the real KAP 140 is electric —
    it keeps working through a vacuum failure. Modelling it properly needs
    per-instrument state rather than a telemetry gate.

    Offering a switch that does nothing would be worse than not offering it:
    an instructor would select it, the student would see no change, and
    neither would know whether the failure or the simulator was at fault.
  */
};

/** Failure keys, for iteration and validation. */
export const FAILURE_KEYS = Object.freeze(Object.keys(FAILURES));

/** `{ powerplant: [...], electrical: [...], instruments: [...] }` for the UI. */
export const FAILURES_BY_SYSTEM = FAILURE_KEYS.reduce((acc, key) => {
  const { system } = FAILURES[key];
  (acc[system] ??= []).push(key);
  return acc;
}, {});

/** A fresh, all-healthy failure state. */
export const healthyState = () =>
  Object.fromEntries(FAILURE_KEYS.map((k) => [k, false]));

/**
 * Hold the set of active failures.
 *
 * Deliberately a plain object rather than a class or a store: the worker reads
 * it every frame at 120 Hz, and it must never trigger a render or allocate.
 */
export function createFailureSystem() {
  const active = healthyState();

  /**
   * Set one failure.
   *
   * An unknown key is REJECTED rather than stored. Silently accepting one
   * would let a typo in a scenario file produce a failure that is armed in
   * the state, shown in the UI, and gated by nothing — a failure the pilot
   * can see but cannot experience, which is the worst of both.
   *
   * @returns {boolean} whether the key was recognised
   */
  function set(key, isActive) {
    if (!Object.hasOwn(active, key)) return false;
    active[key] = !!isActive;
    return true;
  }

  /** Apply a whole map at once, ignoring unknown keys. Returns the rejects. */
  function apply(map = {}) {
    const rejected = [];
    for (const [key, value] of Object.entries(map)) {
      if (!set(key, value)) rejected.push(key);
    }
    return rejected;
  }

  /** Everything healthy again. The instructor's panic button. */
  function clearAll() {
    for (const key of FAILURE_KEYS) active[key] = false;
  }

  return {
    /** Live state — read directly in the worker loop; do not mutate. */
    active,
    set,
    apply,
    clearAll,
    is: (key) => active[key] === true,
    any: () => FAILURE_KEYS.some((k) => active[k]),
    list: () => FAILURE_KEYS.filter((k) => active[k]),
    snapshot: () => ({ ...active }),
  };
}

/**
 * How failures change what the INSTRUMENTS read.
 *
 * Separate from the command gating because these failures break the sensing
 * side, not the flying side: the aeroplane performs exactly as before and the
 * pilot is simply told something untrue. That is the whole lesson of a pitot
 * or static blockage.
 *
 * `frozen` holds the readings captured at the moment each blockage began, so
 * the needle stops where it was rather than falling to zero.
 *
 * @param {{iasKt:number, altFt:number, vsFpm:number}} reading live values
 * @param {{iasKt:number, altFt:number}} frozen  values trapped at blockage
 * @param {{is:(k:string)=>boolean}} failures
 */
export function applyFailuresToInstruments(reading, frozen, failures) {
  const out = { ...reading };

  /*
    A blocked pitot traps the ram pressure that was in the system when it
    blocked, so the airspeed indicator FREEZES at its last reading rather than
    dropping to zero. (It then behaves like an altimeter in a climb, which is
    the classic trap — not modelled here; the freeze is the honest part.)
  */
  if (failures.is('pitotBlocked')) out.iasKt = frozen.iasKt;

  /*
    A blocked static port traps the reference pressure, so the altimeter and
    VSI freeze: the altimeter holds the altitude at which it blocked and the
    VSI sits at zero, because it measures a CHANGE in static pressure that can
    no longer change.
  */
  if (failures.is('staticBlocked')) {
    out.altFt = frozen.altFt;
    out.vsFpm = 0;
  }

  return out;
}

/**
 * How a set of failures changes the commands on their way into JSBSim.
 *
 * A PURE function of (commands, systems, failures) -> commands. No JSBSim, no
 * worker, no clock — so every failure's effect on the flight model is
 * unit-testable without starting a simulation.
 *
 * It only ever RESTRICTS: every output is a value the control already could
 * have taken, driven to the end of its own range. Nothing here can introduce
 * a magnitude, a unit, or a NaN that the healthy path could not produce.
 *
 * @param {{magnetos:number, starter:number, alternator:number}} cmd
 * @param {{mixture:number}} systems  output of the electrical/fuel model
 * @param {{is:(k:string)=>boolean}} failures
 */
export function applyFailuresToCommands(cmd, systems, failures) {
  const out = { ...cmd, mixture: systems.mixture };

  /*
    Engine failure and fuel starvation are both modelled as a CLOSED FUEL
    VALVE, which is what `electricalFuel.js` already does for the OFF
    position of the selector. The engine then dies the way it does when it
    runs out of fuel — windmilling, with the propeller still turning — rather
    than stopping instantly, which is both more realistic and avoids inventing
    a second mechanism for "engine not producing power".
  */
  if (failures.is('engineFailure') || failures.is('fuelStarvation')) {
    out.mixture = 0;
  }

  /*
    Magnetos: JSBSim takes 0 OFF, 1 RIGHT, 2 LEFT, 3 BOTH. A failed magneto
    REMOVES its bit from whatever the pilot has selected, so a failed left mag
    with BOTH selected leaves RIGHT — and the pilot's own switch still works
    normally for the magneto that is still alive. That is what makes the
    standard mag check diagnostic: the drop appears on one side only.
  */
  let mags = Math.round(out.magnetos ?? 0);
  if (failures.is('magnetoLeft')) mags &= ~2;
  if (failures.is('magnetoRight')) mags &= ~1;
  out.magnetos = mags;

  if (failures.is('alternator')) out.alternator = 0;
  if (failures.is('starter')) out.starter = 0;

  return out;
}
