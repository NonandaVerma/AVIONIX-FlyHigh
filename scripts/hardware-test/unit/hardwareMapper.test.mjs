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
  AXIS_DEADZONE, THROTTLE_CHANGE_THRESHOLD, WATCHDOG_MS, HEADING_BUG_DEG_PER_DETENT,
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
  assert.match(h.mapper.state.notices[0], /roll -1\.00/, 'naming the offending axis and its value');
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

test('the arming notice names ONLY the axis that is actually off-centre', () => {
  // Taken from a real panel log: roll was centred, pitch was not. Telling the
  // pilot to "centre roll and pitch" when roll is already centred is useless.
  const h = harness();
  h.mapper.apply(sample({ roll: 0.13, pitch: 0.82 }));
  const n = h.mapper.state.notices.join(' ');
  assert.match(n, /pitch 0\.82/, 'pitch is named');
  assert.ok(!/roll/.test(n), 'roll is NOT named, because it is already centred');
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

// ── Tier 3: cockpit switches, magnetos, starter, fuel selector ─────────────

/** A mapper that also records magneto / fuel-selector cycles. */
function tier3() {
  const writes = []; let mags = 0; let fuel = 0; let clock = 1_000_000;
  const mapper = createHardwareMapper({
    setControls: (p) => writes.push({ ...p }),
    cycleMagnetos: () => { mags++; },
    cycleFuelSelector: () => { fuel++; },
    now: () => clock,
  });
  return { mapper, writes, last: () => writes[writes.length - 1] ?? null,
    counts: () => ({ mags, fuel }), reset() { writes.length = 0; } };
}

test('slide switches mirror their LEVEL straight to the aircraft', () => {
  const h = tier3();
  h.mapper.apply(sample({ masterSwitch: 1, avionicsSwitch: 0, parkingBrake: 1 }));
  const all = Object.assign({}, ...h.writes);
  assert.equal(all.master, 1, 'battery master follows the switch');
  assert.equal(all.parkingBrake, 1, 'parking brake follows the switch');

  h.reset();
  h.mapper.apply(sample({ masterSwitch: 0 }));
  assert.equal(h.last().master, 0, 'and turning it off turns it off');
});

/**
 * A switch position is NOT ambiguous the way an untouched potentiometer is.
 * If it reads ON, the pilot physically moved it — so unlike the levers, a
 * switch is honoured on the very first sample. That is the point of a switch.
 */
test('a switch already ON is honoured on connect, unlike a lever', () => {
  const h = tier3();
  h.mapper.apply(sample({ masterSwitch: 1 }));
  assert.equal(Object.assign({}, ...h.writes).master, 1);
});

test('an unchanged switch is not rewritten on every message', () => {
  const h = tier3();
  h.mapper.apply(sample({ masterSwitch: 1 }));
  h.reset();
  for (let i = 0; i < 30; i++) h.mapper.apply(sample({ masterSwitch: 1 }));
  assert.equal(h.writes.length, 0, 'so the keyboard M can still toggle it');
});

test('magnetos and fuel selector cycle once per press, not while held', () => {
  const h = tier3();
  h.mapper.apply(sample({ magnetosButton: 0, fuelSelectorButton: 0 }));
  h.mapper.apply(sample({ magnetosButton: 1, fuelSelectorButton: 1 }));
  assert.deepEqual(h.counts(), { mags: 1, fuel: 1 }, 'one press, one position');

  for (let i = 0; i < 20; i++) h.mapper.apply(sample({ magnetosButton: 1, fuelSelectorButton: 1 }));
  assert.deepEqual(h.counts(), { mags: 1, fuel: 1 }, 'holding does not keep cycling');

  h.mapper.apply(sample({ magnetosButton: 0, fuelSelectorButton: 0 }));
  h.mapper.apply(sample({ magnetosButton: 1, fuelSelectorButton: 1 }));
  assert.deepEqual(h.counts(), { mags: 2, fuel: 2 }, 'release then press cycles again');
});

/**
 * THE one that would burn out a starter. Cranking is something you HOLD —
 * `I` held on the keyboard. An edge-triggered starter would latch on after a
 * single press and never stop.
 */
test('the starter is a LEVEL: it cranks while held and stops on release', () => {
  const h = tier3();
  h.mapper.apply(sample({ starterButton: 0 }));
  h.reset();

  h.mapper.apply(sample({ starterButton: 1 }));
  assert.equal(h.last().starter, 1, 'pressing cranks');

  h.reset();
  for (let i = 0; i < 10; i++) h.mapper.apply(sample({ starterButton: 1 }));
  assert.equal(h.writes.length, 0, 'holding does not re-issue it 10 times');

  h.mapper.apply(sample({ starterButton: 0 }));
  assert.equal(h.last().starter, 0, 'and RELEASING stops it — not latched on');
});

test('a panel without the Tier-3 switches is completely unaffected', () => {
  const h = tier3();
  h.mapper.apply(sample());
  h.reset();
  h.mapper.apply(sample({ roll: 0.5 }));
  const keys = Object.keys(h.last());
  for (const k of ['master', 'avionics', 'parkingBrake', 'starter']) {
    assert.ok(!keys.includes(k), `${k} is never written when the panel omits it`);
  }
  assert.deepEqual(h.counts(), { mags: 0, fuel: 0 });
});

test('the rotary encoder is parsed and surfaced, but drives nothing yet', () => {
  const s = parseControlSample(
    '{"roll":0,"pitch":0,"throttle":0,"encoderPosition":-7,"encoderButton":1}',
  );
  assert.equal(s.encoderPosition, -7, 'negative positions survive');
  assert.equal(s.encoderButton, 1);

  const h = tier3();
  h.mapper.apply(sample({ encoderPosition: 12, encoderButton: 1 }));
  const keys = Object.keys(Object.assign({}, ...h.writes, {}));
  assert.ok(!keys.some((k) => /encoder/i.test(k)),
    'it is displayed for the pilot but intentionally commands nothing until mapped');
});

// ── Rotary encoder -> heading bug ──────────────────────────────────────────

/** A mapper that records heading-bug calls. */
function encoderRig() {
  const writes = []; const bug = []; let syncs = 0; let clock = 1_000_000;
  const mapper = createHardwareMapper({
    setControls: (p) => writes.push({ ...p }),
    adjustHeadingBug: (d) => bug.push(d),
    syncHeadingBug: () => { syncs++; },
    now: () => clock,
  });
  return { mapper, writes, bug, syncs: () => syncs,
    advance: (ms) => { clock += ms; },
    last: () => writes[writes.length - 1] ?? null, reset() { writes.length = 0; } };
}

/**
 * `encoderPosition` is an ABSOLUTE counter the ESP32 has been accumulating
 * since it booted — a real log opened at 3, and it could as easily be -47.
 * Treating the first reading as a delta would swing the bug 15 degrees (or
 * 235) the instant the link opens.
 */
test('the encoder baselines on connect and never moves the bug from it', () => {
  const h = encoderRig();
  h.mapper.apply(sample({ encoderPosition: 47 }));
  assert.deepEqual(h.bug, [], 'a non-zero counter on connect moves nothing');

  h.mapper.apply(sample({ encoderPosition: 48 }));
  assert.deepEqual(h.bug, [HEADING_BUG_DEG_PER_DETENT], 'one detent, one step');
});

test('turning the knob moves the bug by detents, in both directions', () => {
  const h = encoderRig();
  h.mapper.apply(sample({ encoderPosition: 0 }));       // baseline
  h.mapper.apply(sample({ encoderPosition: 3 }));        // +3 detents
  h.mapper.apply(sample({ encoderPosition: 1 }));        // -2 detents
  assert.deepEqual(h.bug, [3 * HEADING_BUG_DEG_PER_DETENT, -2 * HEADING_BUG_DEG_PER_DETENT]);
});

test('the step size matches the , and . keys exactly', () => {
  // A knob and a keyboard that move the bug at different rates is worse than
  // one that moves slowly. InputManager.js uses +/-5.
  assert.equal(HEADING_BUG_DEG_PER_DETENT, 5);
});

test('a stationary knob does not touch the bug', () => {
  const h = encoderRig();
  h.mapper.apply(sample({ encoderPosition: 10 }));
  for (let i = 0; i < 40; i++) h.mapper.apply(sample({ encoderPosition: 10 }));
  assert.deepEqual(h.bug, [], '40 identical samples move it not at all');
});

test('the encoder button syncs the bug once per press, armed on release', () => {
  const h = encoderRig();
  // A KY-040 SW line that is not wired reads permanently pressed; it must not
  // re-sync the bug on every message.
  for (let i = 0; i < 5; i++) h.mapper.apply(sample({ encoderButton: 1 }));
  assert.equal(h.syncs(), 0, 'never syncs until seen released');

  h.mapper.apply(sample({ encoderButton: 0 }));          // arms
  h.mapper.apply(sample({ encoderButton: 1 }));
  assert.equal(h.syncs(), 1, 'one press, one sync');

  for (let i = 0; i < 20; i++) h.mapper.apply(sample({ encoderButton: 1 }));
  assert.equal(h.syncs(), 1, 'holding does not keep syncing');

  h.mapper.apply(sample({ encoderButton: 0 }));
  h.mapper.apply(sample({ encoderButton: 1 }));
  assert.equal(h.syncs(), 2);
});

test('a panel with no encoder is completely unaffected', () => {
  const h = encoderRig();
  h.mapper.apply(sample());
  h.mapper.apply(sample({ roll: 0.5 }));
  assert.deepEqual(h.bug, []);
  assert.equal(h.syncs(), 0);
});

test('reconnecting re-baselines the encoder', () => {
  const h = encoderRig();
  h.mapper.apply(sample({ encoderPosition: 5 }));
  h.mapper.apply(sample({ encoderPosition: 6 }));
  assert.equal(h.bug.length, 1);

  h.mapper.reset();
  h.mapper.apply(sample({ encoderPosition: 99 }));
  assert.equal(h.bug.length, 1, 'a wildly different counter after reset moves nothing');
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

/**
 * The more dangerous sibling of the brake case. The starter is a LEVEL that
 * cranks while held, so a Wi-Fi drop mid-start would leave the motor engaged
 * with nothing left to send the release.
 */
test('a dropped link never leaves the STARTER cranking', () => {
  const h = encoderRig();
  h.mapper.apply(sample({ starterButton: 0 }));
  h.mapper.apply(sample({ starterButton: 1 }));
  assert.equal(h.last().starter, 1, 'cranking');

  h.reset();
  h.advance(WATCHDOG_MS + 1);
  assert.equal(h.mapper.tick(), true);
  assert.equal(h.last().starter, 0, 'the watchdog explicitly releases it');
});

test('disconnecting mid-start also releases the starter', () => {
  const h = encoderRig();
  h.mapper.apply(sample({ starterButton: 0 }));
  h.mapper.apply(sample({ starterButton: 1 }));
  h.reset();

  h.mapper.stop();
  assert.equal(h.last().starter, 0);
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

// ── abrupt loss must not strand a control surface ───────────────────────────
/*
  REGRESSION. `driveAxis` centres an axis when the stick is moved back to the
  middle, so a NORMAL release was always handled. These cover the ABRUPT
  losses — watchdog, disconnect, unplug — which can all happen at full
  deflection and used only to drop the ownership claim.

  Found by a browser test reading `aileron 0.800, owner null` after a yoke was
  unplugged: ownership had been handed back correctly, which was all the
  original assertion checked, while the aeroplane was still being commanded
  into a turn by a device that no longer existed.
*/

test('the watchdog centres the surfaces it was holding, not just the claim', () => {
  const h = harness();
  h.mapper.apply(sample());                        // arm
  h.mapper.apply(sample({ roll: 0.8, pitch: -0.6 }));
  h.reset();

  h.advance(WATCHDOG_MS + 100);
  assert.equal(h.mapper.tick(), true, 'the watchdog fired');

  const centred = Object.assign({}, ...h.writes);
  assert.equal(centred.aileron, 0, 'aileron centred');
  assert.equal(centred.elevator, 0, 'elevator centred');
  assert.notEqual(axisOwners().aileron, HARDWARE_OWNER, 'and the claim released');
});

test('stop() centres the surfaces it was holding', () => {
  const h = harness();
  h.mapper.apply(sample());
  h.mapper.apply(sample({ roll: -0.9 }));
  h.reset();

  h.mapper.stop();
  assert.equal(h.last().aileron, 0, 'the surface did not stay hard over');
});

test('but it never centres an axis the pilot has already taken', () => {
  const h = harness();
  h.mapper.apply(sample());
  h.mapper.apply(sample({ roll: 0.8 }));
  claimAxis('aileron', 'keyboard');                // the pilot takes over
  h.reset();

  h.mapper.stop();

  const touched = h.writes.some((w) => 'aileron' in w);
  assert.equal(touched, false,
    'writing zero here would stamp on the input the pilot is actively making');
  assert.equal(axisOwners().aileron, 'keyboard');
});
