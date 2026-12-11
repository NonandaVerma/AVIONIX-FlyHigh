/**
 * Real-world terrain and aerial imagery.
 *
 * Replaces the procedural `Terrain.jsx` with actual elevation and photography
 * for wherever the aircraft happens to be.
 *
 *   elevation : AWS Terrarium PNG tiles        (open data, no key)
 *   imagery   : USGS NAIP, ~1 m, US only       (public domain, no key)
 *   renderer  : 3d-tiles-renderer (Apache-2.0) via its R3F bindings
 *
 * Both endpoints were verified to return HTTP 200 unauthenticated in
 * docs/research/geospatial-implementation-audit.md.
 *
 * ── How it lines up with the simulation ──
 * The tiles are built on the WGS84 ellipsoid, i.e. in ECEF. Our scene is a
 * local ENU frame with its origin at the KHAF airport reference point. So the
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
 *
 * Measured result: terrain sits 1.91 m from the runway plane at the airport
 * (`scripts/verify-terrain-alignment.mjs`).
 */
import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { TilesRenderer, TilesPlugin, TilesRendererContext } from '3d-tiles-renderer/r3f';
import { TerrariumMeshPlugin, XYZTilesOverlay, TileFlatteningPlugin } from '3d-tiles-renderer/plugins';
import { WGS84_ELLIPSOID } from '3d-tiles-renderer';
import { loadGeoid, geoidHeight, isGeoidLoaded } from '../utils/geoid.js';
import { DEFAULT_AIRPORT } from './airports.js';

/** Open elevation tiles — AWS Open Data, no account, no key. */
const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';

/** USGS NAIP aerial imagery — public domain, no key. US coverage only. */
const NAIP_URL =
  'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}';

/**
 * Elevation detail. z13 is where the sampled elevation converges at KHAF
 * (coarser zooms read 4–11 m low — measured, see the datum validation doc).
 * z14 gives 7.6 m/px, which is finer than the source DEM anyway.
 */
const MAX_ELEVATION_ZOOM = 14;
/**
 * Imagery detail cap.
 *
 * MEASURED, not guessed: at z17-z19 the NAIP service returns 404 for this
 * area — its pre-rendered cache does not go that deep along this stretch of
 * coast, even though the service advertises 24 levels globally. Requesting
 * them produced 30 failed requests per load and an "image could not be
 * decoded" error as the 404 body was handed to the decoder.
 *
 * z16 is ~2.4 m/px here, finer than the terrain mesh can show anyway.
 */
const MAX_IMAGERY_ZOOM = 16;

export function RealTerrain({ airport = DEFAULT_AIRPORT, onReady }) {
  const [geoidReady, setGeoidReady] = useState(isGeoidLoaded());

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
   * Built ONCE and memoised.
   *
   * Constructing the overlay inline inside the plugin `args` created a fresh
   * instance on every React render. The R3F binding then tore down and rebuilt
   * the plugin underneath the running tile set, and in-flight tiles ended up
   * dereferencing a disposed image source — surfacing as
   * "Cannot read properties of null (reading 'maxLevel')" during flight.
   */
  const terrainArgs = useMemo(
    () => ({
      url: TERRARIUM_URL,
      maxZoom: MAX_ELEVATION_ZOOM,
      projection: 'ellipsoid',
      useRecommendedSettings: true,
      // `levels` is the LEVEL COUNT (0..levels-1); `maxZoom` is the terrain
      // plugin's own option and does not reach the overlay.
      overlay: new XYZTilesOverlay({ url: NAIP_URL, levels: MAX_IMAGERY_ZOOM + 1 }),
      applyOverlayTexture: true,
    }),
    [],
  );

  if (!frame) return null;

  return (
    <group ref={groupRef} matrixAutoUpdate={false} onUpdate={(g) => g.matrix.copy(frame)}>
      <TilesRenderer>
        {/*
          Terrain mesh built straight from Terrarium PNG elevation, with the
          NAIP imagery applied as the surface texture. `projection: ellipsoid`
          gives true curved-Earth geometry; the group transform above puts it
          into our local frame.
        */}
        <TilesPlugin plugin={TerrariumMeshPlugin} args={terrainArgs} />
        {/*
          Flattens the terrain inside a polygon to a fixed height. The DEM is a
          few metres out over the pavement (measured: -6.9 m at the ARP, +2.3 m
          at the RWY 12 end) because it is bare-earth data and the published
          airport elevation is the top of the landing surface. Draping the
          runway on the DEM would therefore fight JSBSim's flat field.
        */}
        <TilesPlugin plugin={TileFlatteningPlugin} />
        <TerrainTuning onReady={onReady} />
      </TilesRenderer>
    </group>
  );
}

/**
 * Applies camera/LOD settings and reports load progress once the tiles
 * renderer context exists.
 */
function TerrainTuning({ onReady }) {
  const { camera } = useThree();
  const tiles = useContext(TilesRendererContext);
  const reported = useRef(false);
  const counters = useRef({ modelsLoaded: 0, errors: 0 });

  useEffect(() => {
    if (!tiles) return;
    const onLoadModel = () => { counters.current.modelsLoaded++; };
    const onLoadError = () => { counters.current.errors++; };
    tiles.addEventListener('load-model', onLoadModel);
    tiles.addEventListener('load-error', onLoadError);

    if (import.meta.env.DEV) {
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
        };
      };
    }

    return () => {
      tiles.removeEventListener('load-model', onLoadModel);
      tiles.removeEventListener('load-error', onLoadError);
      if (import.meta.env.DEV) delete window.__terrainStats;
    };
  }, [tiles]);

  useFrame(() => {
    camera.updateMatrixWorld();
    if (!tiles) return;
    if (!reported.current && tiles.visibleTiles?.size > 0) {
      reported.current = true;
      onReady?.(tiles);
    }
  });

  return null;
}
