/**
 * UNIT TESTS — virtual ATC, clearances and light-gun signals.
 *
 * ── THE ONE THAT MATTERS ──
 * This is the first module in the simulator permitted to grant permission,
 * and that makes a new class of failure possible: a clearance issued onto an
 * occupied runway is not a cosmetic bug, it is the controller causing the
 * accident. Every clearance is gated on live occupancy and the gate is what
 * most of this file tests.
 *
 * ── THE SECOND ONE ──
 * Towered and non-towered are different SERVICES. At Half Moon Bay nobody
 * clears anybody; you announce your intentions and everyone else listens.
 * Modelling that as "ATC that always says yes" would be the most comfortable
 * possible lie, and a pilot who learned it would arrive at a real
 * uncontrolled field expecting permission that is never coming.
 *
 *   node --test "scripts/environment-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createAtc, atcService, ctafCall,
  ATC_SERVICE, CLEARANCE, REQUEST, LIGHT_GUN, LIGHT_GUN_MEANING,
} from '../../../src/environment/atcEngine.js';
import { OCCUPANCY } from '../../../src/environment/runwayOccupancy.js';
import { getAirport } from '../../../src/environment/airportCatalogue.js';

const clear = { state: OCCUPANCY.CLEAR, occupants: [], arrivals: [] };
const occupied = {
  state: OCCUPANCY.OCCUPIED,
  occupants: [{ id: 'AI1', alongM: 400, speedKt: 0 }],
  arrivals: [],
};
const arriving = {
  state: OCCUPANCY.ARRIVING,
  occupants: [],
  arrivals: [{ id: 'AI2', distanceM: 700, altAglFt: 150 }],
};
/** The player is on the runway and nobody else is. */
const selfOnly = {
  state: OCCUPANCY.OCCUPIED,
  occupants: [{ id: 'PLAYER', alongM: 50, speedKt: 0 }],
  arrivals: [],
};

const tower = () => createAtc({
  airport: getAirport('OMDB'), runway: '12L/30R', callsign: 'N172SP',
});
const ctaf = () => createAtc({
  airport: getAirport('KHAF'), runway: '12/30', callsign: 'N172SP',
});

// ── which service a field provides ──────────────────────────────────────────

test('towered fields have a tower; GA fields have a common frequency', () => {
  for (const icao of ['OMDB', 'EGHI', 'LOWI']) {
    assert.equal(atcService(icao).service, ATC_SERVICE.TOWERED, icao);
  }
  for (const icao of ['KHAF', 'KSQL', 'KPAO']) {
    assert.equal(atcService(icao).service, ATC_SERVICE.CTAF, icao);
  }
});

test('every service publishes frequencies inside the COM band', () => {
  for (const icao of ['OMDB', 'EGHI', 'LOWI', 'KHAF', 'KSQL', 'KPAO']) {
    const s = atcService(icao);
    for (const f of [s.towerMHz, s.groundMHz]) {
      assert.ok(f >= 118 && f <= 137, `${icao} ${f}`);
    }
    assert.ok(s.confidence, `${icao} records where its frequencies came from`);
  }
});

test('an unknown field is assumed uncontrolled, not assumed towered', () => {
  /*
    The safe direction. Assuming a tower that is not there invents an
    authority; assuming none merely means you announce to nobody.
  */
  assert.equal(atcService('ZZZZ').service, ATC_SERVICE.CTAF);
});

// ── the clearance gate ──────────────────────────────────────────────────────

test('a clear runway yields a take-off clearance', () => {
  const t = tower();
  const r = t.request(REQUEST.TAKEOFF, { occupancy: clear });
  assert.equal(r.granted, true);
  assert.equal(t.clearance, CLEARANCE.TAKEOFF);
  assert.match(r.controller, /cleared for take-off/i);
});

test('an OCCUPIED runway does NOT', () => {
  /*
    The accident this module could cause. Everything else here is
    phraseology; this is the gate.
  */
  const t = tower();
  const r = t.request(REQUEST.TAKEOFF, { occupancy: occupied });
  assert.equal(r.granted, false);
  assert.notEqual(t.clearance, CLEARANCE.TAKEOFF);
  assert.doesNotMatch(r.controller, /cleared for take-off/i);
  assert.match(r.controller, /hold position/i);
});

test('an aircraft on FINAL blocks a take-off even with empty pavement', () => {
  /*
    The runway is physically clear and still unusable. A controller who
    looked only at the tarmac would clear a departure into a landing
    aeroplane.
  */
  const t = tower();
  const r = t.request(REQUEST.TAKEOFF, { occupancy: arriving });
  assert.equal(r.granted, false);
  assert.match(r.controller, /on final/i);
});

test('the pilot own presence on the runway never blocks their clearance', () => {
  // You are lined up. You are not traffic to yourself.
  const t = tower();
  assert.equal(t.request(REQUEST.TAKEOFF, { occupancy: selfOnly }).granted, true);
});

test('a landing clearance is refused onto an occupied runway, with a go-around', () => {
  const t = tower();
  const r = t.request(REQUEST.LANDING, { occupancy: occupied });
  assert.equal(r.granted, false);
  assert.equal(t.clearance, CLEARANCE.GO_AROUND);
  assert.match(r.controller, /go around/i);
});

test('crossing a runway needs its own clearance, and is refused when in use', () => {
  /*
    Crossing is the commonest beginning of a serious ground collision, which
    is why it is not folded into the taxi clearance.
  */
  const t = tower();
  assert.equal(t.request(REQUEST.CROSS, { occupancy: occupied }).granted, false);
  assert.equal(t.clearance, CLEARANCE.HOLD_SHORT);

  const ok = t.request(REQUEST.CROSS, { occupancy: clear });
  assert.equal(ok.granted, true);
  assert.match(ok.controller, /cross runway/i);
});

test('line up and wait is NOT a take-off clearance', () => {
  /*
    Two different clearances that a student conflates at their peril. One
    puts you on the runway; only the other lets you leave it.
  */
  const t = tower();
  const r = t.request(REQUEST.LINE_UP, { occupancy: clear });
  assert.equal(t.clearance, CLEARANCE.LINE_UP_AND_WAIT);
  assert.match(r.controller, /line up and wait/i);
  assert.doesNotMatch(r.controller, /cleared for take-?off/i);
});

// ── a clearance is not a promise ────────────────────────────────────────────

test('a landing clearance is CANCELLED if the runway becomes occupied', () => {
  /*
    Controllers do not issue a clearance and stop watching. A simulator that
    did would teach that a clearance, once given, is a guarantee.
  */
  const t = tower();
  t.request(REQUEST.LANDING, { occupancy: clear });
  assert.equal(t.clearance, CLEARANCE.LANDING);

  const r = t.review({ occupancy: occupied });
  assert.ok(r, 'the controller said something');
  assert.equal(t.clearance, CLEARANCE.GO_AROUND);
  assert.match(r.controller, /go around/i);
});

test('a take-off clearance is cancelled the same way', () => {
  const t = tower();
  t.request(REQUEST.TAKEOFF, { occupancy: clear });
  const r = t.review({ occupancy: occupied });
  assert.equal(t.clearance, CLEARANCE.HOLD_SHORT);
  assert.match(r.controller, /cancel take-off/i);
});

test('review says nothing when nothing has changed', () => {
  const t = tower();
  t.request(REQUEST.LANDING, { occupancy: clear });
  assert.equal(t.review({ occupancy: clear }), null);
});

// ── non-towered: nobody clears anybody ──────────────────────────────────────

test('an uncontrolled field grants NOTHING — not even a yes', () => {
  /*
    `granted: null` rather than `true`. Not permission and not refusal, but
    the absence of anyone with the authority to give either.
  */
  const k = ctaf();
  for (const req of [REQUEST.TAXI, REQUEST.TAKEOFF, REQUEST.LANDING, REQUEST.CROSS]) {
    const r = k.request(req, { occupancy: clear });
    assert.equal(r.granted, null, req);
    assert.equal(r.controller, null, `${req}: nobody answered`);
    assert.equal(r.advisory, true);
  }
  assert.equal(k.clearance, CLEARANCE.NONE, 'no clearance was ever held');
});

test('an uncontrolled field produces a self-announcement instead', () => {
  const k = ctaf();
  const r = k.request(REQUEST.TAKEOFF, { occupancy: clear });
  assert.match(r.pilot, /Half Moon Bay traffic/);
  assert.match(r.pilot, /departing runway one two/);
});

test('the CTAF call opens with "<field> traffic" and closes with the field', () => {
  /*
    On a frequency shared by several airports the closing repeat tells a
    half-attending listener which field the transmission concerned. Closing
    with "traffic" again would be the one word carrying no information.
  */
  const r = ctaf().request(REQUEST.LANDING, { occupancy: clear, altAglFt: 400 });
  assert.match(r.pilot, /^Half Moon Bay traffic,/);
  assert.match(r.pilot, /Half Moon Bay\.$/);
  assert.doesNotMatch(r.pilot, /traffic\.$/);
});

test('an uncontrolled field never says the word "cleared"', () => {
  const k = ctaf();
  for (const req of Object.values(REQUEST)) {
    const r = k.request(req, { occupancy: occupied, altAglFt: 300 });
    assert.doesNotMatch(r.pilot ?? '', /\cleared\/i, req);
  }
});

test('the position report reflects where the aeroplane actually is', () => {
  const downwind = ctafCall(REQUEST.LANDING, {
    callsign: 'N172SP', field: 'Half Moon Bay traffic', fieldName: 'Half Moon Bay',
    rwyText: '12', altAglFt: 1000,
  });
  const short = ctafCall(REQUEST.LANDING, {
    callsign: 'N172SP', field: 'Half Moon Bay traffic', fieldName: 'Half Moon Bay',
    rwyText: '12', altAglFt: 300,
  });
  assert.match(downwind, /entering the pattern/i);
  assert.match(short, /final/i);
});

// ── phraseology ─────────────────────────────────────────────────────────────

test('numbers are spoken digit by digit, with niner for nine', () => {
  const t = createAtc({ airport: getAirport('EGHI'), runway: '02/20', callsign: 'G-ABCD' });
  const r = t.request(REQUEST.TAKEOFF, { occupancy: clear });
  assert.match(r.controller, /runway zero two/);
  assert.doesNotMatch(r.controller, /runway 2\|runway 02/);
});

test('every exchange is logged, both sides', () => {
  /*
    So a headless or muted user sees every clearance. Audio is an
    enhancement; the transcript is the record.
  */
  const t = tower();
  t.request(REQUEST.TAXI, { occupancy: clear });
  t.request(REQUEST.TAKEOFF, { occupancy: clear });
  assert.ok(t.log.length >= 4, `${t.log.length} entries`);
  assert.ok(t.log.some((e) => e.from === 'PILOT'));
  assert.ok(t.log.some((e) => e.from === 'ATC'));
});

// ── may I be on the runway? ─────────────────────────────────────────────────

test('only certain clearances permit the runway', () => {
  const t = tower();
  assert.equal(t.mayEnterRunway, false, 'nothing held');

  t.request(REQUEST.TAXI, { occupancy: clear });
  assert.equal(t.mayEnterRunway, false, 'a taxi clearance is not a runway clearance');

  t.request(REQUEST.LINE_UP, { occupancy: clear });
  assert.equal(t.mayEnterRunway, true);

  t.request(REQUEST.TAKEOFF, { occupancy: clear });
  assert.equal(t.mayEnterRunway, true);
});

// ── light gun ───────────────────────────────────────────────────────────────

test('every signal has a published ground meaning and a colour', () => {
  for (const sig of Object.values(LIGHT_GUN)) {
    const m = LIGHT_GUN_MEANING[sig];
    assert.ok(m, sig);
    assert.ok(m.ground && m.ground.length > 3, `${sig} ground meaning`);
    assert.match(m.colour, /^#[0-9a-f]{6}$/i, `${sig} colour`);
    assert.equal(typeof m.flashing, 'boolean', `${sig} steady or flashing`);
  }
});

test('the same signal means different things in the air and on the ground', () => {
  /*
    The part that gets learned wrongly. Steady red to a taxiing aeroplane is
    "stop"; steady red to one in the circuit is "give way and keep
    circling" — telling it to stop would be an interesting instruction.
  */
  const red = LIGHT_GUN_MEANING[LIGHT_GUN.STEADY_RED];
  assert.match(red.ground, /stop/i);
  assert.match(red.air, /circling/i);
  assert.notEqual(red.ground, red.air);

  const green = LIGHT_GUN_MEANING[LIGHT_GUN.STEADY_GREEN];
  assert.match(green.ground, /take-?off/i);
  assert.match(green.air, /land/i);
});

test('flashing white has NO airborne meaning, and does not invent one', () => {
  /*
    The signal is not used to aircraft in flight. A plausible fabrication
    here would be indistinguishable from the real thing to anyone learning
    from it.
  */
  assert.equal(LIGHT_GUN_MEANING[LIGHT_GUN.FLASHING_WHITE].air, null);
  assert.ok(LIGHT_GUN_MEANING[LIGHT_GUN.FLASHING_WHITE].ground);
});

test('the tower signals GREEN to a clear runway and RED to a busy one', () => {
  const t = tower();
  assert.equal(t.lightGunFor({ occupancy: clear, onGround: true, onRunway: false }),
    LIGHT_GUN.FLASHING_GREEN);
  assert.equal(t.lightGunFor({ occupancy: occupied, onGround: true, onRunway: false }),
    LIGHT_GUN.STEADY_RED);
});

test('an aeroplane ON a runway with conflicting traffic is told to get off it', () => {
  const t = tower();
  assert.equal(t.lightGunFor({ occupancy: arriving, onGround: true, onRunway: true }),
    LIGHT_GUN.FLASHING_RED);
  assert.match(LIGHT_GUN_MEANING[LIGHT_GUN.FLASHING_RED].ground, /taxi clear/i);
});

test('an airborne aeroplane gets a landing or a hold, never a taxi signal', () => {
  const t = tower();
  assert.equal(t.lightGunFor({ occupancy: clear, onGround: false }), LIGHT_GUN.STEADY_GREEN);
  assert.equal(t.lightGunFor({ occupancy: occupied, onGround: false }), LIGHT_GUN.STEADY_RED);
});

test('an uncontrolled field has no light gun — there is no tower to hold one', () => {
  assert.equal(ctaf().lightGunFor({ occupancy: clear, onGround: true }), null);
});

// ── across the catalogue ────────────────────────────────────────────────────

test('every field handles every request without throwing', () => {
  for (const icao of ['KHAF', 'KSQL', 'KPAO', 'EGHI', 'LOWI', 'OMDB']) {
    const ap = getAirport(icao);
    const t = createAtc({ airport: ap, runway: ap.runways[0].designator });
    for (const req of Object.values(REQUEST)) {
      for (const occ of [clear, occupied, arriving, selfOnly]) {
        assert.doesNotThrow(() => t.request(req, { occupancy: occ, altAglFt: 500 }),
          `${icao} ${req}`);
      }
    }
    assert.doesNotThrow(() => t.review({ occupancy: occupied }), icao);
  }
});

test('no towered field EVER clears a take-off onto an occupied runway', () => {
  // The gate, across every field, every time.
  for (const icao of ['EGHI', 'LOWI', 'OMDB']) {
    const ap = getAirport(icao);
    for (const occ of [occupied, arriving]) {
      const t = createAtc({ airport: ap, runway: ap.runways[0].designator });
      const r = t.request(REQUEST.TAKEOFF, { occupancy: occ });
      assert.equal(r.granted, false, `${icao} with ${occ.state}`);
      assert.notEqual(t.clearance, CLEARANCE.TAKEOFF, icao);
    }
  }
});
