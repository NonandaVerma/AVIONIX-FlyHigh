/**
 * Keyboard mapping for the Cessna 172S, in one configurable place.
 *
 * Keys are `KeyboardEvent.code` values, so the mapping is physical-key based
 * and does not break on a non-QWERTY layout.
 *
 * ── Conflicts resolved when this mapping was adopted (Phase 2) ──
 *   F   was "cycle flaps"  -> now TRIM NOSE DOWN. Flaps moved to G.
 *   P   was "pause"        -> now PARKING BRAKE.
 *   Space was "parking brake" -> now PAUSE.
 *   Shift/Ctrl were throttle -> now ArrowUp/ArrowDown, freeing Shift as a
 *                               modifier so Shift+Arrow can drive mixture.
 *   , and . were trim      -> replaced by R and F.
 *
 * ── A conflict deliberately NOT created ──
 *   T remains the terrain toggle. Elevator trim went to R/F precisely so that
 *   T could keep doing what it already did; silently stealing it would have
 *   broken a working feature to satisfy a default.
 */

/**
 * Continuous axes: held down, they move a control at a rate; released, they
 * either hold position (a lever) or return to neutral (a spring-loaded axis).
 */
export const AXIS_KEYS = {
  elevator: { negative: 'KeyW', positive: 'KeyS', label: 'W / S', name: 'Elevator (nose down / up)' },
  aileron: { negative: 'KeyA', positive: 'KeyD', label: 'A / D', name: 'Aileron (left / right)' },
  rudder: { negative: 'KeyQ', positive: 'KeyE', label: 'Q / E', name: 'Rudder (left / right)' },
  throttle: { negative: 'ArrowDown', positive: 'ArrowUp', label: '↑ / ↓', name: 'Throttle' },
  mixture: {
    negative: 'ArrowDown', positive: 'ArrowUp', shift: true,
    label: 'Shift + ↑ / ↓', name: 'Mixture (rich / lean)',
  },
  elevatorTrim: { negative: 'KeyF', positive: 'KeyR', label: 'R / F', name: 'Elevator trim (nose up / down)' },
};

/**
 * Momentary: active only while held.
 *
 * The starter belongs here, not with the one-shot actions. A 172's ignition
 * key is spring-loaded out of START: you hold it to crank and let go when the
 * engine catches. Declaring it as a one-shot made the key fire an action that
 * did not exist and never register as held, so cranking did nothing at all —
 * and made the "master off prevents a start" check pass for the wrong reason.
 */
export const HOLD_KEYS = {
  brake: { code: 'KeyB', label: 'B', name: 'Toe brakes' },
  starter: { code: 'KeyI', label: 'I (hold)', name: 'Ignition: crank the starter' },
};

/** One-shot: fire once per press, never repeat while held. */
export const ACTION_KEYS = {
  /*
    KEY THE MICROPHONE.

    At a non-towered field this is not a radio convenience — it is how the
    runway lights get switched on. Seven presses within five seconds on the
    field's published frequency and Half Moon Bay stops being a black hole.

    `Enter` because every letter on the keyboard was already spoken for, and
    because "transmit" is the one thing Enter already means to everybody.
  */
  keyMic: { code: 'Enter', label: 'Enter', name: 'Key the mic (3/5/7× for runway lights)' },

  /*
    CALL ATC.

    One key, not five. A pilot does not pick from a menu of clearances —
    they ask for the one thing that comes next, and where the aeroplane is
    standing almost always says which that is. At an uncontrolled field the
    same key makes the position report instead, because that is what the
    frequency is for.
  */
  callAtc: {
    code: 'Enter', shift: true, label: 'Shift + Enter',
    name: 'Call ATC / self-announce on the CTAF',
  },

  cycleFlaps: { code: 'KeyG', label: 'G', name: 'Flaps 0° → 10° → 20° → 30° → 0°' },
  toggleParkingBrake: { code: 'KeyP', label: 'P', name: 'Parking brake' },
  togglePause: { code: 'Space', label: 'Space', name: 'Pause / resume' },
  toggleMaster: { code: 'KeyM', label: 'M', name: 'Battery master switch' },
  toggleAvionics: { code: 'KeyV', label: 'V', name: 'Avionics master switch' },
  /*
    Panel lighting. `L` was free, and it is the letter every other simulator
    uses for lights — a binding a pilot already knows is worth more than a
    tidier one they have to learn.
  */
  togglePanelLights: { code: 'KeyL', label: 'L', name: 'Panel / instrument lights' },
  /*
    Exterior lighting. Grouped on the number row above the radios because
    they are switches a pilot flips in a block — beacon before start, nav and
    strobe entering the runway, landing light on the roll.
  */
  toggleBeacon: { code: 'KeyY', label: 'Y', name: 'Anti-collision beacon' },
  toggleNavLights: { code: 'Digit0', label: '0', name: 'Navigation / position lights' },
  toggleStrobe: { code: 'Backslash', label: '\\', name: 'Wingtip strobes' },
  toggleTaxiLight: { code: 'Backquote', label: '`', name: 'Taxi light' },
  toggleLandingLight: { code: 'Slash', label: '/', name: 'Landing light' },
  cycleFuelSelector: { code: 'KeyN', label: 'N', name: 'Fuel selector: BOTH → L → R → OFF' },
  cycleMagnetos: { code: 'KeyO', label: 'O', name: 'Magnetos: OFF → R → L → BOTH' },
  cycleCamera: { code: 'KeyC', label: 'C', name: 'Camera view' },
  resetFlight: { code: 'KeyR', label: 'Shift + R', name: 'Reset flight', shift: true },
  toggleInstruments: { code: 'KeyJ', label: 'J', name: 'Instrument strip' },
  togglePanels: { code: 'KeyH', label: 'H', name: 'Hide HUD panels' },
  toggleTerrain: { code: 'KeyT', label: 'T', name: 'Terrain' },
  mapRangeIn: { code: 'BracketLeft', label: '[', name: 'MFD map range in' },
  mapRangeOut: { code: 'BracketRight', label: ']', name: 'MFD map range out' },

  // ── Avionics selections (PFD). These set what is DISPLAYED and what the
  //    flight director commands; they do not move the aeroplane. ──
  baroDown: { code: 'Semicolon', label: ';', name: 'Altimeter setting down' },
  baroUp: { code: 'Quote', label: "'", name: 'Altimeter setting up' },
  headingBugLeft: { code: 'Comma', label: ',', name: 'Heading bug left' },
  headingBugRight: { code: 'Period', label: '.', name: 'Heading bug right' },
  altBugDown: { code: 'Minus', label: '-', name: 'Altitude bug down 100 ft' },
  altBugUp: { code: 'Equal', label: '=', name: 'Altitude bug up 100 ft' },
  toggleFlightDirector: { code: 'KeyK', label: 'K', name: 'Flight director' },

  /*
    ── Autopilot (Phase 3) ──
    Unlike every other entry above, these MOVE THE AEROPLANE. They are grouped
    with the avionics because that is where a pilot looks for them, but the
    distinction matters: the flight director draws bars for the pilot to
    follow, the autopilot takes the controls.

    Z/X/U were free. Z is the master because it is reachable without looking,
    which is what you want for the control that gives the aeroplane back.
  */
  toggleAutopilot: { code: 'KeyZ', label: 'Z', name: 'Autopilot master on / off' },
  apLateralMode: { code: 'KeyX', label: 'X', name: 'Autopilot lateral: ROL → HDG → NAV' },
  apVerticalMode: { code: 'KeyU', label: 'U', name: 'Autopilot vertical: ALT → VS → PIT' },
  apVsDown: { code: 'PageDown', label: 'PgDn', name: 'Autopilot VS down 100 fpm' },
  apVsUp: { code: 'PageUp', label: 'PgUp', name: 'Autopilot VS up 100 fpm' },

  // ── Radios and navigation (Phase E). Avionics state, not aircraft control. ──
  comTuneDown: { code: 'Digit1', label: '1', name: 'COM standby down' },
  comTuneUp: { code: 'Digit2', label: '2', name: 'COM standby up' },
  comTransfer: { code: 'Digit3', label: '3', name: 'COM transfer ⇄' },
  navTuneDown: { code: 'Digit4', label: '4', name: 'NAV standby down' },
  navTuneUp: { code: 'Digit5', label: '5', name: 'NAV standby up' },
  navTransfer: { code: 'Digit6', label: '6', name: 'NAV transfer ⇄' },
  xpdrMode: { code: 'Digit7', label: '7', name: 'Transponder mode' },
  directToNearest: { code: 'Digit8', label: '8', name: 'Direct-To nearest airport' },
  cancelDirectTo: { code: 'Digit9', label: '9', name: 'Cancel Direct-To' },
};

/**
 * Rates, units per second. These are what make a keyboard feel proportional
 * rather than binary: a tap is a small input, a hold is a large one.
 */
export const RATES = {
  /** Flight axes deflect at this rate while held. */
  axis: 1.1,
  /** …and return to centre faster than they deflect, as a real yoke does. */
  axisReturn: 2.4,
  throttle: 0.4,
  mixture: 0.5,
  elevatorTrim: 0.35,
};

/**
 * Maximum authority on a keyboard. A real yoke is not a switch; a pilot does
 * not slam full deflection. Scaling the keyboard's reach keeps it flyable
 * without limiting what the FDM can do — a joystick or the 3D yoke can still
 * command the full range.
 */
export const AUTHORITY = { elevator: 0.62, aileron: 0.55, rudder: 0.75 };

/** Expo curve: fine control near centre, full authority at the stops. */
export const EXPO = 0.65;

/** Which axes spring back to neutral when the keys are released. */
export const SPRING_BACK = new Set(['elevator', 'aileron', 'rudder']);

/** Flap detents, as commanded values. C172S: 0°, 10°, 20°, 30°. */
export const FLAP_DETENTS = [0, 1 / 3, 2 / 3, 1];
export const FLAP_LABELS = ['0°', '10°', '20°', '30°'];

/**
 * Flat, human-readable list for the in-cockpit key reference. Generated from
 * the bindings above so the help can never drift from what the keys do.
 */
export const KEY_BINDINGS_HELP = [
  ...Object.values(AXIS_KEYS).map((b) => ({ keys: b.label, name: b.name })),
  ...Object.values(HOLD_KEYS).map((b) => ({ keys: b.label, name: b.name })),
  ...Object.values(ACTION_KEYS).map((b) => ({ keys: b.label, name: b.name })),
];
