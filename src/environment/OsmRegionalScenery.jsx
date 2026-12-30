/**
 * Renders surrounding 3–4 km OSM town buildings, valley forests (`InstancedMesh`),
 * and night city illumination (roadway streetlights, sparse lit facade windows,
 * and tall-building red obstruction beacons) over real Terrarium terrain.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { nightnessNow } from './AirportNightLights.jsx';
import { lampTexture, haloTexture } from './lightSprites.js';
import {
  buildOsmRegionalBuildingGeometries,
  buildOsmNightLightsGeometries,
  buildTreeCrownGeometry,
} from './osmSceneryGeometry.js';

const TREE_PALETTE = [
  new THREE.Color('#2d5427'),
  new THREE.Color('#35602d'),
  new THREE.Color('#274a22'),
  new THREE.Color('#3c6831'),
];

function InstancedForest({ trees }) {
  const trunkRef = useRef();
  const crownRef = useRef();

  const trunkGeo = useMemo(() => {
    const g = new THREE.CylinderGeometry(0.35, 0.55, 3.0, 5);
    g.translate(0, 1.5, 0);
    return g;
  }, []);
  const crownGeo = useMemo(() => buildTreeCrownGeometry(), []);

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
      <instancedMesh ref={trunkRef} args={[trunkGeo, null, trees.length]} frustumCulled={false}>
        <meshStandardMaterial color="#584130" roughness={0.95} />
      </instancedMesh>
      <instancedMesh ref={crownRef} args={[crownGeo, null, trees.length]} frustumCulled={false} receiveShadow>
        <meshStandardMaterial color="#ffffff" roughness={0.92} />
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
      streetRef.current.material.opacity = n * 0.82;
    }
    if (winRef.current) {
      winRef.current.visible = active;
      winRef.current.material.opacity = n * 0.72;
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
            size={3.2}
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

const _regionalCache = new Map();

function loadRegionalScenery(icao) {
  const key = icao.toLowerCase();
  if (_regionalCache.has(key)) return _regionalCache.get(key);
  const p = fetch(`/scenery/osm-regional-${key}.json`)
    .then((res) => (res.ok ? res.json() : null))
    .then((json) => {
      if (!json) _regionalCache.delete(key);
      return json;
    })
    .catch(() => {
      _regionalCache.delete(key);
      return null;
    });
  _regionalCache.set(key, p);
  return p;
}

export function OsmRegionalScenery({ icao }) {
  const [data, setData] = useState(null);

  useEffect(() => {
    if (!icao) {
      setData(null);
      return undefined;
    }
    let alive = true;
    setData(null);

    loadRegionalScenery(icao).then((json) => {
      if (alive && json) setData(json);
    });

    return () => {
      alive = false;
    };
  }, [icao]);

  const bldgGeos = useMemo(
    () => (data?.buildings ? buildOsmRegionalBuildingGeometries(data.buildings) : null),
    [data],
  );

  useEffect(() => () => {
    if (!bldgGeos) return;
    for (const g of Object.values(bldgGeos)) {
      g?.dispose();
    }
  }, [bldgGeos]);

  if (!data) return null;

  return (
    <group name="osm-regional-scenery">
      {bldgGeos?.commercialWalls && (
        <mesh geometry={bldgGeos.commercialWalls} receiveShadow>
          <meshStandardMaterial color="#b7c0c9" roughness={0.78} metalness={0.14} />
        </mesh>
      )}
      {bldgGeos?.townWalls && (
        <mesh geometry={bldgGeos.townWalls} receiveShadow>
          <meshStandardMaterial color="#d2cac0" roughness={0.88} metalness={0.04} />
        </mesh>
      )}
      {bldgGeos?.terracottaRoofs && (
        <mesh geometry={bldgGeos.terracottaRoofs} receiveShadow>
          <meshStandardMaterial color="#8c4f41" roughness={0.86} />
        </mesh>
      )}
      {bldgGeos?.slateRoofs && (
        <mesh geometry={bldgGeos.slateRoofs} receiveShadow>
          <meshStandardMaterial color="#525860" roughness={0.85} metalness={0.08} />
        </mesh>
      )}
      {data.trees?.length > 0 && <InstancedForest trees={data.trees} />}
      <NightCityLights data={data} icao={icao} />
    </group>
  );
}
