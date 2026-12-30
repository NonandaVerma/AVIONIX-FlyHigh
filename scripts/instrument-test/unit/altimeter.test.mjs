/**
 * UNIT TESTS — the standby / 2D altimeter and its Kollsman subscale.
 *
 * ── THE BUG THESE PIN (`D2`) ──
 * `sixPack.js` drew its altimeter from raw `T.ALT_MSL`, so it was permanently
 * calibrated to 29.92 while the PFD tape honoured whatever was set in the
 * Kollsman window. Winding the knob therefore made the two altimeters in the
 * same cockpit DISAGREE by 1,000 ft per inch, with nothing on either to say
 * why.
 *
 * An instrument that is wrong in a known way is a hazard you can manage. Two
 * instruments that silently disagree leave the pilot no way to tell which one
 * to believe, which is worse.
 *
 * ── HOW A CANVAS GAUGE IS TESTED WITHOUT A CANVAS ──
 * The needles are drawn, not written, so there is no number to read back.
 * `drawNeedle` ends up calling `ctx.rotate(angle)`, and that angle IS the
 * indicated altitude. A recording stub context therefore captures exactly the
 * quantity under test — no browser, no pixels, no screenshot diffing.
 *
 *   node --test "scripts/instrument-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { altimeter } from '../../../src/instruments/sixPack.js';
import { T } from '../../../src/simulation/telemetry.js';
import { avionics, indicatedAltitudeFt, STANDARD_BARO_IN_HG } from '../../../src/instruments/avionicsState.js';

const FT = 0.3048;

/** A 2D context that records the calls the gauge makes. */
function recordingCtx() {
  const rotations = [];
  const texts = [];
  const noop = () => {};
  return {
    rotations,
    texts,
    save: noop, restore: noop, translate: noop, beginPath: noop, closePath: noop,
    moveTo: noop, lineTo: noop, arc: noop, rect: noop, fill: noop, stroke: noop,
    rotate: (a) => rotations.push(a),
    fillText: (s) => texts.push(String(s)),
    set fillStyle(_v) {}, get fillStyle() { return ''; },
    set strokeStyle(_v) {}, get strokeStyle() { return ''; },
    set lineWidth(_v) {}, get lineWidth() { return 0; },
    set font(_v) {}, get font() { return ''; },
    set textAlign(_v) {}, get textAlign() { return ''; },
    set textBaseline(_v) {}, get textBaseline() { return ''; },
  };
}

/** A telemetry frame at a given TRUE altitude. */
function frame(altFt) {
  const t = new Float64Array(80);
  t[T.ALT_MSL] = altFt * FT;
  return t;
}

/** Draw the gauge and return what it drew. */
function draw(altFt) {
  const ctx = recordingCtx();
  altimeter.drawNeedles(ctx, 256, frame(altFt));
  return ctx;
}

/**
 * The 100 ft needle's angle, unwrapped into feet.
 *
 * It is the LAST needle drawn of the three and sweeps once per 1,000 ft, so
 * it resolves the hundreds — which is where a baro change of a few hundredths
 * actually shows up.
 */
const hundredsFt = (ctx) => (ctx.rotations[2] / (Math.PI * 2)) * 1000;

test.beforeEach(() => { avionics.setBaro(STANDARD_BARO_IN_HG); });
test.after(() => { avionics.setBaro(STANDARD_BARO_IN_HG); });

test('at 29.92 the gauge reads true altitude, exactly as before the fix', () => {
  /*
    The fix must not move the needle in the standard case. 29.92 is where
    indicated and true altitude coincide, so every pre-existing screenshot,
    checklist step and expectation still holds.
  */
  const ctx = draw(3450);
  assert.ok(Math.abs(hundredsFt(ctx) - 450) < 1,
    `reads 3,450 ft (hundreds needle at ${hundredsFt(ctx).toFixed(0)})`);
});

test('winding the Kollsman knob MOVES the needles', () => {
  const before = hundredsFt(draw(3450));
  /*
    +0.30, deliberately NOT +0.50. The hundreds needle sweeps once per
    1,000 ft, so exactly 500 ft is half a revolution and the direction of
    travel is genuinely ambiguous — a first draft of this test failed on that
    rather than on anything wrong with the gauge.
  */
  avionics.setBaro(30.22);                     // +0.30 inHg -> +300 ft indicated
  const after = hundredsFt(draw(3450));

  const moved = ((after - before) + 1500) % 1000 - 500;
  assert.ok(Math.abs(moved - 300) < 5,
    `a +0.30 inHg setting raised the reading by about 300 ft (got ${moved.toFixed(0)})`);
});

test('THE REGRESSION: the standby altimeter agrees with the PFD', () => {
  /*
    The actual defect. Both must apply the SAME conversion — the PFD tape has
    always called `indicatedAltitudeFt`, and this gauge now does too, so they
    cannot drift apart however the knob is set.
  */
  for (const baro of [28.50, 29.92, 30.15, 31.00]) {
    avionics.setBaro(baro);
    const pfdFt = indicatedAltitudeFt(3450);           // what the tape shows
    const standby = hundredsFt(draw(3450));
    const expected = ((pfdFt % 1000) + 1000) % 1000;
    assert.ok(Math.abs(standby - expected) < 2,
      `at ${baro} inHg the standby (${standby.toFixed(0)}) matches the PFD `
      + `(${expected.toFixed(0)}) — they used to differ by up to 1,000 ft per inch`);
  }
});

test('the Kollsman window shows the setting that is actually applied', () => {
  /*
    Without this window the needles move and nothing says why, so a correctly
    set altimeter is indistinguishable from a mis-set one. The number shown
    must be the one the needles used, not a separate copy that could drift.
  */
  avionics.setBaro(30.15);
  const ctx = draw(3450);
  assert.ok(ctx.texts.includes('30.15'),
    `the subscale reads 30.15 (drew: ${JSON.stringify(ctx.texts)})`);

  avionics.setBaro(29.80);
  assert.ok(draw(3450).texts.includes('29.80'), 'and follows the knob');
});

test('the subscale always shows two decimals, including trailing zeros', () => {
  // `29.9` on a real altimeter means 29.90; a dropped digit is a misread
  // waiting to happen on an instrument read at a glance.
  avionics.setBaro(29.90);
  assert.ok(draw(1000).texts.includes('29.90'));
  avionics.setBaro(30.00);
  assert.ok(draw(1000).texts.includes('30.00'));
});

test('the gauge still draws three needles and a subscale', () => {
  // Cheap structural guard: the fix added a drawing call, and a later edit
  // that quietly dropped a needle would otherwise pass every test above.
  const ctx = draw(3450);
  assert.equal(ctx.rotations.length, 3, '10,000 / 1,000 / 100 ft needles');
  assert.equal(ctx.texts.length, 1, 'exactly one subscale reading');
});
