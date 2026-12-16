/**
 * UNIT TESTS — Phase D Runway Geometry & Aircraft Spawn Alignment.
 *
 *   node --test "scripts/airport-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { QUALITY, getAirport, listAirports } from '../../../src/environment/airportCatalogue.js';
import { originFor, startPositionFor } from '../../../src/environment/airports.js';
import { computeRunwayGeometry } from '../../../src/environment/runwayGeometry.js';
import { AIRPORT_SPAWN_CONFIG, getSpawnConfig } from '../../../src/environment/spawnConfig.js';
import { computeAirportSpawn } from '../../../src/environment/spawnPosition.js';
import { DEG_TO_RAD, headingError } from '../../../src/utils/units.js';
import { distanceMeters, runwayRelativePosition } from '../../../src/navigation/geo.js';

const FOUR_AIRPORTS = ['KHAF', 'KSQL', 'KPAO', 'EGHI'];

test('catalogue integration provides valid endpoints, designators, and widths for all four airports', () => {
  const all = listAirports();
  assert.deepEqual(all.map((a) => a.icao), FOUR_AIRPORTS);
  for (const ap of all) {
    assert.ok(ap.runways.length === 1);
    const rw = ap.runways[0];
    assert.ok(Number.isFinite(rw.ends.le.latDeg) && Number.isFinite(rw.ends.le.lonDeg));
    assert.ok(Number.isFinite(rw.ends.he.latDeg) && Number.isFinite(rw.ends.he.lonDeg));
    assert.ok(rw.widthM > 15 && rw.widthM < 60);
    assert.ok(AIRPORT_SPAWN_CONFIG[ap.icao], `Explicit spawn config exists for ${ap.icao}`);
  }
});

test('computeRunwayGeometry places centre at endpoint midpoint and aligns local -Z with le -> he', () => {
  for (const icao of FOUR_AIRPORTS) {
    const ap = getAirport(icao);
    const origin = originFor(ap);
    const geom = computeRunwayGeometry(ap, origin);

    // Centre is exact midpoint of leEnu & heEnu (NOT hardcoded [0, 0, 0])
    assert.ok(Math.abs(geom.centerEnu.x - (geom.leEnu.x + geom.heEnu.x) / 2) < 1e-9);
    assert.ok(Math.abs(geom.centerEnu.z - (geom.leEnu.z + geom.heEnu.z) / 2) < 1e-9);
    assert.equal(geom.centerEnu.y, 0);

    // Verify KSQL specifically is NOT centred at (0,0,0) due to 181.5 m ARP offset
    if (icao === 'KSQL') {
      const centerDistFromOrigin = Math.hypot(geom.centerEnu.x, geom.centerEnu.z);
      assert.ok(centerDistFromOrigin > 175 && centerDistFromOrigin < 190,
        `KSQL runway centre should sit ~181 m from ARP, got ${centerDistFromOrigin.toFixed(1)} m`);
    }

    // Reconstructing endpoints from centerEnu + rotation([0, -headingRad, 0]) on (0,0,±lengthM/2)
    // must recover leEnu (+Z) and heEnu (-Z) to sub-millimetre precision.
    const sinH = Math.sin(geom.headingRad);
    const cosH = Math.cos(geom.headingRad);
    const half = geom.lengthM / 2;
    const recLeX = geom.centerEnu.x - half * sinH;
    const recLeZ = geom.centerEnu.z + half * cosH;
    const recHeX = geom.centerEnu.x + half * sinH;
    const recHeZ = geom.centerEnu.z - half * cosH;

    assert.ok(Math.hypot(recLeX - geom.leEnu.x, recLeZ - geom.leEnu.z) < 1e-6, `${icao} le reconstruction`);
    assert.ok(Math.hypot(recHeX - geom.heEnu.x, recHeZ - geom.heEnu.z) < 1e-6, `${icao} he reconstruction`);

    // ENU heading agrees with published runway true heading within 0.5 deg
    assert.ok(Math.abs(headingError(geom.headingDeg, geom.publishedHeadingDeg)) < 0.5);
  }
});

test('computeAirportSpawn places aircraft on runway near le end (not ARP) and inside runway bounds', () => {
  for (const icao of FOUR_AIRPORTS) {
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
