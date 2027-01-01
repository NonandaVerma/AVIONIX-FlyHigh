/**
 * Real-world terrain and aerial imagery.
 *
 * Replaces the procedural `Terrain.jsx` with actual elevation and photography
 * for wherever the aircraft happens to be.
 *
 *   elevation : AWS Terrarium PNG tiles        (open data, global, no key)
 *   imagery   : USGS NAIP (~1 m, CONUS) or
 *               EOX Sentinel-2 2016 (~10 m, global, CC BY 4.0) or
 *               shaded terrain-only fallback when imagery is unreachable
 *   renderer  : 3d-tiles-renderer (Apache-2.0) via its R3F bindings
 *
 * Imagery provider selection is intentionally independent of AWS Terrarium
 * elevation. Airport runway footprints are flattened via `TileFlatteningPlugin`
 * at y = -0.15 m in the local ENU runway plane so bare-earth DEM undulations
 * never protrude through flat runway asphalt or z-fight with it.
 *
 * ── How it lines up with the simulation ──
 * The tiles are built on the WGS84 ellipsoid, i.e. in ECEF. Our scene is a
 * local ENU frame with its origin at the active airport reference point. So the
 * whole tile set is transformed by the INVERSE of the east-north-up frame at
 * that origin, which drops the globe into our local coordinates exactly.
 *
 * That is the one and only place the two coordinate systems meet. The aircraft
 * keeps being positioned by `geodeticToEnu` from JSBSim's own latitude and
 * longitude — nothing here moves the aeroplane.
 *
 * ── Vertical datum ──
 * This whole local frame works in ORTHOMETRIC heights, and deliberately so.
 * The full reasoning (and the 12.52 m misalignment that proved it) is in the
 * comment on `frameHeightM` below. The geoid module is still the thing that
 * reconciles the two datums and becomes required for a true ECEF globe; it is
 * loaded and its value logged, not silently discarded.
 */
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { TilesRenderer, TilesPlugin, TilesRendererContext } from '3d-tiles-renderer/r3f';
import { TerrariumMeshPlugin } from '3d-tiles-renderer/plugins';
import { WGS84_ELLIPSOID } from '3d-tiles-renderer';
import { loadGeoid, geoidHeight, isGeoidLoaded } from '../utils/geoid.js';
import { DEFAULT_AIRPORT, originFor } from './airports.js';
import { computeRunwaysGeometry } from './runwayGeometry.js';
import { getOsmAirportScenery } from './osmScenery.js';
import { computeApronFlattenSpecs, computeTaxiwayFlattenSpecs } from './osmSceneryGeometry.js';
import { IMAGERY_PROVIDERS, selectImageryProvider, probeImageryProvider } from './imageryProvider.js';
import { createImageryOverlay } from './regionalTilesOverlay.js';
import {
  INITIAL_ERROR_TARGET,
  computeAdaptiveErrorTarget,
  summarizeTerrainProgress,
} from './terrainLoadModel.js';
import { useSimStore } from '../store/useSimStore.js';

/** Open elevation tiles — AWS Open Data, no account, no key. */
const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

/**
 * Elevation detail. z13 is where the sampled elevation converges at KHAF
 * (coarser zooms read 4–11 m low — measured, see the datum validation doc).
 * z14 gives 7.6 m/px, which is finer than the source DEM anyway.
 */
const MAX_ELEVATION_ZOOM = 14;

/** Flattening pad height below runway plane (y = 0) to prevent DEM bumps and z-fighting. */
const RUNWAY_FLATTEN_OFFSET_M = -0.15;
// Pad reaches >= 65 m off-centerline (> 1 z14 DEM vertex spacing ~61 m) so
// triangles spanning narrow 21 m runways (KPAO/KSQL) have all vertices pinned
// at `flatMslM` rather than interpolating off the feather ramp.
const RUNWAY_PAD_SHOULDER_M = 65;
const RUNWAY_PAD_END_M = 65;
const RUNWAY_FEATHER_M = 30;

export function RealTerrain({ airport = DEFAULT_AIRPORT, loadId = null, onStageChange, onReady }) {
  const [geoidReady, setGeoidReady] = useState(isGeoidLoaded());
  const candidateProvider = useMemo(() => selectImageryProvider(airport), [airport]);
  const [resolvedProvider, setResolvedProvider] = useState(null);

  // Resolve imagery provider once per airport BEFORE mounting <TilesRenderer>
  // so TerrariumMeshPlugin is never torn down and recreated mid-flight.
  // Aborts in-flight probes and guards commit against loadGeneration.
  useEffect(() => {
    let alive = true;
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setResolvedProvider(null);
    onStageChange?.({
      stage: 'probing-imagery',
      detail: `Probing ${candidateProvider.label}...`,
      imageryMode: null,
      terrainBadge: 'terrain init',
    });

    probeImageryProvider(candidateProvider, airport, { signal: ac?.signal })
      .then((res) => {
        if (!alive || res.aborted) return;
        if (loadId != null && loadId !== useSimStore.getState().loadGeneration) return;
        const chosen = res.ok ? res.provider : IMAGERY_PROVIDERS.TERRAIN_ONLY;
        if (!res.ok) {
          console.warn(
            `[RealTerrain] ${candidateProvider.id} unavailable (HTTP ${res.status ?? 'err'}); `
            + 'falling back to shaded AWS Terrarium terrain-only rendering',
          );
          onStageChange?.({
            stage: 'loading-terrain',
            detail: `${candidateProvider.label} unavailable — using terrain-only elevation`,
            imageryMode: chosen.id,
            terrainBadge: 'terrain init',
          });
        } else {
          console.info(
            `[RealTerrain] imagery=${chosen.id} (~${chosen.approxResolutionM ?? '?'} m, ${chosen.license})`,
          );
          onStageChange?.({
            stage: 'loading-terrain',
            detail: `Streaming ${chosen.label}...`,
            imageryMode: chosen.id,
            terrainBadge: 'terrain init',
          });
        }
        setResolvedProvider(chosen);
      });
    return () => {
      alive = false;
      // Abort in-flight probe ONLY when loadGeneration actually advanced
      // (real airport switch / cancellation), not on StrictMode unmount-1 at the same loadId.
      if (loadId != null && useSimStore.getState().loadGeneration !== loadId) {
        ac?.abort();
      }
    };
  }, [airport, candidateProvider, loadId, onStageChange]);

  // The geoid grid must be in memory before we can place the frame correctly.
  useEffect(() => {
    if (isGeoidLoaded()) return;
    let alive = true;
    loadGeoid()
      .then(() => alive && setGeoidReady(true))
      .catch((e) => console.error('[RealTerrain] geoid grid failed to load:', e));
    return () => { alive = false; };
  }, []);

  /**
   * ECEF → local ENU at the airport reference point.
   *
   * `getEastNorthUpFrame` gives the matrix that takes local ENU coordinates to
   * ECEF. We want the opposite, so the globe lands in our scene: invert it.
   */
  const frame = useMemo(() => {
    if (!geoidReady) return null;
    const latRad = (airport.latDeg * Math.PI) / 180;
    const lonRad = (airport.lonDeg * Math.PI) / 180;
    const orthometricM = airport.fieldElevationFt * 0.3048;
    const N = geoidHeight(airport.latDeg, airport.lonDeg);

    /*
     * ── WHICH HEIGHT GOES IN HERE: a correction worth explaining ──
     *
     * The obvious answer is the ellipsoidal height (orthometric + N), because
     * that is what an ellipsoid frame expects. Doing that put the terrain
     * 12.52 m ABOVE the runway — exactly the ellipsoidal height, i.e. the
     * geoid was being applied twice.
     *
     * The reason: NOTHING ELSE in this simulation works in ellipsoidal space.
     *   - The terrain plugin has no geoid model. It places a tile's height
     *     value directly as a height above the ellipsoid, so the tiles are
     *     already an orthometric surface being treated as ellipsoidal.
     *   - JSBSim is given `ic/terrain-elevation-ft = 66` — the published
     *     ORTHOMETRIC field elevation. Its "sea level" is therefore whatever
     *     we told it, and `h-sl` here reads 70 ft with the aircraft 4.36 ft
     *     above the ground: 66 + 4.36. Orthometric.
     *   - The runway plane is drawn at y = 0, meaning published elevation.
     *
     * So the whole system is already internally consistent in ORTHOMETRIC
     * space, and the frame origin must use the same surface or everything is
     * offset by N (−32.6 m here).
     *
     * The geoid work is NOT wasted: `N` is still what reconciles the two
     * datums, and it becomes necessary the moment the aircraft is placed on a
     * true ECEF globe rather than a local tangent frame. It is logged below so
     * the value stays visible rather than silently dropped.
     */
    const frameHeightM = orthometricM;

    const enuToEcef = new THREE.Matrix4();
    WGS84_ELLIPSOID.getEastNorthUpFrame(latRad, lonRad, frameHeightM, enuToEcef);
    const ecefToEnu = enuToEcef.clone().invert();

    // getEastNorthUpFrame yields x=east, y=north, z=up. Our scene is
    // x=east, y=up, z=south, so rotate -90° about X to convert.
    const toThree = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
    const m = toThree.multiply(ecefToEnu);

    console.info(
      `[RealTerrain] origin ${airport.icao} ${airport.latDeg.toFixed(6)}, ${airport.lonDeg.toFixed(6)} — ` +
      `frame height ${frameHeightM.toFixed(2)} m orthometric ` +
      `(geoid N here is ${N.toFixed(2)} m; ellipsoidal would be ${(orthometricM + N).toFixed(2)} m — ` +
      `see the note above for why orthometric is correct in this frame)`,
    );
    return m;
  }, [geoidReady, airport]);

  const groupRef = useRef();

  /**
   * Built ONCE per resolved imagery provider and memoised cleanly so tiles are
   * never recreated beneath an active render tree.
   */
  const terrainArgs = useMemo(() => {
    if (!resolvedProvider) return null;
    const overlay = createImageryOverlay(resolvedProvider);
    const hasOverlay = Boolean(overlay);
    return {
      url: TERRARIUM_URL,
      maxZoom: MAX_ELEVATION_ZOOM,
      projection: 'ellipsoid',
      useRecommendedSettings: false,
      // `levels` is the LEVEL COUNT (0..levels-1); `maxZoom` is the terrain
      // plugin's own option and does not reach the overlay.
      overlay,
      applyOverlayTexture: hasOverlay,
    };
  }, [resolvedProvider, airport.icao, loadId]);

  useEffect(() => {
    const overlay = terrainArgs?.overlay;
    if (!overlay) return undefined;
    return () => {
      overlay.dispose?.();
    };
  }, [terrainArgs]);

  if (!frame || !terrainArgs) return null;

  return (
    <group ref={groupRef} matrixAutoUpdate={false} onUpdate={(g) => g.matrix.copy(frame)}>
      <TilesRenderer key={`${airport.icao}:${loadId ?? 0}:${resolvedProvider.id}`} errorTarget={INITIAL_ERROR_TARGET}>
        <TilesPlugin plugin={TerrariumMeshPlugin} args={terrainArgs} />
        <RunwayFlattening airport={airport} frame={frame} />
        <TerrainTuning onReady={onReady} onStageChange={onStageChange} provider={resolvedProvider} />
      </TilesRenderer>
    </group>
  );
}

/**
 * Clamps Terrarium `displacementMap` / `HEIGHT_GRID` elevation texels inside the
 * active runway footprint (plus a 25 m cosine-feathered shoulder) to at most
 * `fieldElevationM - 0.15 m` so bare-earth DEM bumps (such as KPAO +2.0 m or
 * EGHI +11.2 m) never protrude through flat runway asphalt.
 *
 * Note on `TileFlatteningPlugin`: TerrariumMeshPlugin stores vertex positions at
 * height 0 on the ellipsoid and applies elevation in the GPU `displacementMap`
 * shader + `sampleGrid()` raycaster, so modifying `geometry.attributes.position`
 * via `TileFlatteningPlugin` leaves GPU displacement unflattened; clamping the
 * float displacement grid directly updates both rendering and `TilesGroup.raycast()`.
 */
function RunwayFlattening({ airport, frame }) {
  const tiles = useContext(TilesRendererContext);
  const patchedTilesRef = useRef(new WeakMap());

  const rwySpecs = useMemo(() => {
    try {
      const geoms = computeRunwaysGeometry(airport, originFor(airport));
      const flatMslM = (airport.fieldElevationFt ?? 0) * 0.3048 + RUNWAY_FLATTEN_OFFSET_M;
      const rwys = geoms.map((g) => ({
        cx: g.centerEnu.x,
        cz: g.centerEnu.z,
        sinH: Math.sin(g.headingRad),
        cosH: Math.cos(g.headingRad),
        halfW: Math.max(g.widthM / 2 + 55, RUNWAY_PAD_SHOULDER_M),
        halfL: g.lengthM / 2 + RUNWAY_PAD_END_M,
        flatMslM,
      }));
      const osm = getOsmAirportScenery(airport.icao);
      const aprons = computeApronFlattenSpecs(osm?.aprons, flatMslM);
      const taxiways = computeTaxiwayFlattenSpecs(osm?.taxiways, flatMslM);
      return [...rwys, ...aprons, ...taxiways];
    } catch {
      return null;
    }
  }, [airport]);

  useFrame(() => {
    if (!tiles || !frame || !rwySpecs?.length) return;

    const toScene = new THREE.Matrix4();
    const p00 = new THREE.Vector3();
    const p10 = new THREE.Vector3();
    const p01 = new THREE.Vector3();
    const p11 = new THREE.Vector3();

    tiles.visibleTiles?.forEach((tile) => {
      const scene = tile.engineData?.scene;
      if (!scene) return;
      scene.traverse((mesh) => {
        if (!mesh.isMesh || !mesh.visible) return;
        const disp = mesh.material?.displacementMap;
        const data = disp?.image?.data;
        const pw = disp?.image?.width;
        const ph = disp?.image?.height;
        const pos = mesh.geometry?.attributes?.position;
        const uv = mesh.geometry?.attributes?.uv;
        if (!data || !pw || !ph || !pos || !uv || pos.count < 1089) return;

        // Track version so neighbor border copies can still re-clamp safely once
        if (patchedTilesRef.current.get(mesh) === disp.version) return;

        // `mesh` sits in tiles.group (ECEF) at `mesh.matrix` (`_sphere.center`).
        // Multiplying `frame * mesh.matrix` maps local vertex coords directly
        // into Scene ENU (`mesh.matrixWorld` already includes `frame`).
        mesh.updateMatrix();
        toScene.multiplyMatrices(frame, mesh.matrix);

        const i00 = 0;
        const i10 = 32;
        const i01 = 32 * 33;
        const i11 = 32 * 33 + 32;

        p00.fromBufferAttribute(pos, i00).applyMatrix4(toScene);
        p10.fromBufferAttribute(pos, i10).applyMatrix4(toScene);
        p01.fromBufferAttribute(pos, i01).applyMatrix4(toScene);
        p11.fromBufferAttribute(pos, i11).applyMatrix4(toScene);

        // Quick runway-local AABB overlap rejection across tile corners for ANY runway
        const matchingSpecs = rwySpecs.filter((spec) => {
          const maxHalfW = spec.halfW + RUNWAY_FEATHER_M;
          const maxHalfL = spec.halfL + RUNWAY_FEATHER_M;
          let minAl = Infinity;
          let maxAl = -Infinity;
          let minAc = Infinity;
          let maxAc = -Infinity;
          for (const p of [p00, p10, p01, p11]) {
            const dx = p.x - spec.cx;
            const dz = p.z - spec.cz;
            const al = dx * spec.sinH - dz * spec.cosH;
            const ac = dx * spec.cosH + dz * spec.sinH;
            if (al < minAl) minAl = al;
            if (al > maxAl) maxAl = al;
            if (ac < minAc) minAc = ac;
            if (ac > maxAc) maxAc = ac;
          }
          return !(maxAl < -maxHalfL || minAl > maxHalfL || maxAc < -maxHalfW || minAc > maxHalfW);
        });
        if (matchingSpecs.length === 0) {
          patchedTilesRef.current.set(mesh, disp.version);
          return;
        }

        const tu00 = uv.getX(i00);
        const tv00 = uv.getY(i00);
        const dTu = uv.getX(i10) - tu00;
        const dTv = uv.getY(i01) - tv00;
        if (Math.abs(dTu) < 1e-6 || Math.abs(dTv) < 1e-6) return;

        // Restrict loop to texels overlapping this tile subview + 1px border
        const sMin = -0.02;
        const sMax = 1.02;
        const uA = tu00 + dTu * sMin;
        const uB = tu00 + dTu * sMax;
        const vA = tv00 + dTv * sMin;
        const vB = tv00 + dTv * sMax;
        const pxStart = Math.max(0, Math.floor(Math.min(uA, uB) * pw) - 1);
        const pxEnd = Math.min(pw - 1, Math.ceil(Math.max(uA, uB) * pw) + 1);
        const pyStart = Math.max(0, Math.floor(Math.min(vA, vB) * ph) - 1);
        const pyEnd = Math.min(ph - 1, Math.ceil(Math.max(vA, vB) * ph) + 1);

        let dirty = false;
        for (let py = pyStart; py <= pyEnd; py++) {
          const r = (((py + 0.5) / ph) - tv00) / dTv;
          if (r < -0.03 || r > 1.03) continue;
          const w0 = 1 - r;
          const w1 = r;
          const leftX = p00.x * w0 + p01.x * w1;
          const leftZ = p00.z * w0 + p01.z * w1;
          const rightX = p10.x * w0 + p11.x * w1;
          const rightZ = p10.z * w0 + p11.z * w1;

          for (let px = pxStart; px <= pxEnd; px++) {
            const s = (((px + 0.5) / pw) - tu00) / dTu;
            if (s < -0.03 || s > 1.03) continue;
            const ex = leftX + (rightX - leftX) * s;
            const ez = leftZ + (rightZ - leftZ) * s;

            let maxAlpha = 0;
            let targetFlatM = Infinity;
            for (const spec of matchingSpecs) {
              const dx = ex - spec.cx;
              const dz = ez - spec.cz;
              const al = dx * spec.sinH - dz * spec.cosH;
              const ac = dx * spec.cosH + dz * spec.sinH;
              const dAc = Math.max(0, Math.abs(ac) - spec.halfW);
              const dAl = Math.max(0, Math.abs(al) - spec.halfL);
              const distOut = Math.hypot(dAc, dAl);
              if (distOut >= RUNWAY_FEATHER_M) continue;
              const alpha = distOut === 0
                ? 1
                : 0.5 * (1 + Math.cos((Math.PI * distOut) / RUNWAY_FEATHER_M));
              if (alpha > maxAlpha) {
                maxAlpha = alpha;
                targetFlatM = spec.flatMslM;
              }
            }
            if (maxAlpha <= 0) continue;

            const idx = py * pw + px;
            const rawM = data[idx];
            if (!(rawM > targetFlatM)) continue;

            const nextM = rawM * (1 - maxAlpha) + targetFlatM * maxAlpha;
            if (nextM < rawM - 1e-4) {
              data[idx] = nextM;
              dirty = true;
            }
          }
        }

        if (dirty) {
          disp.needsUpdate = true;
          if (mesh.material?.bumpMap && mesh.material.bumpMap !== disp) {
            mesh.material.bumpMap.needsUpdate = true;
          }
        }
        patchedTilesRef.current.set(mesh, disp.version);
      });
    });
  });

  return null;
}

/**
 * Applies camera/LOD settings and reports load progress once the tiles
 * renderer context exists.
 */
function TerrainTuning({ onReady, onStageChange, provider }) {
  const { camera } = useThree();
  const tiles = useContext(TilesRendererContext);
  const reported = useRef(false);
  const counters = useRef({ modelsLoaded: 0, errors: 0 });
  const errorTargetRef = useRef(INITIAL_ERROR_TARGET);
  const throttleAccRef = useRef(0);
  const lastStageKeyRef = useRef('');
  const maxPctRef = useRef(0);

  useEffect(() => {
    if (!tiles) return;
    tiles.errorTarget = INITIAL_ERROR_TARGET;
    errorTargetRef.current = INITIAL_ERROR_TARGET;
    lastStageKeyRef.current = '';
    maxPctRef.current = 0;
    const onLoadModel = () => { counters.current.modelsLoaded++; };
    const onLoadError = () => { counters.current.errors++; };
    tiles.addEventListener('load-model', onLoadModel);
    tiles.addEventListener('load-error', onLoadError);

    if (import.meta.env.DEV) {
      window.__terrainTilesGroup = tiles.group;
      window.__terrainStats = () => {
        let terrainMeshes = 0;
        let visibleTerrainMeshes = 0;
        let texturedTerrainMeshes = 0;
        tiles.group?.traverse((o) => {
          if (!o.isMesh) return;
          terrainMeshes++;
          if (o.visible) visibleTerrainMeshes++;
          if (o.material?.map) texturedTerrainMeshes++;
        });
        return {
          ...tiles.stats,
          loadProgress: tiles.loadProgress,
          isLoading: tiles.isLoading,
          visibleTilesSize: tiles.visibleTiles?.size ?? 0,
          activeTilesSize: tiles.activeTiles?.size ?? 0,
          modelsLoaded: counters.current.modelsLoaded,
          loadErrors: counters.current.errors,
          terrainMeshes,
          visibleTerrainMeshes,
          texturedTerrainMeshes,
          imageryProvider: provider
            ? {
              id: provider.id,
              label: provider.label,
              license: provider.license,
              attribution: provider.attribution,
              approxResolutionM: provider.approxResolutionM,
            }
            : null,
        };
      };
    }

    return () => {
      tiles.removeEventListener('load-model', onLoadModel);
      tiles.removeEventListener('load-error', onLoadError);
      if (import.meta.env.DEV) {
        delete window.__terrainStats;
        delete window.__terrainTilesGroup;
      }
    };
  }, [tiles, provider]);

  useFrame((_, delta) => {
    camera.updateMatrixWorld();
    if (!tiles) return;

    throttleAccRef.current += delta;
    if (throttleAccRef.current < 0.25) return;
    throttleAccRef.current = 0;

    let terrainMeshes = 0;
    tiles.group?.traverse((o) => {
      if (o.isMesh) terrainMeshes++;
    });

    const visibleTilesSize = tiles.visibleTiles?.size ?? 0;
    const nextTarget = computeAdaptiveErrorTarget({
      visibleTilesSize,
      terrainMeshes,
      modelsLoaded: counters.current.modelsLoaded,
      loadProgress: tiles.loadProgress,
      isLoading: tiles.isLoading,
    }, errorTargetRef.current);
    const lodTightened = nextTarget < errorTargetRef.current;
    if (lodTightened) {
      errorTargetRef.current = nextTarget;
      tiles.errorTarget = nextTarget;
    }

    const summary = summarizeTerrainProgress({
      terrainMeshes,
      loadProgress: tiles.loadProgress,
      isLoading: tiles.isLoading,
      failed: tiles.stats?.failed ?? 0,
      loadErrors: counters.current.errors,
      inCacheSinceLoad: tiles.stats?.inCacheSinceLoad ?? 0,
      loaded: tiles.stats?.loaded ?? 0,
      errorTarget: errorTargetRef.current,
      lodTightened,
    }, maxPctRef.current);
    maxPctRef.current = summary.progressPct;

    const stageKey = `${summary.stage}:${summary.badgeText ?? ''}`;
    if (stageKey !== lastStageKeyRef.current) {
      lastStageKeyRef.current = stageKey;
      onStageChange?.({
        stage: summary.stage,
        progressPct: summary.progressPct,
        terrainBadge: summary.badgeText,
      });
    }

    if (!reported.current && summary.isReady) {
      reported.current = true;
      onReady?.(tiles);
    }
  });

  return null;
}
