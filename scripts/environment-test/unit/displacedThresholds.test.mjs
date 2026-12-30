/**
 * UNIT TESTS — displaced thresholds, PAPI system size, and REIL siting.
 *
 * ── WHY THESE ARE WORTH A FILE OF THEIR OWN ──
 * A displaced threshold is pavement you may roll on but may not land before.
 * It exists because something off the end — terrain, a road, an obstacle —
 * makes the approach over the first part of the runway unsafe, so the
 * published threshold is moved inward and the approach slope is built to the
 * NEW point.
 *
 * Siting the green bar and the PAPI at the concrete instead does not merely
 * look wrong. It aims the aeroplane at the obstacle the displacement exists
 * to avoid, and it does so while looking entirely plausible — the lights are
 * the right colour, the right count, in the right pattern, just in the wrong
 * place.
 *
 * Four of this simulator's six airports carry one. Dubai's 12R is displaced
 * 2,345 ft, which is 715 m of error in where the glidepath appears to point.
 *
 *   node --test "scripts/environment-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  runwayLights, papiIndication, thresholdPoints,
  LIGHT, PAPI_GLIDEPATH_DEG, PAPI_TYPE, LIGHTING_CLASS,
} from '../../../src/environment/runwayLighting.js';

const FT_M = 0.3048;
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** A runway running due east, centred on the origin. */
function runway(lengthM = 1500, widthM = 45) {
  return {
    paveLeEnu: { x: -lengthM / 2, y: 0, z: 0 },
    paveHeEnu: { x: lengthM / 2, y: 0, z: 0 },
    lengthM,
    widthM,
  };
}

/** The same runway, with a published displacement at each end. */
function displaced(leFt, heFt, lengthM = 1500) {
  return {
    ...runway(lengthM),
    ends: { le: { displacedFt: leFt }, he: { displacedFt: heFt } },
  };
}

// ── the derivation itself ───────────────────────────────────────────────────

test('a published displacement moves the threshold inward, down the runway', () => {
  const geo = displaced(1000, 500);
  const t = thresholdPoints(geo);

  assert.ok(Math.abs(t.leDisplacedM - 1000 * FT_M) < 1e-6, 'feet converted to metres');
  assert.ok(Math.abs(t.heDisplacedM - 500 * FT_M) < 1e-6);

  // Inward means TOWARD the other end, from both directions.
  assert.ok(t.le.x > geo.paveLeEnu.x, 'the le threshold moved up the runway');
  assert.ok(t.he.x < geo.paveHeEnu.x, 'and the he threshold moved down it');
});

test('no displacement means no movement — the fix must not disturb good lights', () => {
  /*
    The regression that matters most. Three of the catalogue's runways have no
    displacement at all, and a correction that shifted those as well would
    trade one siting error for a different one.
  */
  for (const geo of [runway(), displaced(0, 0), displaced(null, undefined)]) {
    const t = thresholdPoints(geo);
    assert.ok(dist(t.le, geo.paveLeEnu) < 1e-9, 'le threshold is the pavement end');
    assert.ok(dist(t.he, geo.paveHeEnu) < 1e-9, 'he threshold is the pavement end');
  }
});

test('a nonsense displacement is clamped inside the pavement', () => {
  // A data error here would otherwise put the aiming point behind the aeroplane.
  const geo = displaced(99999, 99999);
  const t = thresholdPoints(geo);
  for (const p of [t.le, t.he]) {
    assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z));
    assert.ok(p.x >= geo.paveLeEnu.x - 1 && p.x <= geo.paveHeEnu.x + 1,
      `clamped onto the runway, got x=${p.x.toFixed(1)}`);
  }
});

test('a negative displacement is treated as none, not as a threshold off the end', () => {
  const t = thresholdPoints(displaced(-500, 0));
  assert.equal(t.leDisplacedM, 0);
});

// ── what hangs off the threshold ────────────────────────────────────────────

test('the green threshold bar sits at the DISPLACED threshold', () => {
  const geo = displaced(1000, 0);
  const expected = geo.paveLeEnu.x + 1000 * FT_M;
  for (const t of runwayLights(geo).thresholds.filter((x) => x.end === 'le')) {
    assert.ok(Math.abs(t.x - expected) < 0.5,
      `bar at x=${t.x.toFixed(1)}, expected ${expected.toFixed(1)}`);
    assert.equal(t.colourApproach, LIGHT.GREEN);
  }
});

test('the PAPI moves with the threshold it serves', () => {
  /*
    The PAPI is the one piece of airport lighting a pilot FLIES rather than
    merely looks at. Left at the pavement end it projects its slope to the
    wrong aiming point, and a pilot tracking it faithfully touches down 232 m
    short of where the published approach puts them.
  */
  const plain = runwayLights(runway()).papi.filter((u) => u.end === 'le');
  const moved = runwayLights(displaced(763, 0)).papi.filter((u) => u.end === 'le');

  const shift = dist(plain[0], moved[0]);
  assert.ok(Math.abs(shift - 763 * FT_M) < 0.5,
    `PAPI shifted ${shift.toFixed(1)} m, expected ${(763 * FT_M).toFixed(1)}`);
});

test('an undisplaced end keeps its lights exactly where they were', () => {
  const plain = runwayLights(runway());
  const mixed = runwayLights(displaced(0, 800));

  const a = plain.thresholds.filter((t) => t.end === 'le');
  const b = mixed.thresholds.filter((t) => t.end === 'le');
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) {
    assert.ok(dist(a[i], b[i]) < 1e-9, 'the undisplaced end did not move');
  }
});

// ── runway end lights ───────────────────────────────────────────────────────

test('red runway END lights mark the pavement the threshold left behind', () => {
  const geo = displaced(900, 0);
  const { ends } = runwayLights(geo);
  const le = ends.filter((e) => e.end === 'le');

  assert.ok(le.length > 0, 'a displaced end carries runway end lights');
  for (const e of le) {
    assert.equal(e.colour, LIGHT.RED);
    assert.ok(Math.abs(e.x - geo.paveLeEnu.x) < 0.5,
      'sited at the CONCRETE, not at the threshold');
  }

  // The co-located end needs none: its red face is on the threshold fixture.
  assert.equal(ends.filter((e) => e.end === 'he').length, 0);
});

test('a co-located threshold keeps its red face; a displaced one gives it up', () => {
  /*
    One fixture cannot be the green threshold bar AND the red runway end light
    once those are hundreds of metres apart. Leaving the red face on a
    displaced bar plants a stop signal in the middle of usable pavement.
  */
  const co = runwayLights(runway()).thresholds[0];
  assert.equal(co.colourFromRunway, LIGHT.RED, 'split lens where they coincide');
  assert.equal(co.displaced, false);

  const moved = runwayLights(displaced(700, 700)).thresholds[0];
  assert.equal(moved.colourFromRunway, null);
  assert.equal(moved.displaced, true);
});

// ── pre-threshold edge lights ───────────────────────────────────────────────

test('pre-threshold edge lights show RED to the pilot they concern — only to them', () => {
  /*
    Red edge lights beneath you on short final mean you are short of the
    threshold. The SAME fixtures must stay white to a pilot rolling out from
    the opposite direction, who is on perfectly legal pavement.
  */
  const geo = displaced(1000, 0);
  const inZone = runwayLights(geo).edges
    .filter((e) => e.x < geo.paveLeEnu.x + 1000 * FT_M - 1);

  assert.ok(inZone.length > 0, 'the zone contains fixtures');
  for (const e of inZone) {
    assert.equal(e.colourFromLe, LIGHT.RED, 'red to the arriving pilot');
    assert.notEqual(e.colourFromHe, LIGHT.RED, 'white to the one rolling out');
  }
});

test('red outranks amber — "you may not land here" beats "you are near the end"', () => {
  // A short runway where the caution zone and the pre-threshold zone overlap.
  const far = runwayLights(displaced(0, 900, 900)).edges
    .filter((e) => e.preThresholdFromHe);

  assert.ok(far.length > 0, 'the zones do overlap in this case');
  for (const e of far) assert.equal(e.colourFromHe, LIGHT.RED);
});

test('an undisplaced runway has no red edge lights at all', () => {
  for (const e of runwayLights(runway()).edges) {
    assert.notEqual(e.colourFromLe, LIGHT.RED);
    assert.notEqual(e.colourFromHe, LIGHT.RED);
  }
});

// ── PAPI system size ────────────────────────────────────────────────────────

test('a P2 is two boxes and a P4 is four — installed, not assumed', () => {
  /*
    A P2 is not a cheaper P4: it carries strictly less information. Four boxes
    where two exist show a resolution the real field does not have.
  */
  const n = (type) => runwayLights(runway(), { papi: type }).papi
    .filter((u) => u.end === 'le').length;
  assert.equal(n(PAPI_TYPE.P4), 4);
  assert.equal(n(PAPI_TYPE.P2), 2);
  assert.equal(n(undefined), 4, 'four by default, as before');
});

test('each end can carry a different system', () => {
  const { papi } = runwayLights(runway(), { papiLe: PAPI_TYPE.P2, papiHe: PAPI_TYPE.P4 });
  assert.equal(papi.filter((u) => u.end === 'le').length, 2);
  assert.equal(papi.filter((u) => u.end === 'he').length, 4);
});

test('an end with no PAPI gets none', () => {
  const { papi } = runwayLights(runway(), { papiLe: null, papiHe: PAPI_TYPE.P4 });
  assert.equal(papi.filter((u) => u.end === 'le').length, 0);
  assert.equal(papi.filter((u) => u.end === 'he').length, 4);
});

test('both system sizes straddle the same 3.0 degree glidepath', () => {
  /*
    The nominal slope is a property of the approach, not of how many boxes
    were installed to show it. If the mean angle drifted with the unit count,
    a P2 would be flying a different approach from the P4 beside it.
  */
  for (const type of [PAPI_TYPE.P2, PAPI_TYPE.P4]) {
    const units = runwayLights(runway(), { papi: type }).papi.filter((u) => u.end === 'le');
    const mean = units.reduce((s, u) => s + u.angleDeg, 0) / units.length;
    assert.ok(Math.abs(mean - PAPI_GLIDEPATH_DEG) < 1e-9, `${type} centres on 3.0 degrees`);
  }
});

test('units are ordered steepest-first, whatever the count', () => {
  // Reversed, the indication inverts: red-over-white would mean high.
  for (const type of [PAPI_TYPE.P2, PAPI_TYPE.P4]) {
    const units = runwayLights(runway(), { papi: type }).papi.filter((u) => u.end === 'le');
    for (let i = 1; i < units.length; i++) {
      assert.ok(units[i].angleDeg < units[i - 1].angleDeg,
        `${type} unit ${i + 1} is shallower than unit ${i}`);
    }
  }
});

// ── the P2 indication bug ───────────────────────────────────────────────────

test('a P2 reads one-and-one as ON SLOPE, not "slightly low"', () => {
  /*
    The real defect this guards. `whites === 2` is on-slope for a P4 and ALL
    LIGHTS WHITE for a P2 — so the P2 on-slope split fell through to SLIGHTLY
    LOW, telling a correctly-positioned pilot to climb.
  */
  const units = runwayLights(runway(), { papi: PAPI_TYPE.P2 }).papi
    .filter((u) => u.end === 'le');

  const between = (units[0].angleDeg + units[1].angleDeg) / 2;
  const groundM = 1200;
  const eye = {
    x: units[0].x - groundM,
    y: units[0].y + groundM * Math.tan((between * Math.PI) / 180),
    z: units[0].z,
  };

  const ind = papiIndication(units, eye);
  assert.equal(ind.whites, 1, 'one white, one red');
  assert.equal(ind.verdict, 'ON SLOPE');
});

test('a P2 has no "slightly" readings at all', () => {
  // With two units the only possible readings are above, on, and below.
  const units = runwayLights(runway(), { papi: PAPI_TYPE.P2 }).papi
    .filter((u) => u.end === 'le');

  const seen = new Set();
  for (let h = 5; h < 400; h += 3) {
    seen.add(papiIndication(units, { x: units[0].x - 1500, y: h, z: units[0].z }).verdict);
  }
  assert.deepEqual([...seen].sort(), ['HIGH', 'LOW', 'ON SLOPE']);
});

test('a P4 still reads two-and-two as ON SLOPE', () => {
  const units = runwayLights(runway(), { papi: PAPI_TYPE.P4 }).papi
    .filter((u) => u.end === 'le');

  const between = (units[1].angleDeg + units[2].angleDeg) / 2;
  const groundM = 1200;
  const ind = papiIndication(units, {
    x: units[0].x - groundM,
    y: units[0].y + groundM * Math.tan((between * Math.PI) / 180),
    z: units[0].z,
  });
  assert.equal(ind.whites, 2);
  assert.equal(ind.verdict, 'ON SLOPE');
});

test('an empty PAPI reports NONE rather than dividing by nothing', () => {
  assert.equal(papiIndication([], { x: 0, y: 100, z: 0 }).verdict, 'NONE');
});

// ── REIL is configured, not inferred ────────────────────────────────────────

test('REIL can be turned off at an end that has no approach system', () => {
  /*
    The old rule fitted strobes wherever an approach system was absent, which
    is a guess dressed as a fact: no ALS makes REIL plausible, not present.
    KHAF has them at one end only.
  */
  const inferred = runwayLights(runway(), { lightingClass: LIGHTING_CLASS.BASIC });
  assert.ok(inferred.reil.some((r) => r.end === 'le'), 'still inferred by default');

  const configured = runwayLights(runway(), {
    lightingClass: LIGHTING_CLASS.BASIC, reilLe: false, reilHe: true,
  });
  assert.equal(configured.reil.filter((r) => r.end === 'le').length, 0);
  assert.ok(configured.reil.filter((r) => r.end === 'he').length > 0);
});

test('REIL stands at the displaced threshold it identifies', () => {
  // Its whole job is "the threshold is HERE". At the concrete, it lies.
  const geo = displaced(800, 0);
  const { reil } = runwayLights(geo, {
    lightingClass: LIGHTING_CLASS.BASIC, reilLe: true,
  });
  for (const r of reil.filter((x) => x.end === 'le')) {
    assert.ok(Math.abs(r.x - (geo.paveLeEnu.x + 800 * FT_M)) < 0.5);
  }
});

// ── the real airports ───────────────────────────────────────────────────────

test('every catalogue runway produces finite, on-pavement lighting', async () => {
  const { AIRPORT_CATALOGUE } = await import('../../../src/environment/airportCatalogue.js');
  const { computeSingleRunwayGeometry } = await import('../../../src/environment/runwayGeometry.js');
  const { lightingFor } = await import('../../../src/environment/airportLighting.js');

  for (const airport of AIRPORT_CATALOGUE) {
    for (const rwy of airport.runways) {
      const geo = computeSingleRunwayGeometry(airport, rwy);
      const lit = runwayLights(geo, lightingFor(airport.icao, rwy.designator));
      const where = `${airport.icao}/${rwy.designator}`;

      const all = [...lit.edges, ...lit.thresholds, ...lit.ends,
        ...lit.papi, ...lit.reil, ...lit.approach, ...lit.centreline, ...lit.tdz];
      for (const l of all) {
        assert.ok(Number.isFinite(l.x) && Number.isFinite(l.z), `${where} finite position`);
      }

      assert.ok(lit.landingLengthM > 0, `${where} has landing distance left`);
      assert.ok(lit.landingLengthM <= geo.lengthM + 1,
        `${where} landing distance does not exceed the pavement`);
    }
  }
});
