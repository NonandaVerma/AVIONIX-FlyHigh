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

/** Discrepancy above this (metres) flags runway length as DISPUTED. */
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

    const isDisputed = lengthDiscrepancyM !== null
      && Math.abs(lengthDiscrepancyM) > LENGTH_DISPUTE_THRESHOLD_M;

    let lengthQuality = QUALITY.MISSING;
    if (isDisputed) lengthQuality = QUALITY.DISPUTED;
    else if (publishedLengthM !== null) lengthQuality = QUALITY.PUBLISHED;
    else if (derivedLengthM !== null) lengthQuality = QUALITY.DERIVED;

    // Downstream runway placement in Phase E anchors geometry on `le`/`he`
    // endpoints. Using `publishedLengthM` when a field is DISPUTED (e.g. EGHI
    // -166.4 m) would extend rendered pavement past the actual thresholds, so
    // `recommendedRenderLengthM` prefers `derivedLengthM` whenever DISPUTED.
    const recommendedRenderLengthM = isDisputed
      ? derivedLengthM
      : (publishedLengthM ?? derivedLengthM);
    const recommendedRenderLengthSource = isDisputed
      ? QUALITY.DERIVED
      : (publishedLengthM !== null ? QUALITY.PUBLISHED : QUALITY.DERIVED);
    const recommendedRenderLengthReason = isDisputed
      ? `Published length (${publishedLengthM} m / ${publishedLengthFt} ft) disagrees with endpoint-derived length (${derivedLengthM} m) by ${lengthDiscrepancyM} m; use endpoint-derived length for geometry alignment until confirmed against authoritative national AIP.`
      : 'Published runway length agrees with endpoint coordinates within tolerance.';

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
