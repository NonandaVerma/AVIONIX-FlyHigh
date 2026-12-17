/**
 * Browser-side 3D terrain thumbnail renderer for Phase C.1 (`scripts/airport-test/`).
 *
 * Uses the EXACT SAME geospatial stack as `src/environment/RealTerrain.jsx`:
 *   - `3d-tiles-renderer` (`TilesRenderer`, `WGS84_ELLIPSOID`)
 *   - `TerrariumMeshPlugin` reading AWS Terrarium global elevation tiles (z14)
 *   - `XYZTilesOverlay` reading:
 *       * USGS NAIP aerial imagery (z16, ~1-2.4 m/px, public domain) for US airports
 *       * EOX Sentinel-2 cloudless 2024 (z14, ~10 m/px, CC BY-NC-SA 4.0) for UK (EGHI)
 *
 * Strictly an offline/build-time asset-generation helper; never imported at runtime.
 */
import * as THREE from 'three';
import { TilesRenderer, WGS84_ELLIPSOID } from '3d-tiles-renderer';
import { TerrariumMeshPlugin, XYZTilesOverlay } from '3d-tiles-renderer/plugins';
import { DEG_TO_RAD, FT_TO_M, geodeticToEnu } from '../../src/utils/units.js';
import { originFor } from '../../src/environment/airports.js';

const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const NAIP_URL = 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}';
const EOX_URL_2024 = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless-2024_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg';
const EOX_URL_2016 = 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/GoogleMapsCompatible/{z}/{y}/{x}.jpg';

function latLonToLocalEnu(latDeg, lonDeg, elevFt, origin) {
  const enu = geodeticToEnu(latDeg * DEG_TO_RAD, lonDeg * DEG_TO_RAD, elevFt * FT_TO_M, origin);
  return new THREE.Vector3(enu.x, enu.y, enu.z);
}

export async function renderAirportOverview({ airport, width = 800, height = 450 }) {
  const isUs = airport.country === 'US';
  const imageryUrl = isUs ? NAIP_URL : (airport.icao === 'EGHI' ? EOX_URL_2024 : EOX_URL_2016);
  const imageryLevels = isUs ? 17 : 15; // z0..z16 for NAIP, z0..z14 for EOX

  const root = document.createElement('div');
  root.style.cssText = `position:fixed;inset:0;width:${width}px;height:${height}px;background:#dceaf7;overflow:hidden;`;
  document.body.innerHTML = '';
  document.body.appendChild(root);

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(width, height);
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = isUs ? 1.08 : 1.42;
  root.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#d7e6f4');
  scene.fog = new THREE.Fog('#d7e6f4', 5200, 19500);

  const camera = new THREE.PerspectiveCamera(44, width / height, 2, 40000);

  // Daytime aviation lighting
  scene.add(new THREE.HemisphereLight('#f4f9ff', '#748490', isUs ? 1.45 : 1.7));
  const sun = new THREE.DirectionalLight('#fff8eb', isUs ? 1.75 : 1.95);
  sun.position.set(1800, 2600, 1400);
  scene.add(sun);

  // Local ENU transform identical to `RealTerrain.jsx`
  const latRad = airport.latDeg * DEG_TO_RAD;
  const lonRad = airport.lonDeg * DEG_TO_RAD;
  const orthoM = (airport.fieldElevationFt ?? 0) * FT_TO_M;
  const enuToEcef = new THREE.Matrix4();
  WGS84_ELLIPSOID.getEastNorthUpFrame(latRad, lonRad, orthoM, enuToEcef);
  const ecefToEnu = enuToEcef.clone().invert();
  const toThree = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
  const terrainMatrix = toThree.multiply(ecefToEnu);

  const terrainGroup = new THREE.Group();
  terrainGroup.matrixAutoUpdate = false;
  terrainGroup.matrix.copy(terrainMatrix);
  scene.add(terrainGroup);

  const tiles = new TilesRenderer();
  tiles.registerPlugin(
    new TerrariumMeshPlugin({
      url: TERRARIUM_URL,
      maxZoom: 14,
      projection: 'ellipsoid',
      useRecommendedSettings: true,
      overlay: new XYZTilesOverlay({ url: imageryUrl, levels: imageryLevels }),
      applyOverlayTexture: true,
    }),
  );
  tiles.errorTarget = isUs ? 3 : 2;
  tiles.maxDepth = 20;
  terrainGroup.add(tiles.group);

  // Position oblique aerial overview camera centered on the actual runway midpoint
  const origin = originFor(airport);
  const rw = airport.runways[0];
  const lePos = latLonToLocalEnu(rw.ends.le.latDeg, rw.ends.le.lonDeg, rw.ends.le.elevFt ?? airport.fieldElevationFt, origin);
  const hePos = latLonToLocalEnu(rw.ends.he.latDeg, rw.ends.he.lonDeg, rw.ends.he.elevFt ?? airport.fieldElevationFt, origin);
  const midpoint = lePos.clone().add(hePos).multiplyScalar(0.5);
  const rwDir = hePos.clone().sub(lePos);
  const rwLen = Math.max(rwDir.length(), 700);
  rwDir.y = 0;
  rwDir.normalize();
  const sideDir = new THREE.Vector3(-rwDir.z, 0, rwDir.x).normalize();

  // Frame from elevated quartering approach angle so all runways + surroundings fill card
  const rwyCount = airport.runways?.length ?? 1;
  const backDist = Math.max(700, rwLen * (rwyCount > 1 ? 0.62 : 0.72));
  const sideDist = Math.max(360, rwLen * (rwyCount > 1 ? 0.52 : 0.36));
  const heightM = isUs ? Math.max(460, rwLen * 0.44) : Math.max(820, rwLen * (rwyCount > 1 ? 0.48 : 0.56));

  const camPos = midpoint
    .clone()
    .addScaledVector(rwDir, -backDist)
    .addScaledVector(sideDir, sideDist);
  camPos.y = midpoint.y + heightM;

  const lookTarget = rwyCount > 1
    ? new THREE.Vector3(0, midpoint.y, 0)
    : midpoint.clone().addScaledVector(rwDir, rwLen * 0.08);
  camera.position.copy(camPos);
  camera.lookAt(lookTarget);
  camera.updateMatrixWorld(true);

  tiles.setCamera(camera);
  tiles.setResolutionFromRenderer(camera, renderer);

  let loadedCount = 0;
  let errorCount = 0;
  tiles.addEventListener('load-model', () => { loadedCount++; });
  tiles.addEventListener('load-error', () => { errorCount++; });

  // Pump tiles update/render until terrain + imagery settle
  const t0 = performance.now();
  let stableFrames = 0;
  let prevLoaded = -1;
  while (performance.now() - t0 < 28000) {
    camera.updateMatrixWorld(true);
    tiles.update();
    renderer.render(scene, camera);

    const active = tiles.stats?.downloading + tiles.stats?.parsing;
    if (loadedCount >= 6 && active === 0 && loadedCount === prevLoaded) {
      stableFrames++;
      if (stableFrames >= 12) break;
    } else {
      stableFrames = 0;
    }
    prevLoaded = loadedCount;
    await new Promise((r) => setTimeout(r, 100));
  }

  // Final crisp frames
  for (let i = 0; i < 4; i++) {
    tiles.update();
    renderer.render(scene, camera);
    await new Promise((r) => requestAnimationFrame(r));
  }

  let textured = 0;
  tiles.group.traverse((o) => {
    if (o.isMesh && o.material?.map) textured++;
  });

  const dataUrl = renderer.domElement.toDataURL('image/jpeg', 0.88);
  tiles.dispose();
  renderer.dispose();

  return {
    icao: airport.icao,
    imageryUrl,
    loadedCount,
    errorCount,
    textured,
    dataUrl,
  };
}
