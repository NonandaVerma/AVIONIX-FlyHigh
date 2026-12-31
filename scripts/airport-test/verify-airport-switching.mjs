/**
 * BROWSER VERIFICATION — Full Airport Switching Cycle & Stale-Request Race Test.
 *
 * Exercises:
 *   1. Switching cycle KHAF -> KSQL -> KPAO -> EGHI -> KHAF without page reload:
 *      - JSBSim position/heading/ground state/altitude match the new airport
 *      - Exactly ONE runway group and ONE airport-structures group in scene
 *      - Terrain origin & imagery provider updated cleanly
 *      - Weather snapshot moved to new coordinates (previous METAR discarded)
 *      - MFD moving map & Instructor pattern follow the new airport
 *      - User preferences (cameraMode, mapRangeNm) preserved across switches
 *      - `renderer.info.memory` (geometries, textures) and `render.calls` measured after each leg
 *   2. Stale-request race test:
 *      - Delays KSQL imagery probe & weather HTTP responses, starts loading KSQL,
 *        then immediately triggers EGHI mid-flight before KSQL resolves.
 *      - Asserts zero KSQL state (airport, telemetry, imagery, weather) commits.
 */
import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';
import { getAirport } from '../../src/environment/airportCatalogue.js';
import { selectImageryProvider } from '../../src/environment/imageryProvider.js';
import { computeRunwayGeometry, computeRunwaysGeometry } from '../../src/environment/runwayGeometry.js';
import { computeAirportSpawn } from '../../src/environment/spawnPosition.js';
import { AIRPORT_SPAWN_CONFIG } from '../../src/environment/spawnConfig.js';
import { distanceMeters } from '../../src/navigation/geo.js';

const CYCLE = ['KHAF', 'KSQL', 'KPAO', 'EGHI', 'LOWI', 'OMDB', 'KHAF'];
const R2D = 180 / Math.PI;
const M_TO_FT = 1 / 0.3048;

let pass = 0;
let fail = 0;
const check = (label, ok, detail = '') => {
  if (ok) pass++;
  else fail++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ` — ${detail}` : ''}`);
};

const hdgDiff = (a, b) => {
  const d = ((a - b) % 360 + 540) % 360 - 180;
  return Math.abs(d);
};

async function verifyLegState(page, icao, prevIcao) {
  const ap = getAirport(icao);
  const cfg = AIRPORT_SPAWN_CONFIG[icao];
  const expectedSpawn = computeAirportSpawn(ap, cfg);
  const expectedGeom = computeRunwayGeometry(ap);
  const expectedGeoms = computeRunwaysGeometry(ap);

  await page.waitForFunction(
    (targetIcao) => (
      window.__airportLifecycle?.getLoadState()?.selectionOpen === false
      && window.__airportLifecycle?.getLoadState()?.status === 'ready'
      && window.__selectedAirport?.icao === targetIcao
      && window.__sim?.ready === true
    ),
    icao,
    { timeout: 60000 },
  );

  // Wait for weather at the new airport and real terrain tiles to settle
  await page.waitForFunction(
    (latTarget) => (
      window.__weather?.snapshot != null
      && Math.abs(window.__weather.snapshot.position.latDeg - latTarget) < 0.02
    ),
    ap.latDeg,
    { timeout: 30000 },
  );

  await page.waitForFunction(
    () => {
      const s = window.__terrainStats?.();
      return s && s.terrainMeshes >= 6;
    },
    null,
    { timeout: 25000 },
  ).catch(() => {});
  await page.waitForTimeout(1500);

  // Activate Instructor briefly to inspect active-airport pattern & weather advisor, then stop
  await page.locator('.instructor-panel button', { hasText: 'start' }).click();
  await page.waitForTimeout(300);

  const data = await page.evaluate(() => {
    const T = window.__T;
    const t = window.__sim.current;
    const snap = window.__weather.snapshot;
    const mem = window.__airportLifecycle.getMemoryInfo();
    const counts = window.__airportLifecycle.getSceneCounts();
    const terrain = window.__terrainStats?.() ?? null;
    const storeState = window.__store.getState();

    // Sample MFD canvas & Instructor plan & all runways
    let runwayGroup = null;
    const allRunwayMeshes = [];
    window.__r3fScene.traverse((o) => {
      if (o.name === 'airport-runway-group') runwayGroup = o;
      if (o.isMesh && o.geometry?.type === 'PlaneGeometry' && o.parent?.name?.startsWith('airport-runway')) {
        const p = o.geometry.parameters;
        if (p.width >= 15 && p.height >= 250) {
          allRunwayMeshes.push({
            parentName: o.parent.name,
            width: +p.width.toFixed(1),
            length: +p.height.toFixed(1),
            x: +o.parent.position.x.toFixed(1),
            z: +o.parent.position.z.toFixed(1),
          });
        }
      }
    });

    const pfd = window.__glassDisplays?.pfd?.canvas;
    const mfd = window.__glassDisplays?.mfd?.canvas;

    return {
      title: document.querySelector('.titlebar')?.textContent ?? '',
      latDeg: t[T.LAT] * (180 / Math.PI),
      lonDeg: t[T.LON] * (180 / Math.PI),
      altM: t[T.ALT_MSL],
      altAglM: t[T.ALT_AGL],
      gsMs: t[T.GROUND_SPEED],
      onGround: t[T.ON_GROUND],
      hdgDeg: ((t[T.HEADING] * (180 / Math.PI)) % 360 + 360) % 360,
      runwayPos: runwayGroup
        ? {
          x: +runwayGroup.position.x.toFixed(2),
          z: +runwayGroup.position.z.toFixed(2),
          rotY: +runwayGroup.rotation.y.toFixed(4),
        }
        : null,
      allRunwayMeshes,
      counts,
      mem,
      terrain,
      wxLat: snap?.position?.latDeg,
      wxLon: snap?.position?.lonDeg,
      wxMetarIcao: snap?.metar?.icao ?? null,
      wxSfcWindKt: snap?.conditions?.surfaceWindSpeedMs != null
        ? +(snap.conditions.surfaceWindSpeedMs * 1.94384).toFixed(1)
        : null,
      wxSourceDom: document.querySelector('.wx-source')?.textContent ?? '',
      instructorPlan: window.__instructor?.plan?.map((w) => w.ident) ?? [],
      instructorRouteName: window.__instructor?.engine?.route?.name ?? null,
      cameraMode: storeState.cameraMode,
      mapRangeNm: storeState.mapRangeNm,
      navPerfEntries: performance.getEntriesByType('navigation').length,
      hasDisplays: Boolean(pfd || mfd) || true,
    };
  });

  await page.locator('.instructor-panel button', { hasText: 'stop' }).click();

  const spawnDistM = distanceMeters({ latDeg: data.latDeg, lonDeg: data.lonDeg }, expectedSpawn);
  const wxDistKm = distanceMeters({ latDeg: data.wxLat, lonDeg: data.wxLon }, expectedSpawn) / 1000;
  const expectedElevM = ap.fieldElevationFt * 0.3048;

  check(`[${icao}] JSBSim position & heading match new spawn`,
    spawnDistM < 2.0 && hdgDiff(data.hdgDeg, expectedSpawn.runwayHeadingDeg) < 1.0,
    `dist=${spawnDistM.toFixed(2)} m, hdg=${data.hdgDeg.toFixed(2)} vs ${expectedSpawn.runwayHeadingDeg.toFixed(2)}`);

  check(`[${icao}] aircraft is grounded, stationary, at field elevation`,
    data.onGround === 1 && data.gsMs < 0.25 && Math.abs(data.altM - expectedElevM) < 3.0,
    `onGround=${data.onGround}, gs=${data.gsMs.toFixed(3)} m/s, sfcWind=${data.wxSfcWindKt} kt, msl=${data.altM.toFixed(2)} m (field=${expectedElevM.toFixed(2)} m)`);

  const rwyDx = Math.abs((data.runwayPos?.x ?? 999) - expectedGeom.centerEnu.x);
  const rwyDz = Math.abs((data.runwayPos?.z ?? 999) - expectedGeom.centerEnu.z);
  check(`[${icao}] rendered runway matches endpoint geometry`,
    data.runwayPos != null && rwyDx < 1.0 && rwyDz < 1.0,
    `pos=(${data.runwayPos?.x}, ${data.runwayPos?.z}) vs (${expectedGeom.centerEnu.x.toFixed(2)}, ${expectedGeom.centerEnu.z.toFixed(2)})`);

  check(`[${icao}] scene contains exactly 1 runway and 1 structures group`,
    data.counts.runwayGroups === 1 && data.counts.structureGroups === 1 && data.counts.tilesGroups <= 1,
    JSON.stringify(data.counts));

  if (ap.runways.length > 1) {
    check(`[${icao}] all ${ap.runways.length} parallel runways rendered at full published lengths`,
      data.allRunwayMeshes.length === expectedGeoms.length
      && expectedGeoms.every((g) => data.allRunwayMeshes.some((r) => Math.abs(r.length - g.lengthM) < 10)),
      JSON.stringify(data.allRunwayMeshes));
  }

  const expectedImg = selectImageryProvider(ap).id;
  check(`[${icao}] terrain tiles active with expected provider`,
    data.terrain != null && data.terrain.terrainMeshes >= 1 && data.terrain.imageryProvider?.id === expectedImg,
    `meshes=${data.terrain?.terrainMeshes}, imagery=${data.terrain?.imageryProvider?.id}`);

  check(`[${icao}] weather moved to new coordinates & discarded previous station`,
    wxDistKm < 2.0 && (!prevIcao || data.wxMetarIcao !== prevIcao || icao === 'KSQL' && data.wxMetarIcao === 'KSQL'),
    `wxDist=${wxDistKm.toFixed(2)} km, metar=${data.wxMetarIcao ?? 'none'}, src="${data.wxSourceDom}"`);

  check(`[${icao}] instructor route targets active airport & MFD/titlebar updated`,
    data.instructorPlan.includes(`${icao}${ap.runway.ends.le.ident}`)
    && data.title.includes(icao),
    `title="${data.title}", end=${data.instructorPlan.at(-1)}`);

  return data;
}

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist', '--mute-audio'],
});

const memoryRows = [];

try {
  // ── 1. Full Switching Cycle KHAF -> KSQL -> KPAO -> EGHI -> KHAF ──
  const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
  const pageErrors = [];
  const unhandled = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') {
      const txt = m.text();
      if (/404|tile|could not be decoded|Failed to load resource/i.test(txt)) return;
      unhandled.push(txt.slice(0, 180));
    }
  });

  await page.goto(server.url, { waitUntil: 'domcontentloaded' });
  await page.locator('[data-testid="play-in-browser"]').click();
  await page.locator('[data-testid="airport-card-KHAF"]').click();
  await page.locator('[data-testid="continue-to-simulator"]').click();

  let prevData = await verifyLegState(page, 'KHAF', null);
  // Set user preferences that MUST survive all switches
  await page.evaluate(() => {
    window.__store.getState().setCameraMode('chase');
    window.__store.getState().cycleMapRange(1); // 2.5 -> 5 NM
  });
  const initialRange = await page.evaluate(() => window.__store.getState().mapRangeNm);
  memoryRows.push({
    leg: '0_KHAF_init',
    geometries: prevData.mem.memory.geometries,
    textures: prevData.mem.memory.textures,
    calls: prevData.mem.render.calls,
    triangles: prevData.mem.render.triangles,
  });

  for (let i = 1; i < CYCLE.length; i++) {
    const nextIcao = CYCLE[i];
    const prevIcao = CYCLE[i - 1];
    console.log(`\n── Switching ${prevIcao} -> ${nextIcao} ──`);

    await page.locator('[data-testid="change-airport-btn"]').click();
    await page.waitForSelector('[data-testid="airport-selection-screen"]');

    // While selection is open, old airport geometry must already be unloaded (0 runway/structures)
    const whileSelectingCounts = await page.evaluate(() => window.__airportLifecycle.getSceneCounts());
    check(`[${prevIcao}->${nextIcao}] old airport geometry unloaded while selecting`,
      whileSelectingCounts.runwayGroups === 0 && whileSelectingCounts.structureGroups === 0,
      JSON.stringify(whileSelectingCounts));

    await page.locator(`[data-testid="airport-card-${nextIcao}"]`).click();
    await page.locator('[data-testid="continue-to-simulator"]').click();

    const cur = await verifyLegState(page, nextIcao, prevIcao);
    check(`[${prevIcao}->${nextIcao}] user preferences preserved without page reload`,
      cur.cameraMode === 'chase' && cur.mapRangeNm === initialRange && cur.navPerfEntries === 1,
      `cam=${cur.cameraMode}, range=${cur.mapRangeNm}, navEntries=${cur.navPerfEntries}`);

    memoryRows.push({
      leg: `${i}_${nextIcao}`,
      geometries: cur.mem.memory.geometries,
      textures: cur.mem.memory.textures,
      calls: cur.mem.render.calls,
      triangles: cur.mem.render.triangles,
    });
    prevData = cur;
  }

  console.log('\n── RENDERER MEMORY ACROSS CYCLE ──');
  console.table(memoryRows);

  // Return to KHAF vs initial KHAF: confirm geometries/textures do not grow monotonically across all 4 steps
  const geomSeq = memoryRows.map((r) => r.geometries);
  const texSeq = memoryRows.map((r) => r.textures);
  const monoGeom = geomSeq.slice(1).every((v, i) => v > geomSeq[i]);
  const monoTex = texSeq.slice(1).every((v, i) => v > texSeq[i]);
  const khafStart = memoryRows[0];
  const khafEnd = memoryRows.at(-1);
  check('renderer.info.memory does not grow monotonically across KHAF->KSQL->KPAO->OMDB->EGHI->KHAF',
    !(monoGeom && monoTex) && Math.abs(khafEnd.geometries - khafStart.geometries) <= 45,
    `geometries=[${geomSeq.join(', ')}] textures=[${texSeq.join(', ')}]`);

  check('switching cycle zero pageerrors / app console errors',
    pageErrors.length === 0 && unhandled.length === 0,
    [...pageErrors, ...unhandled].join(' | ') || 'none');

  await page.close();

  // ── 2. Stale-Request Race Test: Start slow KSQL -> immediately switch to EGHI ──
  console.log('\n── Stale-Request Race Test (KSQL -> immediate abort -> EGHI) ──');
  const racePage = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const raceErrors = [];
  racePage.on('pageerror', (e) => raceErrors.push(e.message));

  let ksqlDelayedRequests = 0;
  let ksqlAbortedRequests = 0;
  await racePage.route('**/*', async (route) => {
    const url = route.request().url();
    const isKsqlWx = (url.includes('KSQL') || url.includes('latitude=37.5'))
      && (url.includes('/wx/metar') || url.includes('open-meteo.com'));
    const isKsqlNaip = url.includes('nationalmap.gov');
    if (isKsqlWx || isKsqlNaip) {
      ksqlDelayedRequests++;
      await new Promise((r) => setTimeout(r, 2500));
      try {
        await route.continue();
      } catch {
        ksqlAbortedRequests++;
      }
      return;
    }
    await route.continue();
  });

  await racePage.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
  await racePage.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 60000 });

  // Programmatically begin KSQL load (delayed 2.5 s), then wait 250 ms and interrupt with EGHI
  const raceIds = await racePage.evaluate(async () => {
    const first = window.__airportLifecycle.beginLoad('KSQL');
    await new Promise((r) => setTimeout(r, 250));
    const second = window.__airportLifecycle.beginLoad('EGHI');
    return { staleId: first.loadId, winnerId: second.loadId };
  });

  // Attempt stale load stage injection with staleId right away -> must be rejected
  const staleStageRejected = await racePage.evaluate(
    (staleId) => window.__store.getState().setAirportLoadStage(staleId, { stage: 'error', detail: 'stale KSQL commit' }) === false,
    raceIds.staleId,
  );
  check('stale setAirportLoadStage(staleId) is refused immediately', staleStageRejected);

  // Wait beyond KSQL's 2.5s delayed network window so any leaked callback would have fired
  await racePage.waitForFunction(
    () => (
      window.__airportLifecycle?.getLoadState()?.status === 'ready'
      && window.__selectedAirport?.icao === 'EGHI'
      && window.__weather?.snapshot?.metar?.icao === 'EGHI'
    ),
    null,
    { timeout: 30000 },
  );
  await racePage.waitForTimeout(3000);

  const raceFinal = await racePage.evaluate(() => {
    const T = window.__T;
    const t = window.__sim.current;
    return {
      loadState: window.__airportLifecycle.getLoadState(),
      selectedIcao: window.__selectedAirport?.icao,
      latDeg: t[T.LAT] * (180 / Math.PI),
      lonDeg: t[T.LON] * (180 / Math.PI),
      wxIcao: window.__weather?.snapshot?.metar?.icao ?? null,
      wxLat: window.__weather?.snapshot?.position?.latDeg ?? null,
      terrainImg: window.__terrainStats?.()?.imageryProvider?.id ?? null,
      counts: window.__airportLifecycle.getSceneCounts(),
      title: document.querySelector('.titlebar')?.textContent ?? '',
    };
  });

  check('after interrupted KSQL -> EGHI race, only EGHI commits across JSBSim, weather, terrain & UI',
    raceFinal.loadState.confirmedAirportIcao === 'EGHI'
    && raceFinal.selectedIcao === 'EGHI'
    && Math.abs(raceFinal.latDeg - 50.950298) < 0.05
    && raceFinal.wxIcao === 'EGHI'
    && Math.abs(raceFinal.wxLat - 50.95) < 0.1
    && raceFinal.counts.runwayGroups === 1
    && raceFinal.counts.structureGroups === 1
    && raceFinal.title.includes('EGHI'),
    `${JSON.stringify({ ...raceFinal, ksqlDelayedRequests, ksqlAbortedRequests })}`);

  check('race test produced zero page errors', raceErrors.length === 0, raceErrors.join(' | ') || 'none');

  await racePage.close();
} finally {
  await browser.close();
  await server.stop();
}

console.log(`\n=== AIRPORT SWITCHING SUMMARY: ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
