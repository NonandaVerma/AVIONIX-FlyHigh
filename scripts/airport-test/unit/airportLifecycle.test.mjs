import test from 'node:test';
import assert from 'node:assert/strict';

import { useSimStore } from '../../../src/store/useSimStore.js';
import { WeatherEngine } from '../../../src/weather/weatherEngine.js';
import { QUALITY } from '../../../src/weather/constants.js';
import { normaliseMetar } from '../../../src/weather/providers/aviationWeatherProvider.js';
import { navigation } from '../../../src/navigation/navigationState.js';
import { createWeatherAdvisor } from '../../../src/weather/weatherAdvisor.js';

function fakeGrid(nowMs) {
  return {
    lastError: null,
    async ensure() {},
    resolve() {
      return {
        corners: [{
          weight: 1,
          ageMs: 0,
          column: {
            timesMs: [nowMs - 1800000, nowMs + 1800000],
            quality: QUALITY.FORECAST,
            surface: Array(2).fill({
              tempK: 288, dewPointK: 280, pressureMslPa: 101325, rh: 70,
              wind: { u: 2, v: 1 }, gustMs: 4, cloud: { total: 0.2, low: 0.2, mid: 0, high: 0 },
              visibilityM: 16000, precipMm: 0, capeJkg: 0,
            }),
            levels: [{ hPa: 1000, series: Array(2).fill({ altM: 100, tempK: 288, wind: { u: 2, v: 1 }, rh: 70, cloudCover: 0.2 }) }],
          },
        }],
      };
    },
  };
}

test('useSimStore increments loadGeneration on switch/confirm, preserves preferences, and rejects stale stages', () => {
  const s0 = useSimStore.getState();
  s0.setCameraMode('cockpit');
  s0.cycleMapRange(1); // 2.5 -> 5
  const prefCam = useSimStore.getState().cameraMode;
  const prefRange = useSimStore.getState().mapRangeNm;

  const first = useSimStore.getState().beginAirportLoad('KSQL');
  assert.equal(first.airport.icao, 'KSQL');
  const g1 = first.loadId;
  assert.equal(useSimStore.getState().confirmedAirportIcao, 'KSQL');
  assert.equal(useSimStore.getState().selectionOpen, false);

  useSimStore.getState().requestAirportSwitch();
  assert.equal(useSimStore.getState().confirmedAirportIcao, null, 'unloads previous airport immediately');
  assert.equal(useSimStore.getState().selectionOpen, true);
  assert.ok(useSimStore.getState().loadGeneration > g1);

  const second = useSimStore.getState().beginAirportLoad('EGHI');
  assert.equal(second.airport.icao, 'EGHI');
  const g2 = second.loadId;
  assert.ok(g2 > g1 + 1);

  // Stale progress update from g1 must be refused
  const staleAccepted = useSimStore.getState().setAirportLoadStage(g1, { stage: 'error', detail: 'stale KSQL error' });
  assert.equal(staleAccepted, false);
  assert.equal(useSimStore.getState().airportLoadState.loadId, g2);

  // User preferences stay untouched across airport switches
  assert.equal(useSimStore.getState().cameraMode, prefCam);
  assert.equal(useSimStore.getState().mapRangeNm, prefRange);
});

test('WeatherEngine rejects stale in-flight ticks after relocate(airportB, loadB)', async () => {
  const nowMs = 1767268800000;
  const obsSec = Math.floor((nowMs - 300000) / 1000);
  let resolveSlowA;
  const slowAPromise = new Promise((r) => { resolveSlowA = r; });

  const ksql = { icao: 'KSQL', latDeg: 37.51313, lonDeg: -122.250838 };
  const eghi = { icao: 'EGHI', latDeg: 50.950298, lonDeg: -1.3568 };

  const engine = new WeatherEngine({
    now: () => nowMs,
    grid: fakeGrid(nowMs),
    activeAirport: ksql,
    fetchMetarByIdImpl: async (icao) => {
      if (icao === 'KSQL') {
        await slowAPromise;
        return [normaliseMetar({ icaoId: 'KSQL', lat: 37.51313, lon: -122.250838, elev: 2, obsTime: obsSec, altim: 1018 }, nowMs)];
      }
      return [normaliseMetar({ icaoId: 'EGHI', lat: 50.950298, lon: -1.3568, elev: 13, obsTime: obsSec, altim: 1011 }, nowMs)];
    },
    fetchMetarsImpl: async () => [],
    fetchAdvisoriesImpl: async () => [],
  });

  // Start slow tick for loadId 1 (KSQL)
  const tickA = engine.tick(
    { latDeg: ksql.latDeg, lonDeg: ksql.lonDeg, altMslM: 5, altAglM: 1, simTimeSec: 0 },
    { loadId: 1 },
  );

  // Relocate cleanly to EGHI (loadId 2) BEFORE KSQL resolves
  engine.relocate(eghi, 2);
  assert.equal(engine.snapshot, null, 'relocate clears previous snapshot immediately');

  const snapB = await engine.tick(
    { latDeg: eghi.latDeg, lonDeg: eghi.lonDeg, altMslM: 15, altAglM: 1, simTimeSec: 0 },
    { loadId: 2 },
  );
  assert.equal(snapB.metar?.icao, 'EGHI');

  // Now release the slow KSQL response — must NEVER overwrite EGHI
  resolveSlowA();
  const lateA = await tickA;
  assert.equal(lateA, null, 'superseded tick returns null and never commits');
  assert.equal(engine.snapshot?.metar?.icao, 'EGHI', 'EGHI snapshot remains intact');
});

test('navigation.reset() and weatherAdvisor.reset() clear state cleanly on airport switch', () => {
  navigation.addWaypoint('KHAF');
  navigation.activateDirectTo('KSQL');
  assert.equal(navigation.plan.length, 1);
  assert.equal(navigation.directTo?.icao ?? navigation.directTo?.ident, 'KSQL');

  navigation.reset();
  assert.equal(navigation.plan.length, 0);
  assert.equal(navigation.directTo, null);

  let now = 0;
  const advisor = createWeatherAdvisor({ now: () => now });
  const r1 = advisor.evaluate({
    fallback: false, stale: false, quality: 'OBSERVED', flightCategory: 'VFR',
    dataAgeMs: 0, hazards: [],
    runway: { crossAbsMs: 12, gustCrossAbsMs: 12, headwindMs: 1, fromLeft: true, crosswindMs: -12, angleOffDeg: -90 },
    conditions: { surfaceWindSpeedMs: 12, surfaceGustMs: null, shearKtPer1000ft: 0 },
  }, { onGround: true });
  assert.equal(r1.advisories.find((a) => /crosswind/i.test(a.label)).isNew, true);

  advisor.reset();
  now += 1000;
  const r2 = advisor.evaluate({
    fallback: false, stale: false, quality: 'OBSERVED', flightCategory: 'VFR',
    dataAgeMs: 0, hazards: [],
    runway: { crossAbsMs: 12, gustCrossAbsMs: 12, headwindMs: 1, fromLeft: true, crosswindMs: -12, angleOffDeg: -90 },
    conditions: { surfaceWindSpeedMs: 12, surfaceGustMs: null, shearKtPer1000ft: 0 },
  }, { onGround: true });
  assert.equal(r2.advisories.find((a) => /crosswind/i.test(a.label)).isNew, true,
    'after reset on switch, genuine warning is surfaced as new rather than repeat-suppressed');
});
