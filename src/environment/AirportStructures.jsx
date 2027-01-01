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
import { AirportRampProps } from './AirportRampProps.jsx';
import { getFacadeTextures } from './facadeTextures.js';
import * as THREE from 'three';
import { lampTexture } from './lightSprites.js';
import { weather } from '../weather/weatherRuntime.js';
import { nightnessNow } from './nightness.js';

const CONCRETE = '#6e6f6b';
const OSM_PAVEMENT = '#b8bcc2';
const TAXI_CENTRELINE = '#c9b031';
const HANGAR_WALL = '#8d939a';
const HANGAR_ROOF = '#5b626a';

let cachedConcreteTex = null;
function getConcreteTexture() {
  if (typeof document === 'undefined') return null;
  if (cachedConcreteTex) return cachedConcreteTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#62676f';
  ctx.fillRect(0, 0, 256, 256);
  // Subtle concrete slab joints + aggregate speckling
  ctx.strokeStyle = 'rgba(38, 42, 48, 0.35)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= 256; i += 64) {
    ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 256); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(256, i); ctx.stroke();
  }
  for (let i = 0; i < 3500; i++) {
    const v = 78 + Math.floor(Math.random() * 44);
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 4},0.25)`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 2);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(16, 16);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedConcreteTex = tex;
  return tex;
}

let cachedGrassTex = null;
function getGrassTexture() {
  if (typeof document === 'undefined') return null;
  if (cachedGrassTex) return cachedGrassTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  for (let x = 0; x < 256; x += 32) {
    ctx.fillStyle = (x / 32) % 2 === 0 ? '#425530' : '#4a5f35';
    ctx.fillRect(x, 0, 32, 256);
  }
  for (let i = 0; i < 2400; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(96,120,62,0.18)' : 'rgba(38,52,26,0.18)';
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 2, 3);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 24);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedGrassTex = tex;
  return tex;
}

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
  const tex = useMemo(() => getFacadeTextures(), []);
  const concreteTex = useMemo(() => getConcreteTexture(), []);
  const termMatRef = useRef();
  const otherMatRef = useRef();

  useFrame(() => {
    const n = nightnessNow();
    if (termMatRef.current) termMatRef.current.emissiveIntensity = n > 0.02 ? n * 1.15 : 0;
    if (otherMatRef.current) otherMatRef.current.emissiveIntensity = n > 0.02 ? n * 0.75 : 0;
  });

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
          <meshStandardMaterial color={OSM_PAVEMENT} map={concreteTex} roughness={0.94} />
        </mesh>
      )}
      {geos.centreline && (
        <mesh geometry={geos.centreline}>
          <meshStandardMaterial color={TAXI_CENTRELINE} roughness={0.9} />
        </mesh>
      )}
      {geos.terminal && (
        <mesh geometry={geos.terminal} castShadow receiveShadow>
          <meshStandardMaterial
            ref={termMatRef}
            color="#e6eef5"
            map={tex?.glass.map ?? null}
            emissive="#ffdca8"
            emissiveMap={tex?.glass.emissiveMap ?? null}
            emissiveIntensity={0}
            roughness={0.54}
            metalness={0.04}
          />
        </mesh>
      )}
      {geos.hangar && (
        <mesh geometry={geos.hangar} castShadow receiveShadow>
          <meshStandardMaterial
            color="#d8dee5"
            map={tex?.hangar ?? null}
            roughness={0.68}
            metalness={0.08}
          />
        </mesh>
      )}
      {geos.tower && (
        <mesh geometry={geos.tower} castShadow receiveShadow>
          <meshStandardMaterial
            color="#e8edf2"
            map={tex?.town.map ?? null}
            roughness={0.82}
            metalness={0.0}
          />
        </mesh>
      )}
      {geos.towerCab && (
        <mesh geometry={geos.towerCab} castShadow receiveShadow>
          <meshStandardMaterial
            color="#6b9ec2"
            map={tex?.glass.map ?? null}
            emissive="#fff0c8"
            emissiveIntensity={0.22}
            roughness={0.25}
            metalness={0.08}
          />
        </mesh>
      )}
      {geos.other && (
        <mesh geometry={geos.other} castShadow receiveShadow>
          <meshStandardMaterial
            ref={otherMatRef}
            color="#dcd6cc"
            map={tex?.town.map ?? null}
            emissive="#ffc97d"
            emissiveMap={tex?.town.emissiveMap ?? null}
            emissiveIntensity={0}
            roughness={0.86}
            metalness={0.0}
          />
        </mesh>
      )}
    </group>
  );
}

export function AirportStructures({ runway, primaryGeom, runwayGeoms = [], realTerrain = false }) {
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
      {osmScenery && <AirportRampProps icao={runway.icao} runwayGeoms={runwayGeoms} />}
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
            <meshStandardMaterial color="#cfd6c8" map={getGrassTexture()} roughness={1} />
          </mesh>
        ))}
      </group>
    </group>
  );
}
