/**
 * UNIT TESTS — runway lighting.
 *
 * Checked against the PUBLISHED standards (FAA AC 150/5340-30, ICAO Annex 14)
 * rather than against the implementation, so these fail if the layout drifts
 * away from what a pilot would actually see.
 *
 * The PAPI gets the most attention, because it is the one piece of airport
 * lighting a pilot FLIES rather than merely looks at. A PAPI whose units are
 * ordered backwards still looks like a PAPI — four lights in a row, some red,
 * some white — while telling the pilot to do the opposite of the right thing.
 *
 *   node --test "scripts/environment-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  runwayLights, papiColour, papiIndication,
  LIGHT, EDGE_SPACING_M, CAUTION_ZONE_M, PAPI_GLIDEPATH_DEG,
  LIGHTING_CLASS, APPROACH_SYSTEM, taxiwayLights,
} from '../../../src/environment/runwayLighting.js';

/** A runway running due east, `lengthM` long, centred on the origin. */
function runway(lengthM = 1500, widthM = 45) {
  return {
    paveLeEnu: { x: -lengthM / 2, y: 0, z: 0 },
    paveHeEnu: { x: lengthM / 2, y: 0, z: 0 },
    lengthM,
    widthM,
  };
}

// ── edge lights ─────────────────────────────────────────────────────────────

test('edge lights never exceed the 200 ft maximum spacing', () => {
  for (const lengthM of [700, 1200, 1500, 2400, 4000]) {
    const { spacingM } = runwayLights(runway(lengthM));
    assert.ok(spacingM <= EDGE_SPACING_M + 1e-9,
      `${lengthM} m runway spaced at ${spacingM.toFixed(1)} m`);
  }
});

test('they are UNIFORMLY spaced with a fixture at each end', () => {
  /*
    The standard requires uniform spacing and a light at both ends, which is
    why the spacing is derived by dividing the runway rather than stepping a
    fixed 61 m and leaving a short gap at the far end.
  */
  const { edges, spacingM } = runwayLights(runway(1500));
  const xs = [...new Set(edges.map((e) => Math.round(e.x * 100) / 100))].sort((a, b) => a - b);
  assert.ok(Math.abs(xs[0] - -750) < 0.01, 'a light exactly at the first threshold');
  assert.ok(Math.abs(xs[xs.length - 1] - 750) < 0.01, 'and exactly at the last');
  for (let i = 1; i < xs.length; i++) {
    assert.ok(Math.abs((xs[i] - xs[i - 1]) - spacingM) < 0.01, 'every gap identical');
  }
});

test('there are lights down BOTH sides, outside the pavement', () => {
  const { edges } = runwayLights(runway(1500, 45));
  const left = edges.filter((e) => e.z > 0);
  const right = edges.filter((e) => e.z < 0);
  assert.equal(left.length, right.length, 'symmetric');
  // 45 m wide runway, lights 3 m outside the edge: 22.5 + 3.
  assert.ok(Math.abs(Math.abs(left[0].z) - 25.5) < 0.01, `offset ${left[0].z.toFixed(2)} m`);
});

test('the last 2,000 ft show AMBER to the landing pilot', () => {
  const { edges } = runwayLights(runway(2400));
  // Approaching the `le` end means landing towards `he`, so the caution zone
  // is at the high-x end.
  const farEnd = edges.filter((e) => e.x > 2400 / 2 - CAUTION_ZONE_M + 1);
  assert.ok(farEnd.length > 0);
  assert.ok(farEnd.every((e) => e.colourFromLe === LIGHT.AMBER),
    'amber in the last 2,000 ft');
  const nearEnd = edges.filter((e) => e.x < 0);
  assert.ok(nearEnd.every((e) => e.colourFromLe === LIGHT.WHITE), 'white earlier on');
});

test('ONE fixture is amber to one direction and white to the other', () => {
  /*
    The subtlety that makes this a per-direction property rather than a
    per-fixture one: a light in the last 2,000 ft of 12 is in the FIRST
    2,000 ft of 30. A single stored colour would be wrong half the time.
  */
  const { edges } = runwayLights(runway(2400));
  const mixed = edges.filter((e) => e.colourFromLe !== e.colourFromHe);
  assert.ok(mixed.length > 0, 'such fixtures exist');
  for (const e of mixed) {
    assert.ok(
      (e.colourFromLe === LIGHT.AMBER && e.colourFromHe === LIGHT.WHITE)
      || (e.colourFromLe === LIGHT.WHITE && e.colourFromHe === LIGHT.AMBER),
    );
  }
});

test('a SHORT runway caps the caution zone at half its length', () => {
  /*
    "2,000 ft or half the runway, whichever is less". Without the second
    clause a 900 m strip would be amber for two thirds of its length and the
    pilot would see caution lighting from the moment of touchdown.
  */
  const { cautionM } = runwayLights(runway(900));
  assert.equal(cautionM, 450, 'half of 900 m, not 610');
  assert.equal(runwayLights(runway(3000)).cautionM, CAUTION_ZONE_M,
    'a long runway gets the full zone');
});

// ── threshold lights ────────────────────────────────────────────────────────

test('threshold bars are GREEN to the approach and RED from the runway', () => {
  /*
    The same split-lens fixture, not two separate bars. Every runway has green
    at the end being landed towards and red at the far end at the same moment
    — which end is which depends only on which way the pilot is pointing.
  */
  const { thresholds } = runwayLights(runway(1500));
  assert.ok(thresholds.length > 0);
  for (const t of thresholds) {
    assert.equal(t.colourApproach, LIGHT.GREEN);
    assert.equal(t.colourFromRunway, LIGHT.RED);
  }
  assert.ok(thresholds.some((t) => t.end === 'le'), 'a bar at each end');
  assert.ok(thresholds.some((t) => t.end === 'he'));
});

test('threshold bars sit AT the threshold, not short of it', () => {
  const { thresholds } = runwayLights(runway(1500));
  for (const t of thresholds) {
    assert.ok(Math.abs(Math.abs(t.x) - 750) < 0.01,
      `bar at x=${t.x.toFixed(1)} is on a threshold`);
  }
});

// ── PAPI ────────────────────────────────────────────────────────────────────

test('PAPI: two white and two red means ON SLOPE', () => {
  const { papi } = runwayLights(runway(1500));
  const le = papi.filter((u) => u.end === 'le');
  assert.equal(le.length, 4, 'four units');

  // On the 3-degree path, 2 km out from the PAPI bar.
  const groundM = 2000;
  const eye = {
    x: le[0].x - groundM,
    y: le[0].y + groundM * Math.tan(PAPI_GLIDEPATH_DEG * Math.PI / 180),
    z: le[0].z,
  };
  const { whites, verdict } = papiIndication(le, eye);
  assert.equal(whites, 2, 'two white');
  assert.equal(verdict, 'ON SLOPE');
});

test('PAPI: four white when HIGH, four red when LOW', () => {
  const { papi } = runwayLights(runway(1500));
  const le = papi.filter((u) => u.end === 'le');
  const groundM = 2000;
  const at = (deg) => ({
    x: le[0].x - groundM,
    y: le[0].y + groundM * Math.tan(deg * Math.PI / 180),
    z: le[0].z,
  });

  assert.equal(papiIndication(le, at(6)).verdict, 'HIGH', 'well above slope');
  assert.equal(papiIndication(le, at(6)).whites, 4);
  assert.equal(papiIndication(le, at(1)).verdict, 'LOW', 'well below slope');
  assert.equal(papiIndication(le, at(1)).whites, 0);
});

test('PAPI: the unit NEAREST the runway is the first to go red', () => {
  /*
    THE check. Reverse the unit order and it still looks like a PAPI — four
    lights, some red, some white — while meaning the opposite. A pilot
    reading "red over white" as high would fly the correction backwards,
    into the ground.
  */
  const { papi } = runwayLights(runway(1500));
  const le = papi.filter((u) => u.end === 'le');
  for (let i = 1; i < le.length; i++) {
    assert.ok(le[i].angleDeg < le[i - 1].angleDeg,
      `unit ${i} (${le[i].angleDeg.toFixed(2)} deg) is lower-angle than unit ${i - 1}`);
  }

  // Sinking slightly below slope: the innermost unit turns red first.
  const groundM = 2000;
  const slightlyLow = {
    x: le[0].x - groundM,
    y: le[0].y + groundM * Math.tan(2.8 * Math.PI / 180),
    z: le[0].z,
  };
  assert.equal(papiColour(le[0], slightlyLow), LIGHT.RED, 'nearest unit red');
  assert.equal(papiColour(le[3], slightlyLow), LIGHT.WHITE, 'outermost still white');
});

test('PAPI units straddle the 3-degree glidepath, 20 arc-minutes apart', () => {
  const { papi } = runwayLights(runway(1500));
  const angles = papi.filter((u) => u.end === 'le').map((u) => u.angleDeg);
  assert.ok(angles[0] > PAPI_GLIDEPATH_DEG && angles[3] < PAPI_GLIDEPATH_DEG,
    `${angles.map((a) => a.toFixed(2)).join(', ')} straddle ${PAPI_GLIDEPATH_DEG}`);
  for (let i = 1; i < angles.length; i++) {
    assert.ok(Math.abs((angles[i - 1] - angles[i]) - 1 / 3) < 1e-9, 'spaced 20 arc-minutes');
  }
});

test('PAPI sits to the LEFT of the runway for each approach', () => {
  const { papi } = runwayLights(runway(1500, 45));
  const le = papi.filter((u) => u.end === 'le');
  const he = papi.filter((u) => u.end === 'he');
  /*
    Landing towards +x, left is one side; landing the other way, left is the
    other. They must be on OPPOSITE sides, or one approach has its PAPI on
    the right — where a pilot would not look for it.
  */
  assert.ok(Math.sign(le[0].z) !== Math.sign(he[0].z),
    `le at z=${le[0].z.toFixed(1)}, he at z=${he[0].z.toFixed(1)}`);
});

test('every light has a finite position', () => {
  const { edges, thresholds, papi } = runwayLights(runway(1500));
  for (const l of [...edges, ...thresholds, ...papi]) {
    for (const k of ['x', 'y', 'z']) {
      assert.ok(Number.isFinite(l[k]), `${l.kind}.${k} = ${l[k]}`);
    }
  }
});

// ── lighting classes ────────────────────────────────────────────────────────
/*
  A night approach is flown on the PATTERN. Centreline lights, touchdown-zone
  bars and a sequenced-flasher approach system mean "precision runway"; their
  ABSENCE is equally information. Giving every field the same lighting would
  look impressive and teach a sight picture that is not there.
*/

test('a BASIC field gets edge, threshold, PAPI and REIL — and nothing more', () => {
  const r = runwayLights(runway(1500), { lightingClass: LIGHTING_CLASS.BASIC });
  assert.ok(r.edges.length > 0 && r.thresholds.length > 0 && r.papi.length === 8);
  assert.equal(r.centreline.length, 0, 'no centreline lighting at a GA strip');
  assert.equal(r.tdz.length, 0, 'no touchdown-zone bars');
  assert.equal(r.approach.length, 0, 'and no approach system');
  assert.equal(r.reil.length, 4, 'but REIL at both ends, to be findable');
});

test('a PRECISION runway gets centreline and touchdown-zone lighting', () => {
  const r = runwayLights(runway(4000, 60), {
    lightingClass: LIGHTING_CLASS.PRECISION,
    approachLe: APPROACH_SYSTEM.ALSF2,
    approachHe: APPROACH_SYSTEM.ALSF2,
  });
  assert.ok(r.centreline.length > 200, `${r.centreline.length} centreline lights`);
  assert.ok(r.tdz.length > 200, `${r.tdz.length} touchdown-zone lamps`);
  assert.ok(r.approach.length > 100, `${r.approach.length} approach lights`);
  assert.equal(r.reil.length, 0, 'REIL is not fitted where a full system exists');
});

test('REIL appears only where there is NO approach system', () => {
  // It exists to make a threshold findable without one. A runway with ALSF-2
  // does not need strobes to be found; it has sixty of them.
  const oneEnd = runwayLights(runway(2000), {
    lightingClass: LIGHTING_CLASS.APPROACH,
    approachLe: APPROACH_SYSTEM.NONE,
    approachHe: APPROACH_SYSTEM.MALSR,
  });
  assert.equal(oneEnd.reil.length, 2, 'only at the end without a system');
  assert.ok(oneEnd.reil.every((l) => l.end === 'le'));
});

test('centreline lights code the runway remaining', () => {
  /*
    3,000 ft to go alternates red and white; 1,000 ft to go is solid red. It
    tells a pilot in poor visibility how much runway is left without reading
    anything.
  */
  const r = runwayLights(runway(4000), { lightingClass: LIGHTING_CLASS.PRECISION });
  const far = r.centreline.filter((c) => c.x > 2000 - 305);
  assert.ok(far.length > 0);
  assert.ok(far.every((c) => c.colourFromLe === LIGHT.RED),
    'the last 1,000 ft is solid red to the landing pilot');

  const mid = r.centreline.filter((c) => c.x > 2000 - 914 && c.x < 2000 - 305);
  assert.ok(mid.some((c) => c.colourFromLe === LIGHT.RED)
    && mid.some((c) => c.colourFromLe === LIGHT.WHITE),
  'and the 3,000 ft zone alternates');

  const early = r.centreline.filter((c) => c.x < 0);
  assert.ok(early.every((c) => c.colourFromLe === LIGHT.WHITE), 'plain white earlier on');
});

test('the centreline code is directional, like the edge caution', () => {
  const r = runwayLights(runway(4000), { lightingClass: LIGHTING_CLASS.PRECISION });
  const mixed = r.centreline.filter((c) => c.colourFromLe !== c.colourFromHe);
  assert.ok(mixed.length > 0,
    'the last 3,000 ft of one direction is the first 3,000 ft of the other');
});

test('ALSF-2 carries red side rows; MALSR does not', () => {
  const alsf = runwayLights(runway(3000), {
    lightingClass: LIGHTING_CLASS.PRECISION, approachLe: APPROACH_SYSTEM.ALSF2,
  });
  const malsr = runwayLights(runway(3000), {
    lightingClass: LIGHTING_CLASS.APPROACH, approachLe: APPROACH_SYSTEM.MALSR,
  });
  assert.ok(alsf.approach.some((l) => l.colour === LIGHT.RED), 'ALSF-2 has red barrettes');
  assert.ok(!malsr.approach.some((l) => l.colour === LIGHT.RED), 'MALSR does not');
});

test('the approach rabbit runs TOWARDS the runway', () => {
  /*
    The flash sequence must number from the far end inward, so the strobes
    appear to run at the threshold. Reversed, it runs away from the runway —
    which is disorienting rather than guiding, and still looks like a working
    approach system.
  */
  const r = runwayLights(runway(3000), {
    lightingClass: LIGHTING_CLASS.PRECISION, approachLe: APPROACH_SYSTEM.ALSF2,
  });
  const seq = r.approach.filter((l) => l.flashSeq >= 0);
  assert.ok(seq.length > 0);

  // The light FURTHEST from the threshold must flash FIRST (highest distance,
  // lowest sequence number).
  const sorted = [...seq].sort((a, b) => Math.hypot(a.x + 1500, a.z) - Math.hypot(b.x + 1500, b.z));
  const nearest = sorted[0];
  const furthest = sorted[sorted.length - 1];
  assert.ok(furthest.flashSeq < nearest.flashSeq,
    `furthest fires first (seq ${furthest.flashSeq} before ${nearest.flashSeq})`);
});

test('the approach system is out IN FRONT of the threshold, not on the runway', () => {
  const r = runwayLights(runway(3000), {
    lightingClass: LIGHTING_CLASS.PRECISION, approachLe: APPROACH_SYSTEM.ALSF2,
  });
  const le = r.approach.filter((l) => l.end === 'le');
  assert.ok(le.every((l) => l.x < -1500 + 1),
    'every approach light is beyond the threshold, off the pavement');
});

test('taxiway lighting is BLUE at the edges and GREEN down the middle', () => {
  /*
    The two colours that mean "you are not on a runway". At night the colour
    tells a pilot which surface they are on before any sign is readable — a
    taxiway lit white would be a runway incursion waiting to happen.
  */
  const path = [{ x: 0, z: 0 }, { x: 0, z: 400 }];
  const { edges, centre } = taxiwayLights(path, 18);
  assert.ok(edges.length > 0 && centre.length > 0);
  assert.ok(edges.every((l) => l.colour === LIGHT.BLUE));
  assert.ok(centre.every((l) => l.colour === LIGHT.GREEN));
  assert.ok(edges.some((l) => l.x > 0) && edges.some((l) => l.x < 0), 'both sides');
});

test('an empty taxiway path produces no lights rather than throwing', () => {
  assert.deepEqual(taxiwayLights([], 18), { edges: [], centre: [] });
  assert.deepEqual(taxiwayLights([{ x: 0, z: 0 }], 18), { edges: [], centre: [] });
});
