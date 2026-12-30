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

  /**
   * ── ATMOSPHERE, AS JSBSIM ITSELF REPORTS IT ──
   *
   * These are deliberately read back OUT of JSBSim rather than copied from the
   * weather engine's own numbers. That distinction is the whole point: a value
   * the weather engine computed proves only that the weather engine ran, while
   * a value JSBSim reports proves the environmental input was actually
   * accepted and is actually acting on the aeroplane. Every weather
   * integration test asserts on these slots, not on the engine's output.
   *
   * WIND_* are the TOTAL wind (steady + gust + turbulence) in the local NED
   * frame, i.e. the velocity of the air mass. See src/weather/windField.js for
   * the convention and why it is not the same as "wind direction".
   */
  WIND_NORTH: 46,       // m/s, air mass moving north
  WIND_EAST: 47,        // m/s, air mass moving east
  WIND_DOWN: 48,        // m/s, air mass moving down (POSITIVE DOWN)
  OAT: 49,              // K, ambient static temperature at the aircraft
  AMBIENT_PRESSURE: 50, // Pa, ambient static pressure at the aircraft
  AIR_DENSITY: 51,      // kg/m^3
  DENSITY_ALTITUDE: 52, // m
  PRESSURE_ALTITUDE: 53, // m
  SEA_LEVEL_PRESSURE: 54, // Pa, the value currently set as JSBSim's P-sl

  LENGTH: 55,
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

  // Atmosphere. JSBSim publishes these in Rankine, lbf/ft^2, slug/ft^3 and
  // feet; the scale factors below are the single conversion point to SI.
  [T.WIND_NORTH, 'atmosphere/total-wind-north-fps', 0.3048],
  [T.WIND_EAST, 'atmosphere/total-wind-east-fps', 0.3048],
  [T.WIND_DOWN, 'atmosphere/total-wind-down-fps', 0.3048],
  [T.OAT, 'atmosphere/T-R', 5 / 9],
  [T.AMBIENT_PRESSURE, 'atmosphere/P-psf', 47.880259],
  [T.AIR_DENSITY, 'atmosphere/rho-slugs_ft3', 515.378818],
  [T.DENSITY_ALTITUDE, 'atmosphere/density-altitude', 0.3048],
  [T.PRESSURE_ALTITUDE, 'atmosphere/pressure-altitude', 0.3048],
  [T.SEA_LEVEL_PRESSURE, 'atmosphere/P-sl-psf', 47.880259],
];

/** Fields that are interpolated between simulation steps for rendering. */
export const INTERPOLATED = [
  T.LAT, T.LON, T.ALT_MSL, T.ALT_AGL,
  T.PITCH, T.BANK, T.HEADING,
  T.IAS, T.TAS, T.VERTICAL_SPEED, T.GROUND_SPEED,
  T.ALPHA, T.BETA, T.LOAD_FACTOR, T.RPM,
  T.WIND_NORTH, T.WIND_EAST, T.WIND_DOWN, T.OAT, T.AMBIENT_PRESSURE,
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

  /*
    Panel and instrument flood lighting, 0..1.

    Carried here rather than in UI state because it is a COCKPIT CONTROL: it
    belongs on the single write path with every other switch, it must be
    gated by the electrical bus like every other load, and a checklist step
    has to be able to verify it. JSBSim is never told about it — it models no
    lighting — which is exactly the same arrangement as `master` and
    `avionics` above.
  */
  panelLights: 0,

  /*
    ── EXTERIOR LIGHTING ──
    Every one is an electrical load gated by the bus, which is why they live
    on the control path rather than in UI state. JSBSim is told about none of
    them — it models no lighting — the same arrangement as `master` and
    `panelLights` above.
  */
  beacon: 0,        // red rotating beacon. On whenever the engine runs.
  navLights: 0,     // port red, starboard green, tail white. Position lights.
  strobe: 0,        // white wingtip strobes. On entering a runway.
  taxiLight: 0,     // wide, low beam for taxiing.
  landingLight: 0,  // narrow, bright beam for take-off and landing.
};

/**
 * ── THE ENVIRONMENT CONTRACT ──
 *
 * Written by the weather engine on the main thread, read by the FDM worker,
 * applied to JSBSim properties and to nothing else. This is the ONLY channel
 * through which weather can reach the aircraft.
 *
 * Units and frames are JSBSim's own, converted once at the weather engine's
 * boundary (src/weather/weatherEngine.js#_buildEnvironment) so the worker
 * performs no meteorology and makes no assumptions:
 *
 *   wind*Fps          ft/s, local NED. The VELOCITY OF THE AIR MASS, i.e. the
 *                     direction the air moves TOWARDS — not the direction a
 *                     wind is reported as coming from. windDownFps is POSITIVE
 *                     DOWNWARD.
 *   deltaTRankine     degrees Rankine added to the whole ISA temperature
 *                     profile, chosen so the temperature is exact AT THE
 *                     AIRCRAFT.
 *   pressureSlPsf     lbf/ft^2 sea-level pressure (QNH). JSBSim rebuilds its
 *                     pressure column from this.
 *   relativeHumidity  percent 0-100, or null to leave JSBSim's value alone.
 *   turbType          JSBSim FGWinds::tType. 0 = none, 3 = milspec Dryden.
 *   turbSeverityIndex 0-7 milspec probability-of-exceedence index.
 *   windspeed20ftFps  ft/s, the milspec model's reference surface wind.
 *
 * The defaults are a calm standard day, which is exactly what the simulator
 * did before the weather engine existed — so a worker that never receives an
 * environment message behaves identically to the pre-weather build.
 */
export const ENVIRONMENT_DEFAULTS = {
  windNorthFps: 0,
  windEastFps: 0,
  windDownFps: 0,
  deltaTRankine: 0,
  pressureSlPsf: 2116.228, // 101325 Pa
  relativeHumidityPct: null,
  turbType: 0,
  turbSeverityIndex: 0,
  windspeed20ftFps: 0,
};

/** Fuel selector positions, matching CONTROL_DEFAULTS.fuelSelector. */
export const FUEL_SELECTOR = { OFF: 0, LEFT: 1, RIGHT: 2, BOTH: 3 };
export const FUEL_SELECTOR_LABELS = ['OFF', 'LEFT', 'RIGHT', 'BOTH'];
