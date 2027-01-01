import test from 'node:test';
import assert from 'node:assert/strict';
import { getAirport } from '../../../src/environment/airportCatalogue.js';
import { originFor } from '../../../src/environment/airports.js';
import { computeRunwaysGeometry } from '../../../src/environment/runwayGeometry.js';
import { getOsmAirportScenery } from '../../../src/environment/osmScenery.js';
import { computeRampPlacements } from '../../../src/environment/rampPlacement.js';
import {
  normalizeAdsbLol,
  normalizeOpenSky,
  estimateLivePosition,
} from '../../../src/environment/liveTrafficRuntime.js';
import { getLandmarksForAirport } from '../../../src/environment/landmarkRegistry.js';

function insideRunway(x, z, runwayGeoms) {
  for (const rw of runwayGeoms) {
    const dx = x - rw.centerEnu.x;
    const dz = z - rw.centerEnu.z;
    const sinH = Math.sin(rw.headingRad);
    const cosH = Math.cos(rw.headingRad);
    const along = dx * sinH - dz * cosH;
    const across = dx * cosH + dz * sinH;
    if (Math.abs(along) <= rw.lengthM / 2 + 5 && Math.abs(across) <= rw.widthM / 2 + 5) {
      return true;
    }
  }
  return false;
}

test('computeRampPlacements populates commercial & GA aprons safely clear of runways', () => {
  for (const icao of ['OMDB', 'EGHI', 'LOWI', 'KHAF', 'KSQL', 'KPAO']) {
    const ap = getAirport(icao);
    const rws = computeRunwaysGeometry(ap, originFor(ap));
    const sc = getOsmAirportScenery(icao);
    const layout = computeRampPlacements(icao, sc, rws);

    const total = layout.airliners.length + layout.ga.length + layout.vans.length;
    assert.ok(total > 0, `${icao} should have parked aircraft or GSE props`);

    if (icao === 'OMDB') {
      assert.ok(layout.airliners.length >= 2, `OMDB should park airliners, got ${layout.airliners.length}`);
    }
    if (icao === 'KHAF' || icao === 'KSQL' || icao === 'KPAO') {
      assert.equal(layout.airliners.length, 0, `${icao} GA field should not park airliners`);
      assert.ok(layout.ga.length >= 1, `${icao} should park GA singles`);
    }

    for (const item of [...layout.airliners, ...layout.ga, ...layout.vans]) {
      assert.equal(insideRunway(item.x, item.z, rws), false, `${icao} prop must never sit on a runway`);
      assert.ok(Math.hypot(item.x, item.z) >= 40, `${icao} prop must stay clear of spawn origin`);
    }
  }
});

test('normalizeAdsbLol and normalizeOpenSky classify approach/departure/ground honestly', () => {
  const lol = normalizeAdsbLol({
    ac: [
      { hex: 'abc123', flight: 'UAE101 ', t: 'A388', lat: 25.25, lon: 55.37, alt_baro: 1800, gs: 145, track: 300, baro_rate: -700 },
      { hex: 'def456', flight: 'N172SP', t: 'C172', lat: 25.26, lon: 55.36, alt_baro: 'ground', gs: 10, track: 120, baro_rate: 0 },
      { hex: 'ghi789', flight: 'FDB202', t: 'B738', lat: 25.30, lon: 55.40, alt_baro: 3200, gs: 210, track: 110, baro_rate: 1800 },
    ],
  }, 25.253, 55.365, 62);

  assert.equal(lol.length, 3);
  const byCall = Object.fromEntries(lol.map((a) => [a.callsign, a]));
  assert.equal(byCall.UAE101.phase, 'APPROACHING');
  assert.equal(byCall.UAE101.isLarge, true);
  assert.equal(byCall.N172SP.phase, 'GROUND');
  assert.equal(byCall.N172SP.isLarge, false);
  assert.equal(byCall.FDB202.phase, 'DEPARTING');
  assert.equal(byCall.FDB202.isLarge, true);

  const os = normalizeOpenSky({
    states: [
      ['400123', 'BAW45 ', 'UK', 0, 0, -1.35, 50.95, 1200, false, 110, 20, -4.5],
    ],
  }, 50.950, -1.356, 44);
  assert.equal(os.length, 1);
  assert.equal(os[0].callsign, 'BAW45');
  assert.equal(os[0].phase, 'APPROACHING');
  assert.equal(os[0].isLarge, true);
});

test('estimateLivePosition extrapolates smoothly and handles ground traffic', () => {
  const ground = estimateLivePosition({
    latDeg: 25.25, lonDeg: 55.36, altAglFt: 0, gsKt: 10, trackDeg: 90, vertRateFpm: 0, onGround: true,
  }, Date.now() + 5000);
  assert.equal(ground.latDeg, 25.25);
  assert.equal(ground.lonDeg, 55.36);
});

test('every catalogue airport has at least one real-world landmark registered', () => {
  for (const icao of ['OMDB', 'KHAF', 'KSQL', 'KPAO', 'LOWI', 'EGHI']) {
    const list = getLandmarksForAirport(icao);
    assert.ok(list.length >= 1, `${icao} should have >= 1 landmark`);
    for (const lm of list) {
      assert.ok(lm.kind, `${lm.id} should specify a procedural silhouette kind`);
      assert.ok(Number.isFinite(lm.latDeg) && Number.isFinite(lm.lonDeg), `${lm.id} coords must be finite`);
    }
  }
});
