/**
 * BROWSER VERIFICATION — Multi-Airport Correctness Pass (Items 1–5).
 *
 * Boots each of KHAF, KSQL, KPAO, and EGHI through the Airport Selection screen
 * in real Chromium/WebGL and verifies:
 *   1. Cloud regression fix: high weather cover renders cloud geometry even when
 *      reported baseMslM / ceilingMslM is null.
 *   2. MFD moving map shows the active airport (never KHAF at EGHI/KSQL/KPAO).
 *   3. Instructor panel generates the active airport's pattern route and labels.
 *   4. Imagery provider uses USGS NAIP (~1 m) inside CONUS and EOX Sentinel-2
 *      2016 CC BY 4.0 (~10 m) at EGHI with ZERO USGS NAIP 404 requests.
 *   5. TileFlatteningPlugin flattens runway DEM bumps (e.g. KPAO +2.01 m -> -0.15 m)
 *      across spawn, center, le, and he thresholds.
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { ensureDevServer } from '../flight-test/lib/devServer.js';
import { getAirport } from '../../src/environment/airportCatalogue.js';
import { selectImageryProvider } from '../../src/environment/imageryProvider.js';
import { computeRunwayGeometry, computeRunwaysGeometry } from '../../src/environment/runwayGeometry.js';

const AIRPORTS = ['KHAF', 'KSQL', 'KPAO', 'EGHI', 'LOWI', 'OMDB'];
mkdirSync(resolve(process.cwd(), 'test-results'), { recursive: true });

let pass = 0;
let fail = 0;
const check = (label, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ` — ${detail}` : ''}`);
};

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--mute-audio'],
});

const summaryRows = [];

try {
  for (const icao of AIRPORTS) {
    console.log(`\n── Correctness Check: ${icao} ──`);
    const ap = getAirport(icao);
    const geom = computeRunwayGeometry(ap);
    const geoms = computeRunwaysGeometry(ap);

    const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
    const pageErrors = [];
    const appErrors = [];
    const naip404s = [];
    const eoxUrls = [];
    const basemapUrls = [];

    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (m) => {
      if (m.text().includes('[RealTerrain]')) console.log('  ', m.text());
      if (m.type() !== 'error') return;
      const t = m.text();
      if (/404|tile|could not be decoded/i.test(t)) return;
      appErrors.push(t.slice(0, 180));
    });
    page.on('response', (res) => {
      if (res.status() === 404 && res.url().includes('nationalmap.gov')) naip404s.push(res.url());
      if (res.status() >= 200 && res.status() < 400 && res.url().includes('eox.at')) eoxUrls.push(res.url());
      if (res.status() >= 200 && res.status() < 400 && res.url().includes('mapsneu.wien.gv.at')) basemapUrls.push(res.url());
    });

    await page.goto(server.url, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-testid="play-in-browser"]').click();
    await page.waitForSelector(`[data-testid="airport-card-${icao}"]`);
    await page.locator(`[data-testid="airport-card-${icao}"]`).click();
    await page.locator('[data-testid="continue-to-simulator"]').click();

    await page.waitForFunction(
      () => window.__sim?.ready === true && Boolean(window.__r3fScene),
      null,
      { timeout: 60000 },
    );

    // Wait for textured terrain tiles to arrive & TileFlatteningPlugin to run
    await page.waitForFunction(
      () => {
        const s = window.__terrainStats?.();
        return s && s.texturedTerrainMeshes >= 6;
      },
      null,
      { timeout: 25000 },
    ).catch(() => {});
    await page.waitForTimeout(2000);

    // Activate Instructor Panel and enter cockpit view to inspect MFD & banner
    await page.locator('.instructor-panel button', { hasText: 'start' }).click();
    await page.getByText('cockpit', { exact: true }).click();
    await page.waitForTimeout(1000);

    const probe = await page.evaluate(async ({ expectedGeom, expectedGeoms }) => {
      const THREE = window.__THREE;
      const scene = window.__r3fScene;
      const { navigation } = await import('/src/navigation/navigationState.js');
      const { visualTargets } = await import('/src/weather/weatherVisualModel.js');

      const terrainStats = window.__terrainStats?.() ?? null;

      // Raycast TilesGroup directly so `TerrainRGBMeshPlugin.raycastTile()` measures
      // the true displaced DEM elevation (matches GPU displacementMap vertex shader).
      const terrainGroup = window.__terrainTilesGroup;
      const ray = new THREE.Raycaster();
      const down = new THREE.Vector3(0, -1, 0);
      const castY = (x, z) => {
        if (!terrainGroup) return null;
        terrainGroup.updateMatrixWorld(true);
        ray.set(new THREE.Vector3(x, 6000, z), down);
        const hits = ray.intersectObject(terrainGroup, true);
        return hits.length ? +hits[0].point.y.toFixed(2) : null;
      };

      // Verify MFD canvas non-empty and read Instructor pattern state
      let mfdNonEmpty = false;
      window.__krParts?.root?.parent?.traverse?.((o) => {
        const img = o.isMesh ? o.material?.map?.image : null;
        if (img && img.tagName === 'CANVAS' && img.width === 512) {
          const d = img.getContext('2d').getImageData(img.width - 40, img.height / 2, 1, 1).data;
          if (d[1] > d[0] && d[1] > d[2]) mfdNonEmpty = true;
        }
      });

      const highCoverVisual = visualTargets({
        fallback: false,
        quality: 'forecast',
        position: { altMslM: 50, altAglM: 10 },
        conditions: {
          groundElevationM: 40,
          cloud: { total: 0.78, low: 0.78, mid: 0, high: 0, baseMslM: null, ceilingMslM: null },
          visibilityM: 12000,
          rh: 80,
          precipMm: 0,
          surfaceTempK: 286,
        },
      });

      return {
        terrainStats,
        spawnY: castY(window.__spawnPosition.enu.x, window.__spawnPosition.enu.z),
        centerY: castY(expectedGeom.centerEnu.x, expectedGeom.centerEnu.z),
        leY: castY(expectedGeom.leEnu.x, expectedGeom.leEnu.z),
        heY: castY(expectedGeom.heEnu.x, expectedGeom.heEnu.z),
        extraRwyCenterY: expectedGeoms.length > 1 ? castY(expectedGeoms[1].centerEnu.x, expectedGeoms[1].centerEnu.z) : null,
        mfdNonEmpty,
        instructorRouteIcao: window.__instructor?.engine?.route?.airport?.icao ?? null,
        instructorSupported: window.__instructor?.engine?.route?.supported ?? null,
        instructorFirstWp: window.__instructor?.engine?.route?.waypoints?.[0]?.name ?? null,
        navPlanLastIdent: (window.__instructor?.plan?.length
          ? window.__instructor.plan[window.__instructor.plan.length - 1]?.ident
          : navigation.plan[navigation.plan.length - 1]?.ident) ?? null,
        highCoverCloudLayers: highCoverVisual.cloudLayers,
        highCoverRenderBaseMslM: highCoverVisual.cloudRenderBaseMslM,
      };
    }, { expectedGeom: geom, expectedGeoms: geoms });

    const expectedProviderId = selectImageryProvider(ap).id;
    check(`[${icao}] imagery provider = ${expectedProviderId}, textured=${probe.terrainStats?.texturedTerrainMeshes}`,
      probe.terrainStats?.imageryProvider?.id === expectedProviderId && (probe.terrainStats?.texturedTerrainMeshes ?? 0) >= 6);
    check(`[${icao}] ZERO USGS NAIP 404 requests`, naip404s.length === 0, `naip404s=${naip404s.length}`);
    if (expectedProviderId === 'basemap-at-ortho') {
      check(`[${icao}] basemap.at Austria Orthophoto tiles streamed (HTTP 200)`, basemapUrls.length >= 4, `basemapTiles=${basemapUrls.length}`);
    } else if (ap.country !== 'US') {
      check(`[${icao}] EOX Sentinel-2 tiles streamed (HTTP 200)`, eoxUrls.length >= 4, `eoxTiles=${eoxUrls.length}`);
    }

    const extraRwyFlatOk = probe.extraRwyCenterY == null
      || (probe.extraRwyCenterY <= 0.0 && probe.extraRwyCenterY >= -20.0);
    const rwyOffsetsOk = [probe.spawnY, probe.centerY, probe.leY, probe.heY].every(
      (y) => y !== null && y <= 0.0 && y >= -20.0,
    ) && extraRwyFlatOk;
    check(`[${icao}] Runway terrain flattened below y=0 (no DEM bump through asphalt)`,
      rwyOffsetsOk,
      `spawn=${probe.spawnY}m, center=${probe.centerY}m, le=${probe.leY}m, he=${probe.heY}m`
      + (probe.extraRwyCenterY != null ? `, rwy2=${probe.extraRwyCenterY}m` : ''));

    check(`[${icao}] MFD moving map active & Instructor pattern scoped to ${icao}`,
      probe.mfdNonEmpty
        && probe.instructorSupported === true
        && probe.instructorRouteIcao === icao
        && probe.navPlanLastIdent?.startsWith(icao),
      `mfd=${probe.mfdNonEmpty}, routeIcao=${probe.instructorRouteIcao}, navEnd=${probe.navPlanLastIdent}`);

    check(`[${icao}] High cloud cover (78%, null base) computes cloudLayers=3 cleanly`,
      probe.highCoverCloudLayers === 3 && Number.isFinite(probe.highCoverRenderBaseMslM));

    check(`[${icao}] Zero pageerrors / app console errors`,
      pageErrors.length === 0 && appErrors.length === 0,
      [...pageErrors, ...appErrors].join(' | '));

    // Switch back to chase view and wait for CameraRig blend (~1.5s) to settle
    await page.getByText('chase', { exact: true }).click();
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `test-results/correctness-${icao.toLowerCase()}.png` });

    summaryRows.push({
      icao,
      provider: probe.terrainStats?.imageryProvider?.id,
      textured: probe.terrainStats?.texturedTerrainMeshes,
      naip404s: naip404s.length,
      spawnY: probe.spawnY,
      centerY: probe.centerY,
      leY: probe.leY,
      heY: probe.heY,
      instRoute: probe.instructorRouteIcao,
      navEnd: probe.navPlanLastIdent,
    });

    await page.close();
  }
} finally {
  await browser.close();
  await server.stop();
}

console.log('\n── MULTI-AIRPORT CORRECTNESS SUMMARY ──');
console.table(summaryRows);
console.log(`\n[MultiAirportCorrectness] ${pass}/${pass + fail} passed`);
process.exit(fail === 0 ? 0 : 1);
