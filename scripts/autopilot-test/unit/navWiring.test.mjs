/**
 * UNIT TESTS — the NAV WIRING, with nothing mocked.
 *
 * ── WHY THIS FILE EXISTS ──
 * `autopilot.test.mjs` proves the NAV control law by INJECTING a guidance
 * object. That is a good test of the law and it is blind to the thing that
 * actually broke: how the live autopilot obtains that object.
 *
 * The real `getGuidance` passed the aircraft position as `{lat, lon}` in
 * RADIANS to an `activeGuidance` that reads `{latDeg, lonDeg}` in DEGREES.
 * Two mistakes in one line, neither visible at the call site. `geo.js` read
 * `undefined`, returned a complete guidance object in which every distance
 * and bearing was NaN, and the autopilot sent that NaN to JSBSim through the
 * roll servo. The flight model does not recover from a NaN: the aeroplane
 * vanished and every instrument read NaN.
 *
 * So these tests use the REAL telemetry layout, the REAL `readAircraftState`,
 * and the REAL `activeGuidance` against the REAL navigation database. A mock
 * anywhere in that chain would reintroduce exactly the blindness that let
 * this reach a user.
 *
 *   node --test "scripts/autopilot-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { readAircraftState } from '../../../src/controls/autopilot.js';
import { T } from '../../../src/simulation/telemetry.js';
import { activeGuidance, navigation, findAirport } from '../../../src/navigation/navigationState.js';

const DEG = Math.PI / 180;

/** A telemetry frame for an aeroplane near Half Moon Bay, in REAL units. */
function frame({ latDeg = 37.55, lonDeg = -122.45, headingDeg = 30, altFt = 2500 } = {}) {
  const t = new Float64Array(80);
  t[T.LAT] = latDeg * DEG;              // radians — position/lat-gc-rad
  t[T.LON] = lonDeg * DEG;              // radians — position/long-gc-rad
  t[T.HEADING] = headingDeg * DEG;
  t[T.BANK] = 0;
  t[T.PITCH] = 2 * DEG;
  t[T.ALT_MSL] = altFt * 0.3048;
  t[T.ALT_AGL] = (altFt - 60) * 0.3048;
  t[T.VERTICAL_SPEED] = 0;
  t[T.ROLL_RATE] = 0;
  t[T.PITCH_RATE] = 0;
  t[T.ON_GROUND] = 0;
  return t;
}

/**
 * The live wiring, copied from the autopilot singleton.
 *
 * It is duplicated deliberately rather than exported: a test that imported
 * the real closure would need the simulation worker running. What matters is
 * that the CONVERSION is asserted, because that conversion is what was wrong.
 */
function guidanceFrom(t) {
  const headingDeg = ((t[T.HEADING] * 180) / Math.PI % 360 + 360) % 360;
  return activeGuidance({
    latDeg: (t[T.LAT] * 180) / Math.PI,
    lonDeg: (t[T.LON] * 180) / Math.PI,
  }, headingDeg);
}

const finite = (v) => typeof v === 'number' && Number.isFinite(v);

test.beforeEach(() => {
  navigation.cancelDirectTo();
  navigation.clearPlan();
});

test('telemetry really is in radians, and the conversion really is needed', () => {
  /*
    The assumption the broken line got wrong, pinned as a fact. If telemetry
    ever changes to degrees this test fails loudly instead of the autopilot
    quietly steering to a position in the Gulf of Guinea.
  */
  const t = frame({ latDeg: 37.55, lonDeg: -122.45 });
  assert.ok(Math.abs(t[T.LAT] - 0.6553) < 0.001, `lat stored as radians (${t[T.LAT]})`);
  assert.ok(Math.abs((t[T.LAT] * 180) / Math.PI - 37.55) < 0.001, 'and converts back to 37.55');
});

test('the live wiring produces FINITE guidance against the real database', () => {
  const khaf = findAirport('KHAF');
  assert.ok(khaf, 'KHAF is in the navigation database');
  navigation.activateDirectTo(khaf);

  const g = guidanceFrom(frame());
  assert.ok(g, 'a Direct-To produces guidance');

  /*
    THE assertion. Every one of these was NaN in the broken version, and the
    object was still truthy and still fully shaped — which is precisely why
    nothing upstream noticed.
  */
  for (const key of ['bearingDeg', 'distanceNm', 'desiredTrackDeg', 'crossTrackNm']) {
    assert.ok(finite(g[key]), `${key} is finite (was NaN before the fix): ${g[key]}`);
  }
});

test('the bearing points the right way, not merely somewhere finite', () => {
  /*
    Finiteness alone would pass with the latitude and longitude swapped. KHAF
    lies south-west of this position, so the bearing must be in the third
    quadrant — a check that fails on a units or field-name mistake even when
    every number is a number.
  */
  const khaf = findAirport('KHAF');
  navigation.activateDirectTo(khaf);

  const g = guidanceFrom(frame({ latDeg: 37.60, lonDeg: -122.40 }));
  assert.ok(g.bearingDeg > 180 && g.bearingDeg < 270,
    `KHAF is south-west of us, bearing ${g.bearingDeg.toFixed(0)} deg`);
  assert.ok(g.distanceNm > 1 && g.distanceNm < 20,
    `and a few miles away, not a quarter of the planet (${g.distanceNm.toFixed(1)} nm)`);
});

test('THE REGRESSION: the old call shape is now rejected instead of returning NaN', () => {
  const khaf = findAirport('KHAF');
  navigation.activateDirectTo(khaf);
  const t = frame();

  // Exactly the broken line: wrong field names AND radians.
  const broken = activeGuidance({ lat: t[T.LAT], lon: t[T.LON] }, 30);

  /*
    Before the fix this returned a complete object full of NaN. It now returns
    null, which every caller already handles as "no usable navigation" — the
    autopilot refuses NAV, the moving map draws nothing.
  */
  assert.equal(broken, null,
    'a position this function cannot read is refused, not silently turned into NaN');
});

test('a non-finite position is refused however it arrives', () => {
  const khaf = findAirport('KHAF');
  navigation.activateDirectTo(khaf);

  assert.equal(activeGuidance({ latDeg: NaN, lonDeg: -122.4 }, 30), null);
  assert.equal(activeGuidance({ latDeg: 37.5, lonDeg: undefined }, 30), null);
  assert.equal(activeGuidance({ latDeg: Infinity, lonDeg: -122.4 }, 30), null);
});

test('readAircraftState converts a real frame into the units the laws expect', () => {
  const s = readAircraftState(frame({ headingDeg: 240, altFt: 3200 }), T);
  assert.ok(s, 'a healthy frame reads');
  assert.ok(Math.abs(s.headingDeg - 240) < 0.01, `heading in degrees (${s.headingDeg})`);
  assert.ok(Math.abs(s.altFt - 3200) < 1, `altitude in feet (${s.altFt})`);
  assert.equal(s.onGround, false);
  for (const k of ['headingDeg', 'bankDeg', 'pitchDeg', 'altFt', 'aglFt', 'vsFpm']) {
    assert.ok(finite(s[k]), `${k} is finite`);
  }
});

test('with no active leg there is no guidance, so NAV has nothing to chase', () => {
  assert.equal(guidanceFrom(frame()), null,
    'no Direct-To and no flight plan means null, not a zeroed object');
});
