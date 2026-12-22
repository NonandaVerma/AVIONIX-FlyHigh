/**
 * UNIT TESTS — external hardware safety rules.
 *
 * Every test here corresponds to a way the hardware link could break the
 * simulator for someone flying on the keyboard, or command something the pilot
 * did not ask for. None of them needs a broker, a network or a browser.
 *
 *   node --test "scripts/hardware-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createHardwareMapper, parseControlSample, HARDWARE_OWNER,
  AXIS_DEADZONE, THROTTLE_CHANGE_THRESHOLD, WATCHDOG_MS,
} from '../../../src/controls/hardwareMapper.js';
import { axisOwners, claimAxis, releaseAxis, ownsAxis } from '../../../src/controls/axisOwnership.js';

/** A mapper with a fake clock and a recording `setControls`. */
function harness() {
  const writes = [];
  let clock = 1_000_000;
  const mapper = createHardwareMapper({
    setControls: (patch) => writes.push({ ...patch }),
    now: () => clock,
  });
  return {
    mapper, writes,
    advance: (ms) => { clock += ms; },
    last: () => writes[writes.length - 1] ?? null,
    reset() { writes.length = 0; },
  };
}

/** The live Velxio payload shape, as observed on 2026-12-22. */
const sample = (o = {}) => ({ roll: 0, pitch: 0, throttle: 0, brake: 0, ...o });

test.beforeEach(() => {
  for (const a of ['elevator', 'aileron', 'rudder']) releaseAxis(a, axisOwners()[a]);
});

// ── Parsing ────────────────────────────────────────────────────────────────

test('the original four-control Velxio payload still parses correctly', () => {
  const s = parseControlSample('{"roll":-0.083,"pitch":-0.083,"throttle":0.000,"brake":1}');
  assert.equal(s.roll, -0.083);
  assert.equal(s.pitch, -0.083);
  assert.equal(s.throttle, 0);
  assert.equal(s.brake, 1);
  // Tier-2 controls absent means "this panel has no such control", NOT zero.
  // Defaulting mixture to 0 here would cut the engine of anyone still running
  // the original sketch.
  for (const k of ['rudder', 'mixture', 'elevatorTrim', 'flapsButton']) {
    assert.equal(s[k], undefined, `${k} is undefined when the panel does not publish it`);
  }
});

test('the expanded eight-control payload parses every field', () => {
  const s = parseControlSample(
    '{"roll":0.100,"pitch":-0.200,"throttle":0.500,"brake":0,'
    + '"rudder":-0.300,"mixture":0.900,"elevatorTrim":0.150,"flapsButton":1}',
  );
  assert.equal(s.rudder, -0.3);
  assert.equal(s.mixture, 0.9);
  assert.equal(s.elevatorTrim, 0.15);
  assert.equal(s.flapsButton, 1);
});

test('values outside their range are clamped, not trusted', () => {
  const s = parseControlSample({ roll: 2.5, pitch: -9, throttle: 7, brake: 1 });
  assert.equal(s.roll, 1, 'roll clamps to +1');
  assert.equal(s.pitch, -1, 'pitch clamps to -1');
  assert.equal(s.throttle, 1, 'throttle clamps to 1');
});

test('malformed input returns null rather than a zero-filled sample', () => {
  // This distinction matters: all-zeros is a VALID command (sticks centred,
  // throttle closed). Synthesising it from a parse failure would command the
  // aircraft on the strength of a corrupt message.
  assert.equal(parseControlSample('not json'), null);
  assert.equal(parseControlSample('{"roll":1}'), null, 'a partial payload is not usable');
  assert.equal(parseControlSample({ roll: 'x', pitch: 0, throttle: 0 }), null);
  assert.equal(parseControlSample({ roll: NaN, pitch: 0, throttle: 0 }), null);
  assert.equal(parseControlSample(null), null);
});

test('brake is coerced to exactly 0 or 1', () => {
  assert.equal(parseControlSample(sample({ brake: 1 })).brake, 1);
  assert.equal(parseControlSample(sample({ brake: 0 })).brake, 0);
  assert.equal(parseControlSample(sample({ brake: true })).brake, 1);
});

// ── Startup safety ─────────────────────────────────────────────────────────

/**
 * THE most important test in this file.
 *
 * Velxio potentiometers initialise at 0, which the sketch normalises to -1.0.
 * Applying that on connect commands full nose-down and full left bank before
 * the pilot has touched anything.
 */
test('uncentred sticks on connect do NOT command full deflection', () => {
  const h = harness();
  h.mapper.apply(sample({ roll: -1, pitch: -1 }));

  assert.equal(h.writes.length, 0, 'nothing at all was commanded');
  assert.equal(h.mapper.state.armed, false);
  assert.match(h.mapper.state.notices[0], /centre/i, 'and the pilot is told why');
});

test('the axes arm once the sticks are seen near centre, and work thereafter', () => {
  const h = harness();
  h.mapper.apply(sample({ roll: -1, pitch: -1 }));   // ignored
  h.mapper.apply(sample({ roll: 0.02, pitch: -0.01 })); // centred -> arms
  assert.equal(h.mapper.state.armed, true);

  h.reset();
  h.mapper.apply(sample({ roll: 0.5, pitch: -0.4 }));
  assert.equal(h.last().aileron, 0.5);
  assert.equal(h.last().elevator, -0.4);
});

test('the brake is ignored until it has been seen released at least once', () => {
  // Observed live: the published stream read "brake":1 on every message.
  // Honouring that on connect would lock the wheel brakes on.
  const h = harness();
  for (let i = 0; i < 5; i++) h.mapper.apply(sample({ brake: 1 }));

  assert.ok(!h.writes.some((w) => 'brake' in w), 'brake was never commanded');
  assert.equal(h.mapper.state.brakeArmed, false);
  assert.match(h.mapper.state.notices.join(' '), /PRESSED continuously/i);

  h.mapper.apply(sample({ brake: 0 }));   // arms it
  h.reset();
  h.mapper.apply(sample({ brake: 1 }));
  assert.equal(h.last().brake, 1, 'and now a real press is honoured');
});

test('a half-open throttle on connect does not slam the throttle open', () => {
  const h = harness();
  h.mapper.apply(sample({ roll: 0, pitch: 0, throttle: 0.6 }));
  assert.ok(!h.writes.some((w) => 'throttle' in w),
    'the first sample only commands throttle if the knob is closed');

  h.mapper.apply(sample({ throttle: 0.62 }));
  assert.equal(h.last().throttle, 0.62, 'once the knob MOVES it takes effect');
});

// ── Keyboard coexistence ───────────────────────────────────────────────────

/**
 * The regression this whole design exists to prevent: hardware connected but
 * untouched must not stop someone flying with W/S/A/D.
 */
test('an idle hardware panel leaves the keyboard completely free', () => {
  const h = harness();
  h.mapper.apply(sample());        // arms, everything centred
  h.reset();

  for (let i = 0; i < 50; i++) h.mapper.apply(sample({ roll: 0.001, pitch: -0.002 }));

  assert.equal(h.writes.length, 0, '50 idle samples wrote nothing at all');
  assert.equal(axisOwners().elevator, null, 'elevator is unowned');
  assert.equal(axisOwners().aileron, null, 'aileron is unowned');
  assert.ok(ownsAxis('elevator', 'keyboard'), 'so the keyboard may drive it');
});

test('an idle throttle knob does not fight the keyboard or the HUD slider', () => {
  // Throttle is NOT arbitrated by axisOwnership, so the change threshold is
  // the only thing stopping 30 writes a second from erasing every other input.
  const h = harness();
  h.mapper.apply(sample({ throttle: 0 }));
  h.reset();

  for (let i = 0; i < 40; i++) h.mapper.apply(sample({ throttle: 0.004 }));
  assert.equal(h.writes.length, 0, 'jitter below the threshold is ignored entirely');

  h.mapper.apply(sample({ throttle: 0.2 }));
  assert.equal(h.last().throttle, 0.2, 'a real movement still gets through');
});

test('moving the stick claims the axis, and centring hands it straight back', () => {
  const h = harness();
  h.mapper.apply(sample());
  h.mapper.apply(sample({ roll: 0.7 }));
  assert.equal(axisOwners().aileron, HARDWARE_OWNER, 'claimed while deflected');

  h.reset();
  h.mapper.apply(sample({ roll: 0.01 }));
  assert.equal(h.last().aileron, 0, 'commanded to exactly zero once');
  assert.equal(axisOwners().aileron, null, 'and released');
});

test('the deadzone is respected on both sides of centre', () => {
  const h = harness();
  h.mapper.apply(sample());
  h.reset();

  h.mapper.apply(sample({ roll: AXIS_DEADZONE * 0.9 }));
  assert.equal(h.writes.length, 0, 'inside the deadzone, nothing is written');

  h.mapper.apply(sample({ roll: AXIS_DEADZONE * 1.5 }));
  assert.ok('aileron' in h.last(), 'outside it, the axis is driven');
});

// ── Tier 2: rudder, mixture, trim, flaps ───────────────────────────────────

test('rudder is arbitrated exactly like the other two axes', () => {
  const h = harness();
  h.mapper.apply(sample());
  h.reset();

  h.mapper.apply(sample({ rudder: 0.6 }));
  assert.equal(h.last().rudder, 0.6);
  assert.equal(axisOwners().rudder, HARDWARE_OWNER, 'claimed while deflected');

  h.reset();
  h.mapper.apply(sample({ rudder: 0.01 }));
  assert.equal(h.last().rudder, 0, 'commanded to zero once on centring');
  assert.equal(axisOwners().rudder, null, 'then handed back to the keyboard');
});

/**
 * THE dangerous one. An untouched Velxio pot reads 0, and 0 mixture is ENGINE
 * OFF. Writing it on connect would cut the engine of someone already flying.
 */
test('mixture is never commanded on connect, only on movement', () => {
  const h = harness();
  h.mapper.apply(sample({ mixture: 0 }));
  assert.ok(!h.writes.some((w) => 'mixture' in w),
    'a mixture pot sitting at ZERO must not cut the engine on connect');

  h.mapper.apply(sample({ mixture: 0.004 }));
  assert.ok(!h.writes.some((w) => 'mixture' in w), 'jitter is ignored');

  h.mapper.apply(sample({ mixture: 0.9 }));
  assert.equal(h.last().mixture, 0.9, 'a real movement takes effect');
});

test('elevator trim follows the same baseline-then-movement rule', () => {
  const h = harness();
  h.mapper.apply(sample({ elevatorTrim: -1 }));
  assert.ok(!h.writes.some((w) => 'elevatorTrim' in w), 'no command on connect');

  h.mapper.apply(sample({ elevatorTrim: 0.2 }));
  assert.equal(h.last().elevatorTrim, 0.2);
});

test('the flaps button cycles ONCE per press, not continuously while held', () => {
  let cycles = 0;
  const writes = [];
  let clock = 1_000_000;
  const mapper = createHardwareMapper({
    setControls: (p) => writes.push(p),
    cycleFlaps: () => { cycles++; },
    now: () => clock,
  });

  mapper.apply(sample({ flapsButton: 0 }));          // arm
  assert.equal(cycles, 0);

  mapper.apply(sample({ flapsButton: 1 }));          // rising edge
  assert.equal(cycles, 1, 'one press, one detent');

  for (let i = 0; i < 30; i++) mapper.apply(sample({ flapsButton: 1 }));
  assert.equal(cycles, 1, 'holding the button does NOT cycle 30 more times');

  mapper.apply(sample({ flapsButton: 0 }));
  mapper.apply(sample({ flapsButton: 1 }));
  assert.equal(cycles, 2, 'release then press cycles again');
});

test('a flaps button stuck at pressed is ignored, and says so', () => {
  // Exactly the fault seen on the brake button: both wires on the same row of
  // a 4-pin tactile switch, so the pin is permanently tied to GND.
  let cycles = 0;
  const mapper = createHardwareMapper({
    setControls: () => {}, cycleFlaps: () => { cycles++; }, now: () => 1,
  });
  for (let i = 0; i < 10; i++) mapper.apply(sample({ flapsButton: 1 }));
  assert.equal(cycles, 0, 'never cycles the flaps');
  assert.match(mapper.state.notices.join(' '), /Flaps button reads PRESSED/i);
});

test('a panel without the Tier-2 controls is completely unaffected', () => {
  // The original four-control sketch must keep working byte-for-byte.
  const h = harness();
  h.mapper.apply(sample());
  h.reset();
  h.mapper.apply(sample({ roll: 0.5 }));

  const keys = Object.keys(h.last());
  assert.ok(keys.includes('aileron'));
  for (const k of ['rudder', 'mixture', 'elevatorTrim']) {
    assert.ok(!keys.includes(k), `${k} is never written when the panel omits it`);
  }
});

test('the watchdog releases the rudder too', () => {
  const h = harness();
  h.mapper.apply(sample());
  h.mapper.apply(sample({ roll: 0.8, pitch: 0.6, rudder: 0.7 }));
  assert.equal(axisOwners().rudder, HARDWARE_OWNER);

  h.advance(WATCHDOG_MS + 1);
  h.mapper.tick();
  assert.equal(axisOwners().rudder, null, 'all three axes are released, not just two');
});

// ── Watchdog and disconnect ────────────────────────────────────────────────

test('a dead link releases the axes instead of freezing the last command', () => {
  const h = harness();
  h.mapper.apply(sample());
  h.mapper.apply(sample({ roll: 0.8, pitch: 0.6 }));
  assert.equal(axisOwners().aileron, HARDWARE_OWNER);

  h.advance(WATCHDOG_MS + 1);
  assert.equal(h.mapper.tick(), true, 'the watchdog fires');
  assert.equal(axisOwners().aileron, null, 'aileron released');
  assert.equal(axisOwners().elevator, null, 'elevator released');
  assert.equal(h.mapper.state.stale, true);
});

test('the watchdog fires once, not on every tick', () => {
  const h = harness();
  h.mapper.apply(sample());
  h.advance(WATCHDOG_MS + 1);
  assert.equal(h.mapper.tick(), true);
  assert.equal(h.mapper.tick(), false, 'already handled; no repeated releases');
});

test('a dropped link never leaves the wheel brakes latched on', () => {
  const h = harness();
  h.mapper.apply(sample({ brake: 0 }));   // arm
  h.mapper.apply(sample({ brake: 1 }));
  assert.equal(h.last().brake, 1);

  h.reset();
  h.advance(WATCHDOG_MS + 1);
  h.mapper.tick();
  assert.equal(h.last().brake, 0, 'the brake is explicitly released');
});

test('stop() hands every axis back and clears the brake', () => {
  const h = harness();
  h.mapper.apply(sample({ brake: 0 }));
  h.mapper.apply(sample({ roll: 0.9, pitch: 0.9, brake: 1 }));
  h.reset();

  h.mapper.stop();
  assert.equal(axisOwners().aileron, null);
  assert.equal(axisOwners().elevator, null);
  assert.equal(h.last().brake, 0);
});

test('reset() re-arms from scratch, so a reconnect is as safe as a first connect', () => {
  const h = harness();
  h.mapper.apply(sample());               // armed
  assert.equal(h.mapper.state.armed, true);

  h.mapper.reset();
  assert.equal(h.mapper.state.armed, false);
  h.reset();

  h.mapper.apply(sample({ roll: -1, pitch: -1 }));
  assert.equal(h.writes.length, 0, 'uncentred sticks are ignored again after a reset');
});

test('releasing an axis never steals one owned by something else', () => {
  const h = harness();
  h.mapper.apply(sample());
  h.mapper.apply(sample({ roll: 0.8 }));     // hardware holds aileron
  claimAxis('aileron', 'keyboard');          // keyboard takes over mid-flight

  h.mapper.stop();
  assert.equal(axisOwners().aileron, 'keyboard',
    'the keyboard keeps the axis it claimed — releaseAxis is owner-checked');
});
