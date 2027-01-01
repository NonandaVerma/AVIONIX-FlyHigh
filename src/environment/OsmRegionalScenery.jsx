/**
 * Renders surrounding regional OSM cities, real `building:part` skyscrapers,
 * 3D roadways & raised bridges, valley forests (`InstancedMesh`), procedural
 * night-lit facade windows, and hero landmark GLBs over real Terrarium terrain.
 *
 * ── Streaming + Backward Compatibility ──
 * Attempts to load a tiled spatial manifest (`/scenery/chunks/<icao>/manifest.json`)
 * first, streaming and disposing 2.5 km chunks around the aircraft so 12 km+
 * regions stay fast and memory-light. When no chunk manifest exists yet, falls
 * back automatically to the committed single-file `/scenery/osm-regional-<icao>.json`.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { nightnessNow } from './AirportNightLights.jsx';
import { lampTexture, haloTexture } from './lightSprites.js';
import { getFacadeTextures } from './facadeTextures.js';
import { Landmarks } from './Landmarks.jsx';
import { RoadTraffic } from './RoadTraffic.jsx';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { geodeticToEnu } from '../utils/units.js';
import { getAirport } from './airportCatalogue.js';
import { originFor } from './airports.js';
import { computeRunwaysGeometry } from './runwayGeometry.js';
import {
  buildOsmRegionalBuildingGeometries,
  buildOsmRoadAndBridgeGeometries,
  buildOsmWaterGeometries,
  buildOsmNightLightsGeometries,
  buildTreeCrownGeometry,
} from './osmSceneryGeometry.js';

const TREE_PALETTE = [
  new THREE.Color('#2d5427'),
  new THREE.Color('#35602d'),
  new THREE.Color('#274a22'),
  new THREE.Color('#3c6831'),
];

/** Active chunk load radius around the aircraft (metres). */
const CHUNK_LOAD_RADIUS_M = 15500;
/** Dispose chunks once well outside the load radius (hysteresis prevents thrashing). */
const CHUNK_UNLOAD_RADIUS_M = 18500;

function filterTreesOutsideRunways(trees, runwayGeoms, padM = 55) {
  if (!trees?.length || !runwayGeoms?.length) return trees ?? [];
  return trees.filter(([x, , z]) => {
    for (const rw of runwayGeoms) {
      const dx = x - rw.centerEnu.x;
      const dz = z - rw.centerEnu.z;
      const sinH = Math.sin(rw.headingRad);
      const cosH = Math.cos(rw.headingRad);
      const across = dx * cosH - dz * sinH;
      const along = dx * sinH + dz * cosH;
      if (Math.abs(along) <= rw.lengthM / 2 + padM && Math.abs(across) <= rw.widthM / 2 + padM) {
        return false;
      }
    }
    return true;
  });
}

function buildPalmCrownGeometry() {
  // Simple multi-frond fan crown for Arabian / coastal boulevards (OMDB)
  const fronds = [];
  for (let i = 0; i < 6; i++) {
    const f = new THREE.BoxGeometry(0.95, 0.25, 5.2);
    f.translate(0, 0, 2.4);
    f.rotateX(0.32);
    f.rotateY((i * Math.PI * 2) / 6);
    f.translate(0, 6.2, 0);
    fronds.push(f.toNonIndexed());
    f.dispose();
  }
  const top = new THREE.SphereGeometry(0.85, 6, 4);
  top.translate(0, 6.2, 0);
  fronds.push(top.toNonIndexed());
  top.dispose();
  const pos = [];
  const norm = [];
  for (const g of fronds) {
    pos.push(...g.getAttribute('position').array);
    norm.push(...g.getAttribute('normal').array);
    g.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  return out;
}

function InstancedForest({ trees, icao }) {
  const trunkRef = useRef();
  const crownRef = useRef();
  const isPalm = String(icao ?? '').toUpperCase() === 'OMDB';

  const trunkGeo = useMemo(() => {
    const g = new THREE.CylinderGeometry(isPalm ? 0.22 : 0.35, isPalm ? 0.34 : 0.55, isPalm ? 6.2 : 3.0, 5);
    g.translate(0, isPalm ? 3.1 : 1.5, 0);
    return g;
  }, [isPalm]);
  const crownGeo = useMemo(() => (isPalm ? buildPalmCrownGeometry() : buildTreeCrownGeometry()), [isPalm]);

  useEffect(() => () => {
    trunkGeo.dispose();
    crownGeo.dispose();
  }, [trunkGeo, crownGeo]);

  useLayoutEffect(() => {
    if (!trees?.length || !trunkRef.current || !crownRef.current) return;
    const dummy = new THREE.Object3D();
    for (let i = 0; i < trees.length; i++) {
      const [x, y, z, scale] = trees[i];
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, (i * 1.618) % (Math.PI * 2), 0);
      dummy.scale.setScalar(scale);
      dummy.updateMatrix();
      trunkRef.current.setMatrixAt(i, dummy.matrix);
      crownRef.current.setMatrixAt(i, dummy.matrix);
      crownRef.current.setColorAt(i, TREE_PALETTE[i % TREE_PALETTE.length]);
    }
    trunkRef.current.instanceMatrix.needsUpdate = true;
    crownRef.current.instanceMatrix.needsUpdate = true;
    if (crownRef.current.instanceColor) {
      crownRef.current.instanceColor.needsUpdate = true;
    }
  }, [trees]);

  if (!trees?.length) return null;

  return (
    <group name="osm-regional-forest">
      <instancedMesh key={`t-${trees.length}`} ref={trunkRef} args={[trunkGeo, null, trees.length]} frustumCulled={false}>
        <meshStandardMaterial color="#584130" roughness={0.95} />
      </instancedMesh>
      <instancedMesh key={`c-${trees.length}`} ref={crownRef} args={[crownGeo, null, trees.length]} frustumCulled={false} receiveShadow>
        {/* Subtle green base prevents white flash before instanceColor binds without darkening foliage */}
        <meshStandardMaterial color="#b9d6b1" roughness={0.92} />
      </instancedMesh>
    </group>
  );
}

function NightCityLights({ data, icao }) {
  const streetRef = useRef();
  const winRef = useRef();
  const obstrRef = useRef();

  const geos = useMemo(() => buildOsmNightLightsGeometries(data), [data]);

  useEffect(() => () => {
    if (!geos) return;
    geos.streetlights?.dispose();
    geos.obstructions?.dispose();
    geos.windows?.dispose();
  }, [geos]);

  useFrame(() => {
    const n = nightnessNow(icao);
    const active = n > 0.03;
    if (streetRef.current) {
      streetRef.current.visible = active;
      streetRef.current.material.opacity = n * 0.85;
    }
    if (winRef.current) {
      winRef.current.visible = active;
      winRef.current.material.opacity = n * 0.58;
    }
    if (obstrRef.current) {
      obstrRef.current.visible = active;
      const pulse = 0.5 + 0.5 * Math.sin((performance.now() / 1000) * 3.1);
      obstrRef.current.material.opacity = n * (0.45 + 0.55 * pulse);
    }
  });

  if (!geos) return null;

  return (
    <group name="osm-night-city-lights">
      {geos.streetlights && (
        <points ref={streetRef} geometry={geos.streetlights} frustumCulled={false}>
          <pointsMaterial
            vertexColors
            map={haloTexture()}
            size={4.8}
            sizeAttenuation={false}
            transparent
            opacity={0}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </points>
      )}
      {geos.windows && (
        <points ref={winRef} geometry={geos.windows} frustumCulled={false}>
          <pointsMaterial
            vertexColors
            map={lampTexture()}
            size={3.0}
            sizeAttenuation={false}
            transparent
            opacity={0}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </points>
      )}
      {geos.obstructions && (
        <points ref={obstrRef} geometry={geos.obstructions} frustumCulled={false}>
          <pointsMaterial
            color="#ff2626"
            map={lampTexture()}
            size={6.5}
            sizeAttenuation={false}
            transparent
            opacity={0}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </points>
      )}
    </group>
  );
}

/**
 * Renders one loaded region or spatial chunk with shared procedural facade
 * materials, roads/bridges, instanced trees, and night lights.
 */
function SceneryChunk({ data, icao, materials, runwayGeoms }) {
  const bldgGeos = useMemo(
    () => (data?.buildings?.length ? buildOsmRegionalBuildingGeometries(data.buildings) : null),
    [data],
  );
  const roadGeos = useMemo(
    () => (data?.roads?.length ? buildOsmRoadAndBridgeGeometries(data.roads) : null),
    [data],
  );
  const waterGeo = useMemo(
    () => (data?.water?.length ? buildOsmWaterGeometries(data.water) : null),
    [data],
  );
  const safeTrees = useMemo(
    () => filterTreesOutsideRunways(data?.trees, runwayGeoms, 55),
    [data, runwayGeoms],
  );

  useEffect(() => () => {
    if (bldgGeos) {
      for (const g of Object.values(bldgGeos)) g?.dispose();
    }
    if (roadGeos) {
      for (const g of Object.values(roadGeos)) g?.dispose();
    }
    waterGeo?.dispose();
  }, [bldgGeos, roadGeos, waterGeo]);

  if (!data) return null;

  return (
    <group>
      {bldgGeos?.commercialWalls && (
        <mesh geometry={bldgGeos.commercialWalls} material={materials.glass} receiveShadow castShadow />
      )}
      {bldgGeos?.townWalls && (
        <mesh geometry={bldgGeos.townWalls} material={materials.town} receiveShadow />
      )}
      {bldgGeos?.terracottaRoofs && (
        <mesh geometry={bldgGeos.terracottaRoofs} material={materials.terracotta} receiveShadow />
      )}
      {bldgGeos?.slateRoofs && (
        <mesh geometry={bldgGeos.slateRoofs} material={materials.slate} receiveShadow />
      )}
      {roadGeos?.roads && (
        <mesh geometry={roadGeos.roads} material={materials.road} receiveShadow />
      )}
      {roadGeos?.bridges && (
        <mesh geometry={roadGeos.bridges} material={materials.bridge} receiveShadow castShadow />
      )}
      {roadGeos?.bridgePiers && (
        <mesh geometry={roadGeos.bridgePiers} material={materials.pier} receiveShadow />
      )}
      {waterGeo && (
        <mesh geometry={waterGeo} material={materials.water} receiveShadow />
      )}
      {data.roads?.length > 0 && <RoadTraffic roads={data.roads} icao={icao} />}
      {safeTrees.length > 0 && <InstancedForest trees={safeTrees} icao={icao} />}
      <NightCityLights data={data} icao={icao} />
    </group>
  );
}

const _jsonCache = new Map();

function fetchJsonCached(url) {
  if (_jsonCache.has(url)) return _jsonCache.get(url);
  const p = fetch(url)
    .then((res) => {
      const ct = (res.headers.get('content-type') ?? '').toLowerCase();
      // Guard against Vite SPA fallback returning index.html (200) for missing chunk manifests.
      if (!res.ok || !ct.includes('json')) return null;
      return res.json();
    })
    .then((json) => {
      if (!json) _jsonCache.delete(url);
      return json;
    })
    .catch(() => {
      _jsonCache.delete(url);
      return null;
    });
  _jsonCache.set(url, p);
  return p;
}

function createSharedMaterials() {
  const tex = getFacadeTextures();
  return {
    /*
      Keep `metalness` near zero when no scene PMREM environment map exists:
      high metalness reflects pure `#000000` black on faces turned away from
      the directional sun, which turned Dubai skyscrapers into black slabs.
    */
    glass: new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      map: tex?.glass.map ?? null,
      emissive: new THREE.Color('#ffdca8'),
      emissiveMap: tex?.glass.emissiveMap ?? null,
      emissiveIntensity: 0,
      roughness: 0.55,
      metalness: 0.04,
    }),
    town: new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      map: tex?.town.map ?? null,
      emissive: new THREE.Color('#ffc97d'),
      emissiveMap: tex?.town.emissiveMap ?? null,
      emissiveIntensity: 0,
      roughness: 0.88,
      metalness: 0.0,
    }),
    terracotta: new THREE.MeshStandardMaterial({
      color: '#a35f4d',
      roughness: 0.86,
      metalness: 0.0,
    }),
    slate: new THREE.MeshStandardMaterial({
      color: '#6b7482',
      roughness: 0.84,
      metalness: 0.0,
    }),
    road: new THREE.MeshStandardMaterial({
      color: '#dce1e8',
      map: tex?.road ?? null,
      roughness: 0.92,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -2,
    }),
    bridge: new THREE.MeshStandardMaterial({
      color: '#dde2e8',
      map: tex?.road ?? null,
      roughness: 0.84,
      metalness: 0.0,
    }),
    pier: new THREE.MeshStandardMaterial({
      color: '#a9b1ba',
      roughness: 0.9,
      metalness: 0.0,
    }),
    water: new THREE.MeshStandardMaterial({
      color: '#1b6482',
      map: tex?.water ?? null,
      roughness: 0.14,
      metalness: 0.18,
      transparent: true,
      opacity: 0.94,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  };
}

export function OsmRegionalScenery({ icao }) {
  const [mode, setMode] = useState(null); // 'chunks' | 'legacy' | null
  const [manifest, setManifest] = useState(null);
  const [legacyData, setLegacyData] = useState(null);
  const [loadedChunks, setLoadedChunks] = useState(() => new Map());
  const inFlightRef = useRef(new Set());
  const lastCheckRef = useRef(0);

  const materials = useMemo(() => createSharedMaterials(), []);
  const origin = useMemo(() => {
    const ap = icao ? getAirport(icao) : null;
    return ap ? originFor(ap) : null;
  }, [icao]);
  const runwayGeoms = useMemo(() => {
    const ap = icao ? getAirport(icao) : null;
    return ap && origin ? computeRunwaysGeometry(ap, origin) : [];
  }, [icao, origin]);

  useEffect(() => () => {
    for (const m of Object.values(materials)) m?.dispose();
  }, [materials]);

  // Animate emissive night windows & subtle water ripple drift across all loaded chunks.
  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.1);
    const n = nightnessNow(icao);
    materials.glass.emissiveIntensity = n > 0.02 ? n * 1.15 : 0;
    materials.town.emissiveIntensity = n > 0.02 ? n * 0.95 : 0;
    if (materials.water?.map) {
      materials.water.map.offset.x = (materials.water.map.offset.x + dt * 0.012) % 1;
      materials.water.map.offset.y = (materials.water.map.offset.y + dt * 0.006) % 1;
    }

    // Stream spatial chunks as the aircraft flies (throttled ~1.25 Hz).
    if (mode !== 'chunks' || !manifest?.chunks?.length || !origin) return;
    const now = performance.now();
    if (now - lastCheckRef.current < 800) return;
    lastCheckRef.current = now;

    let ax = 0;
    let az = 0;
    if (simulation.ready) {
      const t = simulation.current;
      const enu = geodeticToEnu(t[T.LAT], t[T.LON], t[T.ALT_MSL], origin);
      ax = enu.x;
      az = enu.z;
    }

    const toLoad = [];
    const toDrop = [];
    for (const ch of manifest.chunks) {
      const d = Math.hypot(ch.cx - ax, ch.cz - az);
      const has = loadedChunks.has(ch.key);
      if (d <= CHUNK_LOAD_RADIUS_M && !has && !inFlightRef.current.has(ch.key)) {
        toLoad.push(ch);
      } else if (d > CHUNK_UNLOAD_RADIUS_M && has) {
        toDrop.push(ch.key);
      }
    }

    if (toDrop.length) {
      setLoadedChunks((prev) => {
        const next = new Map(prev);
        for (const k of toDrop) next.delete(k);
        return next;
      });
    }
    for (const ch of toLoad.slice(0, 6)) {
      inFlightRef.current.add(ch.key);
      const url = `/scenery/chunks/${icao.toLowerCase()}/${ch.file}`;
      fetchJsonCached(url).then((json) => {
        inFlightRef.current.delete(ch.key);
        if (!json) return;
        setLoadedChunks((prev) => {
          if (prev.has(ch.key)) return prev;
          const next = new Map(prev);
          next.set(ch.key, json);
          return next;
        });
      });
    }
  });

  useEffect(() => {
    if (!icao) {
      setMode(null);
      setManifest(null);
      setLegacyData(null);
      setLoadedChunks(new Map());
      return undefined;
    }
    let alive = true;
    const key = icao.toLowerCase();
    setMode(null);
    setManifest(null);
    setLegacyData(null);
    setLoadedChunks(new Map());
    inFlightRef.current.clear();
    lastCheckRef.current = 0;

    // Prefer tiled 12 km+ chunks; fall back seamlessly to single-file JSON.
    fetchJsonCached(`/scenery/chunks/${key}/manifest.json`).then((man) => {
      if (!alive) return;
      if (man?.chunks?.length) {
        setManifest(man);
        setMode('chunks');
        return;
      }
      fetchJsonCached(`/scenery/osm-regional-${key}.json`).then((json) => {
        if (!alive || !json) return;
        setLegacyData(json);
        setMode('legacy');
      });
    });

    return () => { alive = false; };
  }, [icao]);

  const chunkEntries = useMemo(() => [...loadedChunks.entries()], [loadedChunks]);

  return (
    <group name="osm-regional-scenery">
      {mode === 'legacy' && legacyData && (
        <SceneryChunk data={legacyData} icao={icao} materials={materials} runwayGeoms={runwayGeoms} />
      )}
      {mode === 'chunks' && chunkEntries.map(([key, data]) => (
        <SceneryChunk key={key} data={data} icao={icao} materials={materials} runwayGeoms={runwayGeoms} />
      ))}
      <Landmarks icao={icao} />
    </group>
  );
}
