/**
 * UNIT TESTS — Phase C Airport Selection view-model & store state contract.
 *
 *   node --test "scripts/airport-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { QUALITY, listAirports, getAirport, normaliseAirportRecord } from '../../../src/environment/airportCatalogue.js';
import {
  buildAirportCards,
  formatSurface,
  formatLocation,
  formatElevation,
  formatRunwayDimensions,
  formatRunwayLighting,
  summariseAirportQuality,
} from '../../../src/app/airportSelectionModel.js';
import { useSimStore } from '../../../src/store/useSimStore.js';

test('buildAirportCards loads every catalogue airport with zero duplication', () => {
  const catalogue = listAirports();
  const cards = buildAirportCards();

  assert.equal(cards.length, catalogue.length);
  /*
    Counted against the catalogue rather than a literal. A hard-coded 5 meant
    that adding Innsbruck failed four tests that had nothing to do with it —
    the count is not the property under test, the one-card-per-airport
    relationship is.
  */
  assert.equal(cards.length, listAirports().length);

  const icaos = cards.map((c) => c.icao);
  assert.equal(new Set(icaos).size, icaos.length, 'no airport appears twice');
  /*
    The ORDER is asserted, because the selection screen presents these as a
    deliberate sequence rather than an arbitrary one — but it is derived from
    the catalogue, so adding a field is a one-line change there and not a
    hunt through the tests.
  */
  assert.deepEqual(icaos, listAirports().map((a) => a.icao));
  assert.ok(icaos.includes('LOWI'), 'Innsbruck is offered');

  for (const card of cards) {
    const src = getAirport(card.icao);
    assert.equal(card.name, src.name);
    assert.equal(card.country, src.country);
    assert.equal(card.elevation.text, `${src.fieldElevationFt.toLocaleString('en-US')} ft MSL`);
    assert.equal(card.runwayDesignator, `RWY ${src.runway.designator}`);
    assert.equal(card.runwayCount, src.runways.length);
    assert.equal(card.imagery?.src, `/images/airports/${src.icao.toLowerCase()}.jpg`);
    assert.ok(card.imagery?.license);
    assert.equal(card.record, src);
  }

  const omdb = cards.find((c) => c.icao === 'OMDB');
  assert.equal(omdb.locationText, 'Dubai, United Arab Emirates');
  assert.equal(omdb.runwayCount, 2);
  assert.ok(omdb.runwayIdent.includes('12L/30R'));
  assert.match(omdb.imagery.license, /CC BY 4\.0/);
});

test('EGHI disputed length is honestly presented and never promoted to PUBLISHED', () => {
  const cards = buildAirportCards();
  const eghi = cards.find((c) => c.icao === 'EGHI');
  assert.ok(eghi);
  assert.equal(eghi.dimensions.quality, QUALITY.DISPUTED);
  assert.match(eghi.dimensions.primary, /1,721 m \(endpoints\)/);
  assert.match(eghi.dimensions.secondary, /6,191 ft \(1,887 m\) published.*unconfirmed/i);
  assert.match(eghi.dimensions.disputedNote, /-166\.4 m/);
  assert.equal(eghi.qualitySummary.status, QUALITY.DISPUTED);

  // KSQL & KPAO have missing displaced thresholds and must not falsely claim full PUBLISHED across all fields
  for (const icao of ['KSQL', 'KPAO']) {
    const c = cards.find((x) => x.icao === icao);
    assert.equal(c.displacedQuality, QUALITY.MISSING);
    assert.notEqual(c.qualitySummary.status, QUALITY.PUBLISHED);
  }
});

test('missing optional fields do not crash card formatting helpers', () => {
  const sparse = normaliseAirportRecord({
    icao: 'test',
    name: 'Test Field',
    latDeg: 12.34,
    lonDeg: -56.78,
    fieldElevationFt: null,
    runways: [
      {
        designator: '09/27',
        lengthFt: null,
        widthFt: null,
        surface: null,
        lighted: null,
        le: { ident: '09', latDeg: 12.34, lonDeg: -56.79, elevFt: null, headingDegT: null, displacedFt: null },
        he: { ident: '27', latDeg: 12.34, lonDeg: -56.77, elevFt: null, headingDegT: null, displacedFt: null },
      },
    ],
  });

  assert.equal(formatLocation(sparse), 'Location unrecorded');
  assert.deepEqual(formatElevation(sparse), { text: '—', detailText: '—', quality: QUALITY.MISSING });
  assert.equal(formatSurface(sparse.runway.surface), 'Unknown');
  assert.equal(formatRunwayLighting(sparse.runway).text, 'Unknown');

  const dims = formatRunwayDimensions(sparse.runway);
  assert.equal(dims.quality, QUALITY.DERIVED);
  assert.match(dims.primary, /derived/);

  const summary = summariseAirportQuality(sparse);
  assert.equal(summary.status, QUALITY.DERIVED);
});

test('useSimStore maintains single ICAO selection state and resolves via getAirport()', () => {
  // Reset store cleanly
  useSimStore.setState({ selectedAirportIcao: null, confirmedAirportIcao: null });

  assert.equal(useSimStore.getState().selectedAirportIcao, null);
  assert.equal(useSimStore.getState().confirmedAirportIcao, null);
  assert.equal(useSimStore.getState().confirmAirport(), null);

  useSimStore.getState().selectAirport('invalid');
  assert.equal(useSimStore.getState().selectedAirportIcao, null);

  useSimStore.getState().selectAirport('ksql');
  assert.equal(useSimStore.getState().selectedAirportIcao, 'KSQL');
  assert.equal(useSimStore.getState().confirmedAirportIcao, null);

  useSimStore.getState().selectAirport('EGHI');
  assert.equal(useSimStore.getState().selectedAirportIcao, 'EGHI');

  const confirmed = useSimStore.getState().confirmAirport();
  assert.equal(confirmed, getAirport('EGHI'));
  assert.equal(useSimStore.getState().confirmedAirportIcao, 'EGHI');
  assert.equal(useSimStore.getState().landingOpen, false);

  useSimStore.getState().openLanding();
  assert.equal(useSimStore.getState().landingOpen, true);
  useSimStore.getState().enterAirportSelection();
  assert.equal(useSimStore.getState().landingOpen, false);
});
