/**
 * Runway and approach lighting, laid out to the published standards.
 *
 * Pure geometry: a runway in, light positions and colours out. No three.js, no
 * React — so the spacing, the colours and the PAPI can be asserted in a unit
 * test against the rules they come from.
 *
 * ── THE RULES THIS IMPLEMENTS ──
 * FAA AC 150/5340-30 and ICAO Annex 14. The numbers below are not chosen to
 * look right; they are the published ones, and where this simulator cannot
 * honour one it says so rather than inventing a plausible substitute.
 *
 *   EDGE        White, both sides, uniformly spaced at no more than 200 ft
 *               (61 m). On an instrument runway the last 2,000 ft — or half
 *               the runway, whichever is LESS — show AMBER to the landing
 *               pilot, as a "you are running out of runway" caution.
 *
 *   THRESHOLD   A bar across the landing threshold. GREEN seen from the
 *               approach, RED seen from the runway. They are the same
 *               fixtures: a split lens, green one way and red the other.
 *               Every runway therefore has green at the end you are landing
 *               towards and red at the far end, simultaneously, and which is
 *               which depends on which way you are pointing.
 *
 *   PAPI        Four units in a row, left of the runway, abeam the touchdown
 *               point. Each shows white above its own angle and red below.
 *               Set 20 arc-minutes apart about the 3-degree glidepath, so
 *               4 white = high, 4 red = low, 2 and 2 = on slope.
 *
 * ── WHAT IS DELIBERATELY NOT HERE ──
 * Centreline lights, touchdown-zone bars and an approach lighting system
 * (ALSF/MALSR). Those belong to PRECISION instrument runways, and none of the
 * five fields in this simulator is served that way — KHAF, KSQL and KPAO are
 * small GA fields with medium-intensity edge lighting and nothing more. Adding
 * them everywhere would look impressive and teach the wrong thing: a pilot
 * would learn to expect a sight picture these runways do not have.
 */

/**
 * What lighting a runway actually HAS.
 *
 * Driving this from the runway rather than lighting every field the same way
 * is the whole point. A 5,000 ft GA strip has edge lights and a PAPI and
 * nothing else; a CAT III runway has centreline, touchdown-zone bars and a
 * half-mile approach system. Rendering the second at the first would look
 * spectacular and teach a sight picture that does not exist there — and the
 * sight picture IS the lesson at night.
 */
export const LIGHTING_CLASS = {
  /** Edge lights only. Unlit or daylight-only strips. */
  NONE: 'NONE',
  /** Medium-intensity edge + threshold + PAPI. Most GA fields. */
  BASIC: 'BASIC',
  /** Adds REIL and an approach system. Regional runways. */
  APPROACH: 'APPROACH',
  /** Adds centreline and touchdown-zone lighting. CAT II/III. */
  PRECISION: 'PRECISION',
};

/** Approach lighting systems, by what they actually install. */
export const APPROACH_SYSTEM = {
  NONE: 'NONE',
  /** Medium-intensity, runway alignment indicator lights. 1,400 ft. */
  MALSR: 'MALSR',
  /** High-intensity with sequenced flashers. 2,400 ft. CAT II/III. */
  ALSF2: 'ALSF2',
};

/** Centreline lights are spaced 50 ft. */
export const CENTRELINE_SPACING_M = 15.24;

/** Touchdown-zone bars run 900 m from the threshold, at 30 m intervals. */
export const TDZ_LENGTH_M = 900;
export const TDZ_SPACING_M = 30;

/** Approach system lengths, metres. */
export const APPROACH_LENGTH_M = { MALSR: 427, ALSF2: 732 };

/** Approach centreline bars are spaced 200 ft. */
export const APPROACH_SPACING_M = 61;

/** Maximum edge-light spacing, metres. FAA: 200 ft. */
export const EDGE_SPACING_M = 61;

/** Edge lights sit this far outside the paved edge. FAA: within 10 ft. */
export const EDGE_OFFSET_M = 3;

/** Length of the amber caution zone, metres. FAA: 2,000 ft. */
export const CAUTION_ZONE_M = 610;

/** Threshold bar lights, each side of centreline. */
export const THRESHOLD_LIGHTS_PER_SIDE = 5;

/** Nominal PAPI glidepath, degrees. */
export const PAPI_GLIDEPATH_DEG = 3.0;

/** Angular spacing between PAPI units, degrees (20 arc-minutes). */
export const PAPI_UNIT_SPACING_DEG = 1 / 3;

/** PAPI sits this far left of the runway edge, metres. */
export const PAPI_OFFSET_M = 15;

/** PAPI is abeam this distance from the threshold, metres (~1,000 ft). */
export const PAPI_FROM_THRESHOLD_M = 300;

/**
 * How many light units a PAPI has.
 *
 * P4 is the familiar four-box system. P2 is a two-box system fitted to
 * shorter runways serving light aircraft, and it is NOT a cheaper P4 — it
 * carries half the information. A P4 distinguishes "slightly low" from
 * "much too low"; a P2 can only say above, on, or below. Rendering four
 * boxes where two exist invents a precision the pilot will not have.
 */
export const PAPI_TYPE = { P2: 'P2', P4: 'P4' };

/**
 * Edge-light intensity class.
 *
 * Not a brightness slider — a statement about what equipment is installed.
 * LIRL is a fixed low-intensity system with no steps at all; MIRL has three;
 * HIRL has five and is what a runway flown to CAT II/III minima carries.
 *
 * The class limits what pilot-controlled lighting can do: asking a LIRL field
 * for high intensity does nothing, because there is nothing there to turn up.
 */
export const INTENSITY_CLASS = {
  /** Low intensity. One fixed step. */
  LIRL: 'LIRL',
  /** Medium intensity. Three steps — the GA norm. */
  MIRL: 'MIRL',
  /** High intensity. Five steps. */
  HIRL: 'HIRL',
};

/** How many selectable steps each class actually has. */
export const INTENSITY_STEPS = {
  [INTENSITY_CLASS.LIRL]: 1,
  [INTENSITY_CLASS.MIRL]: 3,
  [INTENSITY_CLASS.HIRL]: 5,
};

/**
 * Relative luminance of each step, as a fraction of that system's maximum.
 *
 * Real step ratios are roughly logarithmic rather than linear, because the
 * eye is: stepping 10% -> 30% -> 100% reads as three even increments, where
 * 33% -> 66% -> 100% reads as "dim, bright, barely different".
 */
export const INTENSITY_FRACTION = {
  [INTENSITY_CLASS.LIRL]: [1],
  [INTENSITY_CLASS.MIRL]: [0.1, 0.3, 1],
  [INTENSITY_CLASS.HIRL]: [0.02, 0.06, 0.15, 0.4, 1],
};

/**
 * Pilot-controlled lighting, by what the keying actually selects.
 *
 * ── WHY THIS IS THE PRIMARY LIGHTING INTERFACE AT A GA FIELD ──
 * A non-towered airport has nobody to switch the lights on. So the pilot does
 * it, from the aeroplane, by keying the microphone on the field's published
 * frequency — 7 clicks for high, 5 for medium, 3 for low, all within five
 * seconds. The system runs for fifteen minutes and then switches itself off.
 *
 * This is not a convenience feature. At KHAF at night it is the ONLY way the
 * runway lights exist at all, and a pilot who does not know it arrives at a
 * black field.
 */
export const PCL_TYPE = {
  /** No pilot control — the lights are on a timer or always lit. */
  NONE: 'NONE',
  /** 3/5/7 clicks select low/medium/high. */
  THREE_STEP: 'THREE_STEP',
  /** Any valid keying turns the system on at its single intensity. */
  ONE_STEP: 'ONE_STEP',
};

/** Clicks required, and what each selects. */
export const PCL_CLICKS = { LOW: 3, MEDIUM: 5, HIGH: 7 };

/** All clicks must land inside this window, seconds. */
export const PCL_WINDOW_SEC = 5;

/** How long the system stays lit after the last keying, seconds. */
export const PCL_DURATION_SEC = 15 * 60;


/** Metres per foot, for the published displacement figures. */
const FT_TO_M = 0.3048;

/** Runway end lights sit at the pavement end, red to the runway. */
export const END_LIGHTS_PER_SIDE = 5;

export const LIGHT = {
  WHITE: '#fff4e2',
  AMBER: '#ffb02e',
  GREEN: '#2bff7a',
  RED: '#ff3b30',
  BLUE: '#3aa0ff',
};


/**
 * Where each end's LANDING THRESHOLD actually is, in ENU metres.
 *
 * ── WHY THIS IS NOT THE PAVEMENT END ──
 * A displaced threshold is pavement you may roll on but may not land before.
 * It exists because something off the end — terrain, a road, an obstacle —
 * makes the approach over the first part of the runway unsafe, so the
 * published threshold is moved inward and the approach slope is built to the
 * NEW point.
 *
 * Everything that tells a pilot where to aim is therefore referenced to the
 * displaced threshold, not the concrete: the green threshold bar, the PAPI,
 * the touchdown zone, and the approach lighting that leads to it. Siting
 * those at the pavement end does not merely look wrong — it aims the
 * aeroplane at the obstacle the displacement exists to avoid.
 *
 * Four of this simulator's six airports have one. Dubai's 12R is displaced
 * 2,345 ft, which is 715 m of error in where the glidepath appears to point.
 *
 * Lights that mark the PHYSICAL extent of the pavement — runway end lights,
 * and the edge lights themselves — stay at the pavement ends, because the
 * pavement is still there and is still usable for rollout.
 *
 * @param {object} geometry output of `computeSingleRunwayGeometry`
 * @returns {{le:object, he:object, leDisplacedM:number, heDisplacedM:number}}
 */
export function thresholdPoints(geometry) {
  const { paveLeEnu: le, paveHeEnu: he } = geometry;

  const dx = he.x - le.x;
  const dz = he.z - le.z;
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len;
  const uz = dz / len;

  /*
    Clamped to the runway length. A data error that displaced a threshold past
    the far end would otherwise put the aiming point behind the aeroplane,
    and a PAPI off the end of the pavement is worse than no PAPI at all.
  */
  const read = (end) => {
    const ft = geometry.ends?.[end]?.displacedFt;
    if (!Number.isFinite(ft) || ft <= 0) return 0;
    return Math.min(ft * FT_TO_M, len * 0.9);
  };

  const leDisplacedM = read('le');
  const heDisplacedM = read('he');

  return {
    leDisplacedM,
    heDisplacedM,
    le: { x: le.x + ux * leDisplacedM, y: le.y ?? 0, z: le.z + uz * leDisplacedM },
    he: { x: he.x - ux * heDisplacedM, y: he.y ?? 0, z: he.z - uz * heDisplacedM },
  };
}

/**
 * Lay out every light for one runway.
 *
 * Positions are in the scene's local ENU metres, matching
 * `computeSingleRunwayGeometry`. `y` is height above the runway plane.
 *
 * @param {object} geometry output of `computeSingleRunwayGeometry`
 * @returns {{edges:Array, thresholds:Array, papi:Array}} light fixtures
 */
export function runwayLights(geometry, spec = {}) {
  const {
    paveLeEnu: le, paveHeEnu: he, widthM, lengthM,
  } = geometry;
  const lightingClass = spec.lightingClass ?? LIGHTING_CLASS.BASIC;
  const approachLe = spec.approachLe ?? APPROACH_SYSTEM.NONE;
  const approachHe = spec.approachHe ?? APPROACH_SYSTEM.NONE;

  /*
    The LANDING thresholds, which are not the pavement ends wherever a
    displacement is published. Everything that says "aim here" hangs off
    these; everything that says "the concrete stops here" hangs off `le`/`he`.
  */
  const thr = thresholdPoints(geometry);

  // Unit vector along the runway, and its perpendicular.
  const dx = he.x - le.x;
  const dz = he.z - le.z;
  const len = Math.hypot(dx, dz) || 1;
  const ux = dx / len;
  const uz = dz / len;
  const px = -uz;              // perpendicular, to the left looking le -> he
  const pz = ux;

  const halfWidth = widthM / 2 + EDGE_OFFSET_M;

  /*
    Spacing is derived, not assumed. The standard sets a MAXIMUM of 200 ft and
    requires the lights to be uniformly spaced with a fixture at each end, so
    the real spacing is the runway divided into equal parts no longer than
    that — which is how a 1,200 m runway ends up at 60 m rather than 61.
  */
  const intervals = Math.max(1, Math.ceil(lengthM / EDGE_SPACING_M));
  const spacingM = lengthM / intervals;

  /*
    The caution zone is 2,000 ft OR HALF THE RUNWAY, WHICHEVER IS LESS. The
    second clause matters here: at a 1,000 m field, 610 m of amber would be
    most of the runway, and a pilot would see caution lighting from the moment
    of touchdown.
  */
  const cautionM = Math.min(CAUTION_ZONE_M, lengthM / 2);

  const edges = [];
  for (let i = 0; i <= intervals; i++) {
    const d = i * spacingM;                     // distance from the `le` end
    const cx = le.x + ux * d;
    const cz = le.z + uz * d;

    /*
      A fixture is amber only for the pilot it is cautioning. An edge light in
      the last 2,000 ft of the 12 direction is in the FIRST 2,000 ft of the 30
      direction, where it must be white. One fixture cannot be both, so each
      one records the colour it shows to each approach and the renderer picks
      per the runway in use.
    */
    const cautionFromLe = d > lengthM - cautionM;
    const cautionFromHe = d < cautionM;

    /*
      Pavement BEFORE a displaced threshold is not landing surface, and its
      edge lights say so by showing RED to the arriving pilot while still
      showing white to anyone rolling out or departing over them. A pilot who
      sees red edge lights beneath them on short final is below and short of
      the threshold.

      This takes precedence over the amber caution colour: "you may not land
      here" outranks "you are near the end".
    */
    const preThrFromLe = d < thr.leDisplacedM;
    const preThrFromHe = d > lengthM - thr.heDisplacedM;

    for (const side of [1, -1]) {
      edges.push({
        x: cx + px * halfWidth * side,
        y: 0,
        z: cz + pz * halfWidth * side,
        colourFromLe: preThrFromLe
          ? LIGHT.RED : (cautionFromLe ? LIGHT.AMBER : LIGHT.WHITE),
        colourFromHe: preThrFromHe
          ? LIGHT.RED : (cautionFromHe ? LIGHT.AMBER : LIGHT.WHITE),
        preThresholdFromLe: preThrFromLe,
        preThresholdFromHe: preThrFromHe,
        kind: 'edge',
      });
    }
  }

  /*
    Threshold bars. Each is GREEN to the approaching pilot and RED to the
    pilot on the runway looking at it — the same split-lens fixture, which is
    why one bar carries two colours rather than there being two bars.
  */
  const thresholds = [];
  for (const [end, name, displacedM] of [
    [thr.le, 'le', thr.leDisplacedM],
    [thr.he, 'he', thr.heDisplacedM],
  ]) {
    for (let i = 0; i < THRESHOLD_LIGHTS_PER_SIDE; i++) {
      const frac = (i + 0.5) / THRESHOLD_LIGHTS_PER_SIDE;
      for (const side of [1, -1]) {
        const off = halfWidth * frac * side;
        thresholds.push({
          x: end.x + px * off,
          y: 0,
          z: end.z + pz * off,
          /*
            Green to the approach always. The red half of the split lens only
            exists where the bar sits AT the pavement end — once the threshold
            is displaced, the runway end lights below take that job, and a red
            face here would put a stop signal in the middle of usable
            pavement.
          */
          colourApproach: LIGHT.GREEN,
          colourFromRunway: displacedM > 0 ? null : LIGHT.RED,
          displaced: displacedM > 0,
          displacedM,
          end: name,
          kind: 'threshold',
        });
      }
    }
  }

  /*
    Runway end lights — red, at the physical end of the pavement, facing back
    down the runway. Where the threshold is co-located these are the red half
    of the threshold fixture and are not duplicated here.
  */
  const ends = [];
  for (const [end, name, displacedM] of [
    [le, 'le', thr.leDisplacedM],
    [he, 'he', thr.heDisplacedM],
  ]) {
    if (displacedM <= 0) continue;
    for (let i = 0; i < END_LIGHTS_PER_SIDE; i++) {
      const frac = (i + 0.5) / END_LIGHTS_PER_SIDE;
      for (const side of [1, -1]) {
        ends.push({
          x: end.x + px * halfWidth * frac * side,
          y: 0,
          z: end.z + pz * halfWidth * frac * side,
          colour: LIGHT.RED,
          end: name,
          kind: 'runwayEnd',
        });
      }
    }
  }

  /*
    From here on, only what this runway ACTUALLY HAS.

    A 5,000 ft GA strip stops at edge lights, a threshold bar and a PAPI,
    because that is all it has. Everything below is the equipment that makes
    a precision runway look like one — and rendering it at a field that lacks
    it would teach a sight picture the pilot will not find there.
  */
  const precision = lightingClass === LIGHTING_CLASS.PRECISION;
  const withApproach = precision || lightingClass === LIGHTING_CLASS.APPROACH;

  /*
    All of these are referenced to the LANDING threshold, not the pavement.
    The touchdown zone is measured from where you are permitted to touch
    down, and the approach lighting is the lead-in to that same point.
  */
  const landingLengthM = Math.max(
    1, lengthM - thr.leDisplacedM - thr.heDisplacedM,
  );

  const centreline = precision
    ? centrelineLights(thr.le, thr.he, ux, uz, landingLengthM)
    : [];

  const tdz = precision
    ? [
      ...touchdownZoneLights(thr.le, ux, uz, px, pz, landingLengthM),
      ...touchdownZoneLights(thr.he, -ux, -uz, -px, -pz, landingLengthM),
    ]
    : [];

  const approach = withApproach
    ? [
      ...approachLights(thr.le, ux, uz, px, pz, approachLe).map((l) => ({ ...l, end: 'le' })),
      ...approachLights(thr.he, -ux, -uz, -px, -pz, approachHe).map((l) => ({ ...l, end: 'he' })),
    ]
    : [];

  /*
    REIL is fitted where there is NO full approach system — it exists to make
    a threshold findable without one. A runway with ALSF-2 does not need
    strobes to be found; it has sixty of them.
  */
  /*
    REIL is CONFIGURED, not inferred.

    The old rule — "fitted wherever there is no approach system" — produced
    strobes at every unlit-approach end in the simulator, including ends that
    have none in the real world. Absence of an ALS makes REIL *plausible*, not
    present. Where the config does not say, fall back to the old inference and
    record that it was a guess.
  */
  const reilAt = (end, configured) => {
    if (configured === true || configured === false) return configured;
    const approach = end === 'le' ? approachLe : approachHe;
    return approach === APPROACH_SYSTEM.NONE && lightingClass !== LIGHTING_CLASS.NONE;
  };

  const reil = [
    ...(reilAt('le', spec.reilLe)
      ? reilLights(thr.le, px, pz, halfWidth).map((l) => ({ ...l, end: 'le' })) : []),
    ...(reilAt('he', spec.reilHe)
      ? reilLights(thr.he, -px, -pz, halfWidth).map((l) => ({ ...l, end: 'he' })) : []),
  ];

  return {
    edges,
    thresholds,
    centreline,
    tdz,
    approach,
    reil,
    ends,
    papi: [
      /*
        An explicit `null` means "this end has no PAPI", which `??` would have
        swallowed as "unspecified" and quietly installed four boxes. The
        distinction between absent config and a configured absence is the
        whole point of recording it.
      */
      papiUnits(thr.le, ux, uz, px, pz, halfWidth, 'le',
        'papiLe' in spec ? spec.papiLe : (spec.papi ?? PAPI_TYPE.P4)),
      papiUnits(thr.he, -ux, -uz, -px, -pz, halfWidth, 'he',
        'papiHe' in spec ? spec.papiHe : (spec.papi ?? PAPI_TYPE.P4)),
    ].flat(),
    spacingM,
    cautionM,
    landingLengthM,
    landingThresholds: thr,
    lightingClass,
  };
}

/**
 * RUNWAY ENTRANCE LIGHTS — a row of red lights across a taxiway at the
 * holding position, facing the aeroplane about to enter.
 *
 * ── WHAT THEY MEAN, EXACTLY ──
 * "The runway is unsafe to enter right now." Nothing more. They are driven
 * by surveillance, not by a controller, and they NEVER say the runway is
 * safe — a dark REL means only that the system sees no conflict.
 *
 * That is precisely why REL can exist in this simulator while stop bars
 * cannot. A stop bar is switched by a controller and means "wait for me";
 * this is switched by the traffic itself and means "something is there".
 *
 * @param {object} holdPoint  `{x, z}` on the taxiway centreline at the hold line
 * @param {number} facingRad  taxiway heading, so the row lies ACROSS it
 * @param {number} widthM     taxiway width
 */
export function relLights(holdPoint, facingRad, widthM = 18) {
  const lights = [];
  const px = Math.cos(facingRad);
  const pz = -Math.sin(facingRad);

  /*
    Spaced across the full taxiway width. A real REL array spans the holding
    position so it cannot be straddled or driven around, which is the whole
    reason it is a row rather than a pair.
  */
  const count = Math.max(3, Math.round(widthM / 3));
  for (let i = 0; i < count; i++) {
    const f = (i / (count - 1) - 0.5) * widthM;
    lights.push({
      x: holdPoint.x + px * f,
      y: 0.05,
      z: holdPoint.z + pz * f,
      colour: LIGHT.RED,
      kind: 'rel',
    });
  }
  return lights;
}

/**
 * STOP BARS — a row of steady red lights across a taxiway at the holding
 * position, switched by a CONTROLLER.
 *
 * ── HOW THIS DIFFERS FROM REL, WHICH LOOKS IDENTICAL ──
 * Both are red rows at the same holding position. The difference is who
 * operates them and therefore what they mean:
 *
 *   REL is automatic, driven by surveillance, and says "something is on the
 *   runway". It never grants permission, and it goes dark on its own.
 *
 *   A STOP BAR is switched by Ground or Tower and says "wait for me". It is
 *   lit by DEFAULT and is extinguished only when a controller clears you
 *   across — and the rule it carries is absolute: a lit stop bar may never
 *   be crossed, whatever anybody said on the radio.
 *
 * That is why stop bars could not exist here until there was a controller.
 * A stop bar with nobody to switch it off is a red bar you wait at forever.
 *
 * @param {object} holdPoint  `{x, z}` on the taxiway centreline
 * @param {number} facingRad  taxiway heading, so the bar lies ACROSS it
 * @param {number} widthM     taxiway width
 */
export function stopBarLights(holdPoint, facingRad, widthM = 18) {
  const lights = [];
  const px = Math.cos(facingRad);
  const pz = -Math.sin(facingRad);

  /*
    Closer spacing than REL — a stop bar is a continuous-looking line of
    light, which is what makes it read as a barrier rather than as a row of
    lamps you might drive between.
  */
  const count = Math.max(5, Math.round(widthM / 1.8));
  for (let i = 0; i < count; i++) {
    const f = (i / (count - 1) - 0.5) * widthM;
    lights.push({
      x: holdPoint.x + px * f,
      y: 0.05,
      z: holdPoint.z + pz * f,
      colour: LIGHT.RED,
      kind: 'stopbar',
    });
  }
  return lights;
}

/** Takeoff hold lights run this far down the runway, metres (~1,500 ft). */
export const THL_LENGTH_M = 460;

/** THL rows sit this far either side of the centreline, metres. */
export const THL_OFFSET_M = 1.8;

/**
 * TAKEOFF HOLD LIGHTS — two rows of red lights flanking the runway
 * centreline at the departure position, facing the aeroplane lined up.
 *
 * ── A DIFFERENT QUESTION FROM REL ──
 * REL asks "may I enter?". THL asks "may I GO?" — and it is asked by an
 * aeroplane already lined up on the runway, which is why the system must
 * ignore that aeroplane's own presence. A THL lit by the aircraft sitting on
 * it would be permanently red, and a permanently red light is one nobody
 * looks at any more.
 *
 * @param {object} threshold  departure end, ENU
 * @param {number} ux,uz      unit vector down the runway
 * @param {number} px,pz      perpendicular unit vector
 */
export function thlLights(threshold, ux, uz, px, pz) {
  const lights = [];
  const SPACING_M = 30;
  const count = Math.max(2, Math.round(THL_LENGTH_M / SPACING_M));

  for (let i = 0; i < count; i++) {
    const d = i * SPACING_M;
    const cx = threshold.x + ux * d;
    const cz = threshold.z + uz * d;
    for (const side of [1, -1]) {
      lights.push({
        x: cx + px * THL_OFFSET_M * side,
        y: 0.05,
        z: cz + pz * THL_OFFSET_M * side,
        colour: LIGHT.RED,
        kind: 'thl',
      });
    }
  }
  return lights;
}

/**
 * Taxiway lighting.
 *
 * BLUE edges and GREEN centreline — the two colours that mean "you are not on
 * a runway". That contrast is the point: at night the colour tells a pilot
 * which surface they are on before any sign is readable, and a taxiway lit
 * white would be a runway incursion waiting to happen.
 *
 * @param {Array<{x:number,z:number}>} path  taxiway centreline points, ENU
 * @param {number} widthM
 */
export function taxiwayLights(path, widthM = 18) {
  const edges = [];
  const centre = [];
  if (!path || path.length < 2) return { edges, centre };

  const SPACING_M = 30;          // edge lights
  const CENTRE_SPACING_M = 15;

  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1];
    const b = path[i];
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const segLen = Math.hypot(dx, dz);
    if (segLen < 1e-6) continue;
    const ux = dx / segLen;
    const uz = dz / segLen;
    const px = -uz;
    const pz = ux;

    for (let d = 0; d < segLen; d += SPACING_M) {
      for (const side of [1, -1]) {
        edges.push({
          x: a.x + ux * d + px * (widthM / 2 + 2) * side,
          y: 0,
          z: a.z + uz * d + pz * (widthM / 2 + 2) * side,
          colour: LIGHT.BLUE,
          kind: 'taxi-edge',
        });
      }
    }
    for (let d = 0; d < segLen; d += CENTRE_SPACING_M) {
      centre.push({
        x: a.x + ux * d,
        y: 0,
        z: a.z + uz * d,
        colour: LIGHT.GREEN,
        kind: 'taxi-centre',
      });
    }
  }
  return { edges, centre };
}

/**
 * Runway CENTRELINE lights.
 *
 * White down the length, then the coded ending that tells a pilot in poor
 * visibility how much runway is left without reading anything:
 *
 *   3,000 ft to go   alternating RED and WHITE
 *   1,000 ft to go   all RED
 *
 * The code is directional — the last 3,000 ft of 12 is the first 3,000 ft of
 * 30 — so each fixture records what it shows to each approach, exactly as the
 * amber edge caution does.
 */
export function centrelineLights(le, he, ux, uz, lengthM) {
  const out = [];
  const intervals = Math.max(1, Math.round(lengthM / CENTRELINE_SPACING_M));
  const spacing = lengthM / intervals;
  const ALT_ZONE_M = 914;      // 3,000 ft
  const RED_ZONE_M = 305;      // 1,000 ft

  for (let i = 0; i <= intervals; i++) {
    const d = i * spacing;
    const remainingFromLe = lengthM - d;
    const remainingFromHe = d;

    const code = (remaining, index) => {
      if (remaining <= RED_ZONE_M) return LIGHT.RED;
      if (remaining <= ALT_ZONE_M) return index % 2 === 0 ? LIGHT.RED : LIGHT.WHITE;
      return LIGHT.WHITE;
    };

    out.push({
      x: le.x + ux * d,
      y: 0,
      z: le.z + uz * d,
      colourFromLe: code(remainingFromLe, i),
      colourFromHe: code(remainingFromHe, i),
      kind: 'centreline',
    });
  }
  return out;
}

/**
 * TOUCHDOWN ZONE lights.
 *
 * Pairs of short white bars either side of the centreline, 30 m apart, for
 * the first 900 m. They are what gives a precision runway its "ladder" look
 * on short final, and they exist to show the pilot the touchdown area itself
 * rather than merely the edges of the pavement.
 */
export function touchdownZoneLights(threshold, ux, uz, px, pz, lengthM) {
  const out = [];
  const span = Math.min(TDZ_LENGTH_M, lengthM / 2);
  for (let d = TDZ_SPACING_M; d <= span; d += TDZ_SPACING_M) {
    for (const side of [1, -1]) {
      // Three lamps per bar, starting ~18 m from the centreline.
      for (let j = 0; j < 3; j++) {
        const off = (18 + j * 1.8) * side;
        out.push({
          x: threshold.x + ux * d + px * off,
          y: 0,
          z: threshold.z + uz * d + pz * off,
          colour: LIGHT.WHITE,
          kind: 'tdz',
        });
      }
    }
  }
  return out;
}

/**
 * The APPROACH lighting system, out in front of the threshold.
 *
 * The most visually dominant part of a night airport and the part a pilot
 * actually flies to in low visibility: it is what turns "I can see some
 * lights" into "I am aligned with that runway".
 *
 * Modelled as centreline bars every 200 ft, a crossbar at 1,000 ft, and — for
 * ALSF-2 — red side-row barrettes near the threshold and a sequenced flasher
 * on each bar. The flashers are the strobes that appear to run towards the
 * runway twice a second; pilots call it the rabbit, and it is the single most
 * recognisable thing about an instrument approach at night.
 */
export function approachLights(threshold, ux, uz, px, pz, system) {
  if (system === APPROACH_SYSTEM.NONE) return [];
  const lengthM = APPROACH_LENGTH_M[system] ?? 0;
  const out = [];
  // Out from the threshold, away from the runway.
  const ax = -ux;
  const az = -uz;

  const bars = Math.floor(lengthM / APPROACH_SPACING_M);
  for (let i = 1; i <= bars; i++) {
    const d = i * APPROACH_SPACING_M;
    const bx = threshold.x + ax * d;
    const bz = threshold.z + az * d;

    // Centreline barrette: five lamps across.
    for (let j = -2; j <= 2; j++) {
      out.push({
        x: bx + px * j * 1.4,
        y: 0,
        z: bz + pz * j * 1.4,
        colour: LIGHT.WHITE,
        kind: 'approach',
        /*
          The sequence index drives the rabbit. Numbering from the FAR end
          inward is what makes the flash appear to run towards the runway —
          reversed, it runs away, which is disorienting rather than guiding.
        */
        flashSeq: bars - i,
      });
    }

    // The 1,000 ft crossbar, on every system.
    if (Math.abs(d - 305) < APPROACH_SPACING_M / 2) {
      for (let j = -8; j <= 8; j++) {
        if (Math.abs(j) <= 2) continue;
        out.push({
          x: bx + px * j * 1.4,
          y: 0,
          z: bz + pz * j * 1.4,
          colour: LIGHT.WHITE,
          kind: 'approach',
        });
      }
    }
  }

  /*
    ALSF-2 red side rows: two barrettes either side of the centreline over the
    last 1,000 ft. They are the visual cue that this is a CAT II/III runway
    rather than a lesser system.
  */
  if (system === APPROACH_SYSTEM.ALSF2) {
    for (let d = APPROACH_SPACING_M; d <= 305; d += APPROACH_SPACING_M) {
      for (const side of [1, -1]) {
        for (let j = 0; j < 3; j++) {
          const off = (6.5 + j * 1.4) * side;
          out.push({
            x: threshold.x + ax * d + px * off,
            y: 0,
            z: threshold.z + az * d + pz * off,
            colour: LIGHT.RED,
            kind: 'approach',
          });
        }
      }
    }
  }

  return out;
}

/**
 * REIL — runway end identifier lights.
 *
 * A pair of synchronised white strobes either side of the threshold, flashing
 * about twice a second. Fitted where there is no full approach system, for
 * exactly the reason the name says: to make the threshold findable among
 * street lights and car parks.
 */
export function reilLights(threshold, px, pz, halfWidth) {
  return [1, -1].map((side) => ({
    x: threshold.x + px * (halfWidth + 12) * side,
    y: 1.0,
    z: threshold.z + pz * (halfWidth + 12) * side,
    colour: LIGHT.WHITE,
    kind: 'reil',
  }));
}

/**
 * The four PAPI units for one approach direction.
 *
 * Left of the runway as seen by the landing pilot, which is why the
 * perpendicular is handed in already signed for that direction.
 */
function papiUnits(threshold, ux, uz, px, pz, halfWidth, end, type = PAPI_TYPE.P4) {
  if (type === null) return [];
  const baseX = threshold.x + ux * PAPI_FROM_THRESHOLD_M;
  const baseZ = threshold.z + uz * PAPI_FROM_THRESHOLD_M;

  /*
    A P2 is two boxes, not four. It is fitted to shorter runways serving
    light aircraft and it carries strictly less information: above, on, or
    below slope, with no "slightly" in between. Drawing four boxes where two
    are installed shows the pilot a resolution the real field does not have.
  */
  const count = type === PAPI_TYPE.P2 ? 2 : 4;
  const units = [];
  for (let i = 0; i < count; i++) {
    /*
      Unit 1 is nearest the runway and has the HIGHEST angle, so it is the
      first to turn red as the aeroplane sinks below slope. Getting this order
      backwards reverses the whole indication — red over white would mean high
      instead of low, and the pilot would fly the wrong correction.

      The angles straddle the nominal glidepath, so the offset is measured
      from the middle of however many units there are.
    */
    const angleDeg = PAPI_GLIDEPATH_DEG
      + ((count - 1) / 2 - i) * PAPI_UNIT_SPACING_DEG;
    units.push({
      x: baseX + px * (halfWidth + PAPI_OFFSET_M + i * 2.5),
      y: 0.6,
      z: baseZ + pz * (halfWidth + PAPI_OFFSET_M + i * 2.5),
      angleDeg,
      end,
      type,
      unit: i + 1,
      kind: 'papi',
    });
  }
  return units;
}

/**
 * What a PAPI unit is showing, from a given position.
 *
 * White above its angle, red below. The transition is a few arc-minutes wide
 * in reality; modelled as a hard edge here because the pink band is not
 * something a pilot is taught to fly.
 *
 * @param {object} unit a fixture from `runwayLights().papi`
 * @param {{x:number,y:number,z:number}} eye aircraft position, ENU metres
 */
export function papiColour(unit, eye) {
  const dx = eye.x - unit.x;
  const dz = eye.z - unit.z;
  const groundM = Math.hypot(dx, dz);
  if (groundM < 1) return LIGHT.RED;
  const angleDeg = Math.atan2(eye.y - unit.y, groundM) * (180 / Math.PI);
  return angleDeg >= unit.angleDeg ? LIGHT.WHITE : LIGHT.RED;
}

/**
 * The PAPI indication as a pilot would describe it.
 *
 * Used for verification and for the instructor, not for rendering — the
 * renderer colours each unit independently.
 */
export function papiIndication(units, eye) {
  const total = units.length;
  if (!total) return { whites: 0, reds: 0, verdict: 'NONE' };

  const whites = units.filter((u) => papiColour(u, eye) === LIGHT.WHITE).length;
  const reds = total - whites;

  /*
    ON SLOPE is an EQUAL SPLIT, which is two-and-two on a P4 and one-and-one
    on a P2 — not "two white" in both cases.

    An earlier version tested `whites === 2` outright. On a four-box system
    that is correct; on a two-box system two whites is every unit lit, which
    means HIGH, and one-and-one — the on-slope indication — fell through to
    "SLIGHTLY LOW". The pilot would have been told to climb while sitting
    exactly on the glidepath.

    A P2 has no "slightly" at all: with two units the only readings are all
    white, all red, or the split.
  */
  const half = total / 2;
  const verdict = whites === total ? 'HIGH'
    : whites === 0 ? 'LOW'
      : whites === half ? 'ON SLOPE'
        : whites > half ? 'SLIGHTLY HIGH' : 'SLIGHTLY LOW';

  return { whites, reds, verdict };
}
