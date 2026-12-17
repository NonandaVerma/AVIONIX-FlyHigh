/**
 * Airport structures: taxiway, apron, hangars, windsock, perimeter.
 *
 * These exist for DEPTH and SCALE, not decoration. Without objects of known
 * size beside the runway you cannot judge height on the flare or speed on the
 * roll — the runway alone is a featureless strip. Hangars are ~12 m tall and
 * the windsock mast 4 m, which gives the eye something to measure against.
 *
 * All primitives, self-created, nothing to licence.
 */
import { useMemo } from 'react';
import * as THREE from 'three';

const CONCRETE = '#6e6f6b';
const HANGAR_WALL = '#8d939a';
const HANGAR_ROOF = '#5b626a';
const GRASS_DARK = '#44552f';

function Hangar({ position, rotation = 0, width = 26, depth = 18, height = 7 }) {
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      {/* Walls */}
      <mesh position={[0, height / 2, 0]} castShadow receiveShadow>
        <boxGeometry args={[width, height, depth]} />
        <meshStandardMaterial color={HANGAR_WALL} roughness={0.85} metalness={0.1} />
      </mesh>
      {/* Curved roof — the classic arched GA hangar */}
      <mesh position={[0, height, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[depth / 2, depth / 2, width, 18, 1, false, 0, Math.PI]} />
        <meshStandardMaterial color={HANGAR_ROOF} roughness={0.8} metalness={0.15} />
      </mesh>
      {/* Door opening */}
      <mesh position={[0, height * 0.42, depth / 2 + 0.06]}>
        <planeGeometry args={[width * 0.72, height * 0.8]} />
        <meshStandardMaterial color="#3a4046" roughness={0.9} />
      </mesh>
    </group>
  );
}

function Windsock({ position }) {
  return (
    <group position={position}>
      <mesh position={[0, 2, 0]} castShadow>
        <cylinderGeometry args={[0.07, 0.09, 4, 8]} />
        <meshStandardMaterial color="#d8dde2" metalness={0.3} roughness={0.6} />
      </mesh>
      {/* Sock. Static for now: wind is not modelled, and animating it would
          imply a wind state the simulation does not have. */}
      <mesh position={[0.9, 3.8, 0]} rotation={[0, 0, -Math.PI / 2 - 0.35]} castShadow>
        <coneGeometry args={[0.32, 1.8, 10, 1, true]} />
        <meshStandardMaterial color="#e2622b" side={THREE.DoubleSide} roughness={0.9} />
      </mesh>
    </group>
  );
}

/** Runway threshold / edge lighting, laid out along the strip. */
export function RunwayLights({ length, width }) {
  const positions = useMemo(() => {
    const out = [];
    for (let z = -length / 2; z <= length / 2; z += 60) {
      out.push([-width / 2 - 1.5, 0.22, z], [width / 2 + 1.5, 0.22, z]);
    }
    return out;
  }, [length, width]);

  return (
    <group>
      {positions.map((p, i) => (
        <mesh key={i} position={p}>
          <boxGeometry args={[0.35, 0.42, 0.35]} />
          <meshStandardMaterial color="#e8ecef" emissive="#8fb6d8" emissiveIntensity={0.35} />
        </mesh>
      ))}
    </group>
  );
}

export function AirportStructures({ runway, realTerrain = false }) {
  const { lengthM, widthM } = runway;
  const taxiwayX = widthM / 2 + 70;

  return (
    <group name="airport-structures">
      {/* Parallel taxiway */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[taxiwayX, 0.015, 0]} receiveShadow>
        <planeGeometry args={[18, lengthM * 0.8]} />
        <meshStandardMaterial color={CONCRETE} roughness={0.95} />
      </mesh>
      {/* Taxiway centreline */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[taxiwayX, 0.03, 0]}>
        <planeGeometry args={[0.5, lengthM * 0.8]} />
        <meshStandardMaterial color="#c9b031" roughness={0.9} />
      </mesh>

      {/* Connecting links at each end and mid-field */}
      {[-lengthM * 0.35, 0, lengthM * 0.35].map((z, i) => (
        <mesh key={i} rotation={[-Math.PI / 2, 0, 0]} position={[(widthM / 2 + taxiwayX) / 2, 0.015, z]} receiveShadow>
          <planeGeometry args={[taxiwayX - widthM / 2, 16]} />
          <meshStandardMaterial color={CONCRETE} roughness={0.95} />
        </mesh>
      ))}

      {/* Apron with a few tie-down spots */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[taxiwayX + 55, 0.015, -220]} receiveShadow>
        <planeGeometry args={[90, 120]} />
        <meshStandardMaterial color={CONCRETE} roughness={0.95} />
      </mesh>

      {/* Hangars along the apron */}
      <Hangar position={[taxiwayX + 72, 0, -300]} rotation={Math.PI} />
      <Hangar position={[taxiwayX + 72, 0, -255]} rotation={Math.PI} />
      <Hangar position={[taxiwayX + 72, 0, -210]} rotation={Math.PI} width={34} depth={22} height={8} />

      {/* Small terminal / FBO */}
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

      <Windsock position={[widthM / 2 + 28, 0, -lengthM * 0.3]} />
      <RunwayLights length={lengthM} width={widthM} />

      {/* Mown grass strip either side of the runway.
          Drawn ONLY with the procedural terrain: over real aerial imagery it
          would paint flat green across actual photographed ground, which is
          exactly the "painted landscape pretending to be scenery" the brief
          rules out. */}
      {!realTerrain && [-1, 1].map((s) => (
        <mesh key={s} rotation={[-Math.PI / 2, 0, 0]} position={[s * (widthM / 2 + 30), 0.005, 0]} receiveShadow>
          <planeGeometry args={[60, lengthM + 160]} />
          <meshStandardMaterial color={GRASS_DARK} roughness={1} />
        </mesh>
      ))}
    </group>
  );
}
