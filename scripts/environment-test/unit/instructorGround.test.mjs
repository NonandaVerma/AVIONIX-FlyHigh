/**
 * UNIT TESTS — the instructor's ground awareness, end to end.
 *
 * `groundAwareness.test.mjs` proves the geometry. This proves the ENGINE
 * actually reaches it: that a taxiing aeroplane gets a holding-position
 * warning, that a landing one gets runway remaining, and that neither path
 * throws.
 *
 * That distinction is not academic. A lighting advisory was once added to the
 * approach stage above the variable it read, and every test still passed
 * because nothing stepped the engine into that stage and called `evaluate()`.
 * Geometry tests do not catch wiring bugs.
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
const M_PER_DEG_LAT = (6378137 * Math.PI) / 180;

function telemetry({
  latDeg, lonDeg, altMslFt = 60, altAglFt = 0, headingDeg = 0,
  iasKt = 0, gsKt = 10, onGround = true, rpm = 1000,
}) {
  const t = new Float64Array(128);
  t[T.LAT] = latDeg * DEG;
  t[T.LON] = lonDeg * DEG;
  t[T.ALT_MSL] = altMslFt * FT_M;
  t[T.ALT_AGL] = altAglFt * FT_M;
  t[T.HEADING] = headingDeg * DEG;
  t[T.IAS] = iasKt * KT_MS;
  t[T.GROUND_SPEED] = gsKt * KT_MS;
  t[T.RPM] = rpm;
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
  throttle: 0.2, flaps: 0, parkingBrake: 0, brake: 0, mixture: 1,
  master: 1, avionics: 1, ...o,
});

/** A point `offM` metres perpendicular from a runway's midpoint. */
function besideRunway(runway, offM) {
  const le = runway.ends.le;
  const he = runway.ends.he;
  const midLat = (le.latDeg + he.latDeg) / 2;
  const midLon = (le.lonDeg + he.lonDeg) / 2;
  const brg = (((le.headingDegT ?? 0) + 90) % 360) * DEG;
  return {
    latDeg: midLat - (Math.cos(brg) * offM) / M_PER_DEG_LAT,
    lonDeg: midLon - (Math.sin(brg) * offM) / (M_PER_DEG_LAT * Math.cos(midLat * DEG)),
    headingDeg: ((le.headingDegT ?? 0) + 90) % 360,
  };
}

/** Put the engine into TAXI: on the ground, engine running, brake off, slow. */
function intoTaxi(engine, airport) {
  const p = besideRunway(airport.runways[0], 300);
  const t = telemetry({ ...p, gsKt: 5, rpm: 1000 });
  engine.syncFromState(t, controls());
  return t;
}

// ── hold short ──────────────────────────────────────────────────────────────

test('the engine reaches TAXI and evaluates without throwing', () => {
  const airport = getAirport('KHAF');
  const engine = createInstructorEngine(airport);
  const t = intoTaxi(engine, airport);
  assert.equal(engine.stage, INSTRUCTOR_STAGE.TAXI);
  assert.ok(engine.evaluate(t, controls()));
});

test('taxiing toward the runway raises a hold-short warning', () => {
  /*
    The wiring that matters. The geometry is proven elsewhere; this checks
    the engine actually consults it while taxiing.
  */
  const airport = getAirport('KHAF');
  const engine = createInstructorEngine(airport);
  intoTaxi(engine, airport);

  const p = besideRunway(airport.runways[0], 100);
  const out = engine.evaluate(telemetry({ ...p, gsKt: 8 }), controls());

  assert.equal(out.calloutId, 'GND_HOLD_SHORT', `got ${out.calloutId}: ${out.headline}`);
  assert.match(out.headline, /hold short/i);
  assert.match(out.headline, /12\/30/, 'names the runway being approached');
});

test('crossing the hold line is URGENT, not a gentle cue', () => {
  const airport = getAirport('KHAF');
  const engine = createInstructorEngine(airport);
  intoTaxi(engine, airport);

  const p = besideRunway(airport.runways[0], 45);
  const out = engine.evaluate(telemetry({ ...p, gsKt: 8 }), controls());

  assert.equal(out.calloutId, 'GND_INCURSION');
  assert.equal(out.priority, 'urgent', 'an incursion interrupts');
});

test('taxiing far from any runway produces no hold-short noise', () => {
  /*
    A warning that fires on the apron is a warning nobody reads by the third
    time they hear it.
  */
  const airport = getAirport('KHAF');
  const engine = createInstructorEngine(airport);
  intoTaxi(engine, airport);

  const p = besideRunway(airport.runways[0], 400);
  const out = engine.evaluate(telemetry({ ...p, gsKt: 8 }), controls());

  assert.notEqual(out.calloutId, 'GND_HOLD_SHORT');
  assert.notEqual(out.calloutId, 'GND_INCURSION');
});

test('the hold-short warning arrives before the incursion does', () => {
  // Walk in and assert the order of what is said.
  const airport = getAirport('KHAF');
  const engine = createInstructorEngine(airport);
  intoTaxi(engine, airport);

  const seen = [];
  for (const offM of [400, 200, 120, 90, 70, 50, 40]) {
    const p = besideRunway(airport.runways[0], offM);
    const out = engine.evaluate(telemetry({ ...p, gsKt: 8 }), controls());
    if (out.calloutId === 'GND_HOLD_SHORT' || out.calloutId === 'GND_INCURSION') {
      if (seen[seen.length - 1] !== out.calloutId) seen.push(out.calloutId);
    }
  }
  assert.deepEqual(seen, ['GND_HOLD_SHORT', 'GND_INCURSION'],
    'warned first, then reported the incursion');
});

test('every airport taxis without throwing', () => {
  for (const icao of ['KHAF', 'KSQL', 'KPAO', 'EGHI', 'LOWI', 'OMDB']) {
    const airport = getAirport(icao);
    const engine = createInstructorEngine(airport);
    if (!engine.route.supported) continue;
    intoTaxi(engine, airport);
    for (const offM of [400, 200, 100, 50, 20]) {
      const p = besideRunway(airport.runways[0], offM);
      const out = engine.evaluate(telemetry({ ...p, gsKt: 8 }), controls());
      assert.ok(out?.calloutId, `${icao} at ${offM} m`);
    }
  }
});

// ── runway remaining ────────────────────────────────────────────────────────

/** Put the engine into ROLLOUT by landing it. */
function intoRollout(engine, airport) {
  const rwy = airport.runways[0];
  // Airborne first, so `hasAirborne` is set and touchdown transitions.
  engine.syncFromState(telemetry({
    latDeg: rwy.ends.le.latDeg, lonDeg: rwy.ends.le.lonDeg,
    altAglFt: 900, altMslFt: 960, onGround: false, gsKt: 70,
  }), controls());

  // Force through the pattern into APPROACH, then touch down.
  for (const wp of engine.route.waypoints) {
    for (let i = 0; i < 3; i++) {
      engine.evaluate(telemetry({
        latDeg: wp.latDeg, lonDeg: wp.lonDeg,
        altAglFt: wp.targetAltAglFt ?? 800, altMslFt: 900,
        onGround: false, gsKt: 70, headingDeg: engine.route.runwayHeadingDeg,
      }), controls());
      if (engine.stage === INSTRUCTOR_STAGE.APPROACH) break;
    }
    if (engine.stage === INSTRUCTOR_STAGE.APPROACH) break;
  }

  engine.evaluate(telemetry({
    latDeg: rwy.ends.le.latDeg, lonDeg: rwy.ends.le.lonDeg,
    altAglFt: 0, onGround: true, gsKt: 55,
    headingDeg: rwy.ends.le.headingDegT ?? 0,
  }), controls());
  return engine.stage === INSTRUCTOR_STAGE.ROLLOUT;
}

/** A point `fromEndM` metres short of the far end, on the centreline. */
function onRunwayNearEnd(runway, fromEndM) {
  const le = runway.ends.le;
  const he = runway.ends.he;
  const f = Math.max(0, Math.min(1, fromEndM / 1500));
  return {
    latDeg: he.latDeg + (le.latDeg - he.latDeg) * f,
    lonDeg: he.lonDeg + (le.lonDeg - he.lonDeg) * f,
    headingDeg: le.headingDegT ?? 0,
  };
}

test('rolling out near the end reports runway remaining', () => {
  const airport = getAirport('KHAF');
  const engine = createInstructorEngine(airport);
  assert.ok(intoRollout(engine, airport), `stage is ${engine.stage}`);

  const p = onRunwayNearEnd(airport.runways[0], 250);
  const out = engine.evaluate(telemetry({ ...p, gsKt: 45, onGround: true }), controls());

  assert.equal(out.calloutId, 'ROLL_REMAINING', `got ${out.calloutId}: ${out.headline}`);
  assert.match(out.headline, /\d+ m Runway Remaining/);
});

test('very little runway left is urgent', () => {
  const airport = getAirport('KHAF');
  const engine = createInstructorEngine(airport);
  intoRollout(engine, airport);

  const p = onRunwayNearEnd(airport.runways[0], 120);
  const out = engine.evaluate(telemetry({ ...p, gsKt: 45, onGround: true }), controls());
  assert.equal(out.priority, 'urgent');
});

test('plenty of runway left says nothing about it', () => {
  const airport = getAirport('KHAF');
  const engine = createInstructorEngine(airport);
  intoRollout(engine, airport);

  const p = onRunwayNearEnd(airport.runways[0], 1200);
  const out = engine.evaluate(telemetry({ ...p, gsKt: 45, onGround: true }), controls());
  assert.notEqual(out.calloutId, 'ROLL_REMAINING');
});

test('a nearly-stopped aeroplane is not warned about runway remaining', () => {
  /*
    The number matters when it is a question about stopping distance. At
    walking pace it is noise, and the aeroplane is about to taxi clear.
  */
  const airport = getAirport('KHAF');
  const engine = createInstructorEngine(airport);
  intoRollout(engine, airport);

  const p = onRunwayNearEnd(airport.runways[0], 150);
  const out = engine.evaluate(telemetry({ ...p, gsKt: 10, onGround: true }), controls());
  assert.notEqual(out.calloutId, 'ROLL_REMAINING');
});

// ── it never grants permission ──────────────────────────────────────────────

test('no ground callout reads as a clearance', () => {
  const airport = getAirport('KHAF');
  const engine = createInstructorEngine(airport);
  intoTaxi(engine, airport);

  for (const offM of [400, 200, 120, 90, 60, 45]) {
    const p = besideRunway(airport.runways[0], offM);
    const out = engine.evaluate(telemetry({ ...p, gsKt: 8 }), controls());
    const text = `${out.headline} ${out.targetInfo ?? ''}`;
    assert.doesNotMatch(text, /\bcleared\b|you may (cross|enter|proceed)/i, text);
  }
});

// ── clearance awareness at a towered field ──────────────────────────────────

test('at a TOWERED field the hold-short cue names the missing clearance', async () => {
  /*
    "Approaching the holding position" is geometry. "You have no clearance"
    is the thing that matters — and it only exists where somebody is issuing
    clearances. The instructor OBSERVES the controller here; it never
    becomes one.
  */
  const { atcRuntime } = await import('../../../src/environment/atcRuntime.js');
  const airport = getAirport('OMDB');
  atcRuntime.setAirport(airport, airport.runways[0]);
  atcRuntime.reset();

  const engine = createInstructorEngine(airport);
  intoTaxi(engine, airport);

  const p = besideRunway(airport.runways[0], 100);
  const out = engine.evaluate(telemetry({ ...p, gsKt: 8 }), controls());

  assert.equal(out.calloutId, 'GND_HOLD_SHORT', out.headline);
  assert.match(out.targetInfo, /no clearance held/i);
  assert.match(out.keyBadge, /SHIFT\+ENTER/i, 'and says how to get one');
});

test('crossing the line uncleared at a towered field is URGENT', async () => {
  const { atcRuntime } = await import('../../../src/environment/atcRuntime.js');
  const airport = getAirport('OMDB');
  atcRuntime.setAirport(airport, airport.runways[0]);
  atcRuntime.reset();

  const engine = createInstructorEngine(airport);
  intoTaxi(engine, airport);

  const p = besideRunway(airport.runways[0], 45);
  const out = engine.evaluate(telemetry({ ...p, gsKt: 8 }), controls());

  assert.equal(out.calloutId, 'GND_NO_CLEARANCE');
  assert.equal(out.priority, 'urgent');
  assert.match(out.headline, /NO CLEARANCE/);
});

test('at an UNCONTROLLED field the advisory stays geometric', async () => {
  /*
    There is nobody at Half Moon Bay to have been cleared by, so a cue about
    a missing clearance would be inventing an authority — the error this
    project has spent its time avoiding.
  */
  const { atcRuntime } = await import('../../../src/environment/atcRuntime.js');
  const airport = getAirport('KHAF');
  atcRuntime.setAirport(airport, airport.runways[0]);
  atcRuntime.reset();

  const engine = createInstructorEngine(airport);
  intoTaxi(engine, airport);

  const p = besideRunway(airport.runways[0], 100);
  const out = engine.evaluate(telemetry({ ...p, gsKt: 8 }), controls());

  assert.equal(out.calloutId, 'GND_HOLD_SHORT');
  assert.doesNotMatch(out.targetInfo ?? '', /clearance held/i);
  assert.match(out.targetInfo, /check clearance/i, 'a prompt to think, not a statement about one');
});
