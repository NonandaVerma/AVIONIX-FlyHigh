/**
 * Phase D — Centralised runway-aligned aircraft spawn configuration.
 *
 * Separates the Airport Reference Point (ARP) from the departure runway lineup
 * position. Each airport explicitly declares a deterministic default runway
 * direction (the lower-numbered published end, `le`) — this is a deterministic
 * initial configuration, NOT a wind-optimised or operational recommendation.
 *
 * Historical note (`KHAF`):
 *   Early catalogue data carried an unused `thresholdOffsetM: -700` intended
 *   from runway centre (~62 m past RWY 12 `le` end). `AIRPORT_SPAWN_CONFIG`
 *   replaces that ambiguous negative mid-field number with explicit positive
 *   forward distances from the reference threshold endpoint (`referenceEnd: 'le'`).
 *   All offsets place the C172S on usable paved surface facing takeoff direction;
 *   none claim to be published parking-stand coordinates.
 */

export const AIRPORT_SPAWN_CONFIG = Object.freeze({
  KHAF: Object.freeze({
    icao: 'KHAF',
    runwayDesignator: '12/30',
    runwayDirectionIdent: '12',
    referenceEnd: 'le',
    alongTrackOffsetM: 60,
    lateralOffsetM: 0,
    altitudeReference: 'AIRPORT_FIELD_ELEVATION_FT',
    source: 'DERIVED_FROM_RUNWAY_ENDPOINTS',
    quality: 'DERIVED',
    notes: 'RWY 12 lineup 60 m forward of physical le endpoint; aligns with legacy ~-700 m mid-offset while placing C172S near departure end.',
  }),
  LOWI: Object.freeze({
    icao: 'LOWI',
    runwayDesignator: '08/26',
    /*
      Lined up on 08, the direction with the displaced threshold. The valley
      runs east-west, so both directions are hemmed in; 08 is the one that
      departs toward the wider part of the valley.
    */
    runwayDirectionIdent: '08',
    referenceEnd: 'le',
    alongTrackOffsetM: 60,
    lateralOffsetM: 0,
    altitudeReference: 'AIRPORT_FIELD_ELEVATION_FT',
    source: 'DERIVED_FROM_RUNWAY_ENDPOINTS',
    quality: 'DERIVED',
    notes: 'RWY 08 lineup 60 m forward of the physical le endpoint, as at the other fields.',
  }),
  KSQL: Object.freeze({
    icao: 'KSQL',
    runwayDesignator: '12/30',
    runwayDirectionIdent: '12',
    referenceEnd: 'le',
    alongTrackOffsetM: 50,
    lateralOffsetM: 0,
    altitudeReference: 'AIRPORT_FIELD_ELEVATION_FT',
    source: 'DERIVED_FROM_RUNWAY_ENDPOINTS',
    quality: 'DERIVED',
    notes: 'RWY 12 lineup 50 m forward of le endpoint (avoids KSQL ARP which sits 181.5 m off-runway).',
  }),
  KPAO: Object.freeze({
    icao: 'KPAO',
    runwayDesignator: '13/31',
    runwayDirectionIdent: '13',
    referenceEnd: 'le',
    alongTrackOffsetM: 50,
    lateralOffsetM: 0,
    altitudeReference: 'AIRPORT_FIELD_ELEVATION_FT',
    source: 'DERIVED_FROM_RUNWAY_ENDPOINTS',
    quality: 'DERIVED',
    notes: 'RWY 13 lineup 50 m forward of le endpoint leaving ~694 m takeoff roll.',
  }),
  EGHI: Object.freeze({
    icao: 'EGHI',
    runwayDesignator: '02/20',
    runwayDirectionIdent: '02',
    referenceEnd: 'le',
    alongTrackOffsetM: 60,
    lateralOffsetM: 0,
    altitudeReference: 'AIRPORT_FIELD_ELEVATION_FT',
    source: 'DERIVED_FROM_RUNWAY_ENDPOINTS',
    quality: 'DERIVED',
    notes: 'RWY 02 lineup 60 m forward of le endpoint (endpoint-anchored 1,720.6 m geometry; published length 1,887.0 m remains DISPUTED).',
  }),
  OMDB: Object.freeze({
    icao: 'OMDB',
    runwayDesignator: '12L/30R',
    runwayDirectionIdent: '12L',
    referenceEnd: 'le',
    alongTrackOffsetM: 60,
    lateralOffsetM: 0,
    altitudeReference: 'AIRPORT_FIELD_ELEVATION_FT',
    source: 'DERIVED_FROM_RUNWAY_ENDPOINTS',
    quality: 'DERIVED',
    notes: 'RWY 12L (northern parallel) deterministic default lineup 60 m past 12L threshold (449.9 m displaced pavement extends behind threshold), leaving ~3,539 m takeoff surface.',
  }),
});

/**
 * Resolve explicit spawn configuration for an airport record, falling back to
 * a safe deterministic `le`-end lineup (+50 m) for any future extensible record.
 */
export function getSpawnConfig(airport) {
  if (!airport) throw new Error('getSpawnConfig requires an airport');
  const explicit = AIRPORT_SPAWN_CONFIG[airport.icao];
  if (explicit) return explicit;

  const rw = airport.runways?.[0] ?? airport.runway;
  return {
    icao: airport.icao,
    runwayDesignator: rw?.designator ?? null,
    runwayDirectionIdent: rw?.ends?.le?.ident ?? null,
    referenceEnd: 'le',
    alongTrackOffsetM: 50,
    lateralOffsetM: 0,
    altitudeReference: 'AIRPORT_FIELD_ELEVATION_FT',
    source: 'DERIVED_FROM_RUNWAY_ENDPOINTS',
    quality: 'DERIVED',
    notes: 'Default lower-numbered endpoint lineup (+50 m along runway centerline).',
  };
}
