/**
 * Normalised, extensible airport & runway catalogue.
 *
 * Generalises the original single-field `KHAF` schema from `airports.js`
 * across multiple airports without changing runtime boot behaviour.
 *
 * ── Source & Licensing ──
 * All coordinates, elevations, dimensions, surfaces, lighting flags and
 * headings originate from OurAirports (`airports.csv` and `runways.csv`,
 * Public Domain / CC0: https://davidmegginson.github.io/ourairports-data/).
 * Local snapshot location on disk: `data/ourairports/`.
 *
 * ── Vertical Datum ──
 * OurAirports `elevation_ft` and runway end elevations (`le_elevation_ft` /
 * `he_elevation_ft`) are ORTHOMETRIC heights above Mean Sea Level (MSL), in
 * international feet (`1 ft = 0.3048 m`). Keeping `RealTerrain.jsx`, JSBSim
 * `ic/terrain-elevation-ft` and this catalogue in orthometric/MSL avoids the
 * 32.6 m double-geoid offset documented in `docs/research/coordinate-and-datum-validation.md`.
 *
 * ── Per-field Quality Labels ──
 *   PUBLISHED — Taken directly from OurAirports CSV and consistent with geometry
 *   DERIVED   — Computed deterministically from published endpoint coordinates/elevations
 *   DISPUTED  — Published scalar disagrees materially (> 20 m) with endpoint geometry
 *   MISSING   — Absent / blank in the source CSV (never fabricated)
 */
import { distanceMeters, bearingDeg, wrap360 } from '../navigation/geo.js';
import { FT_TO_M } from '../utils/units.js';

export const QUALITY = Object.freeze({
  PUBLISHED: 'PUBLISHED',
  DERIVED: 'DERIVED',
  DISPUTED: 'DISPUTED',
  MISSING: 'MISSING',
});

/**
 * How an airport's OurAirports `le`/`he` coordinate pairs relate to its
 * published `length_ft` and `displaced_threshold_ft` fields.
 *
 * OurAirports is NOT uniform across airports: some records (e.g. KHAF) encode
 * physical pavement ends in `le`/`he` while also listing displaced thresholds;
 * others (e.g. OMDB) encode the displaced-threshold positions in `le`/`he` so
 * `distance(le, he) + Σdisplaced ≈ published length`.
 */
export const ENDPOINT_CONVENTION = Object.freeze({
  PHYSICAL_ENDPOINTS: 'PHYSICAL_ENDPOINTS',
  DISPLACED_THRESHOLDS: 'DISPLACED_THRESHOLDS',
  DISPUTED: 'DISPUTED',
  DERIVED_ONLY: 'DERIVED_ONLY',
  MISSING: 'MISSING',
});

/** Discrepancy above this (metres) flags runway length / convention as DISPUTED. */
export const LENGTH_DISPUTE_THRESHOLD_M = 20;

const SOURCE_INFO = Object.freeze({
  dataset: 'OurAirports',
  url: 'https://davidmegginson.github.io/ourairports-data/',
  files: Object.freeze(['airports.csv', 'runways.csv']),
});

const ATTRIBUTION = 'OurAirports — Public domain (CC0)';

const round1 = (v) => (v === null || v === undefined ? null : Math.round(v * 10) / 10);
const round2 = (v) => (v === null || v === undefined ? null : Math.round(v * 100) / 100);

function normaliseRunwayEnd(rawEnd, fallbackHeadingDegT) {
  const hasCoords = Number.isFinite(rawEnd?.latDeg) && Number.isFinite(rawEnd?.lonDeg);
  const hasPublishedHeading = Number.isFinite(rawEnd?.headingDegT);
  const headingDegT = hasPublishedHeading
    ? rawEnd.headingDegT
    : (Number.isFinite(fallbackHeadingDegT) ? round2(wrap360(fallbackHeadingDegT)) : null);

  return {
    ident: rawEnd?.ident ?? null,
    latDeg: hasCoords ? rawEnd.latDeg : null,
    lonDeg: hasCoords ? rawEnd.lonDeg : null,
    elevFt: Number.isFinite(rawEnd?.elevFt) ? rawEnd.elevFt : null,
    headingDegT,
    displacedFt: Number.isFinite(rawEnd?.displacedFt) ? rawEnd.displacedFt : null,
    quality: {
      ident: rawEnd?.ident ? QUALITY.PUBLISHED : QUALITY.MISSING,
      coords: hasCoords ? QUALITY.PUBLISHED : QUALITY.MISSING,
      elevFt: Number.isFinite(rawEnd?.elevFt) ? QUALITY.PUBLISHED : QUALITY.MISSING,
      headingDegT: hasPublishedHeading
        ? QUALITY.PUBLISHED
        : (headingDegT !== null ? QUALITY.DERIVED : QUALITY.MISSING),
      displacedFt: Number.isFinite(rawEnd?.displacedFt) ? QUALITY.PUBLISHED : QUALITY.MISSING,
    },
  };
}

/**
 * Normalise a raw airport + runways record into the canonical schema.
 *
 * Adding another airport is a pure data addition to `RAW_AIRPORTS` (or calling
 * this normaliser with a new record) — no airport-specific code branches exist.
 *
 * @param {object} raw
 */
export function normaliseAirportRecord(raw) {
  if (!raw || typeof raw.icao !== 'string' || !raw.icao.trim()) {
    throw new Error('Airport record requires a non-empty `icao` identifier');
  }
  if (!Number.isFinite(raw.latDeg) || !Number.isFinite(raw.lonDeg)) {
    throw new Error(`Airport "${raw.icao}" requires finite latDeg and lonDeg`);
  }

  const rawRunways = Array.isArray(raw.runways) && raw.runways.length
    ? raw.runways
    : (raw.runway ? [raw.runway] : []);

  const runways = rawRunways.map((r) => {
    const leHasCoords = Number.isFinite(r.le?.latDeg) && Number.isFinite(r.le?.lonDeg);
    const heHasCoords = Number.isFinite(r.he?.latDeg) && Number.isFinite(r.he?.lonDeg);

    const derivedLengthM = (leHasCoords && heHasCoords)
      ? round1(distanceMeters(r.le, r.he))
      : null;
    const derivedLeBrg = (leHasCoords && heHasCoords)
      ? wrap360(bearingDeg(r.le, r.he))
      : null;
    const derivedHeBrg = (leHasCoords && heHasCoords)
      ? wrap360(bearingDeg(r.he, r.le))
      : null;

    const le = normaliseRunwayEnd(r.le, derivedLeBrg);
    const he = normaliseRunwayEnd(r.he, derivedHeBrg);

    const publishedLengthFt = Number.isFinite(r.lengthFt) ? r.lengthFt : null;
    const publishedLengthM = publishedLengthFt !== null ? round1(publishedLengthFt * FT_TO_M) : null;
    const lengthDiscrepancyM = (derivedLengthM !== null && publishedLengthM !== null)
      ? round1(derivedLengthM - publishedLengthM)
      : null;

    const displacedLeFt = Number.isFinite(le.displacedFt) ? le.displacedFt : 0;
    const displacedHeFt = Number.isFinite(he.displacedFt) ? he.displacedFt : 0;
    const displacedLeM = displacedLeFt * FT_TO_M;
    const displacedHeM = displacedHeFt * FT_TO_M;
    const displacedSumFt = (le.displacedFt !== null || he.displacedFt !== null)
      ? (displacedLeFt + displacedHeFt)
      : null;
    const displacedSumM = displacedSumFt !== null ? round1(displacedLeM + displacedHeM) : 0;
    const displacedAdjustedDiscrepancyM = (derivedLengthM !== null && publishedLengthM !== null)
      ? round1(derivedLengthM + displacedLeM + displacedHeM - publishedLengthM)
      : null;

    let endpointConvention = ENDPOINT_CONVENTION.MISSING;
    let conventionQuality = QUALITY.MISSING;
    let lengthQuality = QUALITY.MISSING;
    let leExtensionM = 0;
    let heExtensionM = 0;
    let reconciledLengthM = derivedLengthM;
    let reconciledDiscrepancyM = lengthDiscrepancyM;
    let recommendedRenderLengthM = derivedLengthM;
    let recommendedRenderLengthSource = QUALITY.MISSING;
    let recommendedRenderLengthReason = 'Runway lacks coordinates and published length.';

    if (publishedLengthM === null && derivedLengthM !== null) {
      endpointConvention = ENDPOINT_CONVENTION.DERIVED_ONLY;
      conventionQuality = QUALITY.DERIVED;
      lengthQuality = QUALITY.DERIVED;
      reconciledLengthM = derivedLengthM;
      recommendedRenderLengthM = derivedLengthM;
      recommendedRenderLengthSource = QUALITY.DERIVED;
      recommendedRenderLengthReason = 'Published length missing; geometry uses endpoint-derived span.';
    } else if (derivedLengthM === null && publishedLengthM !== null) {
      endpointConvention = ENDPOINT_CONVENTION.DISPUTED;
      conventionQuality = QUALITY.MISSING;
      lengthQuality = QUALITY.PUBLISHED;
      reconciledLengthM = publishedLengthM;
      recommendedRenderLengthM = publishedLengthM;
      recommendedRenderLengthSource = QUALITY.PUBLISHED;
      recommendedRenderLengthReason = 'Endpoint coordinates missing; falling back to published scalar length.';
    } else if (derivedLengthM !== null && publishedLengthM !== null) {
      if (Math.abs(lengthDiscrepancyM) <= LENGTH_DISPUTE_THRESHOLD_M) {
        endpointConvention = ENDPOINT_CONVENTION.PHYSICAL_ENDPOINTS;
        conventionQuality = QUALITY.DERIVED;
        lengthQuality = QUALITY.PUBLISHED;
        reconciledLengthM = derivedLengthM;
        reconciledDiscrepancyM = lengthDiscrepancyM;
        recommendedRenderLengthM = publishedLengthM;
        recommendedRenderLengthSource = QUALITY.PUBLISHED;
        recommendedRenderLengthReason = 'Published runway length agrees with physical endpoint coordinates within tolerance.';
      } else if (displacedSumM > 0 && Math.abs(displacedAdjustedDiscrepancyM) <= LENGTH_DISPUTE_THRESHOLD_M) {
        endpointConvention = ENDPOINT_CONVENTION.DISPLACED_THRESHOLDS;
        conventionQuality = QUALITY.DERIVED;
        lengthQuality = QUALITY.PUBLISHED;
        leExtensionM = round2(displacedLeM);
        heExtensionM = round2(displacedHeM);
        reconciledLengthM = round1(derivedLengthM + displacedLeM + displacedHeM);
        reconciledDiscrepancyM = displacedAdjustedDiscrepancyM;
        recommendedRenderLengthM = publishedLengthM;
        recommendedRenderLengthSource = QUALITY.PUBLISHED;
        recommendedRenderLengthReason =
          `Source endpoints encode displaced thresholds (span ${derivedLengthM} m + Σdisplaced ${displacedSumM} m = ${reconciledLengthM} m vs published ${publishedLengthM} m, Δ ${displacedAdjustedDiscrepancyM} m); full pavement extends outward by displaced amounts.`;
      } else {
        endpointConvention = ENDPOINT_CONVENTION.DISPUTED;
        conventionQuality = QUALITY.DISPUTED;
        lengthQuality = QUALITY.DISPUTED;
        reconciledLengthM = derivedLengthM;
        reconciledDiscrepancyM = lengthDiscrepancyM;
        recommendedRenderLengthM = derivedLengthM;
        recommendedRenderLengthSource = QUALITY.DERIVED;
        recommendedRenderLengthReason =
          `Published length (${publishedLengthM} m / ${publishedLengthFt} ft) disagrees with endpoint span (${derivedLengthM} m, Δ ${lengthDiscrepancyM} m)`
          + (displacedSumM > 0 ? ` and displaced-adjusted span (${round1(derivedLengthM + displacedSumM)} m, Δ ${displacedAdjustedDiscrepancyM} m)` : '')
          + '; use endpoint-derived length for geometry alignment until confirmed against authoritative national AIP.';
      }
    }

    const widthFt = Number.isFinite(r.widthFt) ? r.widthFt : null;
    const widthM = widthFt !== null ? round2(widthFt * FT_TO_M) : null;

    const hasBothEndElevs = le.elevFt !== null && he.elevFt !== null && (derivedLengthM ?? publishedLengthM) > 0;
    const slopePercent = hasBothEndElevs
      ? round2((((le.elevFt - he.elevFt) * FT_TO_M) / (derivedLengthM ?? publishedLengthM)) * 100)
      : null;

    const designator = r.designator
      || (le.ident && he.ident ? `${le.ident}/${he.ident}` : null);

    return {
      sourceId: r.sourceId ?? null,
      designator,
      headingDeg: le.headingDegT,
      derivedHeadingDeg: derivedLeBrg !== null ? round2(derivedLeBrg) : null,
      lengthFt: publishedLengthFt,
      publishedLengthM,
      derivedLengthM,
      lengthDiscrepancyM,
      reconciledLengthM,
      reconciledDiscrepancyM,
      displacedSumFt,
      displacedSumM,
      leExtensionM,
      heExtensionM,
      endpointConvention,
      lengthM: recommendedRenderLengthM,
      recommendedRenderLengthM,
      recommendedRenderLengthSource,
      recommendedRenderLengthReason,
      widthFt,
      widthM,
      surface: r.surface || null,
      lighted: typeof r.lighted === 'boolean' ? r.lighted : null,
      closed: typeof r.closed === 'boolean' ? r.closed : false,
      slopePercent,
      thresholdOffsetM: Number.isFinite(r.thresholdOffsetM) ? r.thresholdOffsetM : null,
      ends: { le, he },
      quality: {
        designator: designator ? QUALITY.PUBLISHED : QUALITY.MISSING,
        length: lengthQuality,
        derivedLength: derivedLengthM !== null ? QUALITY.DERIVED : QUALITY.MISSING,
        endpointConvention: conventionQuality,
        width: widthFt !== null ? QUALITY.PUBLISHED : QUALITY.MISSING,
        surface: r.surface ? QUALITY.PUBLISHED : QUALITY.MISSING,
        lighted: typeof r.lighted === 'boolean' ? QUALITY.PUBLISHED : QUALITY.MISSING,
        slopePercent: hasBothEndElevs ? QUALITY.DERIVED : QUALITY.MISSING,
        le: le.quality,
        he: he.quality,
      },
    };
  });

  const hasElev = Number.isFinite(raw.fieldElevationFt);
  const elevM = hasElev ? round2(raw.fieldElevationFt * FT_TO_M) : null;

  return {
    sourceId: raw.sourceId ?? null,
    icao: raw.icao.toUpperCase(),
    iata: raw.iata || null,
    name: raw.name ?? raw.icao,
    displayName: raw.displayName ?? raw.name ?? raw.icao,
    type: raw.type || null,
    municipality: raw.municipality || null,
    region: raw.region || null,
    country: raw.country || null,
    latDeg: raw.latDeg,
    lonDeg: raw.lonDeg,
    fieldElevationFt: hasElev ? raw.fieldElevationFt : null,
    elevation: {
      valueFt: hasElev ? raw.fieldElevationFt : null,
      valueM: elevM,
      unit: 'ft',
      datum: 'ORTHOMETRIC_MSL',
      description: 'Orthometric height above Mean Sea Level (MSL) matching JSBSim ic/terrain-elevation-ft and RealTerrain frameHeightM',
    },
    runways,
    runway: runways[0] ?? null,
    source: {
      ...SOURCE_INFO,
      airportId: raw.sourceId ?? null,
    },
    attribution: ATTRIBUTION,
    quality: {
      icao: QUALITY.PUBLISHED,
      iata: raw.iata ? QUALITY.PUBLISHED : QUALITY.MISSING,
      name: raw.name ? QUALITY.PUBLISHED : QUALITY.MISSING,
      type: raw.type ? QUALITY.PUBLISHED : QUALITY.MISSING,
      municipality: raw.municipality ? QUALITY.PUBLISHED : QUALITY.MISSING,
      region: raw.region ? QUALITY.PUBLISHED : QUALITY.MISSING,
      country: raw.country ? QUALITY.PUBLISHED : QUALITY.MISSING,
      coords: QUALITY.PUBLISHED,
      fieldElevationFt: hasElev ? QUALITY.PUBLISHED : QUALITY.MISSING,
      runways: runways.map((rw) => rw.quality),
    },
  };
}

/**
 * Verified OurAirports records (`data/ourairports/{airports,runways}.csv`).
 * No coordinates, headings, elevations or dimensions are fabricated.
 */
const RAW_AIRPORTS = [
  {
    sourceId: '20023',
    icao: 'KHAF',
    iata: 'HAF',
    name: 'Half Moon Bay Airport',
    displayName: 'Half Moon Bay',
    type: 'small_airport',
    municipality: 'Half Moon Bay',
    region: 'US-CA',
    country: 'US',
    latDeg: 37.513401031499995,
    lonDeg: -122.500999451,
    fieldElevationFt: 66,
    runways: [
      {
        sourceId: '241777',
        designator: '12/30',
        lengthFt: 5000,
        widthFt: 150,
        surface: 'ASP',
        lighted: true,
        closed: false,
        thresholdOffsetM: -700,
        le: { ident: '12', latDeg: 37.518501, lonDeg: -122.507004, elevFt: 59, headingDegT: 137, displacedFt: 763 },
        he: { ident: '30', latDeg: 37.50842, lonDeg: -122.495278, elevFt: 36, headingDegT: 317, displacedFt: 763 },
      },
    ],
  },
  {
    sourceId: '21105',
    icao: 'KSQL',
    iata: 'SQL',
    name: 'San Carlos Airport',
    displayName: 'San Carlos',
    type: 'medium_airport',
    municipality: 'San Carlos',
    region: 'US-CA',
    country: 'US',
    latDeg: 37.51313,
    lonDeg: -122.250838,
    fieldElevationFt: 5,
    runways: [
      {
        sourceId: '239757',
        designator: '12/30',
        lengthFt: 2621,
        widthFt: 75,
        surface: 'ASP',
        lighted: true,
        closed: false,
        le: { ident: '12', latDeg: 37.514528, lonDeg: -122.25256, elevFt: 5, headingDegT: 138, displacedFt: null },
        he: { ident: '30', latDeg: 37.509198, lonDeg: -122.246527, elevFt: 5, headingDegT: 318, displacedFt: null },
      },
    ],
  },
  {
    sourceId: '20805',
    icao: 'KPAO',
    iata: 'PAO',
    name: 'Palo Alto Airport',
    displayName: 'Palo Alto',
    type: 'medium_airport',
    municipality: 'Palo Alto',
    region: 'US-CA',
    country: 'US',
    latDeg: 37.461102,
    lonDeg: -122.114998,
    fieldElevationFt: 4,
    runways: [
      {
        sourceId: '239765',
        designator: '13/31',
        lengthFt: 2441,
        widthFt: 70,
        surface: 'ASP',
        lighted: true,
        closed: false,
        le: { ident: '13', latDeg: 37.463751, lonDeg: -122.117655, elevFt: 6, headingDegT: 142, displacedFt: null },
        he: { ident: '31', latDeg: 37.458492, lonDeg: -122.112438, elevFt: 6, headingDegT: 322, displacedFt: null },
      },
    ],
  },
  {
    sourceId: '2422',
    icao: 'EGHI',
    iata: 'SOU',
    name: 'Southampton Airport',
    displayName: 'Southampton',
    type: 'medium_airport',
    municipality: 'Southampton',
    region: 'GB-ENG',
    country: 'GB',
    latDeg: 50.950298,
    lonDeg: -1.3568,
    fieldElevationFt: 44,
    runways: [
      {
        sourceId: '239581',
        designator: '02/20',
        lengthFt: 6191,
        widthFt: 119,
        surface: 'ASP',
        lighted: true,
        closed: false,
        le: { ident: '02', latDeg: 50.943001, lonDeg: -1.36088, elevFt: 31, headingDegT: 19, displacedFt: 240 },
        he: { ident: '20', latDeg: 50.9576, lonDeg: -1.35274, elevFt: 44, headingDegT: 199, displacedFt: 685 },
      },
    ],
  },
  {
    /*
      Innsbruck. Added for the terrain as much as the airport: it sits on the
      floor of the Inn valley with the Nordkette rising about 2,000 m within
      three kilometres of the runway on one side and the Patscherkofel on the
      other. The Terrarium DEM already carries all of it, so the approach is
      genuinely the one that makes this a special-qualification airport in
      real life.
    */
    sourceId: '4431',
    icao: 'LOWI',
    iata: 'INN',
    name: 'Innsbruck Airport',
    displayName: 'Innsbruck',
    type: 'large_airport',
    municipality: 'Innsbruck',
    region: 'AT-7',
    country: 'AT',
    latDeg: 47.260278,
    lonDeg: 11.343889,
    fieldElevationFt: 1907,
    runways: [
      {
        sourceId: '233580',
        designator: '08/26',
        lengthFt: 6562,
        widthFt: 148,
        surface: 'ASP',
        lighted: true,
        closed: false,
        le: { ident: '08', latDeg: 47.258801, lonDeg: 11.330922, elevFt: 1913, headingDegT: 81, displacedFt: 197 },
        he: { ident: '26', latDeg: 47.261632, lonDeg: 11.357028, elevFt: 1900, headingDegT: 261, displacedFt: null },
      },
      {
        /*
          The parallel GRASS strip, used by gliders and light aircraft.

          Included rather than dropped because it is really there and is
          visible from the paved runway — but it carries its surface and its
          `lighted: false` honestly, so it renders as grass and stays dark at
          night. Dropping it would have been simpler; showing it as a second
          lit asphalt runway would have been a lie about the airport.
        */
        sourceId: '608401',
        designator: '08G/26G',
        lengthFt: 1148,
        widthFt: 164,
        surface: 'GRASS',
        lighted: false,
        closed: false,
        le: { ident: '08G', latDeg: 47.261341, lonDeg: 11.337468, elevFt: 1909, headingDegT: 81, displacedFt: null },
        he: { ident: '26G', latDeg: 47.261833, lonDeg: 11.342033, elevFt: 1906, headingDegT: 261, displacedFt: null },
      },
    ],
  },
  {
    sourceId: '5235',
    icao: 'OMDB',
    iata: 'DXB',
    name: 'Dubai International Airport',
    displayName: 'Dubai International',
    type: 'large_airport',
    municipality: 'Dubai',
    region: 'AE-DU',
    country: 'AE',
    latDeg: 25.24979,
    lonDeg: 55.370992,
    fieldElevationFt: 62,
    runways: [
      {
        sourceId: '232769',
        designator: '12L/30R',
        lengthFt: 14275,
        widthFt: 197,
        surface: 'ASP',
        lighted: true,
        closed: false,
        le: { ident: '12L', latDeg: 25.26462745666504, lonDeg: 55.35042190551758, elevFt: 11, headingDegT: 121, displacedFt: 1476 },
        he: { ident: '30R', latDeg: 25.247709274291992, lonDeg: 55.38093185424805, elevFt: 32, headingDegT: 301, displacedFt: 984 },
      },
      {
        sourceId: '232768',
        designator: '12R/30L',
        lengthFt: 14590,
        widthFt: 197,
        surface: 'ASP',
        lighted: true,
        closed: false,
        le: { ident: '12R', latDeg: 25.252836227416992, lonDeg: 55.364376068115234, elevFt: 11, headingDegT: 121, displacedFt: 2345 },
        he: { ident: '30L', latDeg: 25.235919952392578, lonDeg: 55.39488220214844, elevFt: 60, headingDegT: 301, displacedFt: 433 },
      },
    ],
  },
];

export const AIRPORT_CATALOGUE = Object.freeze(RAW_AIRPORTS.map(normaliseAirportRecord));

const BY_ICAO = new Map(AIRPORT_CATALOGUE.map((ap) => [ap.icao, ap]));

export function getAirport(icao) {
  if (typeof icao !== 'string') return null;
  return BY_ICAO.get(icao.trim().toUpperCase()) ?? null;
}

export function listAirports() {
  return [...AIRPORT_CATALOGUE];
}
