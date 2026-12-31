/**
 * Airport structures: OSM buildings, aprons, taxiways, windsock, signs, and
 * night lighting, with procedural fallback when an airport has no OSM record.
 *
 * Uses committed build-time OpenStreetMap geometry (`osmAirportScenery.json`)
 * compiled into minimal merged `BufferGeometry` groups (~4–6 draw calls per
 * airport) so terminals, hangars, control towers, aprons, and taxiways render
 * smoothly without runtime Overpass fetches.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { AirportNightLights } from './AirportNightLights.jsx';
import { AirfieldSigns } from './AirfieldSigns.jsx';
import { getOsmAirportScenery } from './osmScenery.js';
import { buildOsmSceneryGeometries } from './osmSceneryGeometry.js';
import { OsmRegionalScenery } from './OsmRegionalScenery.jsx';
import * as THREE from 'three';
import { lampTexture } from './lightSprites.js';
import { weather } from '../weather/weatherRuntime.js';
import { nightnessNow } from './nightness.js';

const CONCRETE = '#6e6f6b';
const OSM_PAVEMENT = '#595b58';
const TAXI_CENTRELINE = '#c9b031';
const HANGAR_WALL = '#8d939a';
const HANGAR_ROOF = '#5b626a';
const GRASS_DARK = '#44552f';

function Hangar({ position, rotation = 0, width = 26, depth = 18, height = 7 }) {
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[width, height, depth]} />
        <meshStandardMaterial color={HANGAR_WALL} roughness={0.85} metalness={0.1} />
      </mesh>
      <mesh position={[0, height, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[depth / 2, depth / 2, width, 18, 1, false, 0, Math.PI]} />
        <meshStandardMaterial color={HANGAR_ROOF} roughness={0.8} metalness={0.15} />
      </mesh>
      <mesh position={[0, height * 0.42, depth / 2 + 0.06]}>
        <planeGeometry args={[width * 0.72, height * 0.8]} />
        <meshStandardMaterial color="#3a4046" roughness={0.9} />
      </mesh>
    </group>
  );
}

/**
 * The windsock, lit at night.
 *
 * ── WHY IT HAS TO BE LIT ──
 * At a field with no tower and no ATIS, the windsock is the ONLY source of
 * wind information a pilot has, and the wind decides which runway they land
 * on. An unlit sock at a night-usable airport is not a cosmetic omission: it
 * removes the one instrument that answers "which way do I land?" at exactly
 * the time of day the question is hardest.
 *
 * So the standard requires it to be either internally lit or floodlit. This
 * is floodlit — a downward lamp on the mast — which is the commoner
 * arrangement at a GA field and the cheaper one to render, since it needs one
 * sprite and one light rather than a second material on the sock.
 */
function Windsock({ position }) {
  const lampRef = useRef();
  const glowRef = useRef();

  useFrame(() => {
    const n = nightnessNow();

    /*
      Unlike the runway lighting, this does NOT wait on the pilot. A windsock
      floodlight is on a photocell or a dusk timer, independent of the
      pilot-controlled circuit — which is the point: you need to read the wind
      BEFORE you decide which runway to key the lights for.
    */
    if (lampRef.current) {
      lampRef.current.intensity = n * 9;
      lampRef.current.visible = n > 0.02;
    }
    if (glowRef.current) {
      glowRef.current.material.opacity = n * 0.8;
      glowRef.current.visible = n > 0.02;
    }
  });

  return (
    <group position={position}>
      <mesh position={[0, 2, 0]} castShadow>
        <cylinderGeometry args={[0.07, 0.09, 4, 8]} />
        <meshStandardMaterial color="#d8dde2" metalness={0.3} roughness={0.6} />
      </mesh>
      <mesh position={[0.9, 3.8, 0]} rotation={[0, 0, -Math.PI / 2 - 0.35]} castShadow>
        <coneGeometry args={[0.32, 1.8, 10, 1, true]} />
        <meshStandardMaterial color="#e2622b" side={THREE.DoubleSide} roughness={0.9} />
      </mesh>

      {/* The floodlight itself: a lamp above the sock, pointing down at it. */}
      <pointLight
        ref={lampRef}
        position={[0, 4.6, 0]}
        distance={14}
        decay={2}
        color="#fff0d0"
        intensity={0}
      />
      <sprite ref={glowRef} position={[0, 4.6, 0]} scale={[0.5, 0.5, 0.5]}>
        <spriteMaterial
          map={lampTexture()}
          color="#fff0d0"
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </sprite>
    </group>
  );
}

function OsmSceneryGroup({ scenery }) {
  const geos = useMemo(() => buildOsmSceneryGeometries(scenery), [scenery]);

  useEffect(() => () => {
    if (!geos) return;
    for (const g of Object.values(geos)) {
      g?.dispose();
    }
  }, [geos]);

  if (!geos) return null;

  return (
    <group name="osm-airport-scenery">
      {geos.pavement && (
        <mesh geometry={geos.pavement} receiveShadow>
          <meshStandardMaterial color={OSM_PAVEMENT} roughness={0.95} />
        </mesh>
      )}
      {geos.centreline && (
        <mesh geometry={geos.centreline}>
          <meshStandardMaterial color={TAXI_CENTRELINE} roughness={0.9} />
        </mesh>
      )}
      {geos.terminal && (
        <mesh geometry={geos.terminal} castShadow receiveShadow>
          <meshStandardMaterial color="#c4c9ce" roughness={0.78} metalness={0.12} />
        </mesh>
      )}
      {geos.hangar && (
        <mesh geometry={geos.hangar} castShadow receiveShadow>
          <meshStandardMaterial color="#7d858d" roughness={0.78} metalness={0.25} />
        </mesh>
      )}
      {geos.tower && (
        <mesh geometry={geos.tower} castShadow receiveShadow>
          <meshStandardMaterial color="#d4d8dc" roughness={0.85} />
        </mesh>
      )}
      {geos.towerCab && (
        <mesh geometry={geos.towerCab} castShadow receiveShadow>
          <meshStandardMaterial color="#2a4a5e" roughness={0.2} metalness={0.55} />
        </mesh>
      )}
      {geos.other && (
        <mesh geometry={geos.other} castShadow receiveShadow>
          <meshStandardMaterial color="#9aa0a6" roughness={0.88} metalness={0.08} />
        </mesh>
      )}
    </group>
  );
}

export function AirportStructures({ runway, primaryGeom, realTerrain = false }) {
  const { lengthM, widthM } = runway;
  const taxiwayX = widthM / 2 + 70;
  const osmScenery = useMemo(() => getOsmAirportScenery(runway.icao), [runway.icao]);

  const localPos = primaryGeom
    ? [primaryGeom.centerEnu.x, 0, primaryGeom.centerEnu.z]
    : [0, 0, 0];
  const localRot = primaryGeom ? [0, -primaryGeom.headingRad, 0] : [0, 0, 0];

  return (
    <group name="airport-structures">
      {/* Real OSM buildings, aprons, and taxiways live in Scene ENU */}
      {osmScenery && <OsmSceneryGroup scenery={osmScenery} />}
      {realTerrain && <OsmRegionalScenery icao={runway.icao} />}

      {/* Night ramp lighting + beacon + city glow */}
      <AirportNightLights
        taxiwayX={taxiwayX}
        icao={runway.icao}
        osmScenery={osmScenery}
        runwayPos={localPos}
        runwayRot={localRot}
      />

      {/* Runway-local elements (signs, windsock, procedural fallback when no OSM data exists) */}
      <group position={localPos} rotation={localRot}>
        {!osmScenery && (
          <>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[taxiwayX, 0.015, 0]} receiveShadow>
              <planeGeometry args={[18, lengthM * 0.8]} />
              <meshStandardMaterial color={CONCRETE} roughness={0.95} />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[taxiwayX, 0.03, 0]}>
              <planeGeometry args={[0.5, lengthM * 0.8]} />
              <meshStandardMaterial color={TAXI_CENTRELINE} roughness={0.9} />
            </mesh>
            {[-lengthM * 0.35, 0, lengthM * 0.35].map((z, i) => (
              <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[(widthM / 2 + taxiwayX) / 2, 0.015, z]} receiveShadow>
                <planeGeometry args={[taxiwayX - widthM / 2, 16]} />
                <meshStandardMaterial color={CONCRETE} roughness={0.95} />
              </mesh>
            ))}
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[taxiwayX + 55, 0.015, -220]} receiveShadow>
              <planeGeometry args={[90, 120]} />
              <meshStandardMaterial color={CONCRETE} roughness={0.95} />
            </mesh>
            <Hangar position={[taxiwayX + 72, 0, -300]} rotation={Math.PI} />
            <Hangar position={[taxiwayX + 72, 0, -255]} rotation={Math.PI} />
            <Hangar position={[taxiwayX + 72, 0, -210]} rotation={Math.PI} width={34} depth={22} height={8} />
            <group position={[taxiwayX + 30, 0, -150]}>
              <mesh position={[0, 3.2, 0]} castShadow receiveShadow>
                <boxGeometry args={[22, 6.4, 13]} />
                <meshStandardMaterial color="#b9bfc4" roughness={0.9} />
              </mesh>
              <mesh position={[0, 6.6, 0]} castShadow>
                <boxGeometry args={[23, 0.4, 14]} />
                <meshStandardMaterial color="#4a5157" roughness={0.9} />
              </mesh>
            </group>
          </>
        )}

        <AirfieldSigns runway={runway} taxiwayX={taxiwayX} />
        <Windsock position={[widthM / 2 + 28, 0, -lengthM * 0.3]} />

        {!realTerrain && [-1, 1].map((s) => (
          <mesh key={s} rotation={[-Math.PI / 2, 0, 0]} position={[s * (widthM / 2 + 30), 0.005, 0]} receiveShadow>
            <planeGeometry args={[60, lengthM + 160]} />
            <meshStandardMaterial color={GRASS_DARK} roughness={1} />
          </mesh>
        ))}
      </group>
    </group>
  );
}
