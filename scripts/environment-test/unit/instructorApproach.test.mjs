/**
 * UNIT TESTS — the instructor actually runs through the APPROACH stage.
 *
 * ── THE BUG THIS EXISTS TO PREVENT ──
 * A lighting advisory was added to the approach stage that read `rel.alongM`
 * four lines ABOVE `const rel = ...`. `const` is hoisted but not initialised,
 * so the first evaluation inside APPROACH threw
 *
 *     ReferenceError: Cannot access 'rel' before initialization
 *
 * and took the whole stage down with it. The instructor went silent for the
 * entire approach — the stage where it has the most to say — and every
 * existing test still passed, because not one of them stepped the engine into
 * APPROACH and called `evaluate()`.
 *
 * That is the real lesson: 438 green tests did not notice a crash on final.
 * These tests fly the thing.
 *
 *   node --test "scripts/environment-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createInstructorEngine, INSTRUCTOR_STAGE,
} from '../../../src/instructor/instructorEngine.js';
import { T } from '../../../src/simulation/telemetry.js';
import { getAirport } from '../../../src/environment/airportCatalogue.js';

const DEG = Math.PI / 180;
const FT_M = 0.3048;
const KT_MS = 0.514444;

/** A telemetry frame, in the units the worker publishes. */
function telemetry({
  latDeg, lonDeg, altMslFt, altAglFt, headingDeg,
  iasKt = 70, gsKt = 70, vsFpm = -500, onGround = false, rpm = 2000,
}) {
  const t = new Float64Array(128);
  t[T.LAT] = latDeg * DEG;
  t[T.LON] = lonDeg * DEG;
  t[T.ALT_MSL] = altMslFt * FT_M;
  t[T.ALT_AGL] = altAglFt * FT_M;
  t[T.HEADING] = headingDeg * DEG;
  t[T.PITCH] = 0;
  t[T.BANK] = 0;
  t[T.IAS] = iasKt * KT_MS;
  t[T.GROUND_SPEED] = gsKt * KT_MS;
  t[T.VERTICAL_SPEED] = vsFpm * FT_M / 60;
  t[T.RPM] = rpm;
  t[T.FLAP_POS] = 2 / 3;
  /*
    ON_GROUND and ENGINE_RUNNING, not WOW — there is no `T.WOW`, so the first
    version of this wrote to `t[undefined]` and silently did nothing. The
    engine then saw an airborne aeroplane and never entered TAXI at all.
  */
  t[T.ON_GROUND] = onGround ? 1 : 0;
  t[T.ENGINE_RUNNING] = rpm > 400 ? 1 : 0;
  t[T.AVIONICS_ON] = 1;
  return t;
}

const controls = (o = {}) => ({
  throttle: 0.4, flaps: 2 / 3, parkingBrake: 0, brake: 0, mixture: 1,
  master: 1, avionics: 1, ...o,
});

/** Metres per degree of latitude, near enough for a few miles of approach. */
const M_PER_DEG_LAT = 111_320;

/**
 * Put the engine on final, `nmOut` before the threshold, on the runway
 * centreline at a sensible height.
 */
function onFinal(engine, nmOut, { altAglFt = null } = {}) {
  const th = engine.route.threshold;
  const hdg = engine.route.runwayHeadingDeg;
  const distM = nmOut * 1852;

  // Back up the approach path from the threshold, along the reciprocal.
  const backDeg = (hdg + 180) * DEG;
  const dLat = (Math.cos(backDeg) * distM) / M_PER_DEG_LAT;
  const dLon = (Math.sin(backDeg) * distM)
    / (M_PER_DEG_LAT * Math.cos(th.latDeg * DEG));

  const agl = altAglFt ?? Math.max(120, distM * Math.tan(3 * DEG) / FT_M);
  return telemetry({
    latDeg: th.latDeg + dLat,
    lonDeg: th.lonDeg + dLon,
    altMslFt: engine.route.fieldElevFt + agl,
    altAglFt: agl,
    headingDeg: hdg,
  });
}

/** Walk the engine through the pattern until it reports APPROACH. */
function flyToApproach(engine) {
  // Airborne above 730 ft AGL puts `syncFromState` into PATTERN at WP1.
  const first = engine.route.waypoints[0];
  const boot = telemetry({
    latDeg: first.latDeg,
    lonDeg: first.lonDeg,
    altMslFt: engine.route.fieldElevFt + 800,
    altAglFt: 800,
    headingDeg: engine.route.runwayHeadingDeg,
  });
  engine.syncFromState(boot, controls());

  // Then sit on each waypoint in turn; each capture advances the index.
  for (const wp of engine.route.waypoints) {
    for (let i = 0; i < 3; i++) {
      engine.evaluate(telemetry({
        latDeg: wp.latDeg,
        lonDeg: wp.lonDeg,
        altMslFt: engine.route.fieldElevFt + (wp.targetAltAglFt ?? 800),
        altAglFt: wp.targetAltAglFt ?? 800,
        headingDeg: engine.route.runwayHeadingDeg,
      }), controls());
      if (engine.stage === INSTRUCTOR_STAGE.APPROACH) return true;
    }
  }
  return engine.stage === INSTRUCTOR_STAGE.APPROACH;
}

// ── the crash ───────────────────────────────────────────────────────────────

test('the engine reaches APPROACH without throwing', () => {
  const engine = createInstructorEngine(getAirport('KHAF'));
  assert.ok(flyToApproach(engine), `stage is ${engine.stage}, expected APPROACH`);
});

test('evaluating on final returns guidance rather than exploding', () => {
  /*
    The exact call that threw. One evaluation inside APPROACH is all it took,
    and nothing in the suite was making it.
  */
  const engine = createInstructorEngine(getAirport('KHAF'));
  flyToApproach(engine);

  const out = engine.evaluate(onFinal(engine, 2), controls());
  assert.ok(out, 'guidance returned');
  assert.ok(out.calloutId, `a callout fired: ${out.calloutId}`);
  assert.equal(out.stage, INSTRUCTOR_STAGE.APPROACH);
});

test('the whole approach evaluates, mile by mile, without throwing', () => {
  /*
    Not one sample — the whole descent. A single-sample test once passed on
    this project while the aeroplane was tumbling, and the lesson stuck.
  */
  const engine = createInstructorEngine(getAirport('KHAF'));
  flyToApproach(engine);

  const callouts = new Set();
  for (let nm = 5; nm >= 0.2; nm -= 0.1) {
    const out = engine.evaluate(onFinal(engine, nm), controls());
    assert.ok(out && out.calloutId, `guidance at ${nm.toFixed(1)} nm`);
    assert.ok(typeof out.headline === 'string' && out.headline.length > 0,
      `a headline at ${nm.toFixed(1)} nm`);
    callouts.add(out.calloutId);
  }
  assert.ok(callouts.size > 0);
});

test('every airport in the catalogue survives an approach evaluation', () => {
  /*
    The crash was airport-independent, but the lighting advisory it sat in is
    not — it behaves differently at a pilot-controlled field and a towered
    one, and both paths have to run.
  */
  for (const icao of ['KHAF', 'KSQL', 'KPAO', 'EGHI', 'LOWI', 'OMDB']) {
    const engine = createInstructorEngine(getAirport(icao));
    if (!engine.route.supported) continue;
    flyToApproach(engine);
    for (const nm of [4, 2, 1, 0.5]) {
      const out = engine.evaluate(onFinal(engine, nm), controls());
      assert.ok(out && out.calloutId, `${icao} at ${nm} nm`);
    }
  }
});

// ── the glidepath guidance itself ───────────────────────────────────────────

test('high and low on the PAPI produce opposite advice', () => {
  const engine = createInstructorEngine(getAirport('KHAF'));
  flyToApproach(engine);

  // Well above and well below the 3° path at two miles.
  const high = engine.evaluate(onFinal(engine, 2, { altAglFt: 1400 }), controls());
  const low = engine.evaluate(onFinal(engine, 2, { altAglFt: 200 }), controls());

  assert.notEqual(high.calloutId, low.calloutId,
    `high said ${high.calloutId}, low said ${low.calloutId}`);
});

test('the engine never recommends climbing in the flare', () => {
  /*
    The 100 ft floor. Telling a pilot to pull up at fifty feet is worse than
    saying nothing, and the lighting advisory sits beside this logic.
  */
  const engine = createInstructorEngine(getAirport('KHAF'));
  flyToApproach(engine);

  for (const agl of [90, 60, 30]) {
    const out = engine.evaluate(onFinal(engine, 0.3, { altAglFt: agl }), controls());
    assert.notEqual(out.calloutId, 'APP_LOW', `no climb call at ${agl} ft AGL`);
  }
});

// ── the lighting advisory's own guards ──────────────────────────────────────

test('a towered field never produces a key-the-mic callout', () => {
  /*
    There is nothing to key at Dubai. An advisory telling a pilot to click
    the mic for runway lights at a CAT IIIB airport would be nonsense, and
    the guard that prevents it has to actually run.
  */
  const engine = createInstructorEngine(getAirport('OMDB'));
  flyToApproach(engine);

  for (let nm = 5; nm >= 0.5; nm -= 0.25) {
    const out = engine.evaluate(onFinal(engine, nm), controls());
    assert.notEqual(out.calloutId, 'APP_RWY_DARK', `no PCL advisory at OMDB (${nm} nm)`);
    assert.notEqual(out.calloutId, 'APP_RWY_TIMEOUT');
  }
});

test('guidance is never phrased as a clearance', () => {
  /*
    The instructor coaches. It does not clear anybody to do anything, and no
    callout it produces may read as though it has.
  */
  const engine = createInstructorEngine(getAirport('KHAF'));
  flyToApproach(engine);

  for (let nm = 5; nm >= 0.3; nm -= 0.2) {
    const out = engine.evaluate(onFinal(engine, nm), controls());
    const text = `${out.headline} ${out.targetInfo ?? ''}`;
    assert.doesNotMatch(text, /\bcleared\b|\bclearance\b/i,
      `"${out.headline}" must not read as a clearance`);
  }
});
