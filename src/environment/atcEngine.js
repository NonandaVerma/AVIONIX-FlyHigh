/**
 * Virtual ATC — a controller, and the clearances it issues.
 *
 * Pure state machine. No radio stack, no speech, no three.js: it takes the
 * aeroplane's situation and a request, and returns a decision and the words
 * to say. That separation is what lets the PHRASEOLOGY be unit-tested, and
 * phraseology is the whole of air traffic control that a pilot ever sees.
 *
 * ── THIS IS THE FIRST THING HERE THAT MAY ISSUE A CLEARANCE ──
 * Everything built so far has been scrupulous about never granting
 * permission. The instructor coaches, the lights warn, the ATIS informs —
 * none of them clear anybody to do anything, because there was nobody with
 * the authority to.
 *
 * A controller has that authority, and it changes the rules for this module
 * alone. It also makes the opposite error possible for the first time: a
 * clearance issued when the runway is occupied is not a cosmetic bug, it is
 * the controller causing the accident. So every clearance below is gated on
 * `runwayOccupancy`, and the gate is the part under test.
 *
 * ── TOWERED AND NON-TOWERED ARE DIFFERENT SERVICES, NOT DIFFERENT SETTINGS ──
 * At OMDB, EGHI and LOWI there is a controller. You request, they clear, you
 * read back, and you may not move onto a runway without being told.
 *
 * At Half Moon Bay there is NOBODY. There is no clearance to be had, and
 * asking for one is a misunderstanding of the airspace. What happens instead
 * is self-announcement on a common frequency: you say what you are doing,
 * everybody else listens, and separation is achieved by people being
 * sensible at each other.
 *
 * Modelling CTAF as "ATC that always says yes" would be the most
 * comfortable possible lie. A pilot who learned it would arrive at a real
 * non-towered field expecting permission that is never coming.
 */
import { OCCUPANCY } from './runwayOccupancy.js';

/** What kind of service a field provides. */
export const ATC_SERVICE = {
  /** A control tower. Clearances are issued and required. */
  TOWERED: 'TOWERED',
  /** Common traffic advisory frequency. Self-announce; nobody clears you. */
  CTAF: 'CTAF',
};

/** Where the aeroplane is in its dealings with the controller. */
export const CLEARANCE = {
  /** Nothing asked for, nothing granted. */
  NONE: 'NONE',
  /** Cleared to taxi to the holding point. */
  TAXI: 'TAXI',
  /** Holding short, awaiting further. */
  HOLD_SHORT: 'HOLD_SHORT',
  /** Cleared onto the runway, but NOT to depart. */
  LINE_UP_AND_WAIT: 'LINE_UP_AND_WAIT',
  /** Cleared for take-off. */
  TAKEOFF: 'TAKEOFF',
  /** Cleared to land. */
  LANDING: 'LANDING',
  /** Cleared to cross a runway. */
  CROSS: 'CROSS',
  /** Told to go around. */
  GO_AROUND: 'GO_AROUND',
};

/** What a pilot can ask for. */
export const REQUEST = {
  TAXI: 'TAXI',
  CROSS: 'CROSS',
  LINE_UP: 'LINE_UP',
  TAKEOFF: 'TAKEOFF',
  LANDING: 'LANDING',
};

/**
 * ATC light-gun signals, and what each one means.
 *
 * ── WHY A LAMP STILL EXISTS IN 2026 ──
 * Because radios fail. When they do, the tower aims a hand-held signal lamp
 * at the aeroplane and uses the only vocabulary that survives a dead radio:
 * a coloured light, steady or flashing.
 *
 * The same signal means DIFFERENT THINGS in the air and on the ground, which
 * is the part that gets learned wrongly. Steady red to an aeroplane taxiing
 * is "stop". Steady red to an aeroplane in the circuit is "give way and keep
 * circling" — telling it to stop would be an interesting instruction.
 */
export const LIGHT_GUN = {
  STEADY_GREEN: 'STEADY_GREEN',
  FLASHING_GREEN: 'FLASHING_GREEN',
  STEADY_RED: 'STEADY_RED',
  FLASHING_RED: 'FLASHING_RED',
  FLASHING_WHITE: 'FLASHING_WHITE',
  ALTERNATING_RED_GREEN: 'ALTERNATING_RED_GREEN',
};

/** The published meanings, which differ in the air and on the ground. */
export const LIGHT_GUN_MEANING = {
  [LIGHT_GUN.STEADY_GREEN]: {
    ground: 'Cleared for take-off',
    air: 'Cleared to land',
    colour: '#2bff7a',
    flashing: false,
  },
  [LIGHT_GUN.FLASHING_GREEN]: {
    ground: 'Cleared to taxi',
    air: 'Return for landing',
    colour: '#2bff7a',
    flashing: true,
  },
  [LIGHT_GUN.STEADY_RED]: {
    ground: 'Stop',
    air: 'Give way to other aircraft and continue circling',
    colour: '#ff3b30',
    flashing: false,
  },
  [LIGHT_GUN.FLASHING_RED]: {
    ground: 'Taxi clear of the runway in use',
    air: 'Airport unsafe — do not land',
    colour: '#ff3b30',
    flashing: true,
  },
  [LIGHT_GUN.FLASHING_WHITE]: {
    ground: 'Return to starting point on the airport',
    /*
      There is no airborne meaning. The signal is not used to aircraft in
      flight, and inventing one would be the kind of plausible fabrication
      this project has spent its time avoiding.
    */
    air: null,
    colour: '#ffffff',
    flashing: true,
  },
  [LIGHT_GUN.ALTERNATING_RED_GREEN]: {
    ground: 'Exercise extreme caution',
    air: 'Exercise extreme caution',
    colour: '#ffb02e',
    flashing: true,
  },
};

/**
 * Which service each field provides, and on what frequencies.
 *
 * Provenance as everywhere else: ASSUMED unless read off a chart. A pilot
 * tuning an invented frequency and hearing nothing has learned something
 * false about the airport.
 */
export const ATC_SERVICES = {
  OMDB: {
    service: ATC_SERVICE.TOWERED,
    towerMHz: 118.750, groundMHz: 118.350,
    name: 'Dubai Tower', groundName: 'Dubai Ground',
    confidence: 'ASSUMED',
  },
  EGHI: {
    service: ATC_SERVICE.TOWERED,
    towerMHz: 118.205, groundMHz: 121.775,
    name: 'Southampton Tower', groundName: 'Southampton Ground',
    confidence: 'ASSUMED',
  },
  LOWI: {
    service: ATC_SERVICE.TOWERED,
    towerMHz: 120.100, groundMHz: 121.700,
    name: 'Innsbruck Tower', groundName: 'Innsbruck Ground',
    confidence: 'ASSUMED',
  },

  /*
    Non-towered. One frequency, no controller, and the "name" is the field
    itself because that is who you address: "Half Moon Bay traffic".
  */
  KHAF: {
    service: ATC_SERVICE.CTAF,
    towerMHz: 122.800, groundMHz: 122.800,
    name: 'Half Moon Bay traffic', fieldName: 'Half Moon Bay', confidence: 'ASSUMED',
  },
  KSQL: {
    service: ATC_SERVICE.CTAF,
    towerMHz: 122.950, groundMHz: 122.950,
    name: 'San Carlos traffic', fieldName: 'San Carlos', confidence: 'ASSUMED',
  },
  KPAO: {
    service: ATC_SERVICE.CTAF,
    towerMHz: 118.600, groundMHz: 118.600,
    name: 'Palo Alto traffic', fieldName: 'Palo Alto', confidence: 'ASSUMED',
  },
};

/** What `icao` provides, defaulting to an uncontrolled field. */
export function atcService(icao) {
  return ATC_SERVICES[icao] ?? {
    service: ATC_SERVICE.CTAF,
    towerMHz: 122.900, groundMHz: 122.900,
    name: 'Traffic', fieldName: 'the field', confidence: 'ASSUMED',
  };
}

/**
 * Below this height a position report says "final" rather than "pattern".
 *
 * Well under the 1,000 ft circuit, because an aeroplane AT circuit height is
 * by definition not on final yet.
 */
export const CTAF_FINAL_AGL_FT = 700;

/** Spoken digit form, shared with the ATIS phraseology. */
const DIGITS = {
  0: 'zero', 1: 'one', 2: 'two', 3: 'three', 4: 'four',
  5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'niner',
};
function say(n, pad = 0) {
  return String(Math.round(Math.abs(n))).padStart(pad, '0')
    .split('').map((d) => DIGITS[d] ?? d).join(' ');
}

/** "N123AB" spoken as a callsign. */
function sayCallsign(cs) {
  return String(cs ?? 'Cessna')
    .split('')
    .map((c) => (DIGITS[c] !== undefined ? DIGITS[c] : c))
    .join(' ');
}

/**
 * Create a controller for one field.
 *
 * @param {object} opts
 * @param {object} opts.airport   catalogue entry
 * @param {string} opts.runway    runway designator in use
 * @param {string} opts.callsign  the player's callsign
 */
export function createAtc({ airport, runway, callsign = 'N172SP' } = {}) {
  const icao = airport?.icao ?? null;
  const svc = atcService(icao);
  const towered = svc.service === ATC_SERVICE.TOWERED;
  const rwyText = String(runway ?? '').split('/')[0] || '';

  let clearance = CLEARANCE.NONE;
  const log = [];

  function record(from, text) {
    const entry = { from, text, seq: log.length + 1 };
    log.push(entry);
    return entry;
  }

  /**
   * Handle a request.
   *
   * @param {string} request   one of `REQUEST`
   * @param {object} context   `{ occupancy, ground, altAglFt }`
   * @returns {object} `{ granted, clearance, instruction, pilot, controller, reason }`
   */
  function request(req, context = {}) {
    const occupancy = context.occupancy ?? { state: OCCUPANCY.CLEAR, occupants: [], arrivals: [] };

    /*
      ── NON-TOWERED: NOBODY CLEARS YOU ──
      The request is answered by turning it into a self-announcement, because
      that is the only thing that can honestly happen. The return carries
      `granted: null` rather than `true` — not permission, and not refusal,
      but the absence of an authority to give either.
    */
    if (!towered) {
      const pilot = ctafCall(req, {
        callsign, field: svc.name, fieldName: svc.fieldName, rwyText, ...context,
      });
      record('PILOT', pilot);
      return {
        granted: null,
        clearance: CLEARANCE.NONE,
        pilot,
        controller: null,
        advisory: true,
        reason: 'Uncontrolled field — self-announce, no clearance is issued',
      };
    }

    const who = `${svc.name}`;
    const cs = sayCallsign(callsign);

    switch (req) {
      case REQUEST.TAXI: {
        clearance = CLEARANCE.TAXI;
        const pilot = `${who}, ${cs}, request taxi.`;
        const controller = `${cs}, taxi to holding point runway ${say(parseInt(rwyText, 10), 2)}, `
          + 'hold short.';
        record('PILOT', pilot);
        record('ATC', controller);
        return { granted: true, clearance, pilot, controller };
      }

      case REQUEST.CROSS: {
        /*
          Crossing a runway is the single commonest way a serious ground
          collision begins, which is why it needs its own clearance rather
          than being folded into taxi.

          ── YOU ARE NOT TRAFFIC TO YOURSELF ──
          The check excludes the pilot's own aeroplane. A first version
          tested the occupancy STATE, which counts the player — so at Half
          Moon Bay and Dubai alike, where the sim spawns you on the runway,
          the controller refused to let you cross a runway you were already
          standing on. The same principle as the takeoff hold lights
          ignoring the aeroplane they are protecting.
        */
        const conflict = occupancy.occupants.some((o) => o.id !== 'PLAYER')
          || occupancy.arrivals.length > 0;
        if (conflict) {
          clearance = CLEARANCE.HOLD_SHORT;
          const pilot = `${who}, ${cs}, request crossing runway ${say(parseInt(rwyText, 10), 2)}.`;
          const controller = `${cs}, hold short runway ${say(parseInt(rwyText, 10), 2)}, `
            + 'traffic on the runway.';
          record('PILOT', pilot);
          record('ATC', controller);
          return {
            granted: false, clearance, pilot, controller,
            reason: 'Runway is in use',
          };
        }
        clearance = CLEARANCE.CROSS;
        const pilot = `${who}, ${cs}, request crossing runway ${say(parseInt(rwyText, 10), 2)}.`;
        const controller = `${cs}, cross runway ${say(parseInt(rwyText, 10), 2)}, `
          + 'report vacated.';
        record('PILOT', pilot);
        record('ATC', controller);
        return { granted: true, clearance, pilot, controller };
      }

      case REQUEST.LINE_UP: {
        // Likewise: your own presence cannot block your own line-up.
        const conflict = occupancy.occupants.some((o) => o.id !== 'PLAYER')
          || occupancy.arrivals.length > 0;
        if (conflict) {
          clearance = CLEARANCE.HOLD_SHORT;
          const controller = `${cs}, hold short runway ${say(parseInt(rwyText, 10), 2)}.`;
          record('PILOT', `${who}, ${cs}, holding short runway ${say(parseInt(rwyText, 10), 2)}.`);
          record('ATC', controller);
          return { granted: false, clearance, controller, reason: 'Runway is in use' };
        }
        clearance = CLEARANCE.LINE_UP_AND_WAIT;
        const controller = `${cs}, runway ${say(parseInt(rwyText, 10), 2)}, line up and wait.`;
        record('PILOT', `${who}, ${cs}, ready for departure.`);
        record('ATC', controller);
        return { granted: true, clearance, controller };
      }

      case REQUEST.TAKEOFF: {
        /*
          A take-off clearance with somebody on the runway is the controller
          causing the accident. Arrivals count: an aeroplane on short final
          to the same runway is a conflict even though the pavement is empty
          right now.
        */
        const blocked = occupancy.occupants.some((o) => o.id !== 'PLAYER')
          || occupancy.arrivals.length > 0;
        if (blocked) {
          clearance = CLEARANCE.LINE_UP_AND_WAIT;
          const controller = `${cs}, hold position, traffic ${
            occupancy.arrivals.length ? 'on final' : 'on the runway'}.`;
          record('ATC', controller);
          return { granted: false, clearance, controller, reason: 'Conflicting traffic' };
        }
        clearance = CLEARANCE.TAKEOFF;
        const controller = `${cs}, runway ${say(parseInt(rwyText, 10), 2)}, cleared for take-off.`;
        record('PILOT', `${who}, ${cs}, ready for departure.`);
        record('ATC', controller);
        return { granted: true, clearance, controller };
      }

      case REQUEST.LANDING: {
        const blocked = occupancy.occupants.some((o) => o.id !== 'PLAYER');
        if (blocked) {
          clearance = CLEARANCE.GO_AROUND;
          const controller = `${cs}, go around, traffic on the runway.`;
          record('ATC', controller);
          return { granted: false, clearance, controller, reason: 'Runway occupied' };
        }
        clearance = CLEARANCE.LANDING;
        const controller = `${cs}, runway ${say(parseInt(rwyText, 10), 2)}, cleared to land.`;
        record('PILOT', `${who}, ${cs}, final runway ${say(parseInt(rwyText, 10), 2)}.`);
        record('ATC', controller);
        return { granted: true, clearance, controller };
      }

      default:
        return { granted: false, clearance, reason: 'Unrecognised request' };
    }
  }

  /**
   * Re-examine a clearance already issued.
   *
   * A landing clearance is not a promise. If somebody taxis onto the runway
   * after it was given, the controller cancels it — and a simulator that
   * issued clearances and then stopped paying attention would be modelling
   * the one thing controllers never do.
   */
  function review(context = {}) {
    if (!towered) return null;
    const occupancy = context.occupancy ?? { occupants: [], arrivals: [] };
    const cs = sayCallsign(callsign);

    if (clearance === CLEARANCE.LANDING) {
      const blocked = occupancy.occupants.some((o) => o.id !== 'PLAYER');
      if (blocked) {
        clearance = CLEARANCE.GO_AROUND;
        const controller = `${cs}, go around, go around, traffic on the runway.`;
        record('ATC', controller);
        return { clearance, controller, cancelled: CLEARANCE.LANDING };
      }
    }

    if (clearance === CLEARANCE.TAKEOFF) {
      const blocked = occupancy.occupants.some((o) => o.id !== 'PLAYER');
      if (blocked) {
        clearance = CLEARANCE.HOLD_SHORT;
        const controller = `${cs}, cancel take-off clearance, hold position.`;
        record('ATC', controller);
        return { clearance, controller, cancelled: CLEARANCE.TAKEOFF };
      }
    }

    return null;
  }

  /**
   * The light-gun signal this situation calls for.
   *
   * Used only when the aeroplane cannot be spoken to. The controller still
   * has to say something, and this is the vocabulary left.
   */
  function lightGunFor(context = {}) {
    if (!towered) return null;
    const occupancy = context.occupancy ?? { occupants: [], arrivals: [] };
    const onGround = context.onGround !== false;
    const others = occupancy.occupants.filter((o) => o.id !== 'PLAYER').length;
    const arrivals = occupancy.arrivals.length;

    if (onGround) {
      if (context.onRunway) {
        // On the runway with conflicting traffic: get off it.
        if (others || arrivals) return LIGHT_GUN.FLASHING_RED;
        return LIGHT_GUN.STEADY_GREEN;              // cleared for take-off
      }
      if (others || arrivals) return LIGHT_GUN.STEADY_RED;   // stop
      return LIGHT_GUN.FLASHING_GREEN;                       // cleared to taxi
    }

    // Airborne.
    if (others) return LIGHT_GUN.STEADY_RED;        // give way, keep circling
    return LIGHT_GUN.STEADY_GREEN;                  // cleared to land
  }

  return {
    icao,
    service: svc.service,
    towered,
    towerMHz: svc.towerMHz,
    groundMHz: svc.groundMHz,
    name: svc.name,
    confidence: svc.confidence,

    get clearance() { return clearance; },
    get log() { return log; },

    request,
    review,
    lightGunFor,

    /** Does the pilot currently hold permission to be on the runway? */
    get mayEnterRunway() {
      return clearance === CLEARANCE.LINE_UP_AND_WAIT
        || clearance === CLEARANCE.TAKEOFF
        || clearance === CLEARANCE.CROSS
        || clearance === CLEARANCE.LANDING;
    },

    reset() {
      clearance = CLEARANCE.NONE;
      log.length = 0;
    },
  };
}

/**
 * A self-announcement on the common frequency.
 *
 * Not a request and not a clearance — a statement of intent, addressed to
 * everybody and nobody. The grammar is deliberately different from a towered
 * exchange: the field name comes first AND last, because on a shared
 * frequency the listener needs to know which airport is being talked about
 * before they decide whether the rest concerns them.
 */
export function ctafCall(request, { callsign, field, fieldName, rwyText, altAglFt } = {}) {
  const cs = sayCallsign(callsign);
  const rwy = rwyText ? `runway ${say(parseInt(rwyText, 10), 2)}` : 'the active runway';

  /*
    The call OPENS with "<field> traffic" and CLOSES with the bare field
    name. Not a flourish — on a frequency shared by several airports the
    closing repeat is what tells a listener who was half-attending which
    field the transmission concerned, and repeating "traffic" at the end
    would be the one word that carries no information.
  */
  const open = field ?? 'Traffic';
  const close = fieldName ?? 'the field';

  switch (request) {
    case REQUEST.TAXI:
      return `${open}, ${cs}, taxiing to ${rwy}, ${close}.`;
    case REQUEST.CROSS:
      return `${open}, ${cs}, crossing ${rwy}, ${close}.`;
    case REQUEST.LINE_UP:
      return `${open}, ${cs}, back-taxiing and departing ${rwy}, ${close}.`;
    case REQUEST.TAKEOFF:
      return `${open}, ${cs}, departing ${rwy}, ${close}.`;
    case REQUEST.LANDING:
      /*
        Below circuit height you are on final; at it you are in the pattern.

        A first version used 1,500 ft, which swallowed the entire circuit —
        an aeroplane at 1,000 ft on the downwind leg announced itself on
        final, which on a busy frequency tells everybody else the runway is
        about to be used when it is not.

        Altitude is a proxy for position here, and an imperfect one. It is
        what this call has; the better signal is the ground track, and when
        the CTAF call is wired to live position it should use that instead.
      */
      return Number.isFinite(altAglFt) && altAglFt < CTAF_FINAL_AGL_FT
        ? `${open}, ${cs}, final ${rwy}, ${close}.`
        : `${open}, ${cs}, entering the pattern for ${rwy}, ${close}.`;
    default:
      return `${open}, ${cs}, ${close}.`;
  }
}
