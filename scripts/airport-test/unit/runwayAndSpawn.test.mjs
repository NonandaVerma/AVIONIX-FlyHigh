/**
 * UNIT TESTS — Phase D Runway Geometry & Aircraft Spawn Alignment.
 *
 *   node --test "scripts/airport-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { QUALITY, ENDPOINT_CONVENTION, getAirport, listAirports } from '../../../src/environment/airportCatalogue.js';
import { originFor, startPositionFor } from '../../../src/environment/airports.js';
import { computeRunwayGeometry, computeRunwaysGeometry } from '../../../src/environment/runwayGeometry.js';
import { AIRPORT_SPAWN_CONFIG, getSpawnConfig } from '../../../src/environment/spawnConfig.js';
import { computeAirportSpawn } from '../../../src/environment/spawnPosition.js';
import { DEG_TO_RAD, headingError } from '../../../src/utils/units.js';
import { distanceMeters, runwayRelativePosition } from '../../../src/navigation/geo.js';

const ALL_AIRPORTS = ['KHAF', 'KSQL', 'KPAO', 'EGHI', 'LOWI', 'OMDB'];

test('catalogue integration provides valid endpoints, designators, and widths for every airport', () => {
  const all = listAirports();
  assert.deepEqual(all.map((a) => a.icao), ALL_AIRPORTS);
  for (const ap of all) {
    /*
      At least one runway, and the multi-runway fields really do carry more
      than one. The previous form hard-coded `OMDB ? 2 : 1`, which made every
      additional multi-runway airport a test failure rather than a test pass
      — Innsbruck has a paved runway and a parallel grass strip.
    */
    assert.ok(ap.runways.length >= 1, `${ap.icao} has at least one runway`);
    for (const rw of ap.runways) {
      assert.ok(Number.isFinite(rw.ends.le.latDeg) && Number.isFinite(rw.ends.le.lonDeg));
      assert.ok(Number.isFinite(rw.ends.he.latDeg) && Number.isFinite(rw.ends.he.lonDeg));
      assert.ok(rw.widthM > 15 && rw.widthM <= 65);
    }
    assert.ok(AIRPORT_SPAWN_CONFIG[ap.icao], `Explicit spawn config exists for ${ap.icao}`);
  }

  // The multi-runway path is exercised by more than one field.
  const multi = all.filter((a) => a.runways.length > 1).map((a) => a.icao);
  assert.deepEqual(multi.sort(), ['LOWI', 'OMDB'], 'both multi-runway fields load every runway');
});

test('computeRunwayGeometry places centre at pavement midpoint and aligns local -Z with le -> he', () => {
  for (const icao of ALL_AIRPORTS) {
    const ap = getAirport(icao);
    const origin = originFor(ap);
    const geom = computeRunwayGeometry(ap, origin);

    // Centre is exact midpoint of physical paved ends (`paveLeEnu` / `paveHeEnu`)
    assert.ok(Math.abs(geom.centerEnu.x - (geom.paveLeEnu.x + geom.paveHeEnu.x) / 2) < 1e-9);
    assert.ok(Math.abs(geom.centerEnu.z - (geom.paveLeEnu.z + geom.paveHeEnu.z) / 2) < 1e-9);
    assert.equal(geom.centerEnu.y, 0);

    // Verify KSQL specifically is NOT centred at (0,0,0) due to 181.5 m ARP offset
    if (icao === 'KSQL') {
      const centerDistFromOrigin = Math.hypot(geom.centerEnu.x, geom.centerEnu.z);
      assert.ok(centerDistFromOrigin > 175 && centerDistFromOrigin < 190,
        `KSQL runway centre should sit ~181 m from ARP, got ${centerDistFromOrigin.toFixed(1)} m`);
    }

    // Reconstructing physical pavement ends from centerEnu + rotation([0, -headingRad, 0]) on (0,0,±lengthM/2)
    // must recover paveLeEnu (+Z) and paveHeEnu (-Z) to sub-millimetre precision.
    const sinH = Math.sin(geom.headingRad);
    const cosH = Math.cos(geom.headingRad);
    const half = geom.lengthM / 2;
    const recLeX = geom.centerEnu.x - half * sinH;
    const recLeZ = geom.centerEnu.z + half * cosH;
    const recHeX = geom.centerEnu.x + half * sinH;
    const recHeZ = geom.centerEnu.z - half * cosH;

    assert.ok(Math.hypot(recLeX - geom.paveLeEnu.x, recLeZ - geom.paveLeEnu.z) < 1e-6, `${icao} paveLe reconstruction`);
    assert.ok(Math.hypot(recHeX - geom.paveHeEnu.x, recHeZ - geom.paveHeEnu.z) < 1e-6, `${icao} paveHe reconstruction`);

    // ENU heading agrees with published runway true heading within 0.6 deg
    assert.ok(Math.abs(headingError(geom.headingDeg, geom.publishedHeadingDeg)) < 0.6);
  }
});

test('computeAirportSpawn places aircraft on runway near le end (not ARP) and inside runway bounds', () => {
  for (const icao of ALL_AIRPORTS) {
    const ap = getAirport(icao);
    const cfg = getSpawnConfig(ap);
    const spawn = computeAirportSpawn(ap);
    const geom = computeRunwayGeometry(ap);

    // Not equal to ARP
    const arpOffsetM = distanceMeters(ap, spawn);
    assert.ok(arpOffsetM > 150, `${icao} spawn should not be at ARP (offset ${arpOffsetM.toFixed(1)} m)`);

    // Inside longitudinal and lateral bounds relative to le
    const rel = runwayRelativePosition(spawn, ap.runway.ends.le, spawn.runwayHeadingDeg);
    assert.ok(Math.abs(rel.alongM - cfg.alongTrackOffsetM) < 0.2,
      `${icao} along-track ${rel.alongM.toFixed(2)} vs expected ${cfg.alongTrackOffsetM}`);
    assert.ok(rel.alongM > 0 && rel.alongM < geom.geodesicLengthM, `${icao} longitudinal bounds`);
    assert.ok(Math.abs(rel.crossM) < 0.2, `${icao} centerline lateral offset ${rel.crossM.toFixed(3)} m`);
    assert.ok(Math.abs(rel.crossM) <= geom.widthM / 2, `${icao} inside runway width`);

    // Heading matches rendered runway orientation closely (< 0.05 deg)
    assert.ok(Math.abs(headingError(spawn.runwayHeadingDeg, geom.headingDeg)) < 0.05);

    // Elevation & metadata preserved
    assert.equal(spawn.fieldElevationFt, ap.fieldElevationFt);
    assert.equal(spawn.altitudeReference, 'AIRPORT_FIELD_ELEVATION_FT');
    assert.equal(spawn.source, 'DERIVED_FROM_RUNWAY_ENDPOINTS');
    assert.equal(spawn.quality, QUALITY.DERIVED);
    assert.deepEqual(startPositionFor(icao), spawn);

    // Local ENU matches runway vector check
    const expectedLatRad = spawn.latDeg * DEG_TO_RAD;
    assert.ok(Number.isFinite(expectedLatRad) && Number.isFinite(spawn.enu.x) && Number.isFinite(spawn.enu.z));
  }
});

test('EGHI runway geometry preserves disputed metadata and derives length from endpoints (~1720.6 m, not 1887 m)', () => {
  const eghi = getAirport('EGHI');
  const geom = computeRunwayGeometry(eghi);
  const spawn = computeAirportSpawn(eghi);

  assert.equal(geom.lengthQuality, QUALITY.DISPUTED);
  assert.ok(Math.abs(geom.publishedLengthM - 1887.0) < 0.5);
  assert.ok(Math.abs(geom.geodesicLengthM - 1720.6) < 0.5);
  assert.ok(Math.abs(geom.lengthDiscrepancyM + 166.4) < 1.0);
  // Rendered length follows endpoint span (~1722.5 m ENU), NEVER 1887 m
  assert.ok(Math.abs(geom.lengthM - 1722.5) < 5, `Rendered EGHI length ${geom.lengthM.toFixed(1)} m`);
  assert.equal(spawn.lengthQuality, QUALITY.DISPUTED);
});

test('computeAirportSpawn rejects out-of-bounds offsets cleanly', () => {
  const kpao = getAirport('KPAO');
  assert.throws(() => computeAirportSpawn(kpao, { ...AIRPORT_SPAWN_CONFIG.KPAO, alongTrackOffsetM: -5 }), /out of runway bounds/);
  assert.throws(() => computeAirportSpawn(kpao, { ...AIRPORT_SPAWN_CONFIG.KPAO, alongTrackOffsetM: 2000 }), /out of runway bounds/);
  assert.throws(() => computeAirportSpawn(kpao, { ...AIRPORT_SPAWN_CONFIG.KPAO, lateralOffsetM: 50 }), /exceeds runway half-width/);
});

test('OMDB builds both parallel runways at full displaced-extended lengths and spawns deterministically on 12L', () => {
  const omdb = getAirport('OMDB');
  const geoms = computeRunwaysGeometry(omdb);
  assert.equal(geoms.length, 2);

  const g12L = geoms.find((g) => g.designator === '12L/30R');
  const g12R = geoms.find((g) => g.designator === '12R/30L');
  assert.ok(g12L && g12R);
  assert.equal(g12L.isPrimary, true);
  assert.equal(g12R.isPrimary, false);
  assert.equal(g12L.endpointConvention, ENDPOINT_CONVENTION.DISPLACED_THRESHOLDS);
  assert.equal(g12R.endpointConvention, ENDPOINT_CONVENTION.DISPLACED_THRESHOLDS);

  // Full paved surfaces extend beyond bare thresholds (~3599 m -> ~4349 m and ~4446 m)
  assert.ok(Math.abs(g12L.lengthM - 4351) < 10, `12L/30R length ${g12L.lengthM.toFixed(1)} m`);
  assert.ok(Math.abs(g12R.lengthM - 4447) < 10, `12R/30L length ${g12R.lengthM.toFixed(1)} m`);
  assert.ok(g12L.thresholdSpanM < 3610 && g12L.lengthM > g12L.thresholdSpanM + 740);
  assert.ok(g12R.thresholdSpanM < 3610 && g12R.lengthM > g12R.thresholdSpanM + 840);

  // OMDB runways are staggered parallels (~1.71 km midpoint separation, ~385 m cross-track)
  const dCx = g12R.centerEnu.x - g12L.centerEnu.x;
  const dCz = g12R.centerEnu.z - g12L.centerEnu.z;
  const centerSep = Math.hypot(dCx, dCz);
  const perpSep = Math.abs(dCx * Math.cos(g12L.headingRad) + dCz * Math.sin(g12L.headingRad));
  assert.ok(centerSep > 1650 && centerSep < 1800, `Staggered midpoint separation ${centerSep.toFixed(1)} m`);
  assert.ok(perpSep > 350 && perpSep < 420, `Parallel centerline lateral separation ${perpSep.toFixed(1)} m`);

  // Default spawn sits on 12L, NOT on ARP
  const spawn = computeAirportSpawn(omdb);
  assert.equal(spawn.runwayDesignator, '12L/30R');
  assert.equal(spawn.runwayDirectionIdent, '12L');
  assert.ok(distanceMeters(omdb, spawn) > 2000, 'Spawn on 12L threshold is >2 km from OMDB ARP');
  assert.ok(Math.abs(headingError(spawn.runwayHeadingDeg, 121.51)) < 0.1);

  // Explicit config override can trivially switch departure runway to 12R/30L
  const altSpawn = computeAirportSpawn(omdb, {
    ...AIRPORT_SPAWN_CONFIG.OMDB,
    runwayDesignator: '12R/30L',
    runwayDirectionIdent: '12R',
  });
  assert.equal(altSpawn.runwayDesignator, '12R/30L');
  assert.equal(altSpawn.runwayDirectionIdent, '12R');
  assert.ok(distanceMeters(spawn, altSpawn) > 1300);
});
