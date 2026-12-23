/**
 * USB flight controls (yoke, joystick, rudder pedals) -> aircraft controls.
 *
 * The third input source, alongside the keyboard/mouse and the MQTT hardware
 * link. It deliberately reuses `hardwareMapper.js` rather than reimplementing
 * the safety rules: arming, deadzones, the throttle change threshold and the
 * watchdog are all properties of "an external device is commanding the
 * aircraft", not properties of MQTT.
 *
 *     navigator.getGamepads()  --poll on rAF-->  this file
 *         -> a control sample  --------------->  hardwareMapper
 *
 * ── WHY POLLING, AND NOT EVENTS ──
 * The Gamepad API has no axis-change event by design. `getGamepads()` returns
 * an immutable snapshot that must be re-read every frame; holding a reference
 * to a Gamepad object gives you a frozen one. So polling is not a shortcut
 * here, it is the only available mechanism.
 *
 * ── WHAT IS DELIBERATELY NOT HERE ──
 * There is no calibration UI — no min/centre/max, no inversion toggle, no
 * expo curve, no button remapping. Those are not hard to build; they are hard
 * to build CORRECTLY without a device to build them against. Every real yoke
 * has its own quirks (which axis is reversed, where the toe brakes rest, which
 * of the eight buttons the hat occupies), and a calibration screen designed
 * around a guess would have to be rewritten the moment real hardware arrived.
 * The binding table below is therefore data, and overridable, so adding that
 * layer later is a change of configuration rather than a change of design.
 */
import {
  createHardwareMapper, GAMEPAD_OWNER, GAMEPAD_AXIS_DEADZONE,
} from './hardwareMapper.js';
import { setControls, cycleFlaps, cycleMagnetos, getControl } from './aircraftControls.js';
import { FUEL_SELECTOR_LABELS, T } from '../simulation/telemetry.js';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { avionics } from '../instruments/avionicsState.js';

export const GAMEPAD_STATUS = {
  /** No device seen, or the API is unavailable in this browser. */
  ABSENT: 'ABSENT',
  /** At least one device connected and being polled. */
  ACTIVE: 'ACTIVE',
};

/**
 * The default binding, applied to every connected device.
 *
 * Chosen to match the near-universal layout of a twist joystick: the first two
 * axes are the stick, the third is twist (rudder), the fourth a throttle
 * lever. A dedicated yoke with separate pedals presents as two devices and is
 * handled by the merge rule below rather than by per-device configuration.
 *
 * `invert` exists because throttle levers disagree about which end is which
 * and there is no way to detect it: the API reports a number, not a meaning.
 */
export const DEFAULT_BINDING = {
  axes: {
    roll: { index: 0, invert: false },
    pitch: { index: 1, invert: false },
    rudder: { index: 2, invert: false },
    /*
      Throttle levers conventionally rest at -1 (closed) and push to +1, so
      the raw value is rescaled from [-1, 1] to [0, 1] rather than clamped.
      Clamping would throw away the entire lower half of the lever's travel.
    */
    throttle: { index: 3, invert: true, unipolar: true },
  },
  buttons: {
    brake: 0,
    flapsButton: 1,
    starterButton: 2,
    magnetosButton: 3,
  },
};

/** Live aircraft heading in degrees, exactly as `InputManager.js` reads it. */
const currentHeadingDeg = () => ((simulation.current?.[T.HEADING] ?? 0) * 180) / Math.PI;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Read one bound axis from a device snapshot.
 *
 * Returns `undefined` — not 0 — when the device has no such axis. The mapper
 * treats `undefined` as "this device has no such control" and 0 as "centred",
 * and conflating them would make a two-axis stick command the rudder to
 * neutral on every frame, locking the pedals and the keyboard out of it.
 */
export function readAxis(pad, spec) {
  if (!spec || !pad?.axes) return undefined;
  const raw = pad.axes[spec.index];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  const signed = spec.invert ? -raw : raw;
  // A unipolar control (throttle) occupies the full [-1, 1] travel of a lever
  // but means [0, 1] to the aircraft.
  if (spec.unipolar) return clamp((signed + 1) / 2, 0, 1);
  return clamp(signed, -1, 1);
}

const readButton = (pad, index) => {
  const b = pad?.buttons?.[index];
  if (!b) return undefined;
  return (typeof b === 'object' ? b.pressed : b > 0.5) ? 1 : 0;
};

/**
 * Collapse every connected device into a single control sample.
 *
 * ── THE MERGE RULE, AND WHY IT IS "LARGEST MAGNITUDE" ──
 * A realistic setup is a yoke AND a set of rudder pedals: two devices, each
 * reporting four axes, most of which are meaningless. The pedals' axis 0 sits
 * at 0 because nothing is bound to it; the yoke's axis 0 is the real roll
 * input. Taking the last device to report would let whichever enumerated
 * second silently zero the other.
 *
 * Taking the value furthest from neutral means an idle axis never overrides a
 * commanded one, which is the behaviour that makes two devices work without
 * asking the pilot to configure anything.
 *
 * The honest limitation: two devices both genuinely commanding the SAME axis
 * cannot both be honoured, and the quieter one is ignored. That is the point
 * at which per-device binding becomes necessary — and it needs real hardware
 * to design against, so it is deliberately not guessed at here.
 */
export function mergePads(pads, binding = DEFAULT_BINDING) {
  const live = pads.filter(Boolean);
  if (live.length === 0) return null;

  const sample = { roll: 0, pitch: 0, throttle: 0, brake: 0 };
  const seen = new Set(['roll', 'pitch', 'throttle', 'brake']);

  for (const name of Object.keys(binding.axes)) {
    const spec = binding.axes[name];
    let best;
    for (const pad of live) {
      const v = readAxis(pad, spec);
      if (v === undefined) continue;
      // Neutral for a unipolar control is its minimum, not zero-crossing.
      const distance = spec.unipolar ? v : Math.abs(v);
      const bestDistance = best === undefined
        ? -1 : (spec.unipolar ? best : Math.abs(best));
      if (distance > bestDistance) best = v;
    }
    if (best !== undefined) { sample[name] = best; seen.add(name); }
  }

  for (const [name, index] of Object.entries(binding.buttons)) {
    let pressed;
    for (const pad of live) {
      const v = readButton(pad, index);
      if (v === undefined) continue;
      // Any device pressing the button counts as pressed.
      pressed = (pressed ?? 0) || v;
    }
    if (pressed !== undefined) { sample[name] = pressed; seen.add(name); }
  }

  // Strip fields no connected device actually provides, so the mapper sees
  // `undefined` rather than a fabricated zero.
  for (const k of Object.keys(sample)) if (!seen.has(k)) delete sample[k];
  return sample;
}

export function createGamepadAdapter({
  setControlsImpl = setControls,
  cycleFlapsImpl = cycleFlaps,
  cycleMagnetosImpl = cycleMagnetos,
  cycleFuelSelectorImpl = () => {
    const current = Number(getControl('fuelSelector') ?? 3);
    setControls({ fuelSelector: (current + 1) % FUEL_SELECTOR_LABELS.length });
  },
  adjustHeadingBugImpl = (deltaDeg) => avionics.adjustHeadingBug(deltaDeg, currentHeadingDeg()),
  syncHeadingBugImpl = () => avionics.syncHeadingBug(currentHeadingDeg()),
  /** Injected for tests: returns an array of Gamepad-like snapshots. */
  getPads = () => (typeof navigator !== 'undefined' && navigator.getGamepads
    ? Array.from(navigator.getGamepads())
    : []),
  /** Injected for tests: the polling driver. */
  schedule = (fn) => (typeof requestAnimationFrame !== 'undefined'
    ? requestAnimationFrame(fn)
    : setTimeout(fn, 16)),
  cancel = (id) => (typeof cancelAnimationFrame !== 'undefined'
    ? cancelAnimationFrame(id)
    : clearTimeout(id)),
  binding = DEFAULT_BINDING,
  axisDeadzone = GAMEPAD_AXIS_DEADZONE,
  now = () => Date.now(),
} = {}) {
  const mapper = createHardwareMapper({
    setControls: setControlsImpl,
    cycleFlaps: cycleFlapsImpl,
    cycleMagnetos: cycleMagnetosImpl,
    cycleFuelSelector: cycleFuelSelectorImpl,
    adjustHeadingBug: adjustHeadingBugImpl,
    syncHeadingBug: syncHeadingBugImpl,
    /*
      A DISTINCT owner id from the MQTT link.

      Not cosmetic: `releaseAxis` is owner-checked, so if both sources shared
      an id, unplugging the yoke would release an axis the MQTT panel was
      actively holding and the surface would stay frozen at its last
      deflection with nothing left to move it.
    */
    owner: GAMEPAD_OWNER,
    deviceLabel: 'USB controls',
    axisDeadzone,
    now,
  });

  let frame = null;
  let running = false;
  const listeners = new Set();

  const status = {
    state: GAMEPAD_STATUS.ABSENT,
    /** `[{index, id, axes, buttons}]` — enough to identify a device in the UI. */
    devices: [],
    pollCount: 0,
    lastSample: null,
  };

  const snapshot = () => ({
    ...status,
    devices: status.devices.map((d) => ({ ...d })),
    armed: mapper.state.armed,
    notices: mapper.state.notices,
    applied: mapper.state.applied,
  });

  function emit() {
    const s = snapshot();
    for (const fn of listeners) {
      try { fn(s); } catch { /* a broken listener must not kill the link */ }
    }
  }

  function describe(pads) {
    return pads.filter(Boolean).map((p) => ({
      index: p.index, id: p.id, axes: p.axes?.length ?? 0, buttons: p.buttons?.length ?? 0,
    }));
  }

  /** One poll. Exposed so tests can step it deterministically. */
  function poll() {
    const pads = getPads();
    const connected = pads.filter(Boolean);
    const devices = describe(pads);
    const changed = devices.length !== status.devices.length
      || devices.some((d, i) => d.index !== status.devices[i]?.index);
    status.devices = devices;
    status.pollCount++;

    if (connected.length === 0) {
      if (status.state !== GAMEPAD_STATUS.ABSENT) {
        /*
          EVERY device gone mid-flight — the cable was pulled, or the browser
          lost the device. Let go of everything: axes back to the keyboard,
          brake released, starter stopped. Freezing the last commanded
          deflection is the one unacceptable outcome.
        */
        mapper.stop();
        status.state = GAMEPAD_STATUS.ABSENT;
        status.lastSample = null;
        emit();
      }
      return null;
    }

    if (status.state !== GAMEPAD_STATUS.ACTIVE) {
      /*
        A device has APPEARED where there was none. Start from scratch.

        `reset()`, not merely a state change: arming, the throttle baseline and
        every button's edge state must be re-established. Carrying them across
        would mean a yoke unplugged mid-flight at full deflection, and plugged
        back in still at full deflection, commanded it the instant the browser
        saw the device — the exact scenario the arming rule exists to prevent,
        reached by a route that skips it.

        The MQTT link already did this on reconnect; the two now behave the
        same way for the same reason.
      */
      mapper.reset();
      status.state = GAMEPAD_STATUS.ACTIVE;
      emit();
    } else if (changed) {
      emit();
    }

    const sample = mergePads(connected, binding);
    status.lastSample = sample;
    mapper.apply(sample);
    emit();
    return sample;
  }

  function loop() {
    if (!running) return;
    poll();
    frame = schedule(loop);
  }

  function onDisconnect() {
    /*
      `gamepaddisconnected` fires BEFORE `getGamepads()` drops the slot in some
      browsers, so this does not assume the poll will notice on its own. It
      polls immediately; if that was the last device, `poll()` releases
      everything. Waiting a frame would leave a yanked yoke commanding full
      deflection for up to 16 ms, which is survivable but pointless.
    */
    poll();
  }

  function start() {
    if (running) return;
    running = true;
    if (typeof window !== 'undefined') {
      window.addEventListener('gamepaddisconnected', onDisconnect);
      window.addEventListener('gamepadconnected', poll);
    }
    loop();
  }

  function stop() {
    running = false;
    if (frame !== null) { cancel(frame); frame = null; }
    if (typeof window !== 'undefined') {
      window.removeEventListener('gamepaddisconnected', onDisconnect);
      window.removeEventListener('gamepadconnected', poll);
    }
    mapper.stop();
    status.state = GAMEPAD_STATUS.ABSENT;
    status.devices = [];
    status.lastSample = null;
    emit();
  }

  function subscribe(fn) {
    listeners.add(fn);
    try { fn(snapshot()); } catch { /* see above */ }
    return () => listeners.delete(fn);
  }

  return {
    start, stop, poll, subscribe, snapshot, mapper,
    get active() { return status.state === GAMEPAD_STATUS.ACTIVE; },
  };
}

/** The application's single gamepad adapter. */
export const gamepadLink = createGamepadAdapter();

if (typeof window !== 'undefined') window.__gamepadLink = gamepadLink;
