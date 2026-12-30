/**
 * UNIT TESTS — Multi-Airport Correctness Pass (Items 2, 3, 4).
 *
 *   node --test "scripts/airport-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { getAirport, normaliseAirportRecord } from '../../../src/environment/airportCatalogue.js';
import {
  IMAGERY_PROVIDERS,
  isWithinConus,
  isWithinAustria,
  resolveFallbackTileUrl,
  selectImageryProvider,
  sampleTileUrlFor,
  probeImageryProvider,
} from '../../../src/environment/imageryProvider.js';
import { buildPatternRoute, loadPatternOnMfd, clearPatternFromMfd } from '../../../src/instructor/patternRoute.js';
import { createInstructorEngine } from '../../../src/instructor/instructorEngine.js';
import { navigation } from '../../../src/navigation/navigationState.js';
import { distanceMeters } from '../../../src/navigation/geo.js';
import { drawMovingMap } from '../../../src/instruments/movingMap.js';
import { T } from '../../../src/simulation/telemetry.js';

const D2R = Math.PI / 180;
const FT2M = 0.3048;

test('imagery provider selects USGS NAIP for CONUS and EOX Sentinel-2 2016 CC BY 4.0 for EGHI', async () => {
  for (const icao of ['KHAF', 'KSQL', 'KPAO']) {
    const ap = getAirport(icao);
    assert.equal(isWithinConus(ap), true, `${icao} should sit inside CONUS bbox`);
    const p = selectImageryProvider(ap);
    assert.equal(p.id, IMAGERY_PROVIDERS.USGS_NAIP.id);
    assert.equal(p.approxResolutionM, 1);
  }

  const eghi = getAirport('EGHI');
  assert.equal(isWithinConus(eghi), false, 'EGHI must not match CONUS NAIP');
  const eghiProvider = selectImageryProvider(eghi);
  assert.equal(eghiProvider.id, IMAGERY_PROVIDERS.EOX_S2_2016.id);
  assert.equal(eghiProvider.license, 'CC BY 4.0');
  assert.equal(eghiProvider.approxResolutionM, 10);
  assert.ok(eghiProvider.url.includes('s2cloudless_3857'), 'must use working WMTS layer s2cloudless_3857');

  const sample = sampleTileUrlFor(eghiProvider, eghi, 13);
  assert.match(sample, /^https:\/\/tiles\.maps\.eox\.at\/wmts\/1\.0\.0\/s2cloudless_3857\/default\/g\/13\/\d+\/\d+\.jpg$/);

  const lowi = getAirport('LOWI');
  assert.equal(isWithinAustria(lowi), true, 'LOWI should sit inside Austria bbox');
  assert.equal(isWithinConus(lowi), false);
  const lowiProvider = selectImageryProvider(lowi);
  assert.equal(lowiProvider.id, IMAGERY_PROVIDERS.BASEMAP_AT.id);
  assert.equal(lowiProvider.license, 'CC BY 4.0');
  assert.ok(lowiProvider.approxResolutionM < 2);
  assert.match(
    sampleTileUrlFor(lowiProvider, lowi, 13),
    /^https:\/\/mapsneu\.wien\.gv\.at\/basemap\/bmaporthofoto30cm\/normal\/google3857\/13\/\d+\/\d+\.jpeg$/,
  );
  assert.equal(
    resolveFallbackTileUrl(lowiProvider, 'https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/0/0/0.jpeg'),
    'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/0/0/0.jpg',
  );
  assert.equal(
    resolveFallbackTileUrl(lowiProvider, 'https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/16/22981/34833.jpeg'),
    null,
  );

  assert.equal(selectImageryProvider(eghi, { preferTerrainOnly: true }).id, 'terrain-only');

  const failProbe = await probeImageryProvider(eghiProvider, eghi, {
    fetchImpl: async () => ({ ok: false, status: 503 }),
  });
  assert.equal(failProbe.ok, false);
  assert.equal(failProbe.provider.id, 'terrain-only');

  const okProbe = await probeImageryProvider(eghiProvider, eghi, {
    fetchImpl: async () => ({ ok: true, status: 200 }),
  });
  assert.equal(okProbe.ok, true);
  assert.equal(okProbe.provider.id, 'eox-s2-2016');
});

test('pattern route and instructor labels adapt geographically to KHAF, KSQL, KPAO, EGHI, and high-elevation fields', () => {
  try {
    for (const icao of ['KHAF', 'KSQL', 'KPAO', 'EGHI']) {
      const ap = getAirport(icao);
      const route = buildPatternRoute(ap);
      assert.equal(route.supported, true, `${icao} should build a supported pattern`);
      assert.equal(route.waypoints.length, 4);
      assert.equal(route.patternAltMslFt, Math.round(ap.fieldElevationFt + 800));
      for (const wp of route.waypoints) {
        const dKm = distanceMeters(ap, wp) / 1000;
        assert.ok(dKm > 0.5 && dKm < 8.0, `${icao} ${wp.ident} should be local (${dKm.toFixed(2)} km)`);
      }

      loadPatternOnMfd(route);
      assert.equal(navigation.plan.length, 5);
      assert.equal(navigation.plan[4].ident, `${icao}${route.runwayIdent}`);

      const eng = createInstructorEngine(ap);
      const t = new Float64Array(T.LENGTH);
      t[T.LAT] = ap.runway.ends.le.latDeg * D2R;
      t[T.LON] = ap.runway.ends.le.lonDeg * D2R;
      t[T.ALT_MSL] = (ap.fieldElevationFt + 3) * FT2M;
      t[T.ALT_AGL] = 3 * FT2M;
      t[T.ON_GROUND] = 0;
      t[T.ALT_AGL] = 810 * FT2M;
      t[T.ALT_MSL] = (ap.fieldElevationFt + 810) * FT2M;
      t[T.HEADING] = route.runwayHeadingDeg * D2R;
      t[T.IAS] = 45;
      t[T.RPM] = 2100;
      t[T.ENGINE_RUNNING] = 1;
      t[T.MASTER_ON] = 1;
      t[T.AVIONICS_ON] = 1;
      t[T.BUS_VOLTS] = 28;
      const ctrl = { throttle: 0.75, mixture: 1, flap: 0, parkingBrake: 0, magnetos: 3, fuelSelector: 3 };
      eng.syncFromState(t, ctrl);
      const out = eng.evaluate(t, ctrl);
      assert.equal(out.stage, 'PATTERN');
      assert.ok(out.stageLabel.startsWith(icao), `expected ${icao} pattern stage label, got "${out.stageLabel}"`);
    }

    // Synthetic 5,280 ft MSL field verifies pattern altitude is field-elevation-relative, not 850 ft MSL
    const highField = normaliseAirportRecord({
      icao: 'KHIGH',
      name: 'High Plateau Municipal',
      latDeg: 39.85,
      lonDeg: -104.67,
      fieldElevationFt: 5280,
      runways: [
        {
          designator: '17/35',
          lengthFt: 5000,
          widthFt: 75,
          surface: 'ASP',
          lighted: true,
          le: { ident: '17', latDeg: 39.85, lonDeg: -104.67, elevFt: 5280, headingDegT: 170 },
          he: { ident: '35', latDeg: 39.8365, lonDeg: -104.6669, elevFt: 5280, headingDegT: 350 },
        },
      ],
    });
    const highRoute = buildPatternRoute(highField);
    assert.equal(highRoute.supported, true);
    assert.equal(highRoute.patternAltMslFt, 5280 + 800);
    const highEng = createInstructorEngine(highField);
    const tHigh = new Float64Array(T.LENGTH);
    tHigh[T.LAT] = highField.runway.ends.le.latDeg * D2R;
    tHigh[T.LON] = highField.runway.ends.le.lonDeg * D2R;
    tHigh[T.ALT_MSL] = (5280 + 300) * FT2M;
    tHigh[T.ALT_AGL] = 300 * FT2M;
    tHigh[T.ON_GROUND] = 0;
    tHigh[T.HEADING] = 170 * D2R;
    tHigh[T.IAS] = 40;
    tHigh[T.ENGINE_RUNNING] = 1;
    tHigh[T.MASTER_ON] = 1;
    tHigh[T.AVIONICS_ON] = 1;
    const ctrl = { throttle: 1, mixture: 1, flap: 0, parkingBrake: 0, magnetos: 3, fuelSelector: 3 };
    highEng.syncFromState(tHigh, ctrl);
    const climbOut = highEng.evaluate(tHigh, ctrl);
    assert.equal(climbOut.stage, 'CLIMB', 'must climb rather than falsely entering pattern at 5580 ft MSL');
    assert.match(climbOut.headline, /6080 ft/);

    // Unsupported airport with missing runway endpoint coordinates disables guidance cleanly
    const badField = { icao: 'KNORWY', fieldElevationFt: 100, runways: [] };
    const badRoute = buildPatternRoute(badField);
    assert.equal(badRoute.supported, false);
    const badEng = createInstructorEngine(badField);
    const badOut = badEng.evaluate(tHigh, ctrl);
    assert.equal(badOut.stage, 'UNSUPPORTED');
    assert.equal(badOut.keyBadge, 'GUIDANCE OFF');
  } finally {
    clearPatternFromMfd();
  }
});

test('movingMap renders active airport ident and local distance instead of hardcoded KHAF', () => {
  clearPatternFromMfd();
  for (const icao of ['KHAF', 'KSQL', 'KPAO', 'EGHI']) {
    const ap = getAirport(icao);
    const texts = [];
    const ctx = {
      save() {},
      restore() {},
      beginPath() {},
      rect() {},
      clip() {},
      fillRect() {},
      arc() {},
      stroke() {},
      translate() {},
      rotate() {},
      moveTo() {},
      lineTo() {},
      closePath() {},
      fill() {},
      setLineDash() {},
      fillText(str) { texts.push(String(str)); },
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      font: '',
      textAlign: 'left',
    };
    const t = new Float64Array(T.LENGTH);
    t[T.LAT] = ap.runway.ends.le.latDeg * D2R;
    t[T.LON] = ap.runway.ends.le.lonDeg * D2R;
    t[T.HEADING] = (ap.runway.headingDeg ?? 0) * D2R;
    t[T.GROUND_SPEED] = 0;

    drawMovingMap(ctx, 0, 0, 358, 364, t, 2.5, ap);
    const joined = texts.join(' | ');
    assert.ok(texts.includes(icao), `expected ARP label ${icao} in drawn strings: ${joined}`);
    const dataBar = texts.find((s) => s.startsWith(`${icao} `));
    assert.ok(dataBar, `expected data bar starting with ${icao}, got: ${joined}`);
    const distMatch = dataBar.match(/(\d+\.\d+)\s+NM/);
    assert.ok(distMatch && Number(distMatch[1]) <= 0.6, `expected local distance <= 0.6 NM, got "${dataBar}"`);
    if (icao !== 'KHAF') {
      assert.ok(!texts.includes('KHAF'), `movingMap at ${icao} must not draw KHAF label`);
    }
  }
});
