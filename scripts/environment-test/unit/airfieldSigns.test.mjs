/**
 * UNIT TESTS — airfield signage.
 *
 * The COLOUR CODE is the thing under test. A pilot reads these at a glance
 * while taxiing at night, and the background colour says what kind of
 * instruction it is before the legend is legible.
 *
 * Getting one wrong does not make a sign look slightly off — it turns "you
 * are here" into "do not cross without a clearance", or the reverse, which is
 * the mistake that ends in a runway incursion.
 *
 *   node --test "scripts/environment-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  airfieldSigns, guardPhase, signWidthM,
  SIGN_TYPE, SIGN_COLOURS, GUARD_FLASH_HZ,
} from '../../../src/environment/airfieldSigns.js';

const runway = (o = {}) => ({ lengthM: 1500, widthM: 45, designator: '12/30', ...o });

// ── the colour code ─────────────────────────────────────────────────────────

test('MANDATORY signs are white on red', () => {
  // Runway holding positions. The one colour a pilot must never misread.
  const c = SIGN_COLOURS[SIGN_TYPE.MANDATORY];
  assert.equal(c.face, '#c1121f');
  assert.equal(c.legend, '#ffffff');
});

test('LOCATION signs are yellow on black, WITH a border', () => {
  /*
    The yellow border is part of the standard, not decoration — it is what
    distinguishes a location sign from a distance-remaining sign, which is
    also a black panel.
  */
  const c = SIGN_COLOURS[SIGN_TYPE.LOCATION];
  assert.equal(c.face, '#000000');
  assert.equal(c.legend, '#f2c200');
  assert.ok(c.border, 'location signs carry a yellow border');
});

test('DIRECTION signs are black on yellow — the inverse of location', () => {
  const dir = SIGN_COLOURS[SIGN_TYPE.DIRECTION];
  const loc = SIGN_COLOURS[SIGN_TYPE.LOCATION];
  assert.equal(dir.face, loc.legend, 'one is the other inverted');
  assert.equal(dir.legend, loc.face);
});

test('every sign type has a defined palette', () => {
  for (const type of Object.values(SIGN_TYPE)) {
    const c = SIGN_COLOURS[type];
    assert.ok(c, `${type} has colours`);
    assert.match(c.face, /^#[0-9a-f]{6}$/i, `${type} face`);
    assert.match(c.legend, /^#[0-9a-f]{6}$/i, `${type} legend`);
    assert.notEqual(c.face, c.legend, `${type} legend is readable against its face`);
  }
});

// ── what is placed, and where ───────────────────────────────────────────────

test('holding position signs name BOTH runway ends', () => {
  /*
    The sign guards the whole runway: a pilot holding there could be cleared
    onto either direction, so it has to name what they are about to enter.
    "12" alone would be wrong half the time.
  */
  const signs = airfieldSigns(runway({ designator: '12/30' }), 120);
  const holds = signs.filter((s) => s.type === SIGN_TYPE.MANDATORY);
  assert.ok(holds.length >= 2, 'more than one holding position');
  for (const h of holds) assert.equal(h.legend, '12-30');
});

test('a single-ended designator still produces a sensible legend', () => {
  const signs = airfieldSigns(runway({ designator: '09' }), 120);
  const hold = signs.find((s) => s.type === SIGN_TYPE.MANDATORY);
  assert.equal(hold.legend, '09', 'no stray separator');
});

test('every holding position carries runway guard lights', () => {
  /*
    The wig-wag exists for runway incursions, which is what kills most people
    on the ground at an airport. A holding position without them is the one
    place this signage must not be incomplete.
  */
  const signs = airfieldSigns(runway(), 120);
  const holds = signs.filter((s) => s.type === SIGN_TYPE.MANDATORY);
  assert.ok(holds.every((h) => h.guard === true));
  // And nothing else does — guard lights elsewhere would be meaningless.
  const others = signs.filter((s) => s.type !== SIGN_TYPE.MANDATORY);
  assert.ok(others.every((s) => s.guard === false));
});

test('holding positions sit OFF the runway, not on it', () => {
  const r = runway();
  const signs = airfieldSigns(r, 120);
  for (const s of signs.filter((x) => x.type === SIGN_TYPE.MANDATORY)) {
    assert.ok(s.x > r.widthM / 2, `sign at x=${s.x} is clear of the pavement`);
  }
});

test('distance-remaining signs count DOWN toward each end', () => {
  /*
    The numeral is thousands of feet remaining, and which end counts depends
    on which way the pilot is rolling — so each sign carries a legend for each
    direction, exactly as the edge-light caution zone does.
  */
  const signs = airfieldSigns(runway({ lengthM: 2400 }), 120)
    .filter((s) => s.type === SIGN_TYPE.DISTANCE)
    .sort((a, b) => a.z - b.z);

  assert.ok(signs.length >= 3, `${signs.length} distance signs on a 2,400 m runway`);
  for (let i = 1; i < signs.length; i++) {
    assert.ok(Number(signs[i].legend) <= Number(signs[i - 1].legend),
      'counts down in one direction');
    assert.ok(Number(signs[i].legendFromHe) >= Number(signs[i - 1].legendFromHe),
      'and up in the other');
  }
});

test('a short runway gets few or no distance signs', () => {
  // They are spaced every 1,000 ft; a 600 m strip has nowhere to put them.
  const signs = airfieldSigns(runway({ lengthM: 600 }), 120)
    .filter((s) => s.type === SIGN_TYPE.DISTANCE);
  assert.ok(signs.length <= 1, `${signs.length} on a 600 m runway`);
});

test('every sign has a finite position and a legend', () => {
  for (const lengthM of [600, 1500, 4000]) {
    for (const s of airfieldSigns(runway({ lengthM }), 120)) {
      assert.ok(Number.isFinite(s.x) && Number.isFinite(s.z), `${s.type} position`);
      assert.ok(Number.isFinite(s.facing), `${s.type} facing`);
      assert.ok(String(s.legend ?? '').length > 0, `${s.type} has a legend`);
    }
  }
});

// ── runway guard lights ─────────────────────────────────────────────────────

test('guard lights ALTERNATE — never both on, never both off', () => {
  /*
    The alternation is the entire visual signature. A synchronised pair would
    read as an ordinary obstruction light and lose all of its meaning.
  */
  const seen = new Set();
  for (let t = 0; t < 4; t += 1 / 60) seen.add(guardPhase(t));
  assert.deepEqual([...seen].sort(), [0, 1], 'both phases occur');

  // At any instant exactly one is lit.
  for (let t = 0; t < 2; t += 0.05) {
    const p = guardPhase(t);
    assert.ok(p === 0 || p === 1, `one lamp at t=${t.toFixed(2)}: ${p}`);
  }
});

test('they flash at the published rate', () => {
  /*
    Stated as the PERIOD rather than by counting transitions. A first draft
    counted edges over one second and compared them to an invented formula,
    which was simply wrong arithmetic about correct behaviour — the kind of
    test that sends you looking for a bug in the code.

    At 1 Hz the pair swaps every half second and returns to where it started
    after a full one.
  */
  const period = 1 / GUARD_FLASH_HZ;
  for (let t = 0; t < 3; t += 0.07) {
    assert.notEqual(guardPhase(t), guardPhase(t + period / 2),
      `swapped half a period after t=${t.toFixed(2)}`);
    assert.equal(guardPhase(t), guardPhase(t + period),
      `back again a full period after t=${t.toFixed(2)}`);
  }
});

// ── sizing ──────────────────────────────────────────────────────────────────

test('signs are sized to their legend', () => {
  assert.ok(signWidthM('12-30') > signWidthM('A'), 'a longer legend needs a wider panel');
  assert.ok(signWidthM('') > 0, 'and an empty one still has a panel');
});
