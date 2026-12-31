/**
 * UNIT TESTS — ground awareness.
 *
 * ── WHAT IS ACTUALLY BEING TESTED ──
 * Runway incursions are the thing that kills most people on the ground at an
 * airport. The whole yellow-and-black apparatus — holding position signs,
 * surface markings, alternating wig-wag lights — exists for one event: an
 * aeroplane crossing onto a runway it was not meant to be on.
 *
 * So the cases that matter are not "does it know it is on a taxiway". They
 * are: does it notice the holding position BEFORE the aeroplane reaches it,
 * does it agree with where the guard lights were actually drawn, and does it
 * count runway remaining in the direction the aeroplane is actually rolling.
 *
 *   node --test "scripts/environment-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  groundAwareness, describeGround,
  SURFACE, HOLD, HOLD_SHORT_SETBACK_M, HOLD_SHORT_WARN_M, AIRBORNE_AGL_FT,
} from '../../../src/environment/groundAwareness.js';

const M_PER_DEG_LAT = (6378137 * Math.PI) / 180;

/** A runway running due north, `lengthM` long, starting at the origin. */
function northRunway(lengthM = 1500, widthM = 45) {
  return {
    designator: '36/18',
    widthM,
    ends: {
      le: { latDeg: 0, lonDeg: 0 },
      he: { latDeg: lengthM / M_PER_DEG_LAT, lonDeg: 0 },
    },
  };
}

const airport = (runways) => ({ latDeg: 0, lonDeg: 0, runways });

/** A position `north` metres and `east` metres from the origin. */
function at(north, east, extra = {}) {
  return {
    latDeg: north / M_PER_DEG_LAT,
    lonDeg: east / M_PER_DEG_LAT,      // cos(0) = 1 at the equator
    altAglFt: 0,
    headingDeg: 0,
    groundSpeedKt: 10,
    ...extra,
  };
}

// ── airborne ────────────────────────────────────────────────────────────────

test('above the airborne threshold, nothing on the ground applies', () => {
  const g = groundAwareness(at(750, 0, { altAglFt: AIRBORNE_AGL_FT + 5 }),
    airport([northRunway()]));
  assert.equal(g.surface, SURFACE.AIRBORNE);
  assert.equal(g.hold.state, HOLD.CLEAR);
});

test('rolling on the runway is NOT airborne', () => {
  // The threshold has to sit above gear height or every take-off roll lies.
  const g = groundAwareness(at(750, 0, { altAglFt: 2 }), airport([northRunway()]));
  assert.equal(g.surface, SURFACE.RUNWAY);
});

// ── on the runway ───────────────────────────────────────────────────────────

test('the centreline is on the runway; well off the side is not', () => {
  const ap = airport([northRunway(1500, 45)]);
  assert.equal(groundAwareness(at(750, 0), ap).surface, SURFACE.RUNWAY);
  assert.equal(groundAwareness(at(750, 200), ap).surface, SURFACE.APRON);
});

test('past the end of the pavement is off the runway', () => {
  const ap = airport([northRunway(1500)]);
  assert.equal(groundAwareness(at(1600, 0), ap).surface, SURFACE.APRON);
});

// ── runway remaining ────────────────────────────────────────────────────────

test('runway remaining counts toward the end you are ROLLING toward', () => {
  /*
    The same point gives two different answers depending on direction, exactly
    as the distance-remaining signs do. An aborted take-off and a landing
    rollout are when this number matters, and they can point either way.
  */
  const ap = airport([northRunway(1500)]);

  const northbound = groundAwareness(at(500, 0, { headingDeg: 0 }), ap);
  assert.ok(Math.abs(northbound.runway.distanceRemainingM - 1000) < 2,
    `${northbound.runway.distanceRemainingM.toFixed(0)} m left heading north`);

  const southbound = groundAwareness(at(500, 0, { headingDeg: 180 }), ap);
  assert.ok(Math.abs(southbound.runway.distanceRemainingM - 500) < 2,
    `${southbound.runway.distanceRemainingM.toFixed(0)} m left heading south`);
});

test('remaining distance never goes negative or exceeds the runway', () => {
  const ap = airport([northRunway(1500)]);
  for (let d = 0; d <= 1500; d += 50) {
    for (const hdg of [0, 180]) {
      const g = groundAwareness(at(d, 0, { headingDeg: hdg }), ap);
      const r = g.runway.distanceRemainingM;
      assert.ok(r >= 0 && r <= 1500 + 1, `${r} m at ${d} m, heading ${hdg}`);
    }
  }
});

test('the two directions always sum to the runway length', () => {
  const ap = airport([northRunway(1500)]);
  for (let d = 100; d < 1500; d += 100) {
    const a = groundAwareness(at(d, 0, { headingDeg: 0 }), ap).runway.distanceRemainingM;
    const b = groundAwareness(at(d, 0, { headingDeg: 180 }), ap).runway.distanceRemainingM;
    assert.ok(Math.abs(a + b - 1500) < 2, `${a.toFixed(0)} + ${b.toFixed(0)} at ${d} m`);
  }
});

// ── holding positions ───────────────────────────────────────────────────────

test('the warning fires BEFORE the holding position, not at it', () => {
  /*
    A warning that arrives as the wheels cross the line is not a warning.
  */
  const ap = airport([northRunway(1500, 45)]);
  const holdLineE = 45 / 2 + HOLD_SHORT_SETBACK_M;

  const approaching = groundAwareness(at(750, holdLineE + 20), ap);
  assert.equal(approaching.hold.state, HOLD.APPROACHING);
  assert.equal(approaching.hold.designator, '36/18');
  assert.ok(approaching.hold.distanceM > 0, 'reports distance still to run');
});

test('far out on the apron there is no holding position warning', () => {
  const ap = airport([northRunway(1500, 45)]);
  const far = 45 / 2 + HOLD_SHORT_SETBACK_M + HOLD_SHORT_WARN_M + 50;
  assert.equal(groundAwareness(at(750, far), ap).hold.state, HOLD.CLEAR);
});

test('past the line but not yet on the pavement is INSIDE — an incursion', () => {
  /*
    Reported separately from APPROACHING because the right advice differs:
    one is "be ready to stop", the other is "you are in the wrong place".
  */
  const ap = airport([northRunway(1500, 45)]);
  const g = groundAwareness(at(750, 45 / 2 + 10), ap);
  assert.equal(g.hold.state, HOLD.INSIDE);
  assert.notEqual(g.surface, SURFACE.RUNWAY, 'not on the pavement yet');
});

test('once ON the runway the holding position is moot', () => {
  const ap = airport([northRunway(1500, 45)]);
  const g = groundAwareness(at(750, 0), ap);
  assert.equal(g.surface, SURFACE.RUNWAY);
  assert.equal(g.hold.state, HOLD.CLEAR, 'behind you, and no longer the point');
});

test('being off the END of a runway is not approaching its holding position', () => {
  /*
    A naive perpendicular-distance test says a point 500 m beyond the
    threshold, on the extended centreline, is zero metres from the holding
    position. It is not near one at all.
  */
  const ap = airport([northRunway(1500, 45)]);
  assert.equal(groundAwareness(at(1700, 0), ap).hold.state, HOLD.CLEAR);
});

test('the warning distance matches where the guard lights were drawn', async () => {
  /*
    The warning MUST agree with the wig-wags the pilot can see. A reminder
    that fires thirty metres from lights drawn at forty is worse than none:
    it teaches that the lights and the warning mean different things.
  */
  const signs = await import('../../../src/environment/airfieldSigns.js');
  const placed = signs.airfieldSigns({ lengthM: 1500, widthM: 45, designator: '36/18' }, 120)
    .find((s) => s.guard === true);

  const expected = 45 / 2 + HOLD_SHORT_SETBACK_M;
  assert.ok(Math.abs(placed.x - expected) < 0.001,
    `guard lights at x=${placed.x}, awareness uses ${expected}`);
});

// ── multiple runways ────────────────────────────────────────────────────────

test('every runway is checked, not just the one in use', () => {
  /*
    The aeroplane can be standing on a runway it has no business being on,
    which is exactly the case worth catching.
  */
  const second = {
    designator: '09/27',
    widthM: 45,
    ends: {
      le: { latDeg: 300 / M_PER_DEG_LAT, lonDeg: -800 / M_PER_DEG_LAT },
      he: { latDeg: 300 / M_PER_DEG_LAT, lonDeg: 800 / M_PER_DEG_LAT },
    },
  };
  const ap = airport([northRunway(1500, 45), second]);

  const g = groundAwareness(at(300, 400, { headingDeg: 90 }), ap);
  assert.equal(g.surface, SURFACE.RUNWAY);
  assert.equal(g.runway.designator, '09/27', 'found the crossing runway');
});

// ── taxiways ────────────────────────────────────────────────────────────────

test('a taxiway is identified by name where OSM has one', () => {
  const ap = airport([northRunway(1500, 45)]);
  // Scene ENU: [x, z] with z NEGATIVE north.
  const taxiways = [{
    ref: 'A', widthM: 18, points: [[150, 0], [150, -1500]],
  }];
  const g = groundAwareness(at(700, 150), ap, taxiways);
  assert.equal(g.surface, SURFACE.TAXIWAY);
  assert.equal(g.taxiway.ref, 'A');
});

test('north is NEGATIVE z — reading it the other way mirrors the airport', () => {
  /*
    The sign error that would otherwise pass every synthetic test: at a field
    with parallel taxiways either side of the runway it produces confidently
    wrong answers rather than obviously broken ones.
  */
  const ap = airport([northRunway(1500, 45)]);
  const northHalf = [{ ref: 'A', widthM: 18, points: [[150, -1000], [150, -1400]] }];

  // The taxiway lies 1,000–1,400 m NORTH. We should be on it there...
  assert.equal(groundAwareness(at(1200, 150), ap, northHalf).surface, SURFACE.TAXIWAY);
  // ...and not at its mirror image to the south.
  assert.equal(groundAwareness(at(-1200, 150), ap, northHalf).surface, SURFACE.APRON);
});

test('an unnamed taxiway is still a taxiway', () => {
  // KHAF has 29 taxiways and not one carries a name in OSM.
  const ap = airport([northRunway(1500, 45)]);
  const g = groundAwareness(at(700, 150), ap,
    [{ ref: null, widthM: 18, points: [[150, 0], [150, -1500]] }]);
  assert.equal(g.surface, SURFACE.TAXIWAY);
  assert.equal(g.taxiway.ref, null);
  assert.equal(describeGround(g), 'On a taxiway', 'degrades without inventing a name');
});

test('degenerate taxiway geometry is ignored rather than thrown on', () => {
  const ap = airport([northRunway(1500, 45)]);
  const junk = [
    { ref: 'X', widthM: 18, points: [] },
    { ref: 'Y', widthM: 18, points: [[0, 0]] },
    { ref: 'Z', widthM: 18 },
    null,
  ];
  assert.doesNotThrow(() => groundAwareness(at(700, 150), ap, junk));
});

// ── it reports position, never permission ───────────────────────────────────

test('nothing it says reads as a clearance', () => {
  const ap = airport([northRunway(1500, 45)]);
  for (const e of [0, 30, 60, 150, 400]) {
    const text = describeGround(groundAwareness(at(750, e), ap)) ?? '';
    assert.doesNotMatch(text, /\bcleared\b|\bclearance\b|may (cross|enter)/i, text);
  }
});

// ── against the real catalogue ──────────────────────────────────────────────

test('real airport geometry produces sane answers at every runway midpoint', async () => {
  const { AIRPORT_CATALOGUE } = await import('../../../src/environment/airportCatalogue.js');
  const { getOsmAirportScenery } = await import('../../../src/environment/osmScenery.js');

  for (const ap of AIRPORT_CATALOGUE) {
    const taxiways = getOsmAirportScenery(ap.icao)?.taxiways ?? [];
    for (const rwy of ap.runways) {
      const mid = {
        latDeg: (rwy.ends.le.latDeg + rwy.ends.he.latDeg) / 2,
        lonDeg: (rwy.ends.le.lonDeg + rwy.ends.he.lonDeg) / 2,
        altAglFt: 0,
        headingDeg: rwy.ends.le.headingDegT ?? 0,
        groundSpeedKt: 20,
      };
      const g = groundAwareness(mid, ap, taxiways);
      const where = `${ap.icao}/${rwy.designator}`;

      assert.equal(g.surface, SURFACE.RUNWAY, `${where} midpoint is on the runway`);
      assert.equal(g.runway.designator, rwy.designator, `${where} identified itself`);

      const r = g.runway.distanceRemainingM;
      assert.ok(Number.isFinite(r) && r > 0, `${where} has runway ahead`);
      assert.ok(Math.abs(r - g.runway.lengthM / 2) < g.runway.lengthM * 0.05,
        `${where} midpoint leaves about half: ${r.toFixed(0)} of ${g.runway.lengthM.toFixed(0)}`);
    }
  }
});

test('the aeroplane is not on a runway when parked well away from one', async () => {
  const { getAirport } = await import('../../../src/environment/airportCatalogue.js');
  const khaf = getAirport('KHAF');
  // A kilometre north of the field reference point is not pavement.
  const g = groundAwareness({
    latDeg: khaf.latDeg + 1000 / M_PER_DEG_LAT,
    lonDeg: khaf.lonDeg,
    altAglFt: 0,
    headingDeg: 0,
  }, khaf);
  assert.notEqual(g.surface, SURFACE.RUNWAY);
});
