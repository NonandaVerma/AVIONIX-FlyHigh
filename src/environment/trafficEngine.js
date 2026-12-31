/**
 * AI circuit traffic — kinematic, not simulated.
 *
 * Pure arithmetic over a clock. No JSBSim, no physics, no three.js: each
 * aeroplane is a position, a heading and a speed advanced along a geometric
 * circuit, so the whole thing can be unit-tested and so twenty of them cost
 * less than one real flight model.
 *
 * ── WHY NOT A REAL FLIGHT MODEL PER AIRCRAFT ──
 * The player's aeroplane runs JSBSim at 120 Hz in a worker. Running a second
 * instance per AI aircraft would multiply the single most expensive thing in
 * the simulator by four, to animate traffic that nobody is flying and that no
 * one will inspect for accurate phugoid damping.
 *
 * What traffic is FOR is occupancy: something has to be on the runway for
 * runway status lights to mean anything, and something has to be on final for
 * a hold-short warning to be more than geometry. A kinematic aeroplane
 * occupies a runway exactly as well as a simulated one.
 *
 * ── THE TRAFFIC SEPARATES ITSELF ──
 * These aircraft hold short until the runway is clear, and go around rather
 * than land on top of somebody. Not because anything is controlling them —
 * there is no ATC in this simulator — but because at a non-towered field that
 * is precisely what pilots do: they look, they listen, and they wait. Traffic
 * that taxied onto an occupied runway would be modelling bad airmanship, not
 * an absent controller.
 */

const DEG = Math.PI / 180;
const M_PER_DEG_LAT = (6378137 * Math.PI) / 180;
const KT_TO_MS = 0.514444;
const M_TO_FT = 3.280839895;

/** Where an AI aeroplane is in its circuit. */
export const PHASE = {
  /** Waiting at the holding position for the runway to clear. */
  HOLD_SHORT: 'HOLD_SHORT',
  /** Taxiing onto the runway and lining up. */
  LINE_UP: 'LINE_UP',
  /** Accelerating down the runway. */
  TAKEOFF_ROLL: 'TAKEOFF_ROLL',
  /** Airborne, climbing straight ahead. */
  UPWIND: 'UPWIND',
  CROSSWIND: 'CROSSWIND',
  DOWNWIND: 'DOWNWIND',
  BASE: 'BASE',
  /** Lined up and descending to the threshold. */
  FINAL: 'FINAL',
  /** On the runway, decelerating. */
  ROLLOUT: 'ROLLOUT',
  /** Taxiing clear of the runway. */
  EXIT: 'EXIT',
  /** Broke off the approach — climbing away. */
  GO_AROUND: 'GO_AROUND',
};

/** Phases in which the aeroplane is physically ON the runway. */
export const ON_RUNWAY_PHASES = new Set([
  PHASE.LINE_UP, PHASE.TAKEOFF_ROLL, PHASE.ROLLOUT,
]);

/** Circuit height above the field, feet. The standard light-aircraft circuit. */
export const PATTERN_ALT_FT = 1000;

/** Circuit speeds, knots. A light single flies these within a few knots. */
export const SPEED = {
  TAXI: 12,
  ROTATE: 60,
  CLIMB: 75,
  PATTERN: 90,
  FINAL: 68,
  ROLLOUT_EXIT: 15,
};

/** Downwind is this far abeam the runway, metres. About half a mile. */
export const DOWNWIND_OFFSET_M = 900;

/** Final approach begins this far out, metres. */
export const FINAL_LENGTH_M = 2800;

/** Climb and descent rates, feet per minute. */
const CLIMB_FPM = 700;
const DESCENT_FPM = 500;

/** Go around rather than land inside this distance with the runway occupied. */
export const GO_AROUND_GATE_M = 900;

/**
 * Do not take the runway with an arrival inside this distance, metres.
 *
 * Comfortably outside `GO_AROUND_GATE_M`, so the decision to wait is taken
 * long before the arriving aeroplane would have to decide to go around. Two
 * gates at the same distance would race each other.
 */
export const LINE_UP_GATE_M = 2600;

/**
 * Traffic on final inside this distance is "ahead of you", metres.
 *
 * Someone four miles out is not a reason to extend; someone a mile out is.
 */
export const SPACING_GATE_M = 2000;

/**
 * The most a circuit will extend downwind for spacing, metres.
 *
 * About a mile and a half beyond the normal base turn. Past that a real
 * pilot turns base and sorts the spacing out on final — the alternative is a
 * pattern nobody ever lands out of.
 */
export const MAX_EXTENSION_M = 2800;

/**
 * Deterministic pseudo-random from an integer seed.
 *
 * Seeded rather than `Math.random()` so a scenario replays identically — a
 * traffic conflict that cannot be reproduced cannot be debugged, and a test
 * that depends on luck is not a test.
 */
function rng(seed) {
  let s = (seed | 0) || 1;
  return () => {
    s = (s * 1664525 + 1013904223) | 0;
    return ((s >>> 8) & 0xffffff) / 0xffffff;
  };
}

/** Local metres east/north from a reference, and back again. */
function toLocal(latDeg, lonDeg, refLat, refLon) {
  return {
    e: (lonDeg - refLon) * M_PER_DEG_LAT * Math.cos(refLat * DEG),
    n: (latDeg - refLat) * M_PER_DEG_LAT,
  };
}
function fromLocal(e, n, refLat, refLon) {
  return {
    latDeg: refLat + n / M_PER_DEG_LAT,
    lonDeg: refLon + e / (M_PER_DEG_LAT * Math.cos(refLat * DEG)),
  };
}

/**
 * The circuit's geometry, in runway-relative metres.
 *
 * `along` runs from the landing threshold toward the far end; `offset` is
 * perpendicular, positive on the circuit side. Everything below works in this
 * frame and converts to latitude and longitude only at the end, which keeps
 * the arithmetic readable and the trigonometry in one place.
 */
function circuitFrame(airport, runway, { leftHand = true } = {}) {
  const le = runway.ends.le;
  const he = runway.ends.he;

  const far = toLocal(he.latDeg, he.lonDeg, le.latDeg, le.lonDeg);
  const lengthM = Math.hypot(far.e, far.n) || 1;
  const ue = far.e / lengthM;
  const un = far.n / lengthM;

  // Perpendicular, to the circuit side.
  const side = leftHand ? 1 : -1;
  const pe = -un * side;
  const pn = ue * side;

  const headingDeg = (Math.atan2(ue, un) / DEG + 360) % 360;

  return {
    lengthM,
    headingDeg,
    reciprocalDeg: (headingDeg + 180) % 360,
    refLat: le.latDeg,
    refLon: le.lonDeg,
    fieldElevFt: airport.fieldElevationFt ?? le.elevFt ?? 0,
    /** Runway-relative metres to geodetic. */
    place(alongM, offsetM) {
      return fromLocal(
        ue * alongM + pe * offsetM,
        un * alongM + pn * offsetM,
        le.latDeg, le.lonDeg,
      );
    },
  };
}

/**
 * Create a traffic engine for one runway.
 *
 * @param {object} opts
 * @param {object} opts.airport  catalogue entry
 * @param {object} opts.runway   the runway they are using
 * @param {number} opts.count    how many aircraft, 1-4
 * @param {number} opts.seed     for reproducible scenarios
 */
export function createTraffic({ airport, runway, count = 3, seed = 1, leftHand = true } = {}) {
  if (!airport?.runways?.length || !runway?.ends?.le) return null;

  const frame = circuitFrame(airport, runway, { leftHand });
  const random = rng(seed);
  const n = Math.max(1, Math.min(4, Math.round(count)));

  /*
    Stagger them around the circuit at the start rather than queueing them all
    at the hold line. A field where every aeroplane departs in the first
    minute and nothing happens afterwards does not look like an airport.
  */
  const START_PHASES = [PHASE.DOWNWIND, PHASE.HOLD_SHORT, PHASE.FINAL, PHASE.CROSSWIND];

  const fleet = [];
  for (let i = 0; i < n; i++) {
    const phase = START_PHASES[i % START_PHASES.length];
    fleet.push({
      id: `AI${i + 1}`,
      callsign: `N${100 + Math.floor(random() * 800)}${'ABCDEFGHJKLM'[Math.floor(random() * 12)]}`,
      phase,
      /** Progress through the current phase, 0..1. */
      t: phase === PHASE.HOLD_SHORT ? 0 : random(),
      alongM: 0,
      offsetM: 0,
      altAglFt: 0,
      headingDeg: frame.headingDeg,
      speedKt: 0,
      latDeg: frame.refLat,
      lonDeg: frame.refLon,
      onGround: true,
      /** Seconds waited at the hold line, for the queue to look alive. */
      waitSec: 0,
      goArounds: 0,
    });
  }

  /** Is any aircraft other than `self` physically on the runway? */
  function runwayBlockedBy(self) {
    return fleet.some((a) => a !== self && ON_RUNWAY_PHASES.has(a.phase));
  }

  /**
   * Is anybody on final close enough that taking the runway would be rude?
   *
   * ── WHY THIS IS NOT THE SAME AS "OCCUPIED" ──
   * The first version checked only whether the pavement was physically
   * clear, so traffic happily lined up with an aeroplane a mile out on
   * final — and then that aeroplane, correctly, went around. The circuit
   * filled with go-arounds caused entirely by the simulator's own bad
   * airmanship.
   *
   * A real pilot holding short watches final and waits. Nobody tells them
   * to; it is simply what you do, and it is the behaviour that makes a
   * non-towered field work without a controller.
   */
  function arrivalOnFinal(self) {
    return fleet.some((a) => a !== self
      && a.phase === PHASE.FINAL
      && a.alongM > -LINE_UP_GATE_M);
  }

  /** Advance one aeroplane by `dt` seconds. */
  function step(a, dt, externalOccupied) {
    const occupied = externalOccupied || runwayBlockedBy(a);

    switch (a.phase) {
      case PHASE.HOLD_SHORT: {
        a.speedKt = 0;
        a.altAglFt = 0;
        a.onGround = true;
        a.alongM = -60;
        a.offsetM = (runway.widthM ?? 30) / 2 + 40;
        a.headingDeg = (frame.headingDeg + 90) % 360;
        a.waitSec += dt;
        /*
          Wait for the runway to be clear, and for a decent pause after it
          clears. Pulling onto the runway the instant the previous aeroplane
          exits is legal and looks wrong.
        */
        if (!occupied && !arrivalOnFinal(a) && a.waitSec > 6) {
          a.phase = PHASE.LINE_UP;
          a.t = 0;
          a.waitSec = 0;
        }
        break;
      }

      case PHASE.LINE_UP: {
        a.onGround = true;
        a.speedKt = SPEED.TAXI;
        a.t += dt / 8;
        a.alongM = -60 + 60 * Math.min(1, a.t);
        a.offsetM = ((runway.widthM ?? 30) / 2 + 40) * (1 - Math.min(1, a.t));
        a.headingDeg = frame.headingDeg + 90 * (1 - Math.min(1, a.t));
        if (a.t >= 1) { a.phase = PHASE.TAKEOFF_ROLL; a.t = 0; }
        break;
      }

      case PHASE.TAKEOFF_ROLL: {
        a.onGround = true;
        a.offsetM = 0;
        a.headingDeg = frame.headingDeg;
        // Constant acceleration to rotation speed, then off.
        a.speedKt = Math.min(SPEED.ROTATE, a.speedKt + 6 * dt);
        a.alongM += a.speedKt * KT_TO_MS * dt;
        if (a.speedKt >= SPEED.ROTATE - 0.5) {
          a.phase = PHASE.UPWIND;
          a.onGround = false;
        }
        break;
      }

      case PHASE.UPWIND: {
        a.onGround = false;
        a.offsetM = 0;
        a.headingDeg = frame.headingDeg;
        a.speedKt = SPEED.CLIMB;
        a.alongM += a.speedKt * KT_TO_MS * dt;
        a.altAglFt += (CLIMB_FPM / 60) * dt;
        // Turn crosswind at 500 ft, as the circuit calls for.
        if (a.altAglFt >= 500) { a.phase = PHASE.CROSSWIND; a.t = 0; }
        break;
      }

      case PHASE.CROSSWIND: {
        a.onGround = false;
        a.speedKt = SPEED.CLIMB;
        a.t += dt / 25;
        a.offsetM = DOWNWIND_OFFSET_M * Math.min(1, a.t);
        a.alongM += a.speedKt * KT_TO_MS * dt * 0.35;
        a.altAglFt = Math.min(PATTERN_ALT_FT, a.altAglFt + (CLIMB_FPM / 60) * dt);
        a.headingDeg = frame.headingDeg + (leftHand ? -90 : 90) * Math.min(1, a.t);

        /*
          Both conditions: the turn finished AND circuit height reached.

          Turning downwind on the timer alone left the aeroplane at 792 ft,
          which the downwind leg then corrected to 1,000 in a single frame —
          a two-hundred-foot teleport every circuit. Levelling off before
          turning is also what a pilot does.
        */
        if (a.t >= 1 && a.altAglFt >= PATTERN_ALT_FT - 1) {
          a.altAglFt = PATTERN_ALT_FT;
          a.phase = PHASE.DOWNWIND;
          a.t = 0;
        }
        break;
      }

      case PHASE.DOWNWIND: {
        a.onGround = false;
        a.speedKt = SPEED.PATTERN;
        a.altAglFt = PATTERN_ALT_FT;
        a.offsetM = DOWNWIND_OFFSET_M;
        a.headingDeg = frame.reciprocalDeg;
        a.alongM -= a.speedKt * KT_TO_MS * dt;

        /*
          EXTEND DOWNWIND rather than turn base into somebody.

          The spacing tool a circuit actually has. Without it, three aircraft
          in a tight pattern produce a steady stream of go-arounds caused by
          nothing but the simulator flying into its own traffic — about forty
          per hundred landings before this existed.

          Extending costs the aeroplane a minute and nobody a thing; a
          go-around costs a full circuit. Real pilots make this trade without
          thinking, which is why a pattern looks orderly from the ground.
        */
        const trafficAhead = fleet.some((o) => o !== a
          && (ON_RUNWAY_PHASES.has(o.phase)
            || (o.phase === PHASE.FINAL && o.alongM > -SPACING_GATE_M)));

        /*
          And a LIMIT on the extending.

          A first version extended for anybody on base or final at all. With
          three aeroplanes in the circuit somebody always was, so every
          aeroplane extended for every other one and the downwind leg grew to
          twenty-three miles — a pattern in which nobody ever lands.

          Two corrections. Only traffic genuinely ahead counts: on the
          pavement, or on final close enough to still be there when this
          aeroplane arrives. And the extension is capped, because beyond a
          point a real pilot turns base and sorts the spacing out on final
          rather than flying to the next county.
        */
        const basePoint = -FINAL_LENGTH_M * 0.55;
        const extendLimit = basePoint - MAX_EXTENSION_M;

        /*
          A BLOCKED runway is not a spacing problem, and the cap must not
          apply to it.

          The cap exists so an aeroplane does not extend forever for traffic
          that will have cleared by the time it arrives. But if something is
          sitting ON the runway — the player, parked at the threshold where
          the simulator spawns them — nothing is going to have cleared, and
          turning base anyway means flying an approach that must be
          abandoned, over and over.
        */
        if (occupied) break;

        if (a.alongM <= basePoint && (!trafficAhead || a.alongM <= extendLimit)) {
          a.phase = PHASE.BASE;
          a.t = 0;
        }
        break;
      }

      case PHASE.BASE: {
        a.onGround = false;
        a.speedKt = SPEED.PATTERN - 10;
        a.t += dt / 22;
        a.offsetM = DOWNWIND_OFFSET_M * (1 - Math.min(1, a.t));
        a.alongM -= a.speedKt * KT_TO_MS * dt * 0.3;
        a.altAglFt = Math.max(500, a.altAglFt - (DESCENT_FPM / 60) * dt);
        a.headingDeg = frame.reciprocalDeg + (leftHand ? -90 : 90) * Math.min(1, a.t);
        if (a.t >= 1) { a.phase = PHASE.FINAL; a.t = 0; }
        break;
      }

      case PHASE.FINAL: {
        a.onGround = false;
        a.offsetM = 0;
        a.headingDeg = frame.headingDeg;
        a.speedKt = SPEED.FINAL;
        a.alongM += a.speedKt * KT_TO_MS * dt;

        // Track the 3-degree slope rather than a fixed rate.
        const toThresholdM = Math.max(0, -a.alongM);
        a.altAglFt = Math.max(0, (toThresholdM * Math.tan(3 * DEG)) * M_TO_FT);

        /*
          GO AROUND rather than land on somebody. The decision is made at a
          gate — once inside it the aeroplane is committed, which is both how
          it works and what stops a go-around oscillating on the threshold.
        */
        if (occupied && toThresholdM < GO_AROUND_GATE_M && toThresholdM > 150) {
          a.phase = PHASE.GO_AROUND;
          a.goArounds += 1;
          a.t = 0;
          break;
        }

        if (a.alongM >= 0) { a.phase = PHASE.ROLLOUT; a.onGround = true; a.altAglFt = 0; }
        break;
      }

      case PHASE.GO_AROUND: {
        a.onGround = false;
        a.offsetM = 0;
        a.headingDeg = frame.headingDeg;
        a.speedKt = SPEED.CLIMB;
        a.alongM += a.speedKt * KT_TO_MS * dt;
        a.altAglFt += (CLIMB_FPM / 60) * dt;
        if (a.altAglFt >= 500) { a.phase = PHASE.CROSSWIND; a.t = 0; }
        break;
      }

      case PHASE.ROLLOUT: {
        a.onGround = true;
        a.offsetM = 0;
        a.headingDeg = frame.headingDeg;
        a.speedKt = Math.max(SPEED.ROLLOUT_EXIT, a.speedKt - 9 * dt);
        a.alongM += a.speedKt * KT_TO_MS * dt;
        a.altAglFt = 0;
        if (a.speedKt <= SPEED.ROLLOUT_EXIT + 0.5) { a.phase = PHASE.EXIT; a.t = 0; }
        break;
      }

      case PHASE.EXIT: {
        a.onGround = true;
        a.speedKt = SPEED.TAXI;
        a.t += dt / 10;
        a.offsetM = ((runway.widthM ?? 30) / 2 + 45) * Math.min(1, a.t);
        a.headingDeg = frame.headingDeg + 80 * Math.min(1, a.t);
        if (a.t >= 1) {
          // Round the circuit again, from the hold line.
          a.phase = PHASE.HOLD_SHORT;
          a.t = 0;
          a.waitSec = 0;
          a.speedKt = 0;
        }
        break;
      }

      default:
        a.phase = PHASE.HOLD_SHORT;
    }

    const p = frame.place(a.alongM, a.offsetM);
    a.latDeg = p.latDeg;
    a.lonDeg = p.lonDeg;
    a.headingDeg = ((a.headingDeg % 360) + 360) % 360;
    a.altMslFt = frame.fieldElevFt + a.altAglFt;
  }

  // Place everything sensibly before the first frame is drawn.
  for (const a of fleet) {
    switch (a.phase) {
      case PHASE.DOWNWIND:
        a.alongM = -FINAL_LENGTH_M * 0.2 - a.t * 1200;
        a.offsetM = DOWNWIND_OFFSET_M;
        a.altAglFt = PATTERN_ALT_FT;
        a.onGround = false;
        break;
      case PHASE.FINAL:
        a.alongM = -FINAL_LENGTH_M * (0.4 + a.t * 0.5);
        a.altAglFt = Math.max(0, -a.alongM * Math.tan(3 * DEG) * M_TO_FT);
        a.onGround = false;
        break;
      case PHASE.CROSSWIND:
        a.alongM = frame.lengthM * 0.6;
        a.offsetM = DOWNWIND_OFFSET_M * a.t;
        a.altAglFt = 500 + a.t * 500;
        a.onGround = false;
        break;
      default:
        break;
    }
    step(a, 0, false);
  }

  return {
    frame,
    get aircraft() { return fleet; },

    /**
     * Advance the whole fleet.
     *
     * @param {number} dtSec
     * @param {boolean} playerOnRunway  the player's own occupancy, so AI
     *        traffic holds for the human exactly as it holds for itself
     */
    update(dtSec, playerOnRunway = false) {
      const dt = Math.max(0, Math.min(0.5, dtSec || 0));
      if (dt === 0) return fleet;
      for (const a of fleet) step(a, dt, playerOnRunway);
      return fleet;
    },

    reset() {
      for (const a of fleet) {
        a.phase = PHASE.HOLD_SHORT;
        a.t = 0;
        a.waitSec = 0;
        a.speedKt = 0;
        a.altAglFt = 0;
        a.goArounds = 0;
        step(a, 0, false);
      }
    },
  };
}
