/**
 * Pure presentation helpers for the Phase C.1 Airport Selection interface.
 *
 * Reads strictly from normalised `src/environment/airportCatalogue.js` records
 * and enforces the project's data-quality honesty rules:
 *   - Never promote `DERIVED`, `DISPUTED`, or `MISSING` fields to `PUBLISHED`.
 *   - Never discard or silently hide EGHI's disputed runway length.
 *   - Never fabricate coordinates, elevations, dimensions, or photographs.
 */
import { QUALITY, listAirports } from '../environment/airportCatalogue.js';

const SURFACE_LABELS = Object.freeze({
  ASP: 'Asphalt',
  CON: 'Concrete',
  GRE: 'Turf / Grass',
  GRS: 'Turf / Grass',
  GRV: 'Gravel',
  DIRT: 'Dirt',
  WATER: 'Water',
});

const US_STATES = Object.freeze({
  'US-CA': 'California',
});

const COUNTRY_NAMES = Object.freeze({
  US: 'USA',
  GB: 'United Kingdom',
  AT: 'Austria',
  AE: 'United Arab Emirates',
});

/**
 * Documented local terrain-rendered imagery generated via
 * `scripts/airport-test/generate-airport-thumbnails.mjs` using the project's
 * own `3d-tiles-renderer` (`TerrariumMeshPlugin` + `XYZTilesOverlay`) pipeline.
 */
export const AIRPORT_IMAGERY = Object.freeze({
  KHAF: Object.freeze({
    src: '/images/airports/khaf.jpg',
    type: '3D geographical terrain render',
    source: 'AWS Terrarium DEM + USGS NAIP Orthoimagery',
    license: 'Public domain (USGS/USDA NAIP & AWS Open Data)',
  }),
  KSQL: Object.freeze({
    src: '/images/airports/ksql.jpg',
    type: '3D geographical terrain render',
    source: 'AWS Terrarium DEM + USGS NAIP Orthoimagery',
    license: 'Public domain (USGS/USDA NAIP & AWS Open Data)',
  }),
  KPAO: Object.freeze({
    src: '/images/airports/kpao.jpg',
    type: '3D geographical terrain render',
    source: 'AWS Terrarium DEM + USGS NAIP Orthoimagery',
    license: 'Public domain (USGS/USDA NAIP & AWS Open Data)',
  }),
  EGHI: Object.freeze({
    src: '/images/airports/eghi.jpg',
    type: '3D geographical terrain render',
    source: 'AWS Terrarium DEM + EOX Sentinel-2 cloudless 2024',
    license: 'CC BY-NC-SA 4.0 (EOX IT Services GmbH / Copernicus Sentinel 2024)',
  }),
  LOWI: Object.freeze({
    src: '/images/airports/lowi.jpg',
    type: '3D geographical terrain render',
    source: 'AWS Terrarium DEM + basemap.at Austria Orthophoto',
    license: 'CC BY 4.0 (basemap.at / AWS Open Data)',
  }),
  OMDB: Object.freeze({
    src: '/images/airports/omdb.jpg',
    type: '3D geographical terrain render',
    source: 'AWS Terrarium DEM + EOX Sentinel-2 cloudless 2016',
    license: 'CC BY 4.0 (EOX IT Services GmbH / Copernicus Sentinel 2016)',
  }),
});

export function formatSurface(code) {
  if (!code || typeof code !== 'string') return 'Unknown';
  const upper = code.trim().toUpperCase();
  return SURFACE_LABELS[upper] || upper;
}

export function formatCoord(deg, posHemisphere, negHemisphere) {
  if (!Number.isFinite(deg)) return '—';
  const hemi = deg >= 0 ? posHemisphere : negHemisphere;
  return `${Math.abs(deg).toFixed(4)}° ${hemi}`;
}

export function formatLocation(airport) {
  const omitRegion = airport.country === 'GB' || airport.country === 'AT' || airport.country === 'AE';
  const regionName = airport.region ? (US_STATES[airport.region] || (omitRegion ? null : airport.region)) : null;
  const countryName = airport.country ? (COUNTRY_NAMES[airport.country] || airport.country) : null;
  const parts = [airport.municipality, regionName, countryName].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Location unrecorded';
}

export function formatElevation(airport) {
  if (!Number.isFinite(airport.fieldElevationFt)) {
    return { text: '—', detailText: '—', quality: airport.quality?.fieldElevationFt ?? QUALITY.MISSING };
  }
  const unit = airport.elevation?.unit || 'ft';
  const datum = airport.elevation?.datum || 'ORTHOMETRIC_MSL';
  const datumShort = datum === 'ORTHOMETRIC_MSL' ? 'MSL' : datum;
  const val = airport.fieldElevationFt.toLocaleString('en-US');
  return {
    text: `${val} ${unit} ${datumShort}`,
    detailText: `${val} ${unit} (${datum})`,
    quality: airport.quality?.fieldElevationFt ?? QUALITY.PUBLISHED,
  };
}

/**
 * Concise runway length formatting for card scanning while keeping `DISPUTED`
 * uncertainty explicitly visible without misrepresenting `1,887 m` as verified.
 */
export function formatRunwayDimensions(runway) {
  if (!runway) {
    return {
      cardLength: '—',
      primary: '—',
      secondary: null,
      quality: QUALITY.MISSING,
      disputedNote: null,
    };
  }

  const lenQuality = runway.quality?.length ?? QUALITY.MISSING;
  const widthQuality = runway.quality?.width ?? QUALITY.MISSING;
  const widthFt = Number.isFinite(runway.widthFt) ? runway.widthFt : null;
  const widthM = Number.isFinite(runway.widthM) ? Math.round(runway.widthM) : null;

  if (lenQuality === QUALITY.DISPUTED) {
    const derivedM = Number.isFinite(runway.derivedLengthM)
      ? Math.round(runway.derivedLengthM).toLocaleString('en-US')
      : '—';
    const pubM = Number.isFinite(runway.publishedLengthM)
      ? Math.round(runway.publishedLengthM).toLocaleString('en-US')
      : '—';
    const pubFt = Number.isFinite(runway.lengthFt)
      ? runway.lengthFt.toLocaleString('en-US')
      : '—';
    const delta = Number.isFinite(runway.lengthDiscrepancyM)
      ? `${runway.lengthDiscrepancyM > 0 ? '+' : ''}${runway.lengthDiscrepancyM.toFixed(1)} m`
      : 'disputed';

    return {
      cardLength: `${derivedM} m (endpoints)`,
      primary: `${derivedM} m (endpoints)${widthM ? ` × ${widthM} m` : ''}`,
      secondary: `${pubFt} ft (${pubM} m) published · unconfirmed`,
      quality: QUALITY.DISPUTED,
      disputedNote: `Endpoint span (${derivedM} m) differs from OurAirports published length (${pubM} m / ${pubFt} ft) by ${delta}; unconfirmed against UK AIP.`,
    };
  }

  if (lenQuality === QUALITY.PUBLISHED && Number.isFinite(runway.lengthFt)) {
    const lenFt = runway.lengthFt.toLocaleString('en-US');
    const lenM = Number.isFinite(runway.publishedLengthM) ? Math.round(runway.publishedLengthM).toLocaleString('en-US') : null;
    const dimFt = widthFt ? `${lenFt} × ${widthFt} ft` : `${lenFt} ft`;
    const dimM = lenM ? (widthM ? `${lenM} × ${widthM} m` : `${lenM} m`) : null;
    return {
      cardLength: `${lenFt} ft`,
      primary: dimFt,
      secondary: dimM,
      quality: widthQuality === QUALITY.MISSING ? QUALITY.PUBLISHED : lenQuality,
      disputedNote: null,
    };
  }

  if (lenQuality === QUALITY.DERIVED && Number.isFinite(runway.derivedLengthM)) {
    const derivedM = Math.round(runway.derivedLengthM).toLocaleString('en-US');
    return {
      cardLength: `${derivedM} m (derived)`,
      primary: `${derivedM} m (derived)${widthM ? ` × ${widthM} m` : ''}`,
      secondary: null,
      quality: QUALITY.DERIVED,
      disputedNote: null,
    };
  }

  return {
    cardLength: '—',
    primary: '—',
    secondary: null,
    quality: QUALITY.MISSING,
    disputedNote: null,
  };
}

export function formatRunwayLighting(runway) {
  if (!runway) return { text: '—', quality: QUALITY.MISSING };
  if (runway.lighted === true) return { text: 'Lit', quality: runway.quality?.lighted ?? QUALITY.PUBLISHED };
  if (runway.lighted === false) return { text: 'Unlit', quality: runway.quality?.lighted ?? QUALITY.PUBLISHED };
  return { text: 'Unknown', quality: QUALITY.MISSING };
}

export function summariseAirportQuality(airport) {
  const rw = airport.runways?.[0] ?? airport.runway;
  const labels = [];
  if (rw?.quality?.length) labels.push(rw.quality.length);
  if (airport.quality?.fieldElevationFt) labels.push(airport.quality.fieldElevationFt);
  if (rw?.quality?.le?.headingDegT) labels.push(rw.quality.le.headingDegT);
  if (rw?.quality?.le?.displacedFt) labels.push(rw.quality.le.displacedFt);

  if (labels.includes(QUALITY.DISPUTED)) {
    return { status: QUALITY.DISPUTED, badgeText: 'Length Disputed', tone: 'warn' };
  }
  if (labels.includes(QUALITY.DERIVED)) {
    return { status: QUALITY.DERIVED, badgeText: 'Includes Derived Fields', tone: 'info' };
  }
  if (labels.includes(QUALITY.MISSING)) {
    return { status: QUALITY.MISSING, badgeText: 'Displaced Thresholds Missing', tone: 'neutral' };
  }
  return { status: QUALITY.PUBLISHED, badgeText: 'All Key Fields Published', tone: 'ok' };
}

/**
 * Build view models directly from `listAirports()`. Zero duplicate airport records.
 */
export function buildAirportCards() {
  return listAirports().map((airport) => {
    const rw = airport.runways?.[0] ?? airport.runway;
    const dimensions = formatRunwayDimensions(rw);
    const elevation = formatElevation(airport);
    const lighting = formatRunwayLighting(rw);
    const qualitySummary = summariseAirportQuality(airport);
    const leHdg = Number.isFinite(rw?.ends?.le?.headingDegT)
      ? `${String(Math.round(rw.ends.le.headingDegT)).padStart(3, '0')}°T`
      : '—';
    const heHdg = Number.isFinite(rw?.ends?.he?.headingDegT)
      ? `${String(Math.round(rw.ends.he.headingDegT)).padStart(3, '0')}°T`
      : '—';

    return {
      icao: airport.icao,
      iata: airport.iata,
      name: airport.name,
      city: airport.municipality,
      region: airport.region,
      country: airport.country,
      locationText: formatLocation(airport),
      coordsText: `${formatCoord(airport.latDeg, 'N', 'S')}, ${formatCoord(airport.lonDeg, 'E', 'W')}`,
      elevation,
      runwayIdent: rw?.designator
        ? (airport.runways?.length > 1 ? `${rw.designator} (+${airport.runways.length - 1})` : rw.designator)
        : '—',
      runwayDesignator: rw?.designator ? `RWY ${rw.designator}` : '—',
      allRunwaysSummary: (airport.runways || []).map((r) => {
        const dims = formatRunwayDimensions(r);
        const disp = Number.isFinite(r.ends?.le?.displacedFt) || Number.isFinite(r.ends?.he?.displacedFt)
          ? `, disp ${r.ends?.le?.displacedFt ?? 0}/${r.ends?.he?.displacedFt ?? 0} ft`
          : '';
        return `RWY ${r.designator} (${dims.primary}${disp})`;
      }).join(' · '),
      endpointConvention: rw?.endpointConvention ?? null,
      headingsText: `${leHdg} / ${heHdg}`,
      slopeText: Number.isFinite(rw?.slopePercent) ? `${rw.slopePercent.toFixed(2)}%` : '—',
      dimensions,
      surfaceText: formatSurface(rw?.surface),
      lighting,
      runwayCount: airport.runways?.length ?? 0,
      displacedLeFt: rw?.ends?.le?.displacedFt ?? null,
      displacedHeFt: rw?.ends?.he?.displacedFt ?? null,
      displacedQuality: rw?.quality?.le?.displacedFt ?? QUALITY.MISSING,
      imagery: AIRPORT_IMAGERY[airport.icao] ?? null,
      attribution: airport.attribution,
      qualitySummary,
      record: airport,
    };
  });
}
