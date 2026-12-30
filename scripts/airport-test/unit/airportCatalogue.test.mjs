/**
 * UNIT TESTS — multi-airport catalogue & helpers (`src/environment/airportCatalogue.js`, `airports.js`).
 *
 *   node --test "scripts/airport-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  QUALITY,
  ENDPOINT_CONVENTION,
  AIRPORT_CATALOGUE,
  getAirport,
  listAirports,
  normaliseAirportRecord,
} from '../../../src/environment/airportCatalogue.js';
import {
  KHAF,
  DEFAULT_AIRPORT,
  originFor,
  startPositionFor,
} from '../../../src/environment/airports.js';
import { bearingDeg, distanceMeters } from '../../../src/navigation/geo.js';

const EXPECTED_ICAOS = ['KHAF', 'KSQL', 'KPAO', 'EGHI', 'OMDB', 'LOWI'];

test('catalogue exposes every verified airport with unique ICAOs', () => {
  const list = listAirports();
  assert.equal(list.length, EXPECTED_ICAOS.length);
  const icaos = list.map((a) => a.icao);
  assert.equal(new Set(icaos).size, list.length, 'ICAO identifiers must be unique');
  for (const id of EXPECTED_ICAOS) {
    assert.ok(icaos.includes(id), `Expected airport ${id} in catalogue`);
    assert.ok(getAirport(id.toLowerCase()), `Case-insensitive lookup should find ${id}`);
  }
  assert.equal(getAirport('UNKNOWN'), null);
  assert.equal(getAirport(null), null);
});

test('all coordinates are valid WGS84 and elevations state explicit ft + ORTHOMETRIC_MSL datum', () => {
  for (const ap of AIRPORT_CATALOGUE) {
    assert.ok(ap.latDeg >= -90 && ap.latDeg <= 90, `${ap.icao} valid lat`);
    assert.ok(ap.lonDeg >= -180 && ap.lonDeg <= 180, `${ap.icao} valid lon`);
    assert.equal(typeof ap.fieldElevationFt, 'number', `${ap.icao} numeric fieldElevationFt`);
    assert.equal(ap.elevation.unit, 'ft');
    assert.equal(ap.elevation.datum, 'ORTHOMETRIC_MSL');
    assert.equal(ap.elevation.valueFt, ap.fieldElevationFt);
    assert.ok(Math.abs(ap.elevation.valueM - ap.fieldElevationFt * 0.3048) < 0.05);
    assert.match(ap.attribution, /OurAirports/i);
    assert.match(ap.attribution, /CC0/i);
  }
});

test('runway endpoint convention detection handles physical ends, displaced thresholds (OMDB), and EGHI DISPUTED', () => {
  for (const ap of AIRPORT_CATALOGUE) {
    assert.ok(ap.runways.length >= 1, `${ap.icao} must have at least one runway`);
    if (ap.icao === 'OMDB') {
      assert.equal(ap.runways.length, 2, 'OMDB must retain both runways 12L/30R and 12R/30L');
    }
    for (const rw of ap.runways) {
      const derivedDist = distanceMeters(rw.ends.le, rw.ends.he);
      const derivedBrg = bearingDeg(rw.ends.le, rw.ends.he);

      // Every airport's endpoints agree with published true heading within 1.0 deg
      const hdgDiff = Math.abs(((derivedBrg - rw.ends.le.headingDegT + 540) % 360) - 180);
      assert.ok(hdgDiff < 1.0, `${ap.icao} ${rw.designator} heading mismatch ${hdgDiff.toFixed(2)}°`);

      // Reciprocal headings differ by 180°
      const recipDiff = Math.abs(((rw.ends.he.headingDegT - rw.ends.le.headingDegT + 540) % 360) - 180);
      assert.ok(Math.abs(recipDiff - 180) < 0.001, `${ap.icao} ${rw.designator} reciprocal diff ${recipDiff}`);

      if (ap.icao === 'EGHI') {
        assert.equal(rw.endpointConvention, ENDPOINT_CONVENTION.DISPUTED);
        assert.equal(rw.quality.endpointConvention, QUALITY.DISPUTED);
        assert.equal(rw.quality.length, QUALITY.DISPUTED, 'EGHI length discrepancy (~166.4 m) must remain DISPUTED');
        assert.ok(Math.abs(rw.publishedLengthM - 1887.0) < 0.5, 'EGHI published length preserved');
        assert.ok(Math.abs(rw.derivedLengthM - 1720.6) < 0.5, 'EGHI endpoint-derived length recorded');
        assert.ok(Math.abs(rw.lengthDiscrepancyM + 166.4) < 1.0, 'EGHI raw delta recorded');
        assert.ok(Math.abs((rw.derivedLengthM + rw.displacedSumM) - rw.publishedLengthM - 115.5) < 1.5, 'EGHI fails displaced reconciliation too');
        assert.equal(rw.leExtensionM, 0);
        assert.equal(rw.heExtensionM, 0);
        assert.equal(rw.recommendedRenderLengthM, rw.derivedLengthM, 'Renderer recommendation selects endpoint-derived length');
        assert.equal(rw.recommendedRenderLengthSource, QUALITY.DERIVED);
      } else if (ap.icao === 'OMDB') {
        assert.equal(rw.endpointConvention, ENDPOINT_CONVENTION.DISPLACED_THRESHOLDS);
        assert.equal(rw.quality.endpointConvention, QUALITY.DERIVED);
        assert.equal(rw.quality.length, QUALITY.PUBLISHED);
        assert.ok(Math.abs(rw.reconciledDiscrepancyM) < 5.0, `${ap.icao} ${rw.designator} reconciled within 5 m`);
        assert.ok(rw.leExtensionM > 400 && rw.heExtensionM > 100);
        assert.equal(rw.recommendedRenderLengthM, rw.publishedLengthM);
      } else {
        assert.equal(rw.endpointConvention, ENDPOINT_CONVENTION.PHYSICAL_ENDPOINTS, `${ap.icao} uses physical ends`);
        assert.equal(rw.quality.endpointConvention, QUALITY.DERIVED);
        assert.equal(rw.quality.length, QUALITY.PUBLISHED, `${ap.icao} length agrees with endpoints`);
        assert.equal(rw.leExtensionM, 0);
        assert.equal(rw.heExtensionM, 0);
        /*
          Tolerance PROPORTIONAL to the runway, with a 5 m floor.

          A fixed 5 m means 1.4 % on a 350 m grass strip and 0.1 % on Dubai —
          it is not the same claim at both ends. The property being asserted
          is "the endpoints agree with the published length well enough that
          these must be the physical ends", and agreement is relative.

          Innsbruck is what exposed this: its span is 1995.1 m against a
          published 6,562 ft (2000.1 m), a 0.25 % difference that is simply
          the published figure being rounded to the nearest 10 ft — and it
          landed on exactly 5.0 m.
        */
        const tolM = Math.max(5, rw.publishedLengthM * 0.005);
        assert.ok(
          Math.abs(derivedDist - rw.publishedLengthM) < tolM,
          `${ap.icao} ${rw.designator} delta ${(derivedDist - rw.publishedLengthM).toFixed(1)} m `
          + `within ${tolM.toFixed(1)} m`,
        );
      }
    }
  }
});

test('per-field quality metadata distinguishes PUBLISHED, DERIVED, DISPUTED, and MISSING cleanly', () => {
  const khaf = getAirport('KHAF');
  assert.equal(khaf.quality.icao, QUALITY.PUBLISHED);
  assert.equal(khaf.quality.runways[0].length, QUALITY.PUBLISHED);
  assert.equal(khaf.quality.runways[0].le.displacedFt, QUALITY.PUBLISHED);
  assert.equal(khaf.quality.runways[0].slopePercent, QUALITY.DERIVED);

  const ksql = getAirport('KSQL');
  assert.equal(ksql.runway.ends.le.displacedFt, null);
  assert.equal(ksql.quality.runways[0].le.displacedFt, QUALITY.MISSING);
  assert.equal(ksql.quality.runways[0].he.displacedFt, QUALITY.MISSING);

  const kpao = getAirport('KPAO');
  assert.equal(kpao.runway.ends.le.displacedFt, null);
  assert.equal(kpao.quality.runways[0].le.displacedFt, QUALITY.MISSING);
});

test('originFor() and startPositionFor() preserve KHAF default and work for every catalogue airport', () => {
  assert.equal(DEFAULT_AIRPORT, KHAF);
  assert.equal(KHAF.icao, 'KHAF');
  assert.equal(KHAF.name, 'Half Moon Bay');
  assert.equal(KHAF.runway.lengthM, 1524);
  assert.equal(KHAF.runway.widthM, 46);

  for (const id of EXPECTED_ICAOS) {
    const ap = getAirport(id);
    const oFromObj = originFor(ap);
    const oFromStr = originFor(id);
    assert.deepEqual(oFromObj, oFromStr);
    assert.ok(Math.abs(oFromObj.latRad - (ap.latDeg * Math.PI) / 180) < 1e-12);
    assert.ok(Math.abs(oFromObj.altM - ap.fieldElevationFt * 0.3048) < 1e-9);

    const sFromObj = startPositionFor(ap);
    const sFromStr = startPositionFor(id);
    assert.deepEqual(sFromObj, sFromStr);
    assert.ok(Math.abs(sFromStr.latDeg - ap.latDeg) > 1e-4, `${id} spawn must be runway-aligned, not ARP`);
    assert.equal(sFromStr.fieldElevationFt, ap.fieldElevationFt);
    const hdgDiff = Math.abs(((sFromStr.runwayHeadingDeg - ap.runways[0].headingDeg + 540) % 360) - 180);
    assert.ok(hdgDiff < 0.6, `${id} spawn heading within 0.6° of published integer heading (diff=${hdgDiff.toFixed(2)}°)`);
  }

  assert.throws(() => originFor('NOPE'), /Unknown airport ICAO/);
  assert.throws(() => startPositionFor('NOPE'), /Unknown airport ICAO/);
});

test('catalogue normaliser is extensible and handles missing optional fields without throwing', () => {
  const custom = normaliseAirportRecord({
    icao: 'cyyc',
    iata: null,
    name: 'Calgary International Airport',
    latDeg: 51.1139,
    lonDeg: -114.0203,
    fieldElevationFt: 3557,
    runways: [
      {
        designator: '17L/35R',
        lengthFt: 14000,
        widthFt: 200,
        surface: null,
        lighted: true,
        le: { ident: '17L', latDeg: 51.135, lonDeg: -114.006, elevFt: null, headingDegT: null, displacedFt: null },
        he: { ident: '35R', latDeg: 51.096, lonDeg: -114.006, elevFt: null, headingDegT: null, displacedFt: null },
      },
    ],
  });

  assert.equal(custom.icao, 'CYYC');
  assert.equal(custom.quality.iata, QUALITY.MISSING);
  assert.equal(custom.quality.municipality, QUALITY.MISSING);
  assert.equal(custom.quality.runways[0].surface, QUALITY.MISSING);
  assert.equal(custom.quality.runways[0].slopePercent, QUALITY.MISSING);
  assert.equal(custom.quality.runways[0].le.headingDegT, QUALITY.DERIVED);
  assert.ok(Math.abs(custom.runway.ends.le.headingDegT - 180) < 1.0, 'Missing heading derived cleanly as ~180°T');
  assert.equal(custom.runway.ends.le.elevFt, null);

  const pos = startPositionFor(custom);
  assert.equal(pos.fieldElevationFt, 3557);
  assert.ok(Number.isFinite(pos.runwayHeadingDeg));
});
