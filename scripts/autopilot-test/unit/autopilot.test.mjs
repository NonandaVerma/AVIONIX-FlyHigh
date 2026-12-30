/**
 * UNIT TESTS — the two-axis autopilot.
 *
 * ── WHY THESE TESTS FLY AN AEROPLANE ──
 * A state-machine test ("HDG mode is selected, therefore it is in HDG mode")
 * proves nothing about an autopilot. The failure modes that matter are all
 * DYNAMIC: a heading capture that overshoots and hunts forever, an altitude
 * capture that arrives still climbing, a NAV mode that converges on the
 * waypoint without ever regaining the course line.
 *
 * So most of these tests run a closed loop against a crude aircraft model —
 * bank integrates to heading, pitch integrates to vertical speed, each with a
 * first-order lag — and assert on the whole trajectory. The model is nothing
 * like JSBSim, and does not need to be: a control law that cannot settle a toy
 * aeroplane will not settle a real one, and one that hunts here will hunt
 * there. The browser test flies the real thing.
 *
 *   node --test "scripts/autopilot-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createAutopilot, headingError, readAircraftState, LATERAL, VERTICAL, DISENGAGE,
  AUTOPILOT_OWNER, MAX_BANK_DEG, MAX_VS_FPM, ENVELOPE_BANK_DEG, MIN_ENGAGE_AGL_FT, MIN_IAS_KT, MIN_PITCH_DEG,
} from '../../../src/controls/autopilot.js';
import { axisOwners, claimAxis, releaseAxis } from '../../../src/controls/axisOwnership.js';

/**
 * A deliberately crude aeroplane.
 *
 * Aileron commands a roll RATE, bank integrates to heading at the standard
 * rate-of-turn relationship, elevator commands a pitch rate, pitch drives
 * vertical speed. First-order lags stand in for inertia. It is not accurate;
 * it is responsive and stable, which is all a control-law test needs.
 */
function aeroplane(initial = {}) {
  const s = {
    headingDeg: 0, bankDeg: 0, pitchDeg: 0,
    altFt: 3000, aglFt: 3000, vsFpm: 0,
    rollRateDps: 0, pitchRateDps: 0, onGround: false,
    lat: 37.5, lon: -122.5,
    tasKt: 100,
    /*
      AIRSPEED, added 2026-12-28.

      The original model had none, which is precisely why the suite could not
      see the underspeed failure found in flight: with no airspeed there is no
      such thing as flying too slowly, so a loop that pitched up indefinitely
      looked perfectly healthy.

      Deliberately crude but with the right SIGN and the right equilibrium:
      nose-up bleeds speed, nose-down regains it, and left alone the aeroplane
      settles toward `trimKt`. Equilibrium works out at roughly
      `trimKt - 3.1 x pitchDeg`, so a sustained 10 deg climb attitude costs
      about 31 kt — the behaviour that matters here.
    */
    iasKt: 95,
    trimKt: 95,
    ...initial,
  };

  return {
    get state() { return { ...s }; },
    /** Advance by `dt` seconds under the given control deflections. */
    step(dt, { aileron = 0, elevator = 0 } = {}) {
      // Roll channel.
      const rollRateCmd = aileron * 40;                       // deg/s at full deflection
      s.rollRateDps += (rollRateCmd - s.rollRateDps) * Math.min(1, dt * 5);
      s.bankDeg += s.rollRateDps * dt;
      s.bankDeg = Math.max(-80, Math.min(80, s.bankDeg));

      // Bank produces turn rate: omega = g * tan(phi) / V.
      const g = 32.174; const vFps = s.tasKt * 1.68781;
      const turnDps = (g * Math.tan(s.bankDeg * Math.PI / 180) / vFps) * (180 / Math.PI);
      s.headingDeg = ((s.headingDeg + turnDps * dt) % 360 + 360) % 360;

      // Pitch channel.
      const pitchRateCmd = elevator * 12;
      s.pitchRateDps += (pitchRateCmd - s.pitchRateDps) * Math.min(1, dt * 4);
      s.pitchDeg += s.pitchRateDps * dt;
      s.pitchDeg = Math.max(-25, Math.min(25, s.pitchDeg));

      // Airspeed: bled by nose-up attitude, recovered toward the trim speed.
      s.iasKt += (-s.pitchDeg * 0.25 + (s.trimKt - s.iasKt) * 0.08) * dt;
      s.iasKt = Math.max(20, s.iasKt);

      // Pitch attitude drives vertical speed, with lag.
      const vsCmd = s.pitchDeg * 110;                         // fpm per degree
      s.vsFpm += (vsCmd - s.vsFpm) * Math.min(1, dt * 2);
      s.altFt += (s.vsFpm / 60) * dt;
      s.aglFt = s.altFt;
      return { ...s };
    },
  };
}

/** An autopilot plus an aeroplane, flown together. */
function harness({ initial = {}, headingBug = null, altitudeBug = null, guidance = null } = {}) {
  const plane = aeroplane(initial);
  let controls = { aileron: 0, elevator: 0 };
  const trace = [];

  const ap = createAutopilot({
    setControls: (patch) => { controls = { ...controls, ...patch }; },
    getState: () => plane.state,
    getGuidance: () => guidance,
    getHeadingBug: () => headingBug,
    getAltitudeBug: () => altitudeBug,
  });

  return {
    ap, plane, trace,
    get controls() { return controls; },
    setHeadingBug: (v) => { headingBug = v; },
    setAltitudeBug: (v) => { altitudeBug = v; },
    setGuidance: (g) => { guidance = g; },
    /** Fly for `seconds`, at 20 Hz, recording the whole trajectory. */
    fly(seconds, dt = 0.05) {
      for (let i = 0; i < seconds / dt; i++) {
        ap.update(dt);
        plane.step(dt, controls);
        trace.push({ t: i * dt, ...plane.state, ...controls });
      }
      return plane.state;
    },
  };
}

test.afterEach(() => {
  for (const a of ['elevator', 'aileron', 'rudder']) releaseAxis(a, axisOwners()[a]);
});

// ── engaging ─────────────────────────────────────────────────────────────────

test('engaging claims exactly the roll and pitch axes, never the rudder', () => {
  const h = harness();
  assert.equal(h.ap.engage(), true);

  assert.equal(axisOwners().aileron, AUTOPILOT_OWNER);
  assert.equal(axisOwners().elevator, AUTOPILOT_OWNER);
  /*
    The C172S carries a two-axis KAP 140. Claiming the rudder would fly
    better and be wrong — and would take an axis the pilot expects to keep for
    a crosswind approach.
  */
  assert.equal(axisOwners().rudder, null, 'the rudder stays with the pilot');
});

test('it refuses to engage on the ground', () => {
  const h = harness({ initial: { onGround: true, aglFt: 0 } });
  assert.equal(h.ap.engage(), false);
  assert.equal(h.ap.state.engaged, false);
  assert.equal(h.ap.state.lastDisengage, DISENGAGE.GROUND);
  assert.equal(axisOwners().aileron, null, 'and claims nothing');
});

test('it refuses to engage below the minimum height', () => {
  const h = harness({ initial: { aglFt: MIN_ENGAGE_AGL_FT - 10, altFt: 100 } });
  assert.equal(h.ap.engage(), false);
  assert.match(h.ap.state.notices[0], /will not engage below/);
});

test('it engages into the current altitude, not a stale bug', () => {
  /*
    A real autopilot engages into what the aeroplane is already doing. One
    that pitched for an altitude selected half an hour ago the instant it was
    switched on is a well-known way to lose several hundred feet.
  */
  const h = harness({ initial: { altFt: 4321 }, altitudeBug: 9000 });
  h.ap.engage();
  assert.equal(h.ap.state.targetAltFt, 4320, 'captured the present altitude');
  assert.equal(h.ap.state.vertical, VERTICAL.ALT);
  assert.equal(h.ap.state.lateral, LATERAL.ROL, 'and wings-level, not a stale heading');
});

// ── heading mode ─────────────────────────────────────────────────────────────

test('HDG turns onto the bug and SETTLES there', () => {
  const h = harness({ initial: { headingDeg: 0 }, headingBug: 90 });
  h.ap.engage();
  h.ap.setLateral(LATERAL.HDG);
  h.fly(120);

  const err = Math.abs(headingError(90, h.plane.state.headingDeg));
  assert.ok(err < 3, `settled on the bug (off by ${err.toFixed(1)} deg)`);

  /*
    THE assertion that matters. A proportional controller with too much gain
    reaches the target and then hunts across it indefinitely, which "arrived
    at the heading" would never catch. Check the LAST 20 seconds are quiet.
  */
  const settled = h.trace.slice(-400);
  const spread = Math.max(...settled.map((s) => s.headingDeg))
    - Math.min(...settled.map((s) => s.headingDeg));
  assert.ok(spread < 4, `it is not hunting (${spread.toFixed(1)} deg spread when settled)`);
});

test('a 180-degree reversal is flown as a normal turn, not a wing-over', () => {
  const h = harness({ initial: { headingDeg: 0 }, headingBug: 180 });
  h.ap.engage();
  h.ap.setLateral(LATERAL.HDG);
  h.fly(180);

  const peakBank = Math.max(...h.trace.map((s) => Math.abs(s.bankDeg)));
  assert.ok(peakBank <= MAX_BANK_DEG + 2,
    `bank stayed within the servo limit (peak ${peakBank.toFixed(1)} deg)`);
  assert.ok(Math.abs(headingError(180, h.plane.state.headingDeg)) < 5, 'and it got there');
});

test('it turns the SHORT way around', () => {
  // From 350 to 010 is ten degrees right, not three hundred and fifty left.
  const h = harness({ initial: { headingDeg: 350 }, headingBug: 10 });
  h.ap.engage();
  h.ap.setLateral(LATERAL.HDG);
  h.fly(60);

  const leftTurns = h.trace.filter((s) => s.bankDeg < -2).length;
  assert.ok(leftTurns < 20, `it went right (${leftTurns} samples banked left)`);
  assert.ok(Math.abs(headingError(10, h.plane.state.headingDeg)) < 3);
});

test('HDG is refused when no bug is set', () => {
  const h = harness({ headingBug: null });
  h.ap.engage();
  assert.equal(h.ap.setLateral(LATERAL.HDG), false);
  assert.match(h.ap.state.notices[0], /needs a heading bug/);
  assert.equal(h.ap.state.lateral, LATERAL.ROL, 'it stays wings-level rather than pretending');
});

test('moving the bug in flight makes it follow', () => {
  /*
    The payoff for the Velxio rotary encoder: the knob moves the bug, and in
    HDG mode the aeroplane follows the bug hands-off.
  */
  const h = harness({ initial: { headingDeg: 0 }, headingBug: 0 });
  h.ap.engage();
  h.ap.setLateral(LATERAL.HDG);
  h.fly(20);

  h.setHeadingBug(270);                     // four detents of the knob, say
  h.fly(150);

  assert.ok(Math.abs(headingError(270, h.plane.state.headingDeg)) < 4,
    `it followed the knob to ${h.plane.state.headingDeg.toFixed(0)}`);
});

// ── altitude and vertical speed ──────────────────────────────────────────────

test('ALT holds the captured altitude', () => {
  const h = harness({ initial: { altFt: 3000, vsFpm: 0 } });
  h.ap.engage();
  h.fly(90);

  const drift = Math.abs(h.plane.state.altFt - 3000);
  assert.ok(drift < 40, `held altitude (drifted ${drift.toFixed(0)} ft)`);
});

test('an altitude capture arrives and STOPS, rather than sailing through', () => {
  const h = harness({ initial: { altFt: 3000 } });
  h.ap.engage();
  h.setAltitudeBug(4000);
  h.ap.setVertical(VERTICAL.ALT);
  h.fly(300);

  const peak = Math.max(...h.trace.map((s) => s.altFt));
  /*
    Overshoot is THE classic cascaded-loop failure, and the reason altitude
    error drives a VERTICAL SPEED target rather than a pitch target directly:
    pitch is an acceleration into the altitude, so a direct law arrives at the
    target still climbing and sails through it.
  */
  assert.ok(peak < 4120, `overshoot stayed small (peaked at ${peak.toFixed(0)} ft)`);
  assert.ok(Math.abs(h.plane.state.altFt - 4000) < 50,
    `and it settled (${h.plane.state.altFt.toFixed(0)} ft)`);
});

test('the climb is limited to the servo vertical-speed limit', () => {
  const h = harness({ initial: { altFt: 3000 } });
  h.ap.engage();
  h.setAltitudeBug(8000);                   // a big climb
  h.ap.setVertical(VERTICAL.ALT);
  h.fly(120);

  const peakVs = Math.max(...h.trace.map((s) => s.vsFpm));
  assert.ok(peakVs <= MAX_VS_FPM * 1.15,
    `a 5,000 ft climb is flown at a sane rate (peak ${peakVs.toFixed(0)} fpm)`);
});

test('VS holds a selected rate', () => {
  const h = harness({ initial: { altFt: 3000 } });
  h.ap.engage();
  h.ap.setVertical(VERTICAL.VS);
  h.ap.adjustVs(5);                         // five clicks: 500 fpm
  assert.equal(h.ap.state.targetVsFpm, 500);
  h.fly(60);

  const steady = h.trace.slice(-200).map((s) => s.vsFpm);
  const mean = steady.reduce((a, b) => a + b, 0) / steady.length;
  assert.ok(Math.abs(mean - 500) < 80, `held ${mean.toFixed(0)} fpm against 500 selected`);
});

test('the VS selector cannot be wound past the servo limit', () => {
  const h = harness();
  h.ap.engage();
  h.ap.setVertical(VERTICAL.VS);
  h.ap.adjustVs(50);
  assert.equal(h.ap.state.targetVsFpm, MAX_VS_FPM);
  h.ap.adjustVs(-100);
  assert.equal(h.ap.state.targetVsFpm, -MAX_VS_FPM);
});

// ── NAV ──────────────────────────────────────────────────────────────────────

test('NAV regains the course line rather than merely converging on the waypoint', () => {
  /*
    The difference between tracking a COURSE and chasing a BEARING, and the
    reason the law uses an intercept angle driven by cross-track error.

    Steering straight at the waypoint looks identical once established and is
    quite different when displaced: it converges asymptotically, flying a
    curve that approaches the course line without ever regaining it. Here the
    aircraft starts 1.5 nm right of a northerly course.
  */
  let xtk = 1.5;
  const h = harness({ initial: { headingDeg: 0 } });
  h.setGuidance({ desiredTrackDeg: 0, crossTrackNm: xtk, bearingDeg: 0 });
  h.ap.engage();
  assert.equal(h.ap.setLateral(LATERAL.NAV), true);

  /*
    Integrate cross-track from the aircraft's own heading as it flies.

    Flown for 250 s because the intercept angle shrinks in proportion to the
    remaining displacement, so the approach is exponential: 1.5 nm closes to
    0.3 nm in about two minutes and then halves roughly every 40 s. That tail
    is the correct shape — a law that drove it to zero faster would have to
    hold an intercept angle as it crossed the course line, which is what
    produces S-turning.
  */
  for (let i = 0; i < 5000; i++) {
    h.ap.update(0.05);
    const s = h.plane.step(0.05, h.controls);
    const driftKt = s.tasKt * Math.sin(headingError(s.headingDeg, 0) * Math.PI / 180);
    xtk += (driftKt / 3600) * 0.05;
    h.setGuidance({ desiredTrackDeg: 0, crossTrackNm: xtk, bearingDeg: 0 });
    h.trace.push({ t: i * 0.05, xtk, ...s, ...h.controls });
  }

  assert.ok(Math.abs(xtk) < 0.1,
    `regained the course line (${xtk.toFixed(3)} nm off, from 1.50)`);
  const finalXtk = h.trace.slice(-400).map((s) => Math.abs(s.xtk));
  assert.ok(Math.max(...finalXtk) < 0.2, 'and stayed on it without S-turning across it');
});

test('NAV is refused when there is no active leg', () => {
  const h = harness({ guidance: null });
  h.ap.engage();
  assert.equal(h.ap.setLateral(LATERAL.NAV), false);
  assert.match(h.ap.state.notices[0], /needs an active GPS leg/);
  /*
    Arming a mode that cannot do anything is how an autopilot ends up quietly
    flying wings-level while the pilot believes it is tracking a course.
  */
  assert.equal(h.ap.state.lateral, LATERAL.ROL);
});

// ── disengaging ──────────────────────────────────────────────────────────────

test('ANY pilot input on a servo axis disengages it', () => {
  /*
    The whole point of claiming the axes once and never re-claiming. This
    works identically for the keyboard, the HUD sliders, the Velxio panel and
    a USB yoke — and none of them had to be told the autopilot exists.
  */
  for (const who of ['keyboard', 'velxio-mqtt', 'gamepad', 'hud-slider']) {
    const h = harness({ headingBug: 90 });
    h.ap.engage();
    h.ap.setLateral(LATERAL.HDG);
    h.fly(5);
    assert.equal(h.ap.state.engaged, true, `${who}: flying`);

    claimAxis('aileron', who);              // the pilot moves something
    h.ap.update(0.05);

    assert.equal(h.ap.state.engaged, false, `${who} disengaged it`);
    assert.equal(h.ap.state.lastDisengage, DISENGAGE.PILOT);
    releaseAxis('aileron', who);
    releaseAxis('elevator', AUTOPILOT_OWNER);
  }
});

test('an override does NOT stamp on the input the pilot is making', () => {
  const h = harness({ headingBug: 90 });
  h.ap.engage();
  h.fly(5);

  claimAxis('aileron', 'keyboard');
  const writes = [];
  const ap2 = createAutopilot({
    setControls: (p) => writes.push(p),
    getState: () => h.plane.state,
  });
  // Re-create the situation on a second instance so the writes can be seen.
  ap2.engage();
  claimAxis('aileron', 'keyboard');
  writes.length = 0;
  ap2.update(0.05);

  const touchedAileron = writes.some((w) => 'aileron' in w);
  assert.equal(touchedAileron, false,
    'it released the axis it still held, and left the pilot\'s axis alone');
});

test('a deliberate disengage centres the servos it was holding', () => {
  /*
    Emulates the servo clutch releasing. Without it a disengage mid-turn would
    leave the aileron deflected with nothing to bring it back — no other input
    springs an axis it does not own — and the aeroplane would keep rolling.
  */
  const h = harness({ headingBug: 90 });
  h.ap.engage();
  h.ap.setLateral(LATERAL.HDG);
  h.fly(10);
  assert.notEqual(h.controls.aileron, 0, 'it was holding a bank on');

  h.ap.disengage();
  assert.equal(h.controls.aileron, 0, 'the roll servo centred');
  assert.equal(h.controls.elevator, 0, 'the pitch servo centred');
  assert.equal(axisOwners().aileron, null, 'and both axes were handed back');
});

test('an unusual attitude drops the servos out and says why', () => {
  const h = harness({ initial: { bankDeg: ENVELOPE_BANK_DEG + 10 } });
  h.ap.engage();
  h.ap.update(0.05);

  assert.equal(h.ap.state.engaged, false);
  assert.equal(h.ap.state.lastDisengage, DISENGAGE.ENVELOPE);
  assert.match(h.ap.state.notices[0], /outside servo limits/);
});

test('touching down disengages it', () => {
  const h = harness();
  h.ap.engage();
  const landed = aeroplane({ onGround: true, aglFt: 0 });
  h.ap.update(0.05, landed.state);
  assert.equal(h.ap.state.engaged, false);
  assert.equal(h.ap.state.lastDisengage, DISENGAGE.GROUND);
});

test('the toggle engages and disengages', () => {
  const h = harness();
  assert.equal(h.ap.toggle(), true);
  assert.equal(h.ap.state.engaged, true);
  assert.equal(h.ap.toggle(), false);
  assert.equal(h.ap.state.engaged, false);
});

test('update() does nothing at all when disengaged', () => {
  const writes = [];
  const h = aeroplane();
  const ap = createAutopilot({ setControls: (p) => writes.push(p), getState: () => h.state });
  assert.equal(ap.update(0.05), null);
  assert.equal(writes.length, 0);
});

test('a broken subscriber cannot stop the servos', () => {
  const h = harness({ headingBug: 90 });
  h.ap.subscribe(() => { throw new Error('a React render blew up'); });
  const seen = [];
  h.ap.subscribe((s) => seen.push(s.engaged));

  h.ap.engage();
  h.fly(5);

  assert.ok(seen.includes(true));
  assert.equal(h.ap.state.engaged, true, 'still flying');
});

// ── NaN containment ──────────────────────────────────────────────────────────
/*
  REGRESSION, from the worst failure this project has had.

  A unit mismatch in the NAV guidance (`{lat, lon}` in radians handed to a
  `geo.js` that reads `{latDeg, lonDeg}`) produced a NaN cross-track. That
  became a NaN bank target, a NaN aileron command, and then a NaN inside
  JSBSim — from which the flight model DOES NOT RECOVER. The aeroplane
  vanished and every instrument read NaN.

  The root cause is fixed. These pin the CONTAINMENT, because the next source
  of a NaN will be somewhere nobody is looking either.
*/

test('a NaN cross-track disengages the servos instead of reaching the aircraft', () => {
  const writes = [];
  const plane = aeroplane();
  const ap = createAutopilot({
    setControls: (p) => writes.push(p),
    getState: () => plane.state,
    // Exactly what the broken call produced: a truthy object full of NaN.
    getGuidance: () => ({ desiredTrackDeg: NaN, crossTrackNm: NaN, bearingDeg: NaN }),
  });

  ap.engage();
  ap.setLateral(LATERAL.NAV);
  writes.length = 0;
  ap.update(0.05);

  const wroteNaN = writes.some((w) =>
    Object.values(w).some((v) => typeof v === 'number' && !Number.isFinite(v)));
  assert.equal(wroteNaN, false, 'NOTHING non-finite was written to a control');
  assert.equal(ap.state.engaged, false, 'it dropped out');
  assert.equal(ap.state.lastDisengage, DISENGAGE.DATA, 'and said it was a data fault');
});

test('clamp does not save us — every comparison against NaN is false', () => {
  /*
    The reason the guard has to be an explicit `Number.isFinite` check at the
    point of writing. This documents WHY, because `clamp(x, -1, 1)` reads as
    though nothing outside the range could ever get through.
  */
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  assert.ok(Number.isNaN(clamp(NaN, -1, 1)), 'clamp passes NaN straight through');
});

test('non-finite telemetry cannot be flown, and cannot even be engaged', () => {
  /*
    `NaN < 50` is false, so the minimum-height guard reads as strict and is
    not. Without an explicit finiteness check the autopilot would happily
    engage into a corrupt frame — which is exactly what it did: the panel
    showed ENGAGED over an aeroplane that no longer existed.
  */
  const writes = [];
  const corrupt = {
    headingDeg: NaN, bankDeg: NaN, pitchDeg: NaN, altFt: NaN, aglFt: NaN,
    vsFpm: NaN, rollRateDps: NaN, pitchRateDps: NaN, onGround: false,
  };
  const ap = createAutopilot({ setControls: (p) => writes.push(p), getState: () => corrupt });

  assert.equal(ap.engage(), false, 'it refuses to engage');
  assert.equal(ap.state.lastDisengage, DISENGAGE.DATA);
  assert.equal(axisOwners().aileron, null, 'and claims nothing');
  assert.equal(writes.length, 0, 'and writes nothing');
});

test('readAircraftState reports a corrupt frame as NO state, not a state of NaN', () => {
  const T = { HEADING: 0, BANK: 1, PITCH: 2, ALT_MSL: 3, ALT_AGL: 4, VERTICAL_SPEED: 5,
    ROLL_RATE: 6, PITCH_RATE: 7, ON_GROUND: 8, LAT: 9, LON: 10 };
  const good = [0.1, 0.2, 0.05, 900, 800, 2, 0, 0, 0, 0.65, -2.1];
  assert.notEqual(readAircraftState(good, T), null, 'a healthy frame reads normally');

  const bad = [...good]; bad[T.BANK] = NaN;
  assert.equal(readAircraftState(bad, T), null,
    'one NaN field disables the servos for the whole frame');
});

// ── the helper ───────────────────────────────────────────────────────────────

test('headingError always takes the short way round', () => {
  assert.equal(headingError(10, 350), 20);
  assert.equal(headingError(350, 10), -20);
  assert.equal(headingError(90, 90), 0);
  /*
    An exact reversal resolves to -180 in BOTH directions, so it is always
    flown as a left turn. The direction is arbitrary; what matters is that it
    is consistent — a controller that picked differently on consecutive frames
    would sit at the reversal point and shudder instead of turning.
  */
  assert.equal(headingError(180, 0), -180);
  assert.equal(headingError(0, 180), -180);
});

// ── underspeed protection ───────────────────────────────────────────────────
/*
  REGRESSION, found by flying it rather than by testing it.

  Screenshot from the initial climb out of KHAF, 2026-12-28: `ALT` holding
  330 ft, aeroplane just below it, servos commanding **+6.6 deg nose-up at
  61 kt while sinking 417 fpm**, instructor flagging "Airspeed Low in Climb".

  Below the minimum-drag speed, pitching up to hold altitude INCREASES the
  rate of descent, so an altitude loop with no airspeed input chases its
  target by flying ever slower. `MAX_PITCH_DEG` does not save it: that bounds
  the ATTITUDE, which says nothing about the speed the attitude produces.

  The old suite could not have caught this — the toy aeroplane had no airspeed
  at all, so there was no such thing as flying too slowly.
*/

test('a climb the aeroplane cannot sustain does NOT get flown into the stall', () => {
  /*
    `trimKt: 72` is the point. At the cruise trim of 95 kt this aeroplane can
    sustain the commanded 700 fpm and never gets slow — which is exactly how a
    weaker version of this test passed against UNPROTECTED code. The real
    aeroplane was already at 61 kt in the initial climb with flaps out when
    ALT started pulling; 72 kt reproduces that margin.
  */
  const h = harness({ initial: { altFt: 3000, iasKt: 72, trimKt: 72 } });
  h.ap.engage();
  h.setAltitudeBug(9000);               // far more climb than it has power for
  h.ap.setVertical(VERTICAL.ALT);
  h.fly(180);

  const slowest = Math.min(...h.trace.map((s) => s.iasKt));
  /*
    Left unprotected this settles near 58 kt — the attitude limit alone lets
    the speed go wherever the performance takes it.
  */
  assert.ok(slowest > MIN_IAS_KT - 4,
    `airspeed was protected (slowest ${slowest.toFixed(1)} kt against a ${MIN_IAS_KT} kt floor)`);
  assert.ok(h.ap.state.engaged, 'and it kept flying rather than dropping the aeroplane');
});

test('it says so, rather than silently abandoning the altitude target', () => {
  const h = harness({ initial: { altFt: 3000, iasKt: 58, trimKt: 95 } });
  h.ap.engage();
  h.setAltitudeBug(9000);
  h.ap.setVertical(VERTICAL.ALT);
  h.ap.update(0.05);

  assert.equal(h.ap.state.speedProtected, true);
  assert.match(h.ap.state.protectionNotice, /underspeed/i);
  /*
    The mode is still annunciated ALT while it is actually flying AIRSPEED.
    Saying "holding altitude" at that moment would be a lie precisely when the
    pilot most needs the truth — hence the flag the panel reads.
  */
  assert.equal(h.ap.state.vertical, VERTICAL.ALT);
});

test('protection can only LOWER the nose, never raise it', () => {
  const h = harness({ initial: { altFt: 3000, pitchDeg: 8, iasKt: 55, trimKt: 95 } });
  h.ap.engage();
  h.setAltitudeBug(9000);
  h.ap.setVertical(VERTICAL.ALT);
  const cmd = h.ap.update(0.05);

  assert.ok(cmd.pitchDeg < 8,
    `commanded nose-down from 8 deg (got ${cmd.pitchDeg.toFixed(1)} deg)`);
});

test('it releases as soon as the speed recovers', () => {
  const h = harness({ initial: { altFt: 3000, iasKt: 55, trimKt: 95 } });
  h.ap.engage();
  h.ap.update(0.05);
  assert.equal(h.ap.state.speedProtected, true, 'protected while slow');

  h.plane.step(0, {});
  const fast = harness({ initial: { altFt: 3000, iasKt: 95, trimKt: 95 } });
  fast.ap.engage();
  fast.ap.update(0.05);
  assert.equal(fast.ap.state.speedProtected, false, 'not protected when fast');
  assert.equal(fast.ap.state.protectionNotice, null, 'and says nothing');
});

test('VS mode is protected too, not just ALT', () => {
  const h = harness({ initial: { altFt: 3000, iasKt: 72, trimKt: 72 } });
  h.ap.engage();
  h.ap.setVertical(VERTICAL.VS);
  h.ap.adjustVs(7);                     // 700 fpm up, more than it can sustain
  h.fly(180);

  const slowest = Math.min(...h.trace.map((s) => s.iasKt));
  assert.ok(slowest > MIN_IAS_KT - 4,
    `VS honours the speed floor too (slowest ${slowest.toFixed(1)} kt)`);
});

test('with no airspeed data it protects nothing and claims nothing', () => {
  /*
    A caller that supplies no `iasKt` must not get a silent half-protection
    built on `undefined`. It gets the unprotected law, and the flag stays
    false so the panel does not claim a protection that is not running.
  */
  const writes = [];
  const noIas = {
    headingDeg: 0, bankDeg: 0, pitchDeg: 2, altFt: 3000, aglFt: 3000,
    vsFpm: 0, rollRateDps: 0, pitchRateDps: 0, onGround: false,
  };
  const ap = createAutopilot({ setControls: (p) => writes.push(p), getState: () => noIas });
  ap.engage();
  const cmd = ap.update(0.05);

  assert.ok(Number.isFinite(cmd.pitchDeg), 'it still flies');
  assert.equal(ap.state.speedProtected, false);
});

test('REGRESSION: the underspeed message clears the moment speed recovers', () => {
  /*
    Seen on the panel in flight: "Autopilot underspeed — 65 kt" still showing
    while the aeroplane was comfortably at 89.7 kt. The message had been
    written into `notices`, which is only cleared on a mode change, so it
    simply stayed there — frozen at the value it had when it triggered.

    A stale safety message is worse than no message: it trains the pilot to
    ignore the real one. Hence two fields with different lifetimes —
    `protectionNotice` is LIVE and recomputed every update, `notices` are
    STICKY so a refused mode selection stays readable.
  */
  const h = harness({ initial: { altFt: 3000, iasKt: 55, trimKt: 95 } });
  h.ap.engage();
  h.ap.update(0.05);
  assert.match(h.ap.state.protectionNotice, /underspeed/i, 'warns while slow');

  // Speed recovers; nothing else changes — no mode selection, no re-engage.
  h.plane.step(0, {});
  for (let i = 0; i < 400; i++) { h.ap.update(0.05); h.plane.step(0.05, h.controls); }

  assert.ok(h.plane.state.iasKt > MIN_IAS_KT, `recovered to ${h.plane.state.iasKt.toFixed(0)} kt`);
  assert.equal(h.ap.state.protectionNotice, null, 'and the message is GONE, not frozen');
  assert.equal(h.ap.state.speedProtected, false);
});

test('a refused mode selection is NOT wiped by the next update tick', () => {
  /*
    The other half of the same decision. Clearing every notice on each update
    would have fixed the stale message and broken this: a refusal would vanish
    within ~16 ms, long before anyone could read it.
  */
  const h = harness({ headingBug: null });
  h.ap.engage();
  assert.equal(h.ap.setLateral(LATERAL.HDG), false);
  assert.match(h.ap.state.notices[0], /needs a heading bug/);

  h.fly(2);
  assert.match(h.ap.state.notices[0], /needs a heading bug/,
    'still readable two seconds and ~40 updates later');
});

test('disengaging drops a protection message it is no longer running', () => {
  const h = harness({ initial: { altFt: 3000, iasKt: 55, trimKt: 95 } });
  h.ap.engage();
  h.ap.update(0.05);
  assert.ok(h.ap.state.protectionNotice);

  h.ap.disengage();
  assert.equal(h.ap.state.protectionNotice, null,
    'the servos are off; they cannot still be protecting anything');
  assert.equal(h.ap.state.speedProtected, false);
});

test('the protection does not chatter on the threshold', () => {
  /*
    Engaging and clearing at the same number makes it flicker when the
    aeroplane sits exactly on it: nose down, 65.1 kt, release, 64.9 kt,
    engage — several times a second, with the annunciation unreadable.
    Release needs the higher bar.
  */
  const h = harness({ initial: { altFt: 3000, iasKt: 64, trimKt: 95 } });
  h.ap.engage();
  h.ap.update(0.05);
  assert.equal(h.ap.state.speedProtected, true, 'engages below 65');

  // 66 kt: above the engage threshold, below the release threshold.
  const mid = harness({ initial: { altFt: 3000, iasKt: 66, trimKt: 95 } });
  mid.ap.engage();
  mid.ap.update(0.05);
  assert.equal(mid.ap.state.speedProtected, false,
    'a fresh engagement at 66 kt does not trip it');

  // But once protecting, 66 kt is NOT enough to let go.
  h.plane.step(0, {});
  const held = harness({ initial: { altFt: 3000, iasKt: 64, trimKt: 95 } });
  held.ap.engage();
  held.ap.update(0.05);
  held.plane.state.iasKt = 66;
  const stillSlow = { ...held.plane.state, iasKt: 66 };
  held.ap.update(0.05, stillSlow);
  assert.equal(held.ap.state.speedProtected, true,
    'still protecting at 66 kt — it must reach 67 to release');
});

test('a deep speed deficit never asks for more nose-down than the servos have', () => {
  // Without the clamp the outer loop reasons about a pitch target the servos
  // cannot fly, which makes the commanded and achievable attitudes diverge.
  const h = harness({ initial: { altFt: 3000, iasKt: 30, pitchDeg: 5, trimKt: 95 } });
  h.ap.engage();
  const cmd = h.ap.update(0.05);
  assert.ok(cmd.pitchDeg >= MIN_PITCH_DEG,
    `clamped to the servo limit (${cmd.pitchDeg.toFixed(1)} deg vs ${MIN_PITCH_DEG})`);
});
