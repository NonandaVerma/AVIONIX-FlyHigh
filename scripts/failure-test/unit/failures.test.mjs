/**
 * UNIT TESTS — failure injection.
 *
 * Every test here runs without JSBSim, a worker or a browser, because the
 * whole point of the design is that a failure is explicit state plus a pure
 * gating function. If a failure's effect needed a running simulation to
 * verify, the boundary would not be where it is supposed to be.
 *
 * ── THE INVARIANT THAT MATTERS MOST ──
 * A failure may only RESTRICT a command to a value it could already have
 * taken. A failures system is by definition in the business of making things
 * go wrong, so it is the likeliest place to produce a value nobody expected —
 * and a value the flight model cannot handle is UNRECOVERABLE (`R-09`).
 *
 *   node --test "scripts/failure-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createFailureSystem, applyFailuresToCommands, applyFailuresToInstruments,
  FAILURES, FAILURE_KEYS, FAILURES_BY_SYSTEM, healthyState,
} from '../../../src/simulation/systems/failures.js';

/** Commands as `applyControls()` would have them, and a healthy systems model. */
const cmd = (o = {}) => ({ magnetos: 3, starter: 0, alternator: 1, ...o });
const systems = (o = {}) => ({ mixture: 1, ...o });

// ── the state model ─────────────────────────────────────────────────────────

test('everything starts healthy', () => {
  const f = createFailureSystem();
  assert.equal(f.any(), false);
  assert.deepEqual(f.list(), []);
  for (const key of FAILURE_KEYS) assert.equal(f.is(key), false, `${key} healthy`);
});

test('an unknown failure key is REJECTED, not quietly stored', () => {
  /*
    A typo in a scenario file must not produce a failure that is armed in the
    state and shown in the UI but gated by nothing — a failure the pilot can
    see and never experience, which is the worst of both outcomes.
  */
  const f = createFailureSystem();
  assert.equal(f.set('engineFaliure', true), false, 'misspelling refused');
  assert.equal(f.any(), false, 'and nothing was stored');
  assert.equal(f.set('engineFailure', true), true, 'the correct key is accepted');
});

test('apply() reports which keys it could not use', () => {
  const f = createFailureSystem();
  const rejected = f.apply({ engineFailure: true, pitotBlocked: true, gremlins: true });
  assert.deepEqual(rejected, ['gremlins']);
  assert.deepEqual(f.list().sort(), ['engineFailure', 'pitotBlocked']);
});

test('clearAll() returns the aircraft to healthy', () => {
  const f = createFailureSystem();
  f.apply({ engineFailure: true, alternator: true, pitotBlocked: true });
  assert.equal(f.list().length, 3);

  f.clearAll();
  assert.equal(f.any(), false, 'the instructor panic button works');
  assert.deepEqual(f.snapshot(), healthyState());
});

test('a snapshot cannot be used to mutate the live state', () => {
  // The worker reads `active` every frame; a UI holding a snapshot must not
  // be able to change what the physics sees by writing to its own copy.
  const f = createFailureSystem();
  const snap = f.snapshot();
  snap.engineFailure = true;
  assert.equal(f.is('engineFailure'), false);
});

test('every failure has a label and a pilot-facing effect', () => {
  /*
    `effect` is written for the person flying, not the person coding: an
    instructor selecting a failure needs to know what the student is about to
    experience, and a blank or jargon description makes the panel useless.
  */
  for (const key of FAILURE_KEYS) {
    const f = FAILURES[key];
    assert.ok(f.label?.length > 3, `${key} has a label`);
    assert.ok(f.effect?.length > 20, `${key} explains what the pilot will see`);
    assert.ok(f.system, `${key} belongs to a system group`);
  }
});

test('the system grouping covers every failure exactly once', () => {
  const grouped = Object.values(FAILURES_BY_SYSTEM).flat();
  assert.deepEqual(grouped.sort(), [...FAILURE_KEYS].sort());
});

// ── gating: the powerplant ──────────────────────────────────────────────────

test('engine failure closes the fuel valve rather than inventing a stop', () => {
  /*
    Modelled as a closed valve — the same mechanism `electricalFuel.js`
    already uses for the OFF position of the selector. The engine then dies
    the way it does when it runs out of fuel, windmilling with the propeller
    still turning, instead of needing a second "engine not producing power"
    mechanism that nothing else in the simulator understands.
  */
  const f = createFailureSystem();
  f.set('engineFailure', true);
  const out = applyFailuresToCommands(cmd(), systems({ mixture: 1 }), f);
  assert.equal(out.mixture, 0);
});

test('fuel starvation is the same mechanism, by a different name', () => {
  const f = createFailureSystem();
  f.set('fuelStarvation', true);
  assert.equal(applyFailuresToCommands(cmd(), systems(), f).mixture, 0);
});

test('a failed LEFT magneto leaves the right one working', () => {
  /*
    JSBSim: 0 OFF, 1 RIGHT, 2 LEFT, 3 BOTH. A failed magneto removes its bit
    from whatever is selected, which is what makes the standard mag check
    diagnostic — the drop appears on ONE side only.
  */
  const f = createFailureSystem();
  f.set('magnetoLeft', true);
  assert.equal(applyFailuresToCommands(cmd({ magnetos: 3 }), systems(), f).magnetos, 1,
    'BOTH becomes RIGHT');
  assert.equal(applyFailuresToCommands(cmd({ magnetos: 2 }), systems(), f).magnetos, 0,
    'selecting the dead LEFT mag stops the engine — exactly as it should');
  assert.equal(applyFailuresToCommands(cmd({ magnetos: 1 }), systems(), f).magnetos, 1,
    'selecting RIGHT is unaffected');
});

test('a failed RIGHT magneto leaves the left one working', () => {
  const f = createFailureSystem();
  f.set('magnetoRight', true);
  assert.equal(applyFailuresToCommands(cmd({ magnetos: 3 }), systems(), f).magnetos, 2);
  assert.equal(applyFailuresToCommands(cmd({ magnetos: 1 }), systems(), f).magnetos, 0);
});

test('both magnetos failed stops the engine on any switch position', () => {
  const f = createFailureSystem();
  f.apply({ magnetoLeft: true, magnetoRight: true });
  for (const pos of [0, 1, 2, 3]) {
    assert.equal(applyFailuresToCommands(cmd({ magnetos: pos }), systems(), f).magnetos, 0,
      `switch at ${pos} still gives no ignition`);
  }
});

test('a healthy aircraft passes its commands through untouched', () => {
  const f = createFailureSystem();
  const input = cmd({ magnetos: 3, starter: 1, alternator: 1 });
  const out = applyFailuresToCommands(input, systems({ mixture: 0.8 }), f);
  assert.equal(out.magnetos, 3);
  assert.equal(out.starter, 1);
  assert.equal(out.alternator, 1);
  assert.equal(out.mixture, 0.8, 'the systems model still owns the mixture');
});

// ── gating: electrical ──────────────────────────────────────────────────────

test('alternator failure switches it off regardless of the panel switch', () => {
  const f = createFailureSystem();
  f.set('alternator', true);
  assert.equal(applyFailuresToCommands(cmd({ alternator: 1 }), systems(), f).alternator, 0,
    'the battery now carries the load');
});

test('starter failure prevents cranking', () => {
  const f = createFailureSystem();
  f.set('starter', true);
  assert.equal(applyFailuresToCommands(cmd({ starter: 1 }), systems(), f).starter, 0);
});

// ── the invariant ───────────────────────────────────────────────────────────

test('NO failure, in ANY combination, produces a value outside the healthy range', () => {
  /*
    THE test. `R-09`: a value the flight model cannot handle is unrecoverable
    — it corrupts the integrator permanently and no reset brings the aircraft
    back. A failures system is the likeliest source of such a value, so every
    combination of every failure is checked against every switch position.

    2^9 failure combinations x 4 magneto positions x 2 starter x 2 alternator.
  */
  const n = FAILURE_KEYS.length;
  for (let mask = 0; mask < (1 << n); mask++) {
    const f = createFailureSystem();
    FAILURE_KEYS.forEach((k, i) => f.set(k, Boolean(mask & (1 << i))));

    for (const magnetos of [0, 1, 2, 3]) {
      for (const starter of [0, 1]) {
        for (const alternator of [0, 1]) {
          for (const mixture of [0, 0.5, 1]) {
            const out = applyFailuresToCommands(
              cmd({ magnetos, starter, alternator }), systems({ mixture }), f,
            );
            const where = `mask ${mask}, mags ${magnetos}`;
            assert.ok(Number.isInteger(out.magnetos) && out.magnetos >= 0 && out.magnetos <= 3,
              `magnetos stays a valid position (${where}): ${out.magnetos}`);
            assert.ok(Number.isFinite(out.mixture) && out.mixture >= 0 && out.mixture <= 1,
              `mixture stays in range (${where}): ${out.mixture}`);
            assert.ok(out.starter === 0 || out.starter === 1, `starter stays binary (${where})`);
            assert.ok(out.alternator === 0 || out.alternator === 1,
              `alternator stays binary (${where})`);
          }
        }
      }
    }
  }
});

test('a failure never makes a command LARGER than the pilot asked for', () => {
  // Restriction only. A failure that could increase a command would be able
  // to command something the pilot never selected.
  const n = FAILURE_KEYS.length;
  for (let mask = 0; mask < (1 << n); mask++) {
    const f = createFailureSystem();
    FAILURE_KEYS.forEach((k, i) => f.set(k, Boolean(mask & (1 << i))));
    const input = cmd({ magnetos: 3, starter: 1, alternator: 1 });
    const out = applyFailuresToCommands(input, systems({ mixture: 1 }), f);
    assert.ok(out.magnetos <= 3 && out.starter <= 1 && out.alternator <= 1 && out.mixture <= 1);
  }
});

test('clearing a failure restores the command immediately', () => {
  /*
    The classic defect in simulator failure systems is a failure that cannot
    be fully undone, leaving the aircraft subtly broken after the instructor
    has cleared it. Gating rather than mutating makes recovery automatic: the
    very next frame is healthy.
  */
  const f = createFailureSystem();
  f.apply({ engineFailure: true, magnetoLeft: true, alternator: true });
  const broken = applyFailuresToCommands(cmd(), systems(), f);
  assert.equal(broken.mixture, 0);

  f.clearAll();
  const fixed = applyFailuresToCommands(cmd(), systems(), f);
  assert.equal(fixed.mixture, 1, 'fuel is back');
  assert.equal(fixed.magnetos, 3, 'both magnetos are back');
  assert.equal(fixed.alternator, 1, 'charging again');
});

// ── gating: the instruments ─────────────────────────────────────────────────
/*
  These break the SENSING side, not the flying side. The aeroplane performs
  exactly as before and the pilot is simply told something untrue — which is
  the entire lesson of a pitot or static blockage, and the reason they are
  applied to the telemetry rather than to the physics.
*/

const reading = (o = {}) => ({ iasKt: 110, altFt: 3000, vsFpm: 500, ...o });
const frozen = (o = {}) => ({ iasKt: 95, altFt: 2500, ...o });

test('a healthy pitot-static system reports exactly what is happening', () => {
  const f = createFailureSystem();
  assert.deepEqual(applyFailuresToInstruments(reading(), frozen(), f), reading());
});

test('a blocked pitot FREEZES the airspeed rather than dropping it to zero', () => {
  /*
    The blockage traps the ram pressure that was in the system, so the needle
    stops where it was. Falling to zero would be a disconnected line, not a
    blocked one — and would teach the student the wrong failure signature.
  */
  const f = createFailureSystem();
  f.set('pitotBlocked', true);
  const out = applyFailuresToInstruments(reading(), frozen({ iasKt: 95 }), f);
  assert.equal(out.iasKt, 95, 'stuck at the trapped reading');
  assert.equal(out.altFt, 3000, 'and the altimeter is unaffected');
  assert.equal(out.vsFpm, 500, 'as is the VSI');
});

test('a blocked static freezes the altimeter AND zeroes the VSI', () => {
  /*
    The VSI measures a CHANGE in static pressure. With the port blocked the
    pressure cannot change, so the needle sits at zero however the aeroplane
    is actually climbing — which is what makes this failure so insidious.
  */
  const f = createFailureSystem();
  f.set('staticBlocked', true);
  const out = applyFailuresToInstruments(reading(), frozen({ altFt: 2500 }), f);
  assert.equal(out.altFt, 2500, 'altimeter stuck where it blocked');
  assert.equal(out.vsFpm, 0, 'VSI reads a level flight that is not happening');
  assert.equal(out.iasKt, 110, 'and the ASI is unaffected');
});

test('both blockages together leave nothing but the attitude indicator', () => {
  const f = createFailureSystem();
  f.apply({ pitotBlocked: true, staticBlocked: true });
  const out = applyFailuresToInstruments(reading(), frozen(), f);
  assert.equal(out.iasKt, 95);
  assert.equal(out.altFt, 2500);
  assert.equal(out.vsFpm, 0);
});

test('instrument failures never produce a non-finite reading', () => {
  // Same invariant as the command gating: a value the rest of the simulator
  // cannot handle is the one outcome that cannot be recovered from (`R-09`).
  const f = createFailureSystem();
  f.apply({ pitotBlocked: true, staticBlocked: true });
  const out = applyFailuresToInstruments(reading(), frozen(), f);
  for (const [k, v] of Object.entries(out)) {
    assert.ok(Number.isFinite(v), `${k} is finite: ${v}`);
  }
});
