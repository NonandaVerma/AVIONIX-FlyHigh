/**
 * Cessna 172S checklist library.
 *
 * ── Sources ──
 * Items and required settings are taken from the Cessna 172S POH Section 4
 * (Normal Procedures) as reproduced in publicly available C172S checklists:
 *
 *   Cessna 172S POH  — https://www.befa.org/wp-content/uploads/2019/12/POH-Cessna-172S.pdf
 *   C172S checklist breakdown, with POH section references —
 *                      https://www.aviator.nyc/blog/cessna-172-start-checklist-explained/
 *
 * ── Applicability, stated plainly ──
 * The 172S has been built across many years with different avionics fits. The
 * reference above describes a G1000 NXi aeroplane with a standby battery, an
 * auxiliary fuel pump and separate avionics buses. **We cannot confirm which
 * serial numbers or configuration our simulated aircraft corresponds to**, and
 * several of those systems are not simulated at all.
 *
 * Where an item depends on a system we do not model, it is marked
 * `NOT_SIMULATED` and excluded from the pass criteria rather than faked.
 * Where the real procedure differs from what our simulation supports, the
 * `note` field says so.
 *
 * NOT A CERTIFIED TRAINING DEVICE. This is a familiarisation aid. It does not
 * replace the POH/AFM for the actual aircraft, and it does not replace an
 * instructor.
 *
 * ── Item contract ──
 *   id          stable identifier
 *   label       what the pilot does
 *   required    the required setting, in words
 *   verify(c)   AUTOMATIC check against real state. Returns true/false, or
 *               null when the state cannot be observed.
 *   manual      true when the aircraft cannot observe it at all. These need a
 *               pilot acknowledgement — and an acknowledgement NEVER satisfies
 *               an item that has a `verify`.
 *   hint        which cockpit control to use
 *   why         why the step matters, for the training view
 *   note        deviation from the real aircraft, where one exists
 */
import { T, FUEL_SELECTOR, FUEL_SELECTOR_LABELS } from '../simulation/telemetry.js';

const PA_TO_PSI = 1 / 6894.757;

/** Convenience: telemetry + commanded controls in one object for `verify`. */
export const makeContext = (telemetry, controls) => ({ t: telemetry, c: controls });

export const CHECKLISTS = [
  {
    id: 'PREFLIGHT',
    title: 'Preflight Inspection',
    source: 'POH Section 4, Preflight Inspection',
    items: [
      {
        id: 'DOCS', label: 'Aircraft documents', required: 'ON BOARD', manual: true,
        why: 'Airworthiness, registration, operating handbook and weight & balance must be aboard.',
        note: 'Not simulated — the application cannot inspect paperwork.',
      },
      {
        id: 'WALKAROUND', label: 'Exterior walkaround', required: 'COMPLETE', manual: true,
        why: 'Control surfaces, fuel quantity and quality, oil, tyres, pitot and static ports.',
        note: 'Not simulated — there is no exterior inspection model.',
      },
      {
        id: 'FUEL_ABOARD', label: 'Fuel quantity', required: 'CHECKED',
        verify: ({ t }) => t[T.FUEL_L] > 0 && t[T.FUEL_R] > 0,
        hint: 'MFD engine strip — FUEL L and FUEL R',
        why: 'Both tanks must contain usable fuel before flight.',
      },
      {
        id: 'CONTROLS_FREE', label: 'Flight controls', required: 'FREE AND CORRECT', manual: true,
        why: 'Full and free travel in the correct sense, confirmed visually against the surfaces.',
        note: 'Acknowledged manually. The Before Taxi list checks control movement automatically.',
      },
    ],
  },

  {
    id: 'BEFORE_START',
    title: 'Before Starting Engine',
    source: 'POH Section 4, p. 4-12',
    items: [
      {
        id: 'BRAKES', label: 'Parking brake', required: 'SET',
        verify: ({ c }) => c.parkingBrake > 0.5,
        hint: 'Red handle on the panel, or P',
        why: 'The aeroplane must not move when the engine starts.',
      },
      {
        id: 'PROP_CLEAR', label: 'Propeller area', required: 'CLEAR', manual: true,
        why: 'People and equipment clear of the propeller arc before cranking.',
        note: 'Not simulated — the application cannot see outside the aircraft.',
      },
      {
        id: 'FUEL_SELECTOR', label: 'Fuel selector', required: 'BOTH',
        verify: ({ c }) => Math.round(c.fuelSelector) === FUEL_SELECTOR.BOTH,
        hint: 'Fuel selector on the lower left panel, or N',
        why: 'BOTH feeds the engine from both tanks and keeps them balanced.',
      },
      {
        id: 'THROTTLE_CRACK', label: 'Throttle', required: 'OPEN 1/4 INCH',
        verify: ({ c }) => c.throttle > 0.05 && c.throttle < 0.4,
        hint: 'Throttle plunger, or the arrow keys',
        why: 'A cracked throttle gives enough airflow to start without surging.',
      },
      {
        id: 'MIXTURE_RICH', label: 'Mixture', required: 'RICH',
        verify: ({ c }) => c.mixture > 0.9,
        hint: 'Red mixture plunger, or Shift + arrows',
        why: 'Full rich for starting at sea level.',
        note: 'The real IO-360-L2A procedure primes with the fuel pump and starts from '
          + 'IDLE CUTOFF. We model no auxiliary fuel pump, so the simulation starts rich. '
          + 'APPROXIMATION.',
      },
      {
        id: 'MASTER', label: 'Master switch', required: 'ON',
        verify: ({ t }) => t[T.MASTER_ON] > 0.5,
        hint: 'Battery master rocker, or M',
        why: 'Without the master the starter has no power and will not turn.',
      },
      {
        id: 'BUS_VOLTS', label: 'Bus voltage', required: '24 V MINIMUM',
        verify: ({ t }) => t[T.BUS_VOLTS] >= 24,
        hint: 'MFD engine strip — VOLTS',
        why: 'A low battery will not turn the starter.',
      },
      {
        id: 'STBY_BATT', label: 'Standby battery', required: 'TEST, ARM',
        notSimulated: true,
        why: 'The NXi standby battery is tested before each flight.',
        note: 'NOT SIMULATED — no standby battery is modelled.',
      },
      {
        id: 'BEACON', label: 'Beacon light', required: 'ON',
        notSimulated: true,
        why: 'The beacon warns bystanders the engine is about to turn.',
        note: 'NOT SIMULATED — no lighting system (Phase F).',
      },
    ],
  },

  {
    id: 'START',
    title: 'Starting Engine',
    source: 'POH Section 4, pp. 4-12 to 4-13',
    items: [
      {
        id: 'MAGS_BOTH', label: 'Magnetos', required: 'BOTH, then START',
        verify: ({ c }) => Math.round(c.magnetos) === 3,
        hint: 'Press O to BOTH, or HUD START / 3D ignition key',
        why: 'Both magnetos are selected for starting and normal operation.',
      },
      {
        id: 'ENGINE_RUNNING', label: 'Engine', required: 'RUNNING',
        verify: ({ t }) => t[T.ENGINE_RUNNING] > 0.5 && t[T.RPM] > 500,
        hint: 'Hold I to crank, release when it fires',
        why: 'The engine must actually be running — not merely cranking.',
      },
      {
        id: 'STARTER_RELEASED', label: 'Starter', required: 'RELEASED',
        verify: ({ c }) => c.starter < 0.5,
        hint: 'Release I',
        why: 'Holding the starter after a start damages it.',
      },
      {
        id: 'OIL_PRESSURE', label: 'Oil pressure', required: 'RISING, IN GREEN',
        verify: ({ t }) => t[T.RPM] > 500 && t[T.OIL_PRESSURE] * PA_TO_PSI > 25,
        hint: 'MFD engine strip — OIL PSI',
        why: 'If oil pressure does not rise within 30 seconds, shut down immediately.',
      },
      {
        id: 'CHARGING', label: 'Ammeter', required: 'SHOWING CHARGE',
        verify: ({ t }) => t[T.BUS_AMPS] <= 0,
        hint: 'MFD engine strip — AMPS. Alternator switch must be ON',
        why: 'The alternator should be carrying the load and charging the battery.',
      },
      {
        id: 'LOW_VOLTS_OUT', label: 'LOW VOLTS annunciator', required: 'NOT DISPLAYED',
        verify: ({ t }) => !(t[T.MASTER_ON] > 0.5 && t[T.BUS_VOLTS] < 24.5),
        hint: 'Annunciator panel',
        why: 'A standing low-volts indication means the alternator is not online.',
      },
      {
        id: 'AVIONICS_ON', label: 'Avionics switch', required: 'ON',
        verify: ({ t }) => t[T.AVIONICS_ON] > 0.5,
        hint: 'Avionics rocker, or V',
        why: 'Avionics are powered after the start so they miss the bus transient.',
      },
    ],
  },

  {
    id: 'BEFORE_TAXI',
    title: 'Before Taxi',
    source: 'POH Section 4 and standard C172S pre-taxi flow',
    items: [
      {
        id: 'FLIGHT_CONTROLS', label: 'Flight controls', required: 'FREE AND CORRECT',
        verify: ({ t }) => Math.abs(t[T.ELEVATOR_POS]) > 0.25 || Math.abs(t[T.AILERON_POS]) > 0.25,
        hint: 'Move the yoke fully — W/S and A/D, or drag it',
        why: 'Confirms the surfaces actually move. Checked by watching the ACTUAL surface '
          + 'positions reach a meaningful deflection, not the commanded ones.',
      },
      {
        id: 'TRIM_SET', label: 'Elevator trim', required: 'SET FOR TAKEOFF',
        verify: ({ c }) => Math.abs(c.elevatorTrim) < 0.25,
        hint: 'Trim wheel on the console, or R/F',
        why: 'Takeoff trim is near neutral; a badly mistrimmed aeroplane is hard to rotate.',
      },
      {
        id: 'FLAPS_UP', label: 'Flaps', required: 'UP',
        verify: ({ t }) => t[T.FLAP_POS] < 0.05,
        hint: 'Flap selector, or G',
        why: 'Normal takeoff is flaps up in a 172S.',
      },
      {
        id: 'ALTIMETER', label: 'Altimeter', required: 'SET',
        verify: () => null,
        manual: true,
        hint: 'Baro knob — semicolon and apostrophe keys',
        why: 'Set the local altimeter setting so indicated altitude is correct.',
        note: 'Acknowledged manually: there is no weather model, so no correct QNH exists '
          + 'to check against.',
      },
      {
        id: 'BRAKES_HELD', label: 'Brakes', required: 'CHECKED',
        verify: () => null,
        manual: true,
        hint: 'B to brake while taxiing',
        why: 'Brakes are checked as the aeroplane first rolls.',
        note: 'Acknowledged manually — requires motion and pilot judgement.',
      },
    ],
  },

  {
    id: 'BEFORE_TAKEOFF',
    title: 'Before Takeoff',
    source: 'POH Section 4, Before Takeoff',
    items: [
      {
        id: 'BRAKES_SET', label: 'Parking brake', required: 'SET',
        verify: ({ c }) => c.parkingBrake > 0.5,
        hint: 'P',
        why: 'Hold position for the run-up.',
      },
      {
        id: 'MIXTURE_TO', label: 'Mixture', required: 'RICH',
        verify: ({ c }) => c.mixture > 0.9,
        hint: 'Shift + arrows',
        why: 'Full rich for takeoff below 3000 ft density altitude.',
      },
      {
        id: 'FUEL_BOTH_TO', label: 'Fuel selector', required: 'BOTH',
        verify: ({ c }) => Math.round(c.fuelSelector) === FUEL_SELECTOR.BOTH,
        hint: 'N',
        why: 'BOTH for takeoff and landing.',
      },
      {
        id: 'RUNUP_RPM', label: 'Throttle for run-up', required: '1800 RPM',
        verify: ({ t }) => t[T.RPM] > 1600 && t[T.RPM] < 2100,
        hint: 'Arrow keys',
        why: 'Magneto and engine checks are done at 1800 RPM.',
      },
      {
        id: 'MAG_CHECK', label: 'Magneto check', required: 'R, L, BOTH',
        verify: () => null,
        manual: true,
        hint: 'Magneto selector on the panel',
        why: 'Each magneto is checked for RPM drop and a maximum differential.',
        note: 'Acknowledged manually. The magneto positions are selectable and JSBSim models '
          + 'an RPM drop, but no per-magneto drop limit is checked.',
      },
      {
        id: 'ENGINE_INDICATIONS', label: 'Engine indications', required: 'IN GREEN',
        verify: ({ t }) => t[T.OIL_PRESSURE] * PA_TO_PSI > 25 && (t[T.CHT] - 273.15) < 260,
        hint: 'MFD engine strip',
        why: 'Oil pressure and CHT within limits before committing to a takeoff.',
      },
      {
        id: 'FLAPS_TO', label: 'Flaps', required: 'UP (0 to 10 deg)',
        verify: ({ t }) => t[T.FLAP_POS] <= 0.4,
        hint: 'G',
        why: 'Normal takeoff flaps up; 10 degrees for a short field.',
      },
      {
        id: 'TRIM_TO', label: 'Elevator trim', required: 'TAKEOFF',
        verify: ({ c }) => Math.abs(c.elevatorTrim) < 0.25,
        hint: 'R/F',
        why: 'Set for takeoff so rotation needs normal control force.',
      },
      {
        id: 'ANNUNCIATORS_CLEAR', label: 'Annunciator panel', required: 'CLEAR',
        verify: () => (window.__activeWarnings ?? []).length === 0,
        hint: 'Resolve any lit annunciator before departing',
        why: 'No outstanding warnings or cautions before takeoff.',
      },
      {
        id: 'LIGHTS_TO', label: 'Landing and strobe lights', required: 'ON',
        notSimulated: true,
        note: 'NOT SIMULATED — no lighting system (Phase F).',
        why: 'Lights on for conspicuity on departure.',
      },
    ],
  },

  {
    id: 'CRUISE',
    title: 'Climb and Cruise',
    source: 'POH Section 4, Climb and Cruise',
    items: [
      {
        id: 'POWER_CRUISE', label: 'Power', required: 'SET',
        verify: ({ t }) => t[T.RPM] > 2000,
        hint: 'Arrow keys',
        why: 'Cruise power set after levelling off.',
      },
      {
        id: 'MIXTURE_LEAN', label: 'Mixture', required: 'LEAN AS REQUIRED',
        verify: () => null,
        manual: true,
        hint: 'Shift + arrows',
        why: 'Lean above 3000 ft density altitude for economy and plug health.',
        note: 'Acknowledged manually — correct leaning depends on EGT technique and altitude. '
          + 'Our engine model does lose power at altitude with full rich, so leaning matters.',
      },
      {
        id: 'ENGINE_MONITOR', label: 'Engine indications', required: 'MONITORED',
        verify: ({ t }) => t[T.OIL_PRESSURE] * PA_TO_PSI > 25 && (t[T.CHT] - 273.15) < 260,
        hint: 'MFD engine strip',
        why: 'Oil pressure and CHT in range throughout the cruise.',
      },
      {
        id: 'FUEL_MONITOR', label: 'Fuel quantity', required: 'MONITORED',
        verify: ({ t }) => t[T.FUEL_L] > 13.6 || t[T.FUEL_R] > 13.6,
        hint: 'MFD engine strip — FUEL L/R',
        why: 'At least one tank above the 5 gallon low-fuel annunciation.',
      },
    ],
  },

  {
    id: 'BEFORE_LANDING',
    title: 'Descent and Before Landing',
    source: 'POH Section 4, Before Landing',
    items: [
      {
        id: 'FUEL_BOTH_LDG', label: 'Fuel selector', required: 'BOTH',
        verify: ({ c }) => Math.round(c.fuelSelector) === FUEL_SELECTOR.BOTH,
        hint: 'N',
        why: 'BOTH for landing.',
      },
      {
        id: 'MIXTURE_LDG', label: 'Mixture', required: 'RICH',
        verify: ({ c }) => c.mixture > 0.9,
        hint: 'Shift + arrows',
        why: 'Rich for a possible go-around.',
      },
      {
        id: 'FLAPS_LDG', label: 'Flaps', required: 'AS REQUIRED (0 to 30 deg)',
        verify: ({ t }) => t[T.FLAP_POS] >= 0,
        hint: 'G',
        why: 'Flaps as required; full flap below 85 KIAS.',
      },
      {
        id: 'AIRSPEED_LDG', label: 'Approach speed', required: '65 TO 75 KIAS',
        verify: ({ t }) => {
          const kt = t[T.IAS] * 1.94384;
          return t[T.ON_GROUND] > 0.5 ? null : kt > 60 && kt < 85;
        },
        hint: 'Pitch and power',
        why: 'Normal approach 65-75 KIAS with flaps down.',
      },
      {
        id: 'LANDING_LIGHT', label: 'Landing light', required: 'ON',
        notSimulated: true,
        note: 'NOT SIMULATED — no lighting system (Phase F).',
        why: 'Landing light on for the approach.',
      },
    ],
  },

  {
    id: 'AFTER_LANDING',
    title: 'After Landing',
    source: 'POH Section 4, After Landing',
    items: [
      {
        id: 'FLAPS_UP_AL', label: 'Flaps', required: 'UP',
        verify: ({ t }) => t[T.FLAP_POS] < 0.05,
        hint: 'G',
        why: 'Flaps retracted clear of the runway.',
      },
      {
        id: 'ON_GROUND', label: 'Aircraft', required: 'ON THE GROUND',
        verify: ({ t }) => t[T.ON_GROUND] > 0.5,
        hint: '',
        why: 'The after-landing flow begins once clear of the runway.',
      },
    ],
  },

  {
    id: 'SHUTDOWN',
    title: 'Securing Aircraft',
    source: 'POH Section 4, Securing Airplane',
    items: [
      {
        id: 'PARK_SET', label: 'Parking brake', required: 'SET',
        verify: ({ c }) => c.parkingBrake > 0.5,
        hint: 'P',
        why: 'Brake set before shutting down.',
      },
      {
        id: 'AVIONICS_OFF', label: 'Avionics switch', required: 'OFF',
        verify: ({ t }) => t[T.AVIONICS_ON] < 0.5,
        hint: 'V',
        why: 'Avionics off before the master, to avoid a shutdown transient.',
      },
      {
        id: 'MIXTURE_CUTOFF', label: 'Mixture', required: 'IDLE CUTOFF',
        verify: ({ c }) => c.mixture < 0.05,
        hint: 'Shift + down arrow to full lean',
        why: 'The engine is shut down by starving it of fuel, not by the magnetos.',
      },
      {
        id: 'ENGINE_STOPPED', label: 'Engine', required: 'STOPPED',
        verify: ({ t }) => t[T.RPM] < 50,
        hint: '',
        why: 'The propeller must be stopped before the magnetos are switched off.',
      },
      {
        id: 'MAGS_OFF', label: 'Magnetos', required: 'OFF',
        verify: ({ c }) => Math.round(c.magnetos) === 0,
        hint: 'Press O to cycle Magnetos to OFF',
        why: 'Magnetos off makes the propeller safe to handle.',
      },
      {
        id: 'MASTER_OFF', label: 'Master switch', required: 'OFF',
        verify: ({ t }) => t[T.MASTER_ON] < 0.5,
        hint: 'M',
        why: 'Master off last, so nothing is left drawing from the battery.',
      },
      {
        id: 'FUEL_OFF_SECURE', label: 'Fuel selector', required: 'AS REQUIRED',
        verify: () => null,
        manual: true,
        hint: 'N',
        why: 'Normally left on BOTH unless the aircraft is being stored.',
        note: 'Acknowledged manually — the correct position depends on local procedure.',
      },
    ],
  },
];

/** Flat lookup by id. */
export const CHECKLIST_BY_ID = Object.fromEntries(CHECKLISTS.map((c) => [c.id, c]));

/* ── Actual-state readouts ──────────────────────────────────────────────
 * What the aeroplane IS right now, for every automatically verified item, so
 * a failed line can say "is 0%" instead of a vague "does not match".
 *
 * These live here, beside the items, rather than in the engine. They used to
 * be a switch in checklistEngine.js keyed on item id, which meant any item
 * added without a matching case silently printed "does not match" — about
 * twenty of them did. A test asserts every automatic item has an entry here,
 * so the two cannot drift apart again.
 */
const pct = (v) => `${Math.round((v ?? 0) * 100)}%`;
const psi = (t) => (t[T.OIL_PRESSURE] * PA_TO_PSI).toFixed(0);
const degC = (t) => (t[T.CHT] - 273.15).toFixed(0);
const gal = (t) => `L ${t[T.FUEL_L].toFixed(1)} / R ${t[T.FUEL_R].toFixed(1)} gal`;
const onOff = (v) => (v > 0.5 ? 'ON' : 'OFF');
const flapDeg = (t) => `${Math.round(t[T.FLAP_POS] * 30)}°`;

export const ACTUAL_STATE = {
  // Preflight
  FUEL_ABOARD: ({ t }) => gal(t),

  // Before start
  BRAKES: ({ c }) => (c.parkingBrake > 0.5 ? 'SET' : 'RELEASED'),
  FUEL_SELECTOR: ({ c }) => FUEL_SELECTOR_LABELS[Math.round(c.fuelSelector)] ?? '?',
  THROTTLE_CRACK: ({ c }) => pct(c.throttle),
  MIXTURE_RICH: ({ c }) => pct(c.mixture),
  MASTER: ({ t }) => onOff(t[T.MASTER_ON]),
  BUS_VOLTS: ({ t }) => `${t[T.BUS_VOLTS].toFixed(1)} V`,

  // Start
  MAGS_BOTH: ({ c }) => ['OFF', 'R', 'L', 'BOTH'][Math.round(c.magnetos)] ?? '?',
  ENGINE_RUNNING: ({ t }) => (t[T.RPM] < 50 ? 'stopped' : `${Math.round(t[T.RPM])} RPM`),
  STARTER_RELEASED: ({ c }) => (c.starter > 0.5 ? 'still engaged' : 'released'),
  OIL_PRESSURE: ({ t }) => (t[T.RPM] < 500 ? 'engine not running' : `${psi(t)} psi`),
  CHARGING: ({ t }) => `${t[T.BUS_AMPS].toFixed(1)} A ${t[T.BUS_AMPS] > 0 ? 'discharging' : 'charging'}`,
  LOW_VOLTS_OUT: ({ t }) => `${t[T.BUS_VOLTS].toFixed(1)} V`,
  AVIONICS_ON: ({ t }) => onOff(t[T.AVIONICS_ON]),

  // Before taxi
  FLIGHT_CONTROLS: ({ t }) =>
    `elevator ${t[T.ELEVATOR_POS].toFixed(2)}, aileron ${t[T.AILERON_POS].toFixed(2)}`
    + ' — not yet moved through full travel',
  TRIM_SET: ({ c }) => c.elevatorTrim.toFixed(2),
  FLAPS_UP: ({ t }) => flapDeg(t),

  // Before takeoff
  BRAKES_SET: ({ c }) => (c.parkingBrake > 0.5 ? 'SET' : 'RELEASED'),
  MIXTURE_TO: ({ c }) => pct(c.mixture),
  FUEL_BOTH_TO: ({ c }) => FUEL_SELECTOR_LABELS[Math.round(c.fuelSelector)] ?? '?',
  RUNUP_RPM: ({ t }) => `${Math.round(t[T.RPM])} RPM`,
  ENGINE_INDICATIONS: ({ t }) => `oil ${psi(t)} psi, CHT ${degC(t)}°C`,
  FLAPS_TO: ({ t }) => flapDeg(t),
  TRIM_TO: ({ c }) => c.elevatorTrim.toFixed(2),
  ANNUNCIATORS_CLEAR: () =>
    (window.__activeWarnings ?? []).map((w) => w.label).join(', ') || 'clear',

  // Cruise
  POWER_CRUISE: ({ t }) => `${Math.round(t[T.RPM])} RPM`,
  ENGINE_MONITOR: ({ t }) => `oil ${psi(t)} psi, CHT ${degC(t)}°C`,
  FUEL_MONITOR: ({ t }) => gal(t),

  // Before landing
  FUEL_BOTH_LDG: ({ c }) => FUEL_SELECTOR_LABELS[Math.round(c.fuelSelector)] ?? '?',
  MIXTURE_LDG: ({ c }) => pct(c.mixture),
  FLAPS_LDG: ({ t }) => flapDeg(t),
  AIRSPEED_LDG: ({ t }) => `${(t[T.IAS] * 1.94384).toFixed(0)} KIAS`,

  // After landing
  FLAPS_UP_AL: ({ t }) => flapDeg(t),
  ON_GROUND: ({ t }) => (t[T.ON_GROUND] > 0.5 ? 'on the ground' : 'airborne'),

  // Shutdown
  PARK_SET: ({ c }) => (c.parkingBrake > 0.5 ? 'SET' : 'RELEASED'),
  AVIONICS_OFF: ({ t }) => onOff(t[T.AVIONICS_ON]),
  MIXTURE_CUTOFF: ({ c }) => pct(c.mixture),
  ENGINE_STOPPED: ({ t }) => (t[T.RPM] < 50 ? 'stopped' : `${Math.round(t[T.RPM])} RPM`),
  MAGS_OFF: ({ c }) => ['OFF', 'R', 'L', 'BOTH'][Math.round(c.magnetos)] ?? '?',
  MASTER_OFF: ({ t }) => onOff(t[T.MASTER_ON]),
};
