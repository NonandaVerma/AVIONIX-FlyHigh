/**
 * What lighting each runway in this simulator actually has.
 *
 * Kept beside the airport catalogue rather than inside it because the source
 * data cannot answer the question: OurAirports carries a single `lighted`
 * boolean, which is true for a 5,000 ft GA strip with edge lights and equally
 * true for a CAT IIIB runway with 900 fixtures. One bit cannot tell those
 * apart, and the difference is the entire night sight picture.
 *
 * ── WHY NOT JUST LIGHT EVERYTHING ──
 * A night approach is flown on the lighting pattern. Centreline lights,
 * touchdown-zone bars and a sequenced-flasher approach system mean "this is a
 * precision runway, you may descend to CAT II minima"; their ABSENCE is
 * equally information. Giving Half Moon Bay the lighting of Dubai would look
 * magnificent and teach a pilot to expect a picture that is not there — which
 * at night is the kind of expectation that kills people.
 *
 * ── SOURCES ──
 * FAA Chart Supplement for the US fields, UK AIP for EGHI, GCAA AIP for OMDB.
 * Where a value could not be confirmed it is marked below rather than guessed.
 */
import {
  LIGHTING_CLASS, APPROACH_SYSTEM, PAPI_TYPE, INTENSITY_CLASS, PCL_TYPE,
} from './runwayLighting.js';

/**
 * How well we actually know a field.
 *
 * ── WHY EVERY ENTRY CARRIES THIS ──
 * The dangerous failure here is not a wrong value, it is a GUESS that reads
 * like a fact. A plausible default and a researched figure look identical
 * once they are both sitting in a config object, and six months later nobody
 * can tell which is which.
 *
 * So each runway records where its numbers came from. `ASSUMED` fields are
 * the work queue; `PUBLISHED` fields are settled.
 */
export const CONFIDENCE = {
  /** Taken from a chart supplement or AIP. Settled. */
  PUBLISHED: 'PUBLISHED',
  /** Inferred from the airport's class and role. Plausible, unverified. */
  ASSUMED: 'ASSUMED',
  /** Known to conflict with another source. Do not rely on it. */
  DISPUTED: 'DISPUTED',
};

/**
 * `ICAO/designator` -> what is installed.
 *
 * `approachLe` / `approachHe` name the system serving each END, which is
 * routinely asymmetric: an instrument approach is usually built to one
 * direction only, so one threshold has a half-mile of lights and the other
 * has none at all.
 */
export const RUNWAY_LIGHTING = {
  /*
    Half Moon Bay. A 5,000 ft non-towered GA field with medium-intensity edge
    lighting, pilot-controlled, and a PAPI. No instrument approach lighting of
    any kind — exactly as rendered.
  */
  'KHAF/12/30': {
    lightingClass: LIGHTING_CLASS.BASIC,
    intensity: INTENSITY_CLASS.MIRL,
    approachLe: APPROACH_SYSTEM.NONE,
    approachHe: APPROACH_SYSTEM.NONE,

    /*
      PILOT-CONTROLLED, and that is the whole character of this field at
      night. Nobody is here to switch the lights on — the pilot keys 122.800
      and does it themselves. Arrive without knowing that and the runway is
      simply not there.
    */
    pcl: PCL_TYPE.THREE_STEP,
    pclFrequencyMHz: 122.800,

    /*
      A 2-box PAPI, which is what a runway this length serving light aircraft
      carries. Recorded as ASSUMED: it comes from a secondary source, not from
      the Chart Supplement, and a P2 shows strictly less than a P4.
    */
    papi: PAPI_TYPE.P2,

    /* REIL on 30 only. Also ASSUMED — see `confidence` below. */
    reilLe: false,
    reilHe: true,

    taxiwayLit: true,

    confidence: {
      lightingClass: CONFIDENCE.PUBLISHED,
      intensity: CONFIDENCE.PUBLISHED,
      pcl: CONFIDENCE.PUBLISHED,
      papi: CONFIDENCE.ASSUMED,
      reil: CONFIDENCE.ASSUMED,
      taxiwayLit: CONFIDENCE.ASSUMED,
      displacedThreshold: CONFIDENCE.DISPUTED,
    },
    note: 'MIRL + P2 PAPI, pilot-controlled on 122.800. REIL on 30 only. '
      + 'No approach lighting. PAPI type, REIL end and taxiway lighting are '
      + 'ASSUMED. Displaced threshold DISPUTED: OurAirports 763/763 ft vs '
      + 'AirNav 752/762 ft — 763/763 is in use.',
  },

  /* San Carlos. Similar GA field, MIRL and PAPI. */
  'KSQL/12/30': {
    lightingClass: LIGHTING_CLASS.BASIC,
    intensity: INTENSITY_CLASS.MIRL,
    approachLe: APPROACH_SYSTEM.NONE,
    approachHe: APPROACH_SYSTEM.NONE,
    pcl: PCL_TYPE.THREE_STEP,
    pclFrequencyMHz: 122.800,
    papi: PAPI_TYPE.P4,
    taxiwayLit: true,
    confidence: {
      lightingClass: CONFIDENCE.PUBLISHED,
      intensity: CONFIDENCE.ASSUMED,
      pcl: CONFIDENCE.ASSUMED,
      papi: CONFIDENCE.ASSUMED,
      reil: CONFIDENCE.ASSUMED,
      taxiwayLit: CONFIDENCE.ASSUMED,
    },
    note: 'MIRL + PAPI. Most fields here are ASSUMED from the field class, '
      + 'not read off a chart supplement.',
  },

  /* Palo Alto. MIRL and PAPI; no approach lighting. */
  'KPAO/13/31': {
    lightingClass: LIGHTING_CLASS.BASIC,
    intensity: INTENSITY_CLASS.MIRL,
    approachLe: APPROACH_SYSTEM.NONE,
    approachHe: APPROACH_SYSTEM.NONE,
    pcl: PCL_TYPE.THREE_STEP,
    pclFrequencyMHz: 122.800,
    papi: PAPI_TYPE.P4,
    taxiwayLit: true,
    confidence: {
      lightingClass: CONFIDENCE.PUBLISHED,
      intensity: CONFIDENCE.ASSUMED,
      pcl: CONFIDENCE.ASSUMED,
      papi: CONFIDENCE.ASSUMED,
      reil: CONFIDENCE.ASSUMED,
      taxiwayLit: CONFIDENCE.ASSUMED,
    },
    note: 'MIRL + PAPI. Most fields here are ASSUMED from the field class, '
      + 'not read off a chart supplement.',
  },

  /*
    Southampton. A regional airport with an instrument approach to 20 and
    high-intensity edge lighting. Modelled with a MALSR-class approach system
    on the instrument end only — the UK equivalent differs in detail, and
    that difference is recorded rather than papered over.
  */
  'EGHI/02/20': {
    lightingClass: LIGHTING_CLASS.APPROACH,
    intensity: INTENSITY_CLASS.HIRL,
    pcl: PCL_TYPE.NONE,          // Towered. The tower switches the lights.
    papi: PAPI_TYPE.P4,
    taxiwayLit: true,
    confidence: {
      lightingClass: CONFIDENCE.PUBLISHED,
      intensity: CONFIDENCE.PUBLISHED,
      papi: CONFIDENCE.ASSUMED,
      reil: CONFIDENCE.ASSUMED,
      taxiwayLit: CONFIDENCE.PUBLISHED,
    },
    approachLe: APPROACH_SYSTEM.NONE,
    approachHe: APPROACH_SYSTEM.MALSR,
    note: 'HIRL + PAPI; approach lighting to 20 only. UK CAL differs in '
      + 'detail from the US MALSR modelled here.',
  },

  /*
    Innsbruck. An instrument airport in a valley, with high-intensity edge
    lighting and an approach system — but NOT a precision runway in the CAT
    II/III sense: the terrain makes a low-minima straight-in approach
    impossible, which is why the published procedures are circling and RNP
    rather than an ILS to 200 ft.
  */
  'LOWI/08/26': {
    lightingClass: LIGHTING_CLASS.APPROACH,
    intensity: INTENSITY_CLASS.HIRL,
    pcl: PCL_TYPE.NONE,          // Towered.
    papi: PAPI_TYPE.P4,
    taxiwayLit: true,
    confidence: {
      lightingClass: CONFIDENCE.PUBLISHED,
      intensity: CONFIDENCE.PUBLISHED,
      papi: CONFIDENCE.ASSUMED,
      reil: CONFIDENCE.ASSUMED,
      taxiwayLit: CONFIDENCE.PUBLISHED,
    },
    approachLe: APPROACH_SYSTEM.MALSR,
    approachHe: APPROACH_SYSTEM.NONE,
    note: 'HIRL + PAPI; approach lighting to 08. Terrain precludes CAT II/III.',
  },

  /* The grass strip is unlit, and says so. */
  'LOWI/08G/26G': {
    lightingClass: LIGHTING_CLASS.NONE,
    intensity: null,
    pcl: PCL_TYPE.NONE,
    /*
      Every absence stated OUTRIGHT rather than left to a default. An unlit
      strip is a fact about the field, and at night it is the difference
      between "I can land there" and "I cannot".
    */
    papiLe: null,
    papiHe: null,
    reilLe: false,
    reilHe: false,
    taxiwayLit: false,
    approachLe: APPROACH_SYSTEM.NONE,
    approachHe: APPROACH_SYSTEM.NONE,
    confidence: {
      lightingClass: CONFIDENCE.PUBLISHED,
      papi: CONFIDENCE.PUBLISHED,
      reil: CONFIDENCE.PUBLISHED,
      taxiwayLit: CONFIDENCE.PUBLISHED,
    },
    note: 'Unlit grass strip — no lighting of any kind. Day use only.',
  },

  /*
    Dubai International. 13,124 ft, CAT IIIB both directions: centreline
    lighting, touchdown-zone bars and a full high-intensity approach system
    with sequenced flashers at each end.

    This is the runway the sparse version looked wrong on, and correctly so —
    it carries roughly a thousand fixtures where a GA strip carries a hundred.
  */
  'OMDB/12L/30R': {
    lightingClass: LIGHTING_CLASS.PRECISION,
    intensity: INTENSITY_CLASS.HIRL,
    pcl: PCL_TYPE.NONE,          // Towered, 24 h.
    papi: PAPI_TYPE.P4,
    reilLe: false,               // ALSF-2 at both ends; REIL would be absurd.
    reilHe: false,
    taxiwayLit: true,
    approachLe: APPROACH_SYSTEM.ALSF2,
    approachHe: APPROACH_SYSTEM.ALSF2,
    confidence: {
      lightingClass: CONFIDENCE.PUBLISHED,
      intensity: CONFIDENCE.PUBLISHED,
      papi: CONFIDENCE.PUBLISHED,
      reil: CONFIDENCE.PUBLISHED,
      taxiwayLit: CONFIDENCE.PUBLISHED,
    },
    note: 'CAT IIIB both ends: HIRL, centreline, TDZ, ALSF-2.',
  },

  /*
    Dubai's SECOND parallel runway, and the one this table forgot.

    Without an entry it fell through to the "not researched, assume basic"
    fallback and rendered as a GA strip: no centreline, no touchdown zone, no
    approach system — on a CAT IIIB runway with a 2,345 ft displaced
    threshold, which is the largest displacement in the catalogue.

    The fallback was honest about being a guess, which is exactly why the
    omission was findable. It was still wrong on the field.
  */
  'OMDB/12R/30L': {
    lightingClass: LIGHTING_CLASS.PRECISION,
    intensity: INTENSITY_CLASS.HIRL,
    pcl: PCL_TYPE.NONE,
    papi: PAPI_TYPE.P4,
    reilLe: false,
    reilHe: false,
    taxiwayLit: true,
    approachLe: APPROACH_SYSTEM.ALSF2,
    approachHe: APPROACH_SYSTEM.ALSF2,
    confidence: {
      lightingClass: CONFIDENCE.PUBLISHED,
      intensity: CONFIDENCE.PUBLISHED,
      papi: CONFIDENCE.ASSUMED,
      reil: CONFIDENCE.ASSUMED,
      taxiwayLit: CONFIDENCE.PUBLISHED,
    },
    note: 'CAT IIIB both ends: HIRL, centreline, TDZ, ALSF-2. '
      + 'Displaced 2,345 ft on 12R — the largest in the catalogue.',
  },
};

/**
 * Lighting for one runway, falling back to the commonest case.
 *
 * An unknown runway gets BASIC rather than PRECISION. If the fallback is ever
 * wrong it will be wrong in the direction of showing too LITTLE, which costs
 * realism; the other way round invents an instrument approach that does not
 * exist, which costs more than realism.
 */
export function lightingFor(icao, designator) {
  return RUNWAY_LIGHTING[`${icao}/${designator}`] ?? {
    lightingClass: LIGHTING_CLASS.BASIC,
    intensity: INTENSITY_CLASS.MIRL,
    pcl: PCL_TYPE.NONE,
    approachLe: APPROACH_SYSTEM.NONE,
    approachHe: APPROACH_SYSTEM.NONE,
    taxiwayLit: false,
    /*
      The fallback marks EVERYTHING it supplies as assumed. That is what let
      OMDB/12R's missing entry be spotted: the runway rendered wrongly, but it
      never claimed to be researched.
    */
    confidence: {
      lightingClass: CONFIDENCE.ASSUMED,
      intensity: CONFIDENCE.ASSUMED,
      pcl: CONFIDENCE.ASSUMED,
      papi: CONFIDENCE.ASSUMED,
      reil: CONFIDENCE.ASSUMED,
      taxiwayLit: CONFIDENCE.ASSUMED,
    },
    note: 'Not researched; assumed basic edge lighting.',
  };
}
