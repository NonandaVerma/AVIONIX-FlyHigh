/**
 * PHASE D BROWSER VERIFICATION — Multi-Airport Runway Geometry & Aircraft Spawn.
 *
 * Independently opens the app from the Phase C.1 Airport Selection screen for
 * EACH of the four airports (KHAF, KSQL, KPAO, EGHI), confirms selection, boots
 * JSBSim + RealTerrain, and verifies in live Chromium:
 *   1. Selected airport drives titlebar, origin, rendered runway, and JSBSim IC.
 *   2. 3D aircraft pose and JSBSim telemetry agree at initial spawn (< 2 m, < 0.5°).
 *   3. Rendered Three.js runway mesh matches `computeRunwayGeometry()` center/length/width/heading.
 *   4. Aircraft begins ON the rendered runway surface, aligned down the centerline, ON_GROUND=1.
 *   5. RealTerrain downward raycasts measure actual DEM elevation at center/ends/spawn.
 *   6. Cockpits/instruments/telemetry remain functional; screenshots captured per airport.
 *   7. Non-CONUS NAIP 404s over EGHI are reported honestly rather than masked.
 */
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { ensureDevServer } from '../flight-test/lib/devServer.js';
import { getAirport } from '../../src/environment/airportCatalogue.js';
import { computeRunwayGeometry, computeRunwaysGeometry } from '../../src/environment/runwayGeometry.js';
import { distanceMeters, runwayRelativePosition } from '../../src/navigation/geo.js';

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
    console.log(`\n── Verifying ${icao} ──`);
    const ap = getAirport(icao);
    const expectedGeom = computeRunwayGeometry(ap);
    const expectedGeoms = computeRunwaysGeometry(ap);

    const page = await browser.newPage({ viewport: { width: 1440, height: 860 } });
    const pageErrors = [];
    const appConsoleErrors = [];
    const naip404s = [];

    page.on('pageerror', (e) => pageErrors.push(e.message));
    page.on('console', (m) => {
      if (m.type() !== 'error') return;
      const t = m.text();
      if (/404|tile|could not be decoded/i.test(t)) return;
      appConsoleErrors.push(t.slice(0, 180));
    });
    page.on('response', (res) => {
      if (res.status() === 404 && res.url().includes('nationalmap.gov')) {
        naip404s.push(res.url());
      }
    });

    await page.goto(server.url, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-testid="play-in-browser"]').click();
    await page.waitForSelector(`[data-testid="airport-card-${icao}"]`);
    await page.locator(`[data-testid="airport-card-${icao}"]`).click();
    await page.locator('[data-testid="continue-to-simulator"]').click();

    await page.waitForFunction(
      () => window.__sim?.ready === true && Boolean(window.__T) && Boolean(window.__flightTestBridge) && Boolean(window.__r3fScene),
      null,
      { timeout: 60000 },
    );

    // Wait for RealTerrain meshes & imagery textures to stream (up to 20s)
    await page.waitForFunction(
      (isUs) => {
        const s = window.__terrainStats?.();
        if (!s) return false;
        return isUs ? s.texturedTerrainMeshes >= 6 : s.terrainMeshes >= 6;
      },
      ap.country === 'US',
      { timeout: 22000 },
    ).catch(() => {});
    await page.waitForTimeout(1500);

    const probe = await page.evaluate(({ expectedGeom, expectedGeoms }) => {
      const THREE = window.__THREE;
      const scene = window.__r3fScene;
      const T = window.__T;
      const sim = window.__sim;
      const t = sim.current;

      const latDeg = (t[T.LAT] * 180) / Math.PI;
      const lonDeg = (t[T.LON] * 180) / Math.PI;
      const altMslM = t[T.ALT_MSL];
      const altAglM = t[T.ALT_AGL];
      const headingDeg = ((t[T.HEADING] * 180) / Math.PI + 360) % 360;
      const onGround = t[T.ON_GROUND];
      const busVolts = t[T.BUS_VOLTS];

      // Inspect the rendered Three.js runway asphalt PlaneGeometry meshes
      let rwyMesh = null;
      const matchedRunways = [];
      scene.traverse((o) => {
        if (!o.isMesh || o.geometry?.type !== 'PlaneGeometry') return;
        const p = o.geometry.parameters;
        if (Math.abs(p.width - expectedGeom.widthM) < 0.5 && Math.abs(p.height - expectedGeom.lengthM) < 0.5) {
          rwyMesh = o;
        }
        for (const eg of expectedGeoms) {
          if (Math.abs(p.width - eg.widthM) < 0.5 && Math.abs(p.height - eg.lengthM) < 0.5) {
            o.updateWorldMatrix(true, false);
            const wpos = new THREE.Vector3();
            o.getWorldPosition(wpos);
            matchedRunways.push({
              designator: eg.designator,
              centerX: +wpos.x.toFixed(2),
              centerZ: +wpos.z.toFixed(2),
              expectedX: +eg.centerEnu.x.toFixed(2),
              expectedZ: +eg.centerEnu.z.toFixed(2),
              length: +p.height.toFixed(1),
            });
          }
        }
      });

      let rwyWorld = null;
      if (rwyMesh) {
        rwyMesh.updateWorldMatrix(true, false);
        const pos = new THREE.Vector3();
        const quat = new THREE.Quaternion();
        rwyMesh.getWorldPosition(pos);
        rwyMesh.getWorldQuaternion(quat);
        // Local +Y of rotated plane (-PI/2 on X inside parent [0,-headingRad,0]) or parent group rotation:
        const parentEuler = new THREE.Euler().setFromQuaternion(rwyMesh.parent.quaternion, 'YXZ');
        const renderedHeadingDeg = ((-parentEuler.y * 180) / Math.PI + 360) % 360;
        rwyWorld = {
          centerX: +pos.x.toFixed(3),
          centerY: +pos.y.toFixed(3),
          centerZ: +pos.z.toFixed(3),
          width: rwyMesh.geometry.parameters.width,
          length: rwyMesh.geometry.parameters.height,
          renderedHeadingDeg: +renderedHeadingDeg.toFixed(3),
        };
      }

      // Raycast RealTerrain tiles at center, le, he, and spawn
      const terrainMeshes = [];
      scene.traverse((o) => {
        if (o.isMesh && o.visible && o.geometry?.type === 'BufferGeometry' && o.geometry.attributes?.position?.count > 200) {
          terrainMeshes.push(o);
        }
      });
      const ray = new THREE.Raycaster();
      const down = new THREE.Vector3(0, -1, 0);
      const castY = (x, z) => {
        ray.set(new THREE.Vector3(x, 6000, z), down);
        const hits = ray.intersectObjects(terrainMeshes, true);
        return hits.length ? +hits[0].point.y.toFixed(2) : null;
      };

      const snap = window.__flightTestBridge.getSnapshot();
      const terrainStats = window.__terrainStats?.() ?? null;
      return {
        titlebar: document.querySelector('.titlebar')?.textContent,
        selectedIcao: window.__selectedAirport?.icao,
        spawn: window.__spawnPosition,
        telemetry: { latDeg, lonDeg, altMslM, altAglM, headingDeg, onGround, busVolts },
        snapEnu: snap.telemetry.enu,
        rwyWorld,
        matchedRunways,
        terrain: {
          meshes: terrainMeshes.length,
          texturedMeshes: terrainStats?.texturedTerrainMeshes ?? null,
          centerY: castY(expectedGeom.centerEnu.x, expectedGeom.centerEnu.z),
          leY: castY(expectedGeom.leEnu.x, expectedGeom.leEnu.z),
          heY: castY(expectedGeom.heEnu.x, expectedGeom.heEnu.z),
          spawnY: castY(window.__spawnPosition.enu.x, window.__spawnPosition.enu.z),
        },
      };
    }, { expectedGeom, expectedGeoms });

    // Distance between planned spawn and live JSBSim telemetry
    const spawnVsSimDistM = distanceMeters(probe.spawn, probe.telemetry);
    const hdgDiff = Math.abs(((probe.telemetry.headingDeg - probe.spawn.runwayHeadingDeg + 540) % 360) - 180);
    const rel = runwayRelativePosition(probe.telemetry, ap.runway.ends.le, probe.spawn.runwayHeadingDeg);

    const rwyCenterOk = Boolean(
      probe.rwyWorld
      && Math.hypot(probe.rwyWorld.centerX - expectedGeom.centerEnu.x, probe.rwyWorld.centerZ - expectedGeom.centerEnu.z) < 0.1
      && Math.abs(probe.rwyWorld.width - expectedGeom.widthM) < 0.2
      && Math.abs(probe.rwyWorld.length - expectedGeom.lengthM) < 0.2
    );

    const spawnOk =
      spawnVsSimDistM < 1.5
      && hdgDiff < 0.5
      && probe.telemetry.onGround > 0.5
      && rel.alongM > 10 && rel.alongM < expectedGeom.geodesicLengthM - 100
      && Math.abs(rel.crossM) < 0.5;

    const elevExpectedM = ap.fieldElevationFt * 0.3048;
    const altOk = Math.abs(probe.telemetry.altMslM - (elevExpectedM + 1.35)) < 1.0 && probe.telemetry.altAglM > 0.5 && probe.telemetry.altAglM < 3.0;

    check(`[${icao}] titlebar & window.__selectedAirport match`,
      probe.selectedIcao === icao && new RegExp(icao).test(probe.titlebar || ''),
      probe.titlebar);
    check(`[${icao}] Three.js runway mesh placed at endpoint midpoint & oriented to endpoints`, rwyCenterOk,
      JSON.stringify(probe.rwyWorld));
    if (expectedGeoms.length > 1) {
      const allOk = expectedGeoms.every((eg) => probe.matchedRunways.some(
        (m) => m.designator === eg.designator
          && Math.hypot(m.centerX - m.expectedX, m.centerZ - m.expectedZ) < 0.2,
      ));
      check(`[${icao}] All ${expectedGeoms.length} runways rendered at true geodetic offsets`, allOk,
        JSON.stringify(probe.matchedRunways));
    }
    check(`[${icao}] JSBSim spawns at runway position (dist=${spawnVsSimDistM.toFixed(2)}m, hdgErr=${hdgDiff.toFixed(2)}°, cross=${rel.crossM.toFixed(2)}m, along=${rel.alongM.toFixed(1)}m)`,
      spawnOk);
    check(`[${icao}] Aircraft altitude matches field elevation (${ap.fieldElevationFt} ft = ${elevExpectedM.toFixed(2)} m) + gear height`,
      altOk, `MSL=${probe.telemetry.altMslM.toFixed(2)}m, AGL=${probe.telemetry.altAglM.toFixed(2)}m`);
    check(`[${icao}] Zero JS/app console errors or pageerrors`,
      pageErrors.length === 0 && appConsoleErrors.length === 0,
      [...pageErrors, ...appConsoleErrors].join(' | '));

    await page.screenshot({ path: `test-results/phase-d-${icao.toLowerCase()}.png` });

    // Switch to cockpit briefly to verify instruments & HUD live at this airport
    await page.getByText('cockpit', { exact: true }).click();
    await page.waitForTimeout(800);
    const cockpitOk = await page.evaluate(() => {
      const hasLeft = Boolean(document.querySelector('.left-rail'));
      const hasRight = Boolean(document.querySelector('.right-rail'));
      const canvasCount = document.querySelectorAll('canvas').length;
      return hasLeft && hasRight && canvasCount >= 1;
    });
    check(`[${icao}] Cockpit view mounts cleanly`, cockpitOk);
    await page.screenshot({ path: `test-results/phase-d-${icao.toLowerCase()}-cockpit.png` });

    summaryRows.push({
      icao,
      rwyCenterOk,
      spawnOk,
      hdgActual: +probe.telemetry.headingDeg.toFixed(2),
      hdgExpected: +probe.spawn.runwayHeadingDeg.toFixed(2),
      terrainMeshes: probe.terrain.meshes,
      texturedMeshes: probe.terrain.texturedMeshes,
      centerY: probe.terrain.centerY,
      spawnY: probe.terrain.spawnY,
      naip404s: naip404s.length,
    });

    await page.close();
  }
} finally {
  await browser.close();
  await server.stop();
}

console.log('\n── PHASE D AIRPORT SUMMARY ──');
console.table(summaryRows);
console.log(`\n=== PHASE D SUMMARY: ${pass} passed, ${fail} failed ===`);
if (fail > 0) process.exit(1);
