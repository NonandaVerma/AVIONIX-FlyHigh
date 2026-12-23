/**
 * External hardware -> aircraft controls: the DECISION layer.
 *
 * Deliberately knows nothing about MQTT, WebSockets or Velxio. It takes a
 * parsed control sample and decides what, if anything, should be written to the
 * aircraft. That split is what lets every safety rule below be unit-tested
 * without a broker, a network, or a browser.
 *
 * ── WHY THIS IS NOT JUST "COPY THE VALUES ACROSS" ──
 * A hardware panel publishing 25-33 times a second into a 120 Hz flight model
 * will, if naively applied, quietly destroy the keyboard and HUD:
 *
 *   - An untouched throttle knob would re-write `throttle` thirty times a
 *     second, so the keyboard's Up/Down arrows and the HUD slider would be
 *     overwritten within 33 ms of being used.
 *   - Velxio potentiometers initialise at 0, which on a 12-bit ADC maps to
 *     -1.0. Connecting would therefore command FULL nose-down and FULL left
 *     bank before the pilot has touched anything.
 *   - A dropped connection would freeze the last command in place, leaving the
 *     aircraft holding whatever deflection it had.
 *
 * Each of those is handled below, and each has a test.
 */
import { claimAxis, releaseAxis, holdsAxis } from './axisOwnership.js';

/** Identifies the MQTT hardware link to `axisOwnership.js`. */
export const HARDWARE_OWNER = 'velxio-mqtt';

/** Identifies a USB game controller — a yoke, joystick or rudder pedals. */
export const GAMEPAD_OWNER = 'gamepad';

/**
 * Below this, an axis counts as centred: released, and commanded to exactly 0.
 *
 * A potentiometer never returns precisely to its midpoint, so without a
 * deadzone the axis would remain claimed forever and the keyboard could never
 * take it back.
 *
 * This is the DEFAULT, tuned for the loose Velxio pots. It is a per-device
 * setting because the right value is a property of the hardware, not of the
 * simulator: a sprung yoke self-centres far more precisely than a pot you let
 * go of, and forcing 0.04 on one would throw away real control authority near
 * neutral — exactly where small corrections matter most.
 */
export const AXIS_DEADZONE = 0.04;

/**
 * Default deadzone for a sprung USB controller.
 *
 * Deliberately NOT a guess dressed up as a constant: it is the narrowest value
 * that is safe without having measured a specific device. Anything tighter
 * belongs in per-device calibration, which is not built yet precisely because
 * there is no physical device to calibrate against.
 */
export const GAMEPAD_AXIS_DEADZONE = 0.08;

/**
 * Minimum throttle movement before we write.
 *
 * THE most important number in this file. Throttle is NOT arbitrated by
 * `axisOwnership.js` (that only covers elevator, aileron and rudder), so there
 * is nothing else preventing an idle knob from stamping on every other
 * throttle input continuously.
 */
export const THROTTLE_CHANGE_THRESHOLD = 0.015;

/**
 * How close to centre the stick must come before we trust it.
 *
 * See `armed` below. Generous on purpose: the point is to prove the pilot has
 * taken hold of the controls, not to demand precision.
 */
export const ARMING_CENTRE_TOLERANCE = 0.25;

/**
 * Minimum movement before a LEVER (mixture, trim) is written.
 *
 * Same reasoning as the throttle threshold: none of these is arbitrated by
 * `axisOwnership.js`, so without a threshold an idle knob overwrites the
 * keyboard and the HUD sliders on every message.
 */
export const LEVER_CHANGE_THRESHOLD = 0.015;

/**
 * Degrees of heading bug per encoder detent.
 *
 * 5 deg matches the `,` and `.` keys in `InputManager.js` exactly. Keeping
 * them identical matters more than the specific number: a pilot who learns
 * "one click is five degrees" on the keyboard must find the same on the knob,
 * and a heading bug that moves at two different rates depending on which
 * input was used is worse than one that moves slowly.
 */
export const HEADING_BUG_DEG_PER_DETENT = 5;

/** No sample for this long -> assume the link is dead and let go of everything. */
export const WATCHDOG_MS = 1500;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Parse one raw payload into a control sample, or return null.
 *
 * Returns null rather than a zero-filled object for malformed input, because a
 * sample of all zeros is a VALID and meaningful command (sticks centred,
 * throttle closed) and must never be synthesised from a parse failure.
 *
 * @param {string|object} raw
 * @returns {{roll:number, pitch:number, throttle:number, brake:0|1}|null}
 */
export function parseControlSample(raw) {
  let obj = raw;
  if (typeof raw === 'string' || raw instanceof Uint8Array) {
    try {
      obj = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return null;
    }
  }
  if (!obj || typeof obj !== 'object') return null;

  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const roll = num(obj.roll);
  const pitch = num(obj.pitch);
  const throttle = num(obj.throttle);
  if (roll === null || pitch === null || throttle === null) return null;

  /*
    Tier-2 controls are OPTIONAL, deliberately.

    The original four-control sketch is still a valid publisher and must keep
    working untouched; a panel that only has roll/pitch/throttle/brake simply
    omits these keys, and `undefined` here means "this panel has no such
    control" rather than "its value is zero". Treating a missing mixture as
    0.0 would cut the engine on anyone still running the older sketch.
  */
  const opt = (v, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : undefined);

  return {
    // Clamped, not trusted. A miswired pot or a sketch change could publish
    // 2.5 and there is no reason for that to reach the flight model.
    roll: clamp(roll, -1, 1),
    pitch: clamp(pitch, -1, 1),
    throttle: clamp(throttle, 0, 1),
    brake: obj.brake ? 1 : 0,
    rudder: opt(obj.rudder, -1, 1),
    mixture: opt(obj.mixture, 0, 1),
    elevatorTrim: opt(obj.elevatorTrim, -1, 1),
    /** Momentary. Cycles the flap detents on each press, like the G key. */
    flapsButton: obj.flapsButton === undefined ? undefined : (obj.flapsButton ? 1 : 0),

    /*
      ── TIER 3: LEVELS vs EDGES, and why the distinction is not cosmetic ──

      A SLIDE SWITCH publishes a LEVEL: its position IS the state. Master,
      avionics and parking brake are mirrored straight across, so flicking the
      switch down turns the thing off and leaves it off.

      A PUSHBUTTON publishes a momentary EDGE: magnetos and the fuel selector
      advance one position per press, exactly like the O and N keys.

      The STARTER is the exception that proves the rule. It is a LEVEL even
      though it is a pushbutton, because cranking is something you HOLD — `I`
      held in the keyboard bindings. Treating it as an edge would latch the
      starter on after one press and burn it out.
    */
    parkingBrake: obj.parkingBrake === undefined ? undefined : (obj.parkingBrake ? 1 : 0),
    masterSwitch: obj.masterSwitch === undefined ? undefined : (obj.masterSwitch ? 1 : 0),
    avionicsSwitch: obj.avionicsSwitch === undefined ? undefined : (obj.avionicsSwitch ? 1 : 0),
    magnetosButton: obj.magnetosButton === undefined ? undefined : (obj.magnetosButton ? 1 : 0),
    starterButton: obj.starterButton === undefined ? undefined : (obj.starterButton ? 1 : 0),
    fuelSelectorButton: obj.fuelSelectorButton === undefined
      ? undefined : (obj.fuelSelectorButton ? 1 : 0),

    /** Relative counter from the rotary encoder. Not mapped to a control yet. */
    encoderPosition: typeof obj.encoderPosition === 'number' && Number.isFinite(obj.encoderPosition)
      ? obj.encoderPosition : undefined,
    encoderButton: obj.encoderButton === undefined ? undefined : (obj.encoderButton ? 1 : 0),
  };
}

/**
 * Build a mapper.
 *
 * @param {object} deps
 * @param {(patch:object) => void} deps.setControls  normally aircraftControls.setControls
 * @param {() => number} [deps.now]
 */
export function createHardwareMapper({
  setControls,
  /**
   * Which device this mapper speaks for, as seen by `axisOwnership.js`.
   *
   * Every input source needs a DISTINCT id. Ownership is last-claim-wins and
   * release is owner-checked, so two sources sharing one id could release each
   * other's axes — a yoke being unplugged would hand back an axis the MQTT
   * panel was actively holding, and the surface would freeze at whatever
   * deflection it had.
   */
  owner = HARDWARE_OWNER,
  /** Per-device centre tolerance. See `AXIS_DEADZONE`. */
  axisDeadzone = AXIS_DEADZONE,
  /**
   * What to call this device when telling the pilot to centre it.
   *
   * "Centre roll in Velxio" is actively misleading to someone holding a USB
   * yoke — it names a piece of software they are not running and sends them
   * looking in the wrong place for a control that is in their hands.
   */
  deviceLabel = 'Velxio panel',
  /** Injected so the mapper stays free of a direct aircraftControls import. */
  cycleFlaps = null,
  cycleMagnetos = null,
  cycleFuelSelector = null,
  /** `(deltaDeg) => void` — normally avionics.adjustHeadingBug. */
  adjustHeadingBug = null,
  /** `() => void` — normally avionics.syncHeadingBug(currentHeading). */
  syncHeadingBug = null,
  now = () => Date.now(),
} = {}) {
  /**
   * Has the pilot demonstrably taken hold of the controls?
   *
   * Velxio potentiometers sit at 0 until touched, which the sketch normalises
   * to -1.0 — full deflection. Applying that on connect would pitch and roll
   * the aircraft hard over before anyone touched anything.
   *
   * So axes are IGNORED until roll and pitch have both been seen near centre
   * at least once. That is a positive proof the sticks are real and centred,
   * rather than an assumption that they are.
   */
  let armed = false;

  /**
   * The brake has its own arming, for the same reason and a real one:
   * observed live on 2026-12-22, the published stream read `"brake":1` on
   * every message. Honouring that on connect would lock the wheel brakes on.
   *
   * We therefore require the brake to be seen RELEASED at least once before we
   * ever apply it. A pin stuck at 1 then simply never commands the brake,
   * which is the safe failure: the keyboard `B` still works.
   */
  let brakeArmed = false;

  let lastThrottle = null;
  let lastMixture = null;
  let lastTrim = null;
  let lastBrake = null;
  /**
   * Flaps is a MOMENTARY button that cycles a detent, not a position.
   *
   * It therefore needs edge detection — acting on the level would cycle the
   * flaps 28 times a second while the button is held down. Armed on first
   * release for the same reason as the brake: a miswired button reading
   * permanently pressed must not cycle anything.
   */
  let lastFlapsButton = null;
  let flapsArmed = false;
  /** Edge state for the two cycling buttons, and last level for the switches. */
  let lastMagnetosButton = null;
  let lastFuelButton = null;
  const lastLevel = {
    parkingBrake: null, masterSwitch: null, avionicsSwitch: null, starterButton: null,
  };

  /**
   * Encoder baseline.
   *
   * `encoderPosition` is an absolute counter the ESP32 has been accumulating
   * since IT booted, so on connect it can be any value at all — 3, or -47.
   * Treating the first reading as a delta would swing the heading bug wildly
   * the moment the link opens. So the first sample only RECORDS the position;
   * every bug movement afterwards comes from the difference. Same principle
   * as the levers: the hardware commands on movement, never on connection.
   */
  let lastEncoderPos = null;
  let lastEncoderButton = null;
  let encoderButtonArmed = false;
  let lastSampleAtMs = 0;
  let holding = { elevator: false, aileron: false, rudder: false };

  const state = {
    armed: false,
    brakeArmed: false,
    flapsArmed: false,
    stale: false,
    sampleCount: 0,
    lastSample: null,
    applied: null,
    /** Non-fatal things the pilot should know, surfaced in the HUD panel. */
    notices: [],
  };

  /**
   * Let go of every axis — and CENTRE the ones we were holding.
   *
   * The centring is not tidiness. `driveAxis` already commands exactly zero
   * when a stick is moved back to the middle, so a normal release is handled.
   * This path is the ABRUPT one: the watchdog firing, a USB device being
   * unplugged, the link being disconnected. Those can all happen while the
   * axis is at full deflection, and simply dropping the claim left the
   * control surface hard over with nothing left to bring it back — no other
   * input springs an axis it does not own, so the aeroplane kept rolling
   * until the pilot happened to press a key.
   *
   * Found by a browser test that read `aileron 0.800, owner null` after a
   * yoke was unplugged: ownership had been handed back correctly, which was
   * all the original assertion checked, while the aeroplane was still being
   * commanded into a turn by a device that no longer existed.
   *
   * Only axes we still HOLD are written. If the pilot has already taken one,
   * writing anything would stamp on the input they are actively making.
   */
  function releaseAll() {
    const patch = {};
    for (const axis of ['elevator', 'aileron', 'rudder']) {
      if (holding[axis]) {
        if (holdsAxis(axis, owner)) patch[axis] = 0;
        releaseAxis(axis, owner);
        holding[axis] = false;
      }
    }
    if (Object.keys(patch).length) setControls(patch);
  }

  /**
   * Drive one axis, honouring the deadzone and the ownership protocol.
   * Returns the value actually commanded, or null if nothing was written.
   */
  function driveAxis(axis, value) {
    const outside = Math.abs(value) > axisDeadzone;
    if (outside) {
      claimAxis(axis, owner);
      holding[axis] = true;
      return value;
    }
    // Centred. Command exactly zero ONCE, then let go so the keyboard can
    // have the axis back. Without the release, W/S/A/D would stay dead for as
    // long as the hardware remained connected.
    if (holding[axis]) {
      releaseAxis(axis, owner);
      holding[axis] = false;
      return 0;
    }
    return null;
  }

  /** Feed one parsed sample. Returns the patch that was applied (may be empty). */
  function apply(sample) {
    if (!sample) return null;
    lastSampleAtMs = now();
    state.stale = false;
    state.sampleCount++;
    state.lastSample = sample;
    state.notices = [];

    if (!armed
      && Math.abs(sample.roll) <= ARMING_CENTRE_TOLERANCE
      && Math.abs(sample.pitch) <= ARMING_CENTRE_TOLERANCE) {
      armed = true;
    }
    state.armed = armed;

    if (!brakeArmed && sample.brake === 0) {
      brakeArmed = true;
      // Baseline, not a command. Without this the first sample would publish
      // `brake: 0` purely because the previous value was `null`, releasing a
      // brake the pilot may be holding on the keyboard. Every control here
      // follows the same rule: the hardware commands on MOVEMENT, never on
      // connection.
      lastBrake = 0;
    }
    state.brakeArmed = brakeArmed;

    const patch = {};

    if (armed) {
      const aileron = driveAxis('aileron', sample.roll);
      if (aileron !== null) patch.aileron = aileron;
      const elevator = driveAxis('elevator', sample.pitch);
      if (elevator !== null) patch.elevator = elevator;
      if (sample.rudder !== undefined) {
        const rudder = driveAxis('rudder', sample.rudder);
        if (rudder !== null) patch.rudder = rudder;
      }
    } else {
      /*
        Name the offending axis and its value.

        "Centre roll and pitch" is not actionable when one of them already IS
        centred: observed on a real panel where roll sat at 0.13 (fine) while
        pitch read 0.82, and again later with pitch at -0.23 (fine) while roll
        read 1.00. Both must be centred SIMULTANEOUSLY to arm, so the pilot
        needs to know which one is still out.
      */
      const off = [];
      if (Math.abs(sample.roll) > ARMING_CENTRE_TOLERANCE) off.push(`roll ${sample.roll.toFixed(2)}`);
      if (Math.abs(sample.pitch) > ARMING_CENTRE_TOLERANCE) off.push(`pitch ${sample.pitch.toFixed(2)}`);
      state.notices.push(
        `Axes SAFE — centre ${off.join(' and ')} on your ${deviceLabel} `
        + `(both must be within ${ARMING_CENTRE_TOLERANCE} of zero at the same time).`,
      );
    }

    // Throttle: no ownership arbitration exists for it, so a change threshold
    // is the ONLY thing protecting the keyboard and the HUD slider.
    if (lastThrottle === null) {
      /*
        FIRST SAMPLE: record the knob position, command nothing.

        An earlier version wrote the throttle on connect whenever the knob
        happened to read closed. That is not safe: someone flying on the
        keyboard at cruise power who plugs in the hardware would have the
        engine pulled to idle underneath them, because the Velxio knob sits at
        0 until it is touched. Same principle as the stick arming above — the
        hardware takes command of a control when it is MOVED, never merely
        because it connected.
      */
      lastThrottle = sample.throttle;
    } else if (Math.abs(sample.throttle - lastThrottle) > THROTTLE_CHANGE_THRESHOLD) {
      patch.throttle = sample.throttle;
      lastThrottle = sample.throttle;
    }

    /*
      Mixture and trim follow the throttle rule exactly: establish a baseline
      on the first sample, then command only on movement.

      Mixture matters most. It starts at 0 on an untouched Velxio pot, and 0
      mixture is ENGINE OFF. Writing it on connect would cut the engine of
      anyone already flying.
    */
    if (sample.mixture !== undefined) {
      if (lastMixture === null) lastMixture = sample.mixture;
      else if (Math.abs(sample.mixture - lastMixture) > LEVER_CHANGE_THRESHOLD) {
        patch.mixture = sample.mixture;
        lastMixture = sample.mixture;
      }
    }

    if (sample.elevatorTrim !== undefined) {
      if (lastTrim === null) lastTrim = sample.elevatorTrim;
      else if (Math.abs(sample.elevatorTrim - lastTrim) > LEVER_CHANGE_THRESHOLD) {
        patch.elevatorTrim = sample.elevatorTrim;
        lastTrim = sample.elevatorTrim;
      }
    }

    // Flaps: rising edge only, and only once the button has been seen released.
    if (sample.flapsButton !== undefined) {
      if (!flapsArmed && sample.flapsButton === 0) {
        flapsArmed = true;
        lastFlapsButton = 0;
      } else if (flapsArmed && sample.flapsButton === 1 && lastFlapsButton === 0) {
        if (cycleFlaps) cycleFlaps();
        lastFlapsButton = 1;
      } else if (flapsArmed) {
        lastFlapsButton = sample.flapsButton;
      } else {
        state.notices.push(
          'Flaps button reads PRESSED continuously — check the wiring; ignored until released.',
        );
      }
    }
    state.flapsArmed = flapsArmed;

    /*
      Slide switches: mirror the level.

      No arming and no baseline, unlike the levers. A switch position is not
      ambiguous the way an untouched potentiometer is — if it reads ON, the
      pilot physically put it there, so honouring it on connect is correct and
      is in fact the point of having a switch panel.
    */
    const level = (field, control, value = null) => {
      if (sample[field] === undefined) return;
      if (sample[field] === lastLevel[field]) return;
      lastLevel[field] = sample[field];
      patch[control] = value === null ? sample[field] : value(sample[field]);
    };
    level('parkingBrake', 'parkingBrake');
    level('masterSwitch', 'master');
    level('avionicsSwitch', 'avionics');
    // The starter is a LEVEL: cranks while held, stops on release.
    level('starterButton', 'starter');

    // Cycling buttons: rising edge only, same shape as the flaps button.
    const edge = (field, prev, action) => {
      if (sample[field] === undefined) return prev;
      if (sample[field] === 1 && prev === 0 && action) action();
      return sample[field];
    };
    lastMagnetosButton = edge('magnetosButton', lastMagnetosButton, cycleMagnetos);
    lastFuelButton = edge('fuelSelectorButton', lastFuelButton, cycleFuelSelector);

    // ── Rotary encoder -> PFD heading bug ──
    if (sample.encoderPosition !== undefined) {
      if (lastEncoderPos === null) {
        lastEncoderPos = sample.encoderPosition;     // baseline only
      } else if (sample.encoderPosition !== lastEncoderPos) {
        const detents = sample.encoderPosition - lastEncoderPos;
        lastEncoderPos = sample.encoderPosition;
        if (adjustHeadingBug) adjustHeadingBug(detents * HEADING_BUG_DEG_PER_DETENT);
      }
    }

    /*
      The encoder's push-switch snaps the bug to the current heading.

      Armed on a first observed release, like every other button here — in
      Velxio the KY-040 `SW` line is not always wired, and a switch reading
      permanently pressed must not re-sync the bug on every message.
    */
    if (sample.encoderButton !== undefined) {
      if (!encoderButtonArmed && sample.encoderButton === 0) {
        encoderButtonArmed = true;
        lastEncoderButton = 0;
      } else if (encoderButtonArmed) {
        if (sample.encoderButton === 1 && lastEncoderButton === 0 && syncHeadingBug) {
          syncHeadingBug();
        }
        lastEncoderButton = sample.encoderButton;
      }
    }

    if (brakeArmed && sample.brake !== lastBrake) {
      patch.brake = sample.brake;
      lastBrake = sample.brake;
    } else if (!brakeArmed) {
      state.notices.push(
        'Brake reads PRESSED continuously — ignored until it is seen released.',
      );
    }

    state.applied = patch;
    if (Object.keys(patch).length) setControls(patch);
    return patch;
  }

  /**
   * Call periodically. Releases everything if samples have stopped arriving.
   * Returns true if the watchdog fired on this call.
   */
  function tick() {
    if (!lastSampleAtMs) return false;
    if (now() - lastSampleAtMs <= WATCHDOG_MS) return false;
    if (state.stale) return false;        // already handled
    state.stale = true;
    releaseAll();
    releaseMomentary();
    return true;
  }

  /**
   * Anything that is HELD rather than set must be let go when the link dies.
   *
   * The brake was handled from the start. The STARTER was not, and that was
   * the more dangerous omission: the starter is a level that cranks while the
   * button is held, so a dropped Wi-Fi link mid-start would leave the motor
   * engaged indefinitely with nothing left to send the release.
   */
  function releaseMomentary() {
    if (lastBrake === 1) {
      setControls({ brake: 0 });
      lastBrake = 0;
    }
    if (lastLevel.starterButton === 1) {
      setControls({ starter: 0 });
      lastLevel.starterButton = 0;
    }
  }

  /** Disconnecting, or switching off. Let go of everything, forget nothing. */
  function stop() {
    releaseAll();
    releaseMomentary();
    lastSampleAtMs = 0;
    state.stale = false;
  }

  /** Full reset — used when the link is re-established from scratch. */
  function reset() {
    stop();
    armed = false;
    brakeArmed = false;
    flapsArmed = false;
    lastThrottle = null;
    lastMixture = null;
    lastTrim = null;
    lastBrake = null;
    lastFlapsButton = null;
    lastMagnetosButton = null;
    lastFuelButton = null;
    lastEncoderPos = null;
    lastEncoderButton = null;
    encoderButtonArmed = false;
    for (const k of Object.keys(lastLevel)) lastLevel[k] = null;
    holding = { elevator: false, aileron: false, rudder: false };
    Object.assign(state, {
      armed: false, brakeArmed: false, flapsArmed: false, stale: false,
      sampleCount: 0, lastSample: null, applied: null, notices: [],
    });
  }

  return {
    apply, tick, stop, reset, state,
    /** Diagnostics only. */
    holdsAny: () => ['elevator', 'aileron', 'rudder'].some((a) => holdsAxis(a, owner)),
  };
}
