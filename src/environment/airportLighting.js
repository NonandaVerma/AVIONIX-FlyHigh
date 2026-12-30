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
import { LIGHTING_CLASS, APPROACH_SYSTEM } from './runwayLighting.js';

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
    approachLe: APPROACH_SYSTEM.NONE,
    approachHe: APPROACH_SYSTEM.NONE,
    note: 'MIRL + PAPI, pilot-controlled. No approach lighting.',
  },

  /* San Carlos. Similar GA field, MIRL and PAPI. */
  'KSQL/12/30': {
    lightingClass: LIGHTING_CLASS.BASIC,
    approachLe: APPROACH_SYSTEM.NONE,
    approachHe: APPROACH_SYSTEM.NONE,
    note: 'MIRL + PAPI.',
  },

  /* Palo Alto. MIRL and PAPI; no approach lighting. */
  'KPAO/13/31': {
    lightingClass: LIGHTING_CLASS.BASIC,
    approachLe: APPROACH_SYSTEM.NONE,
    approachHe: APPROACH_SYSTEM.NONE,
    note: 'MIRL + PAPI.',
  },

  /*
    Southampton. A regional airport with an instrument approach to 20 and
    high-intensity edge lighting. Modelled with a MALSR-class approach system
    on the instrument end only — the UK equivalent differs in detail, and
    that difference is recorded rather than papered over.
  */
  'EGHI/02/20': {
    lightingClass: LIGHTING_CLASS.APPROACH,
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
    approachLe: APPROACH_SYSTEM.MALSR,
    approachHe: APPROACH_SYSTEM.NONE,
    note: 'HIRL + PAPI; approach lighting to 08. Terrain precludes CAT II/III.',
  },

  /* The grass strip is unlit, and says so. */
  'LOWI/08G/26G': {
    lightingClass: LIGHTING_CLASS.NONE,
    approachLe: APPROACH_SYSTEM.NONE,
    approachHe: APPROACH_SYSTEM.NONE,
    note: 'Unlit grass strip — no lighting of any kind.',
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
    approachLe: APPROACH_SYSTEM.ALSF2,
    approachHe: APPROACH_SYSTEM.ALSF2,
    note: 'CAT IIIB both ends: HIRL, centreline, TDZ, ALSF-2.',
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
    approachLe: APPROACH_SYSTEM.NONE,
    approachHe: APPROACH_SYSTEM.NONE,
    note: 'Not researched; assumed basic edge lighting.',
  };
}
