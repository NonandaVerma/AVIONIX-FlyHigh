/**
 * The telemetry contract between the FDM worker and everything else.
 *
 * Shared by the worker (writer) and the main thread (readers), so there is
 * exactly one definition of the layout. Index-addressed Float64Array: no string
 * keys cross the thread boundary, no objects are allocated per step.
 *
 * ALL VALUES ARE SI. See src/utils/units.js.
 */

export const T = {
  SIM_TIME: 0, // s

  // Geodetic position (the authoritative position; ENU is derived from it)
  LAT: 1, // rad
  LON: 2, // rad
  ALT_MSL: 3, // m
  ALT_AGL: 4, // m

  // Attitude
  PITCH: 5, // rad
  BANK: 6, // rad
  HEADING: 7, // rad, true

  // Velocity
  IAS: 8, // m/s
  TAS: 9, // m/s
  VERTICAL_SPEED: 10, // m/s
  GROUND_SPEED: 11, // m/s

  // Body angular rates
  ROLL_RATE: 12, // rad/s
  PITCH_RATE: 13, // rad/s
  YAW_RATE: 14, // rad/s

  // Air data
  ALPHA: 15, // rad
  BETA: 16, // rad
  LOAD_FACTOR: 17, // g

  // Powerplant
  RPM: 18,
  THRUST: 19, // N
  FUEL_FLOW: 20, // kg/s
  FUEL_TOTAL: 21, // kg
  OIL_TEMP: 22, // K — NOT MODELLED by c172p, always 0; use OIL_PRESSURE
  MANIFOLD_PRESSURE: 23, // Pa

  // Actual (not commanded) surface and configuration positions
  ELEVATOR_POS: 24, // -1..1
  AILERON_POS: 25,
  RUDDER_POS: 26,
  FLAP_POS: 27, // 0..1
  GEAR_POS: 28, // 0..1
  THROTTLE_POS: 29, // 0..1

  // Discrete flags as 0/1 (also emitted as edge events)
  ON_GROUND: 30,
  ENGINE_RUNNING: 31,
  STALL_WARN: 32,

  // Engine instrumentation that c172p actually models. Verified by probing the
  // running engine: oil-temperature-degf returns a constant 0 (not modelled),
  // but oil pressure, EGT, CHT and per-tank fuel are all live.
  OIL_PRESSURE: 33, // Pa
  EGT: 34,          // K
  CHT: 35,          // K
  FUEL_L: 36,       // kg
  FUEL_R: 37,       // kg

  /**
   * Aircraft systems NOT modelled by JSBSim's c172 configuration, computed by
   * our own documented systems model instead (simulation/systems/).
   *
   * These exist because the alternative was decorative switches. A master
   * switch that does not gate the starter is a prop; one that reports a bus
   * voltage the instruments read is a system. See
   * docs/implementation/aircraft-systems-implementation.md.
   */
  BUS_VOLTS: 38,      // V
  BUS_AMPS: 39,       // A, positive = discharging the battery
  BATTERY_PCT: 40,    // 0..1 state of charge
  MASTER_ON: 41,      // 0/1
  ALTERNATOR_ON: 42,  // 0/1
  AVIONICS_ON: 43,    // 0/1
  FUEL_SELECTOR: 44,  // 0 OFF, 1 LEFT, 2 RIGHT, 3 BOTH
  MAGNETOS_POS: 45,   // 0 OFF, 1 R, 2 L, 3 BOTH

  LENGTH: 46,
};

/**
 * JSBSim property → telemetry slot, with the conversion to SI applied in the
 * worker. `null` scale means the property is already SI or dimensionless.
 */
export const TELEMETRY_SOURCES = [
  [T.SIM_TIME, 'simulation/sim-time-sec', 1],
  [T.LAT, 'position/lat-gc-rad', 1],
  [T.LON, 'position/long-gc-rad', 1],
  [T.ALT_MSL, 'position/h-sl-meters', 1],
  [T.ALT_AGL, 'position/h-agl-ft', 0.3048],
  [T.PITCH, 'attitude/theta-rad', 1],
  [T.BANK, 'attitude/phi-rad', 1],
  [T.HEADING, 'attitude/psi-rad', 1],
  [T.IAS, 'velocities/vc-kts', 0.514444],
  [T.TAS, 'velocities/vtrue-kts', 0.514444],
  [T.VERTICAL_SPEED, 'velocities/h-dot-fps', 0.3048],
  [T.GROUND_SPEED, 'velocities/vg-fps', 0.3048],
  [T.ROLL_RATE, 'velocities/p-rad_sec', 1],
  [T.PITCH_RATE, 'velocities/q-rad_sec', 1],
  [T.YAW_RATE, 'velocities/r-rad_sec', 1],
  [T.ALPHA, 'aero/alpha-rad', 1],
  [T.BETA, 'aero/beta-rad', 1],
  [T.LOAD_FACTOR, 'accelerations/Nz', 1],
  [T.RPM, 'propulsion/engine[0]/engine-rpm', 1],
  [T.THRUST, 'propulsion/engine[0]/thrust-lbs', 4.4482216],
  [T.FUEL_FLOW, 'propulsion/engine[0]/fuel-flow-rate-pps', 0.45359237],
  [T.FUEL_TOTAL, 'propulsion/total-fuel-lbs', 0.45359237],
  [T.MANIFOLD_PRESSURE, 'propulsion/engine[0]/map-pa', 1],
  [T.ELEVATOR_POS, 'fcs/elevator-pos-norm', 1],
  [T.AILERON_POS, 'fcs/left-aileron-pos-norm', 1],
  [T.RUDDER_POS, 'fcs/rudder-pos-norm', 1],
  [T.FLAP_POS, 'fcs/flap-pos-norm', 1],
  [T.GEAR_POS, 'gear/gear-pos-norm', 1],
  [T.THROTTLE_POS, 'fcs/throttle-pos-norm[0]', 1],
  [T.OIL_PRESSURE, 'propulsion/engine[0]/oil-pressure-psi', 6894.757],
  [T.FUEL_L, 'propulsion/tank[0]/contents-lbs', 0.45359237],
  [T.FUEL_R, 'propulsion/tank[1]/contents-lbs', 0.45359237],
];

/** Fields that are interpolated between simulation steps for rendering. */
export const INTERPOLATED = [
  T.LAT, T.LON, T.ALT_MSL, T.ALT_AGL,
  T.PITCH, T.BANK, T.HEADING,
  T.IAS, T.TAS, T.VERTICAL_SPEED, T.GROUND_SPEED,
  T.ALPHA, T.BETA, T.LOAD_FACTOR, T.RPM,
  T.ELEVATOR_POS, T.AILERON_POS, T.RUDDER_POS, T.FLAP_POS, T.THROTTLE_POS,
];

/** Control slots written by the UI, read by the worker. Commanded values only. */
export const CONTROL_DEFAULTS = {
  elevator: 0, // -1..1  (our sign: +1 = nose UP; the worker negates for JSBSim)
  aileron: 0, // -1..1  (+1 = roll right)
  rudder: 0, // -1..1  (+1 = nose right)
  elevatorTrim: 0,
  throttle: 0, // 0..1
  mixture: 1, // 0..1
  flap: 0, // 0..1 commanded; actual travel comes back as T.FLAP_POS
  gear: 1, // 0..1 commanded (C172P gear is fixed; present for later aircraft)
  brake: 0, // 0..1 toe brakes
  parkingBrake: 1, // 0/1 — starts SET, as a parked aircraft would be
  magnetos: 0, // 0 off, 1 L, 2 R, 3 both
  starter: 0, // 0/1

  // ── Aircraft systems (our model, not JSBSim's) ──
  master: 0, // 0/1 battery master
  alternator: 1, // 0/1 — left ON, as it is in a real cockpit between flights
  avionics: 0, // 0/1
  fuelSelector: 3, // 0 OFF, 1 LEFT, 2 RIGHT, 3 BOTH
};

/** Fuel selector positions, matching CONTROL_DEFAULTS.fuelSelector. */
export const FUEL_SELECTOR = { OFF: 0, LEFT: 1, RIGHT: 2, BOTH: 3 };
export const FUEL_SELECTOR_LABELS = ['OFF', 'LEFT', 'RIGHT', 'BOTH'];
