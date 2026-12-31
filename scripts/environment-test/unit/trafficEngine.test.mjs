/**
 * UNIT TESTS — kinematic circuit traffic and runway occupancy.
 *
 * ── WHAT THESE ARE REALLY CHECKING ──
 * Not that the aeroplanes fly prettily. That they BEHAVE: they hold short
 * for traffic, they do not taxi onto an occupied runway, they space
 * themselves on the downwind, and they go around rather than land on
 * somebody.
 *
 * All of that exists for one downstream reason. Runway status lights are
 * driven by occupancy, and occupancy is only meaningful if the traffic
 * producing it is plausible. Lights wired to traffic that teleports onto
 * runways would be worse than no lights.
 *
 * The tests run WHOLE SESSIONS — thirty simulated minutes at a time, across
 * several seeds — rather than sampling a frame. A single-sample test once
 * passed on this project while the aeroplane was tumbling.
 *
 *   node --test "scripts/environment-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createTraffic, PHASE, ON_RUNWAY_PHASES, PATTERN_ALT_FT, SPEED,
} from '../../../src/environment/trafficEngine.js';
import {
  runwayOccupancy, relActive, thlActive, describeOccupancy,
  OCCUPANCY,
} from '../../../src/environment/runwayOccupancy.js';
import { getAirport } from '../../../src/environment/airportCatalogue.js';

const airport = getAirport('KHAF');
const runway = airport.runways[0];

const traffic = (over = {}) => createTraffic({
  airport, runway, count: 3, seed: 7, ...over,
});

/** Run `minutes` of circuits at 10 Hz, calling `onFrame` each step. */
function fly(engine, minutes, onFrame) {
  const steps = Math.round(minutes * 60 * 10);
  for (let i = 0; i < steps; i++) {
    engine.update(0.1);
    if (onFrame) onFrame(engine.aircraft, i);
  }
}

// ── the engine runs at all ──────────────────────────────────────────────────

test('traffic is created, placed and advanced without throwing', () => {
  const t = traffic();
  assert.equal(t.aircraft.length, 3);
  assert.doesNotThrow(() => fly(t, 5));
});

test('every aircraft always has a finite position', () => {
  const t = traffic();
  fly(t, 20, (fleet) => {
    for (const a of fleet) {
      assert.ok(Number.isFinite(a.latDeg) && Number.isFinite(a.lonDeg), a.phase);
      assert.ok(Number.isFinite(a.altAglFt) && a.altAglFt >= 0, `${a.phase} alt ${a.altAglFt}`);
      assert.ok(Number.isFinite(a.headingDeg) && a.headingDeg >= 0 && a.headingDeg < 360);
    }
  });
});

test('the same seed produces the same flight, every time', () => {
  /*
    Seeded rather than Math.random(). A traffic conflict that cannot be
    reproduced cannot be debugged, and a test that depends on luck is not a
    test.
  */
  const a = traffic({ seed: 42 });
  const b = traffic({ seed: 42 });
  fly(a, 10);
  fly(b, 10);
  for (let i = 0; i < a.aircraft.length; i++) {
    assert.equal(a.aircraft[i].phase, b.aircraft[i].phase);
    assert.ok(Math.abs(a.aircraft[i].alongM - b.aircraft[i].alongM) < 1e-6);
  }
});

test('the fleet size is clamped to something sane', () => {
  assert.equal(traffic({ count: 99 }).aircraft.length, 4);
  assert.equal(traffic({ count: 0 }).aircraft.length, 1);
});

// ── the circuit is flown, not merely entered ────────────────────────────────

test('aircraft actually complete circuits — they land and they depart', () => {
  const t = traffic();
  let landings = 0;
  let departures = 0;
  let prev = t.aircraft.map((a) => a.phase);

  fly(t, 30, (fleet) => {
    const now = fleet.map((a) => a.phase);
    for (let i = 0; i < now.length; i++) {
      if (now[i] === PHASE.ROLLOUT && prev[i] === PHASE.FINAL) landings++;
      if (now[i] === PHASE.UPWIND && prev[i] === PHASE.TAKEOFF_ROLL) departures++;
    }
    prev = now;
  });

  assert.ok(landings >= 5, `${landings} landings in half an hour`);
  assert.ok(departures >= 5, `${departures} departures in half an hour`);
});

test('the circuit is flown at circuit height, not at random altitudes', () => {
  const t = traffic();
  fly(t, 20, (fleet) => {
    for (const a of fleet) {
      if (a.phase === PHASE.DOWNWIND) {
        assert.ok(Math.abs(a.altAglFt - PATTERN_ALT_FT) < 1,
          `downwind at ${a.altAglFt.toFixed(0)} ft`);
      }
    }
  });
});

test('nobody exceeds a light aircraft speed', () => {
  const t = traffic();
  fly(t, 20, (fleet) => {
    for (const a of fleet) {
      assert.ok(a.speedKt >= 0 && a.speedKt <= SPEED.PATTERN + 1,
        `${a.phase} at ${a.speedKt.toFixed(0)} kt`);
    }
  });
});

test('an aircraft on the ground is at ground level, and vice versa', () => {
  const t = traffic();
  fly(t, 20, (fleet) => {
    for (const a of fleet) {
      if (a.onGround) assert.ok(a.altAglFt < 1, `${a.phase} on ground at ${a.altAglFt} ft`);
    }
  });
});

// ── self-separation, which is the whole point ───────────────────────────────

test('traffic NEVER taxis onto a runway that is in use', () => {
  /*
    The dangerous case, and the one that must be exactly zero. Everything
    else here is about looking right; this is about the traffic not modelling
    an incursion as normal behaviour.
  */
  for (const seed of [1, 7, 13, 29, 101]) {
    const t = traffic({ seed });
    fly(t, 30, (fleet) => {
      const entering = fleet.filter((a) => a.phase === PHASE.LINE_UP);
      if (!entering.length) return;
      const others = fleet.filter((a) => a.phase !== PHASE.LINE_UP
        && ON_RUNWAY_PHASES.has(a.phase));
      assert.equal(others.length, 0,
        `seed ${seed}: lined up while ${others.map((o) => o.phase)} on the runway`);
    });
  }
});

test('traffic holds short for an aircraft on final', () => {
  /*
    Not merely for an occupied runway. An earlier version checked only the
    pavement, so traffic lined up with somebody a mile out on final — and
    that aeroplane, correctly, went around. The circuit filled with
    go-arounds caused by the simulator's own bad airmanship.
  */
  for (const seed of [1, 7, 13]) {
    const t = traffic({ seed });
    fly(t, 30, (fleet) => {
      const lining = fleet.find((a) => a.phase === PHASE.LINE_UP && a.t < 0.05);
      if (!lining) return;
      const close = fleet.filter((o) => o !== lining
        && o.phase === PHASE.FINAL && o.alongM > -2600);
      assert.equal(close.length, 0, `seed ${seed}: took the runway with traffic on final`);
    });
  }
});

test('the downwind extends for spacing, but not to the next county', () => {
  /*
    Both halves matter. Without extension the pattern produces a go-around
    for roughly forty per cent of landings; with UNBOUNDED extension the
    downwind leg reached twenty-three miles and nobody landed at all.
  */
  const t = traffic();
  let furthestM = 0;
  fly(t, 30, (fleet) => {
    for (const a of fleet) {
      if (a.phase === PHASE.DOWNWIND) furthestM = Math.max(furthestM, -a.alongM);
    }
  });
  assert.ok(furthestM > 1500, 'it does extend when it needs to');
  assert.ok(furthestM < 9000, `extended to ${(furthestM / 1852).toFixed(1)} nm`);
});

test('go-arounds happen, but rarely', () => {
  /*
    Zero would mean the spacing logic is so conservative nothing ever
    approaches anything. Many would mean the traffic keeps flying into
    itself. Both are failures of the same model.
  */
  let landings = 0;
  let goArounds = 0;
  for (const seed of [1, 7, 13, 29]) {
    const t = traffic({ seed });
    let prev = t.aircraft.map((a) => a.phase);
    fly(t, 30, (fleet) => {
      const now = fleet.map((a) => a.phase);
      for (let i = 0; i < now.length; i++) {
        if (now[i] === PHASE.ROLLOUT && prev[i] === PHASE.FINAL) landings++;
      }
      prev = now;
    });
    goArounds += t.aircraft.reduce((s, a) => s + a.goArounds, 0);
  }
  assert.ok(landings > 20, `${landings} landings`);
  assert.ok(goArounds / landings < 0.4, `${goArounds} go-arounds for ${landings} landings`);
});

test('traffic holds for the PLAYER on the runway too', () => {
  /*
    The AI separates from the human exactly as it separates from itself.
    Traffic that ignored the player would taxi through them.
  */
  const t = traffic();
  // Hold the runway indefinitely, as a player sitting on it would.
  for (let i = 0; i < 60 * 10 * 5; i++) t.update(0.1, true);
  const entering = t.aircraft.filter((a) => ON_RUNWAY_PHASES.has(a.phase)
    && a.phase === PHASE.LINE_UP);
  assert.equal(entering.length, 0, 'nobody entered while the player sat there');
});

// ── occupancy ───────────────────────────────────────────────────────────────

/** A synthetic aircraft at `alongM` down the runway, `offsetM` across. */
function at(alongM, offsetM, over = {}) {
  const le = runway.ends.le;
  const he = runway.ends.he;
  const M = (6378137 * Math.PI) / 180;
  const dLat = he.latDeg - le.latDeg;
  const dLon = (he.lonDeg - le.lonDeg) * Math.cos(le.latDeg * Math.PI / 180);
  const len = Math.hypot(dLon * M, dLat * M) || 1;
  const ue = (dLon * M) / len;
  const un = (dLat * M) / len;
  const e = ue * alongM - un * offsetM;
  const n = un * alongM + ue * offsetM;
  return {
    id: 'X',
    latDeg: le.latDeg + n / M,
    lonDeg: le.lonDeg + e / (M * Math.cos(le.latDeg * Math.PI / 180)),
    altAglFt: 0,
    onGround: true,
    speedKt: 0,
    ...over,
  };
}

test('an empty runway is CLEAR', () => {
  assert.equal(runwayOccupancy(runway, []).state, OCCUPANCY.CLEAR);
});

test('an aircraft on the pavement OCCUPIES it', () => {
  const o = runwayOccupancy(runway, [at(600, 0)]);
  assert.equal(o.state, OCCUPANCY.OCCUPIED);
  assert.equal(o.occupants.length, 1);
});

test('rolling fast on the pavement is DEPARTING, not merely present', () => {
  assert.equal(runwayOccupancy(runway, [at(400, 0, { speedKt: 55 })]).state,
    OCCUPANCY.DEPARTING);
});

test('an aircraft beside the runway does not occupy it', () => {
  assert.equal(runwayOccupancy(runway, [at(600, 80)]).state, OCCUPANCY.CLEAR);
});

test('an aircraft on short final makes the runway ARRIVING', () => {
  const o = runwayOccupancy(runway, [
    at(-900, 0, { onGround: false, altAglFt: 250, speedKt: 68 }),
  ]);
  assert.equal(o.state, OCCUPANCY.ARRIVING);
  assert.ok(Math.abs(o.nearestArrivalM - 900) < 5);
});

test('the arrival gate is TIME to the threshold, not a flat distance', () => {
  /*
    A light single on final and an airliner on final are not the same threat
    at the same distance. Two miles is twenty seconds for one and nearly two
    minutes for the other, and REL driven by the flat figure was lit seventy
    per cent of the time at a three-aeroplane circuit.
  */
  const slow = at(-2200, 0, { onGround: false, altAglFt: 300, speedKt: 68 });
  assert.equal(runwayOccupancy(runway, [slow]).state, OCCUPANCY.CLEAR,
    'a slow aeroplane that far out is over a minute away');

  const fast = at(-2200, 0, { onGround: false, altAglFt: 300, speedKt: 240 });
  assert.equal(runwayOccupancy(runway, [fast]).state, OCCUPANCY.ARRIVING,
    'a fast one at the same distance is seconds away');
});

test('an arrival must be low, aligned, close AND inbound — all four', () => {
  const far = at(-6000, 0, { onGround: false, altAglFt: 300, speedKt: 68 });
  assert.equal(runwayOccupancy(runway, [far]).state, OCCUPANCY.CLEAR, 'too far');

  const high = at(-700, 0, { onGround: false, altAglFt: 2500, speedKt: 68 });
  assert.equal(runwayOccupancy(runway, [high]).state, OCCUPANCY.CLEAR, 'overflying');

  const offset = at(-700, 900, { onGround: false, altAglFt: 300, speedKt: 68 });
  assert.equal(runwayOccupancy(runway, [offset]).state, OCCUPANCY.CLEAR, 'on the downwind');

  const departed = at(800, 0, { onGround: false, altAglFt: 300 });
  assert.equal(runwayOccupancy(runway, [departed]).state, OCCUPANCY.CLEAR, 'outbound');
});

test('being on the runway outranks somebody approaching it', () => {
  const o = runwayOccupancy(runway, [
    at(600, 0),
    at(-700, 0, { id: 'Y', onGround: false, altAglFt: 200, speedKt: 68 }),
  ]);
  assert.equal(o.state, OCCUPANCY.OCCUPIED, 'the most urgent true statement wins');
  assert.equal(o.arrivals.length, 1, 'but the arrival is still reported');
});

test('garbage input does not throw', () => {
  assert.doesNotThrow(() => runwayOccupancy(runway, [null, {}, { latDeg: NaN }]));
  assert.equal(runwayOccupancy(null, []).state, OCCUPANCY.CLEAR);
});

// ── RWSL ────────────────────────────────────────────────────────────────────

test('REL is red whenever the runway is in use, and dark when it is not', () => {
  assert.equal(relActive(runwayOccupancy(runway, [])), false);
  assert.equal(relActive(runwayOccupancy(runway, [at(600, 0)])), true);
  assert.equal(relActive(runwayOccupancy(runway, [
    at(-700, 0, { onGround: false, altAglFt: 250, speedKt: 68 }),
  ])), true);
});

test('THL ignores the aeroplane it is protecting', () => {
  /*
    Takeoff Hold Lights warn the aeroplane ALREADY lined up. A THL that lit
    because of that aeroplane's own presence would be permanently red, and a
    permanently red light is one nobody looks at.
  */
  const self = at(50, 0, { id: 'SELF' });
  const o = runwayOccupancy(runway, [self]);
  assert.equal(thlActive(o, 'SELF'), false, 'not lit by its own aircraft');

  const withOther = runwayOccupancy(runway, [self, at(900, 0, { id: 'OTHER' })]);
  assert.equal(thlActive(withOther, 'SELF'), true, 'lit by somebody ahead');
});

test('THL lights for an arrival as well as for pavement traffic', () => {
  const self = at(50, 0, { id: 'SELF' });
  const o = runwayOccupancy(runway, [
    self, at(-700, 0, { id: 'ARR', onGround: false, altAglFt: 250, speedKt: 68 }),
  ]);
  assert.equal(thlActive(o, 'SELF'), true);
});

test('RWSL never says the runway is SAFE — only that it is not', () => {
  /*
    The entire semantic of runway status lights. A dark REL means the system
    sees no conflict, never that anyone has cleared you, and nothing in this
    module may phrase it otherwise.
  */
  for (const t of [[], [at(600, 0)], [at(-1000, 0, { onGround: false, altAglFt: 200 })]]) {
    const text = describeOccupancy(runwayOccupancy(runway, t));
    assert.doesNotMatch(text, /\bcleared\b|\bsafe\b|you may\b/i, text);
  }
});

// ── the two together ────────────────────────────────────────────────────────

test('live traffic drives occupancy through every state', () => {
  /*
    The integration that matters: real circuits must actually produce CLEAR,
    OCCUPIED, DEPARTING and ARRIVING. If traffic never generated them, the
    runway status lights would be wired to a signal that never changes — the
    exact failure mode that had RWSL deferred in the first place.
  */
  const seen = new Set();
  for (const seed of [1, 7, 13]) {
    const t = traffic({ seed });
    fly(t, 30, (fleet) => {
      seen.add(runwayOccupancy(runway, fleet).state);
    });
  }
  for (const want of [OCCUPANCY.CLEAR, OCCUPANCY.OCCUPIED,
    OCCUPANCY.DEPARTING, OCCUPANCY.ARRIVING]) {
    assert.ok(seen.has(want), `circuits produced ${want}`);
  }
});

test('REL spends most of its time dark', () => {
  /*
    A warning light that is on most of the time is wallpaper. If the
    thresholds were wrong — an arrival gate of ten miles, say — REL would be
    red almost permanently and a pilot would stop seeing it.
  */
  const t = traffic();
  let lit = 0;
  let total = 0;
  fly(t, 30, (fleet) => {
    total++;
    if (relActive(runwayOccupancy(runway, fleet))) lit++;
  });
  const duty = lit / total;
  assert.ok(duty < 0.6, `REL lit ${(duty * 100).toFixed(0)}% of the time`);
  assert.ok(duty > 0.02, `REL lit only ${(duty * 100).toFixed(1)}% — is it wired up?`);
});

test('every catalogue runway can host traffic', () => {
  for (const icao of ['KHAF', 'KSQL', 'KPAO', 'EGHI', 'LOWI', 'OMDB']) {
    const ap = getAirport(icao);
    for (const rwy of ap.runways) {
      const t = createTraffic({ airport: ap, runway: rwy, count: 2, seed: 3 });
      assert.ok(t, `${icao}/${rwy.designator}`);
      assert.doesNotThrow(() => fly(t, 3), `${icao}/${rwy.designator}`);
      for (const a of t.aircraft) {
        assert.ok(Number.isFinite(a.latDeg), `${icao}/${rwy.designator} ${a.phase}`);
      }
    }
  }
});
