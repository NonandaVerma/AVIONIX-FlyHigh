/**
 * UNIT TESTS — the instructor and the PAPI must not disagree.
 *
 * ── THE BUG THIS EXISTS TO PREVENT ──
 * The instructor used to coach a hardcoded 3.2 degree glidepath while the
 * PAPI beside the runway was built to 3.0. Those are not interchangeable.
 *
 * A student flying the instructor's advice exactly would have seen three
 * white and one red on a four-box PAPI — "slightly high" — and on Half Moon
 * Bay's TWO-box system, two whites, which is simply HIGH. Two authorities in
 * the cockpit, contradicting each other, with the student caught between.
 *
 * The resolution is one-directional and permanent: THE LIGHTS WIN. They are
 * what the pilot is looking at through the windscreen and what the published
 * approach is built to. Any future glidepath number anywhere in this
 * simulator has to come from `PAPI_GLIDEPATH_DEG` or agree with it.
 *
 *   node --test "scripts/environment-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  papiIndication, PAPI_GLIDEPATH_DEG, PAPI_UNIT_SPACING_DEG,
  PAPI_FROM_THRESHOLD_M, PAPI_TYPE,
} from '../../../src/environment/runwayLighting.js';

const FT_TO_M = 0.3048;

/** The PAPI units a system of `n` boxes presents, steepest first. */
function units(n) {
  return Array.from({ length: n }, (_, i) => ({
    x: 0,
    y: 0,
    z: 0,
    angleDeg: PAPI_GLIDEPATH_DEG + ((n - 1) / 2 - i) * PAPI_UNIT_SPACING_DEG,
  }));
}

/**
 * Read the PAPI from an aeroplane `distToThM` before the threshold, flying a
 * path of `slopeDeg` referenced to the PAPI site.
 */
function read(n, distToThM, slopeDeg) {
  const groundM = distToThM + PAPI_FROM_THRESHOLD_M;
  return papiIndication(units(n), {
    x: -groundM,
    y: groundM * Math.tan((slopeDeg * Math.PI) / 180),
    z: 0,
  });
}

// ── the agreement itself ────────────────────────────────────────────────────

test('flying the published glidepath reads ON SLOPE on every system size', () => {
  for (const n of [2, 4]) {
    for (const distM of [500, 1852, 5000]) {
      const r = read(n, distM, PAPI_GLIDEPATH_DEG);
      assert.equal(r.verdict, 'ON SLOPE',
        `${n}-box at ${distM} m read ${r.whites}W/${r.reds}R`);
    }
  }
});

test('the indication is a function of ANGLE, not of distance', () => {
  /*
    A PAPI is an angular instrument. An aeroplane correctly on slope at ten
    miles and the same aeroplane on slope at half a mile must see the same
    thing — if the reading drifted with range it would be unflyable.
  */
  for (const n of [2, 4]) {
    const seen = new Set();
    for (let d = 300; d <= 8000; d += 250) seen.add(read(n, d, PAPI_GLIDEPATH_DEG).verdict);
    assert.deepEqual([...seen], ['ON SLOPE'], `${n}-box held one verdict throughout`);
  }
});

test('a P2 goes straight from LOW to ON SLOPE to HIGH', () => {
  // Two boxes carry three readings. There is no "slightly" to be had.
  assert.equal(read(2, 1852, 2.6).verdict, 'LOW');
  assert.equal(read(2, 1852, 3.0).verdict, 'ON SLOPE');
  assert.equal(read(2, 1852, 3.4).verdict, 'HIGH');
});

test('a P4 resolves the two intermediate steps a P2 cannot', () => {
  assert.equal(read(4, 1852, 2.6).verdict, 'SLIGHTLY LOW');
  assert.equal(read(4, 1852, 3.0).verdict, 'ON SLOPE');
  assert.equal(read(4, 1852, 3.4).verdict, 'SLIGHTLY HIGH');
  assert.equal(read(4, 1852, 2.2).verdict, 'LOW');
  assert.equal(read(4, 1852, 3.8).verdict, 'HIGH');
});

test('the OLD 3.2 degree figure would have read HIGH on a P2', () => {
  /*
    The regression itself, stated outright. If someone reintroduces 3.2 as a
    coaching target, this is what the student would be told to correct away
    from — while sitting on a perfectly good approach.
  */
  const onPapi = read(2, 1852, PAPI_GLIDEPATH_DEG);
  const onOldAdvice = read(2, 1852, 3.2);
  assert.equal(onPapi.verdict, 'ON SLOPE');
  assert.equal(onOldAdvice.verdict, 'HIGH', 'the two numbers genuinely conflict');
});

// ── threshold crossing height ───────────────────────────────────────────────

test('the published slope puts the wheels over the threshold at about 50 ft', () => {
  /*
    Not tuned — it falls out of the geometry. The PAPI sits ~1,000 ft down
    the runway, so an aeroplane on its slope crosses the threshold above the
    tarmac rather than on it. Getting roughly 50 ft here is the check that
    the siting distance and the slope are consistent with the real world.
  */
  const tchFt = (PAPI_FROM_THRESHOLD_M * Math.tan((PAPI_GLIDEPATH_DEG * Math.PI) / 180))
    / FT_TO_M;
  assert.ok(tchFt > 40 && tchFt < 65, `threshold crossing height ${tchFt.toFixed(0)} ft`);
});

// ── no second glidepath anywhere ────────────────────────────────────────────

test('the instructor carries no private glidepath constant', () => {
  /*
    A source-level check, deliberately. The failure mode is not a wrong
    calculation, it is a SECOND number living somewhere else and slowly
    drifting from the first — which is exactly how 3.2 and 3.0 ended up in
    the same aeroplane.
  */
  const src = readFileSync('src/instructor/instructorEngine.js', 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

  const slopes = [...code.matchAll(/(\d+\.\d+)\s*\*\s*Math\.PI\s*\/\s*180/g)]
    .map((m) => Number(m[1]));

  for (const deg of slopes) {
    assert.equal(deg, PAPI_GLIDEPATH_DEG,
      `found a hardcoded ${deg} degree slope — it must come from PAPI_GLIDEPATH_DEG`);
  }
});

// ── against the real catalogue ──────────────────────────────────────────────

test('every runway with a PAPI agrees with the published slope', async () => {
  const { AIRPORT_CATALOGUE } = await import('../../../src/environment/airportCatalogue.js');
  const { lightingFor } = await import('../../../src/environment/airportLighting.js');

  for (const ap of AIRPORT_CATALOGUE) {
    for (const rwy of ap.runways) {
      const spec = lightingFor(ap.icao, rwy.designator);
      for (const end of ['papiLe', 'papiHe']) {
        const type = (end in spec) ? spec[end] : (spec.papi ?? PAPI_TYPE.P4);
        if (!type) continue;                    // this end has no PAPI, which is fine

        const n = type === PAPI_TYPE.P2 ? 2 : 4;
        const r = read(n, 1852, PAPI_GLIDEPATH_DEG);
        assert.equal(r.verdict, 'ON SLOPE',
          `${ap.icao}/${rwy.designator} ${end} (${type}) read ${r.whites}W/${r.reds}R`);
      }
    }
  }
});
