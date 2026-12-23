/**
 * UNIT TESTS — USB game controllers (yoke, joystick, rudder pedals).
 *
 * There is no physical device yet, so every test here drives a SYNTHETIC
 * Gamepad snapshot through the real adapter and the real mapper. That proves
 * the architecture — merge rules, ownership, disconnect safety, coexistence
 * with the MQTT link — without owning hardware, which is the entire point of
 * building this layer before buying anything.
 *
 * What it deliberately does NOT prove: that any particular yoke reports its
 * axes in the order `DEFAULT_BINDING` assumes. Nothing can prove that without
 * the device, which is exactly why calibration is not built yet.
 *
 *   node --test "scripts/hardware-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createGamepadAdapter, mergePads, readAxis, GAMEPAD_STATUS, DEFAULT_BINDING,
} from '../../../src/controls/gamepadAdapter.js';
import {
  createHardwareMapper, GAMEPAD_OWNER, HARDWARE_OWNER, GAMEPAD_AXIS_DEADZONE,
} from '../../../src/controls/hardwareMapper.js';
import { axisOwners, releaseAxis, claimAxis } from '../../../src/controls/axisOwnership.js';

/**
 * A synthetic Gamepad snapshot.
 *
 * Shaped like the real thing: `buttons` is an array of objects with a
 * `pressed` flag, not an array of numbers, because that is the detail most
 * likely to be got wrong in an adapter written without a device to hand.
 */
function pad({ index = 0, id = 'Synthetic Yoke', axes = [0, 0, 0, -1], buttons = 4 } = {}) {
  return {
    index,
    id,
    connected: true,
    axes,
    buttons: Array.from({ length: buttons }, () => ({ pressed: false, value: 0 })),
  };
}

const press = (p, i) => {
  p.buttons[i] = { pressed: true, value: 1 };
  return p;
};

/** An adapter driven by an explicit list of pads and a manual clock. */
function harness({ pads = [pad()] } = {}) {
  const writes = [];
  let clock = 1_000_000;
  let current = pads;

  const adapter = createGamepadAdapter({
    setControlsImpl: (patch) => writes.push({ ...patch }),
    cycleFlapsImpl: () => writes.push({ _flapsCycled: true }),
    cycleMagnetosImpl: () => writes.push({ _magsCycled: true }),
    cycleFuelSelectorImpl: () => {},
    adjustHeadingBugImpl: () => {},
    syncHeadingBugImpl: () => {},
    getPads: () => current,
    // Never schedules: every test steps `poll()` by hand, so nothing races.
    schedule: () => null,
    cancel: () => {},
    now: () => clock,
  });

  return {
    adapter, writes,
    set: (next) => { current = next; },
    advance: (ms) => { clock += ms; },
    last: () => writes[writes.length - 1] ?? null,
    reset: () => { writes.length = 0; },
  };
}

test.afterEach(() => {
  for (const a of ['elevator', 'aileron', 'rudder']) releaseAxis(a, axisOwners()[a]);
});

// ── reading one axis ─────────────────────────────────────────────────────────

test('a missing axis reads undefined, not zero', () => {
  /*
    THE distinction this whole adapter rests on. A two-axis stick has no axis
    2; reporting 0 would command the rudder to neutral on every frame and lock
    both the pedals and the keyboard out of it permanently.
  */
  assert.equal(readAxis(pad({ axes: [0.5, 0.2] }), DEFAULT_BINDING.axes.rudder), undefined);
  assert.equal(readAxis(pad({ axes: [0.5, 0.2] }), DEFAULT_BINDING.axes.roll), 0.5);
});

test('a throttle lever is rescaled from lever travel to [0, 1]', () => {
  const spec = DEFAULT_BINDING.axes.throttle;       // invert + unipolar
  assert.equal(readAxis(pad({ axes: [0, 0, 0, 1] }), spec), 0, 'lever fully back -> closed');
  assert.equal(readAxis(pad({ axes: [0, 0, 0, -1] }), spec), 1, 'lever fully forward -> open');
  assert.equal(readAxis(pad({ axes: [0, 0, 0, 0] }), spec), 0.5, 'mid-travel -> half power');
});

test('out-of-range axis values are clamped, not trusted', () => {
  assert.equal(readAxis(pad({ axes: [2.5] }), DEFAULT_BINDING.axes.roll), 1);
  assert.equal(readAxis(pad({ axes: [NaN] }), DEFAULT_BINDING.axes.roll), undefined);
});

// ── merging several devices ──────────────────────────────────────────────────

test('a yoke and separate rudder pedals combine into one sample', () => {
  /*
    The realistic two-device setup. The pedals report four axes like every
    other device, but only the third means anything; its axes 0 and 1 sit at
    0. If the merge took "last device wins", whichever enumerated second would
    silently zero the other's inputs.
  */
  const yoke = pad({ index: 0, id: 'Yoke', axes: [0.7, -0.4, 0, -1] });
  const pedals = pad({ index: 1, id: 'Pedals', axes: [0, 0, 0.6, -1] });

  const s = mergePads([yoke, pedals]);
  assert.equal(s.roll, 0.7, 'roll came from the yoke');
  assert.equal(s.pitch, -0.4, 'pitch came from the yoke');
  assert.equal(s.rudder, 0.6, 'rudder came from the pedals');
});

test('an idle device never zeroes a commanded axis', () => {
  const active = pad({ index: 0, axes: [-0.8, 0, 0, -1] });
  const idle = pad({ index: 1, axes: [0, 0, 0, -1] });

  assert.equal(mergePads([active, idle]).roll, -0.8, 'order does not matter...');
  assert.equal(mergePads([idle, active]).roll, -0.8, '...in either direction');
});

test('a button pressed on any device counts as pressed', () => {
  const a = pad({ index: 0 });
  const b = press(pad({ index: 1 }), DEFAULT_BINDING.buttons.brake);
  assert.equal(mergePads([a, b]).brake, 1);
  assert.equal(mergePads([a, pad({ index: 1 })]).brake, 0);
});

test('fields no device provides are omitted rather than invented', () => {
  const twoAxis = pad({ axes: [0.3, 0.2], buttons: 2 });
  const s = mergePads([twoAxis]);
  assert.equal(s.rudder, undefined, 'no rudder axis -> no rudder field');
  assert.equal(s.starterButton, undefined, 'no button 2 -> no starter field');
  assert.equal(s.roll, 0.3);
});

test('no devices at all merges to null', () => {
  assert.equal(mergePads([]), null);
  assert.equal(mergePads([null, null]), null);
});

// ── the safety rules, inherited from the mapper ──────────────────────────────

test('a stick held off-centre at connect commands nothing until it is centred', () => {
  /*
    The same arming rule the MQTT link has, and it matters MORE here: a yoke
    resting against its stop, or a throttle quadrant left forward, is normal
    and must not command full deflection the instant the browser sees it.
  */
  const h = harness({ pads: [pad({ axes: [0.9, -0.9, 0, -1] })] });
  h.adapter.poll();
  assert.equal(h.writes.some((w) => 'aileron' in w), false, 'nothing commanded');
  assert.equal(h.adapter.snapshot().armed, false);
  assert.match(h.adapter.snapshot().notices[0], /roll 0.90 and pitch -0.90 on your USB controls/);

  h.set([pad({ axes: [0, 0, 0, -1] })]);
  h.adapter.poll();
  assert.equal(h.adapter.snapshot().armed, true, 'centring arms it');

  h.set([pad({ axes: [0.9, 0, 0, -1] })]);
  h.adapter.poll();
  assert.equal(h.last().aileron, 0.9, 'now it flies');
});

test('the gamepad uses its own deadzone, not the MQTT link\'s', () => {
  /*
    A sprung yoke self-centres far better than a loose pot, so sharing one
    constant would either leave the pot claiming its axis forever or throw
    away a yoke's authority near neutral. The value being configurable is the
    point; the specific number is not.
  */
  const h = harness({ pads: [pad({ axes: [0, 0, 0, -1] })] });
  h.adapter.poll();                                   // arm
  h.reset();

  const inside = GAMEPAD_AXIS_DEADZONE * 0.5;
  h.set([pad({ axes: [inside, 0, 0, -1] })]);
  h.adapter.poll();
  assert.equal(h.writes.some((w) => w.aileron === inside), false,
    'movement inside the deadzone is ignored');

  const outside = GAMEPAD_AXIS_DEADZONE * 2;
  h.set([pad({ axes: [outside, 0, 0, -1] })]);
  h.adapter.poll();
  assert.equal(h.last().aileron, outside, 'movement outside it flies');
});

test('the throttle is not commanded merely because a device connected', () => {
  /*
    Someone flying on the keyboard at cruise power who plugs in a joystick
    whose throttle lever is parked closed must not have the engine pulled to
    idle underneath them.
  */
  const h = harness({ pads: [pad({ axes: [0, 0, 0, 1] })] });   // lever fully back
  h.adapter.poll();
  h.adapter.poll();
  assert.equal(h.writes.some((w) => 'throttle' in w), false,
    'the lever position is baselined, not commanded');

  h.set([pad({ axes: [0, 0, 0, 0] })]);                          // lever MOVED
  h.adapter.poll();
  assert.equal(h.last().throttle, 0.5, 'moving it does command');
});

test('a momentary button cycles once per press, not once per frame', () => {
  const h = harness({ pads: [pad({ axes: [0, 0, 0, -1] })] });
  h.adapter.poll();                                   // arm + release-baseline

  const held = press(pad({ axes: [0, 0, 0, -1] }), DEFAULT_BINDING.buttons.flapsButton);
  h.set([held]);
  for (let i = 0; i < 10; i++) h.adapter.poll();      // held for ten frames

  const cycles = h.writes.filter((w) => w._flapsCycled).length;
  assert.equal(cycles, 1, 'ten frames of a held button is still one detent');
});

// ── losing a device ──────────────────────────────────────────────────────────

test('unplugging the last device releases every axis it was holding', () => {
  const h = harness({ pads: [pad({ axes: [0, 0, 0, -1] })] });
  h.adapter.poll();                                   // arm
  h.set([pad({ axes: [0.8, -0.7, 0.5, -1] })]);
  h.adapter.poll();
  assert.equal(axisOwners().aileron, GAMEPAD_OWNER, 'the gamepad is flying');

  h.set([]);                                          // cable pulled
  h.adapter.poll();

  assert.equal(h.adapter.snapshot().state, GAMEPAD_STATUS.ABSENT);
  for (const a of ['aileron', 'elevator', 'rudder']) {
    assert.notEqual(axisOwners()[a], GAMEPAD_OWNER, `${a} handed back`);
  }
});

test('a device yanked mid-crank stops the starter', () => {
  const h = harness({ pads: [pad({ axes: [0, 0, 0, -1] })] });
  h.adapter.poll();
  h.set([press(pad({ axes: [0, 0, 0, -1] }), DEFAULT_BINDING.buttons.starterButton)]);
  h.adapter.poll();
  assert.ok(h.writes.some((w) => w.starter === 1), 'cranking');

  h.set([]);
  h.adapter.poll();

  const last = h.writes.filter((w) => 'starter' in w).pop();
  assert.equal(last.starter, 0, 'the starter was released');
});

test('unplugging one of two devices keeps the other flying', () => {
  const yoke = pad({ index: 0, axes: [0, 0, 0, -1] });
  const pedals = pad({ index: 1, axes: [0, 0, 0, -1] });
  const h = harness({ pads: [yoke, pedals] });
  h.adapter.poll();                                   // arm

  h.set([pad({ index: 0, axes: [0.8, 0, 0, -1] })]);  // pedals gone, yoke still there
  h.adapter.poll();

  assert.equal(h.adapter.snapshot().state, GAMEPAD_STATUS.ACTIVE);
  assert.equal(h.last().aileron, 0.8, 'the surviving device still commands');
});

test('re-plugging a device re-arms from scratch', () => {
  /*
    Found by the browser control-path test, not by reasoning.

    Unplugging calls `mapper.stop()`, which releases the axes but deliberately
    forgets nothing — so `armed` survived. A yoke yanked mid-flight at full
    deflection and plugged back in still deflected would therefore command it
    the instant the browser saw the device, skipping the arming rule entirely.
  */
  const h = harness({ pads: [pad({ axes: [0, 0, 0, -1] })] });
  h.adapter.poll();
  assert.equal(h.adapter.snapshot().armed, true);

  h.set([]);                                          // unplugged
  h.adapter.poll();
  h.reset();

  h.set([pad({ axes: [0.9, -0.9, 0, -1] })]);         // back, still deflected
  h.adapter.poll();

  assert.equal(h.adapter.snapshot().armed, false, 'arming is not inherited');
  assert.equal(h.writes.some((w) => 'aileron' in w), false, 'and nothing was commanded');
});

test('re-plugging also re-baselines the throttle lever', () => {
  const h = harness({ pads: [pad({ axes: [0, 0, 0, -1] })] });   // lever forward
  h.adapter.poll();
  h.set([]);
  h.adapter.poll();
  h.reset();

  h.set([pad({ axes: [0, 0, 0, 1] })]);               // back, now parked CLOSED
  h.adapter.poll();
  assert.equal(h.writes.some((w) => 'throttle' in w), false,
    'the lever position is re-baselined, not read as a full-travel movement');
});

test('stop() releases everything and reports ABSENT', () => {
  const h = harness({ pads: [pad({ axes: [0, 0, 0, -1] })] });
  h.adapter.poll();
  h.set([pad({ axes: [0.8, 0, 0, -1] })]);
  h.adapter.poll();

  h.adapter.stop();

  assert.equal(h.adapter.snapshot().state, GAMEPAD_STATUS.ABSENT);
  assert.notEqual(axisOwners().aileron, GAMEPAD_OWNER);
});

// ── coexistence: the whole reason for a separate owner id ────────────────────

test('a gamepad and the MQTT link do not release each other\'s axes', () => {
  /*
    THE test that justifies parameterising `owner`.

    With a shared id, `releaseAxis` — which is owner-checked — would let the
    gamepad hand back an axis the MQTT panel was actively holding. The surface
    would then sit frozen at its last deflection with nothing left to move it,
    and nothing in either module would look wrong.
  */
  const mqttWrites = [];
  const mqtt = createHardwareMapper({
    setControls: (p) => mqttWrites.push(p),
    owner: HARDWARE_OWNER,
    now: () => 1_000_000,
  });

  mqtt.apply({ roll: 0, pitch: 0, throttle: 0, brake: 0 });          // arm
  mqtt.apply({ roll: 0.7, pitch: 0, throttle: 0, brake: 0 });        // MQTT holds aileron
  assert.equal(axisOwners().aileron, HARDWARE_OWNER);

  const h = harness({ pads: [pad({ axes: [0, 0, 0, -1] })] });
  h.adapter.poll();                                                   // gamepad arms, centred
  h.adapter.stop();                                                   // yoke unplugged

  assert.equal(axisOwners().aileron, HARDWARE_OWNER,
    'the MQTT panel still owns the axis it was holding');
});

test('a gamepad can take an axis from the keyboard, and give it back', () => {
  const h = harness({ pads: [pad({ axes: [0, 0, 0, -1] })] });
  h.adapter.poll();                                   // arm

  claimAxis('aileron', 'keyboard');
  h.set([pad({ axes: [0.8, 0, 0, -1] })]);
  h.adapter.poll();
  assert.equal(axisOwners().aileron, GAMEPAD_OWNER, 'moving the yoke takes the axis');

  h.set([pad({ axes: [0, 0, 0, -1] })]);              // released to centre
  h.adapter.poll();
  assert.notEqual(axisOwners().aileron, GAMEPAD_OWNER,
    'centring hands it straight back, so A/D work again');
  assert.equal(h.last().aileron, 0, 'and it commands exactly zero once on the way out');
});

test('a broken subscriber cannot kill the adapter', () => {
  const h = harness({ pads: [pad({ axes: [0, 0, 0, -1] })] });
  const good = [];
  h.adapter.subscribe(() => { throw new Error('a React render blew up'); });
  h.adapter.subscribe((s) => good.push(s.state));

  h.adapter.poll();
  h.set([pad({ axes: [0.8, 0, 0, -1] })]);
  h.adapter.poll();

  assert.ok(good.includes(GAMEPAD_STATUS.ACTIVE));
  assert.ok(h.writes.some((w) => w.aileron === 0.8), 'controls still written');
});
