/**
 * Deterministic parked aircraft (airliners & GA singles), painted apron stand
 * boxes with yellow lead-in lines & red safety hatching, glass passenger jet
 * bridges (jetways), tall apron floodlight masts, static GSE (boarding stairs,
 * pushback tugs, fuel trucks, baggage trains), and animated moving airport
 * service vehicles cruising along the ramps with flashing amber beacons.
 *
 * 100% procedural, zero API keys, low metalness + PMREM sky reflections.
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { getOsmAirportScenery } from './osmScenery.js';
import { nightnessNow } from './nightness.js';
import { computeRampPlacements, LIVERY_COLORS } from './rampPlacement.js';
import { lampTexture } from './lightSprites.js';

export { computeRampPlacements };

/** Shared materials. */
const M = {
  fuselage: new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.34, metalness: 0.14 }),
  wing: new THREE.MeshStandardMaterial({ color: '#dde3ea', roughness: 0.42, metalness: 0.12 }),
  dark: new THREE.MeshStandardMaterial({ color: '#262d36', roughness: 0.85, metalness: 0.08 }),
  glass: new THREE.MeshStandardMaterial({ color: '#2a4a68', roughness: 0.16, metalness: 0.25 }),
  jetwayGlass: new THREE.MeshStandardMaterial({
    color: '#9ec5e6',
    emissive: '#ffdca8',
    emissiveIntensity: 0.1,
    roughness: 0.22,
    metalness: 0.18,
    transparent: true,
    opacity: 0.82,
  }),
  metal: new THREE.MeshStandardMaterial({ color: '#94a0ad', roughness: 0.48, metalness: 0.18 }),
  tire: new THREE.MeshStandardMaterial({ color: '#1b1f24', roughness: 0.92, metalness: 0.02 }),
  yellow: new THREE.MeshStandardMaterial({ color: '#e2aa20', roughness: 0.48, metalness: 0.06 }),
  white: new THREE.MeshStandardMaterial({ color: '#eef2f6', roughness: 0.45, metalness: 0.05 }),
  orange: new THREE.MeshStandardMaterial({ color: '#d46828', roughness: 0.55, metalness: 0.06 }),
  cabinLit: new THREE.MeshStandardMaterial({
    color: '#2b3d52',
    emissive: '#ffdf9e',
    emissiveIntensity: 0.45,
    roughness: 0.28,
    metalness: 0.08,
  }),
};

const LIVERY_MATS = LIVERY_COLORS.map(
  (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.12 }),
);

const _standTexCache = new Map();
function getStandMarkingTexture(label, isAirliner = true) {
  const key = `${label}-${isAirliner ? 'A' : 'G'}`;
  if (typeof document === 'undefined') return null;
  if (_standTexCache.has(key)) return _standTexCache.get(key);
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);

  // Dashed white safety bay outline
  ctx.strokeStyle = 'rgba(235, 240, 245, 0.72)';
  ctx.lineWidth = 4;
  ctx.setLineDash([12, 8]);
  ctx.strokeRect(18, 18, 220, 220);
  ctx.setLineDash([]);

  // Red hatched hazard corner strip around equipment zone
  if (isAirliner) {
    ctx.strokeStyle = 'rgba(220, 56, 48, 0.65)';
    ctx.lineWidth = 3;
    ctx.strokeRect(26, 26, 204, 204);
    for (let x = 26; x < 230; x += 22) {
      ctx.beginPath();
      ctx.moveTo(x, 26);
      ctx.lineTo(x + 12, 38);
      ctx.stroke();
    }
  }

  // Yellow taxi lead-in centerline & nose-wheel T-stop bar
  ctx.strokeStyle = '#e5b82e';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(128, 248);
  ctx.lineTo(128, 66);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(92, 66);
  ctx.lineTo(164, 66);
  ctx.stroke();

  // Painted stand number near nose
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 28px ui-monospace, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(label, 128, 212);

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  _standTexCache.set(key, tex);
  return tex;
}

/** Painted apron parking bay pad beneath every airliner & GA aircraft. */
function StandMarking({ label, sizeM = 46, isAirliner = true }) {
  const tex = useMemo(() => getStandMarkingTexture(label, isAirliner), [label, isAirliner]);
  if (!tex) return null;
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.012, 0]}>
      <planeGeometry args={[sizeM, sizeM]} />
      <meshBasicMaterial map={tex} transparent depthWrite={false} opacity={0.9} />
    </mesh>
  );
}

/** Glass passenger jet bridge (jetway) docked at commercial stands. */
function Jetway({ position, scale = 1 }) {
  return (
    <group position={position}>
      {/* Fixed rotunda column */}
      <mesh position={[12 * scale, 2.3 * scale, 0]} material={M.white}>
        <cylinderGeometry args={[1.6 * scale, 1.4 * scale, 4.6 * scale, 10]} />
      </mesh>
      {/* Telescoping glass-sided passenger bridge */}
      <mesh position={[5.6 * scale, 3.6 * scale, 0]} material={M.jetwayGlass} castShadow>
        <boxGeometry args={[12.8 * scale, 2.7 * scale, 2.3 * scale]} />
      </mesh>
      <mesh position={[5.6 * scale, 5.0 * scale, 0]} material={M.white}>
        <boxGeometry args={[12.8 * scale, 0.25 * scale, 2.4 * scale]} />
      </mesh>
      <mesh position={[5.6 * scale, 2.2 * scale, 0]} material={M.dark}>
        <boxGeometry args={[12.8 * scale, 0.25 * scale, 2.4 * scale]} />
      </mesh>
      {/* Support bogie leg & wheels */}
      <mesh position={[1.4 * scale, 1.15 * scale, 0]} material={M.metal}>
        <cylinderGeometry args={[0.3 * scale, 0.3 * scale, 2.3 * scale, 8]} />
      </mesh>
      <mesh position={[1.4 * scale, 0.35 * scale, 0]} material={M.tire}>
        <boxGeometry args={[1.2 * scale, 0.7 * scale, 1.5 * scale]} />
      </mesh>
      {/* Flexible docking canopy hood */}
      <mesh position={[-0.9 * scale, 3.6 * scale, 0]} material={M.dark}>
        <boxGeometry args={[1.1 * scale, 2.8 * scale, 2.6 * scale]} />
      </mesh>
    </group>
  );
}

/** Tall apron floodlight mast casting warm glow over the stand at night. */
function FloodlightMast({ position, icao }) {
  const glowRef = useRef();
  const poolRef = useRef();
  useFrame(() => {
    const n = nightnessNow(icao);
    if (glowRef.current) {
      glowRef.current.visible = n > 0.04;
      glowRef.current.material.opacity = n * 0.9;
    }
    if (poolRef.current) {
      poolRef.current.visible = n > 0.04;
      poolRef.current.material.opacity = n * 0.16;
    }
  });
  return (
    <group position={position}>
      <mesh position={[0, 8.5, 0]} material={M.metal}>
        <cylinderGeometry args={[0.18, 0.32, 17, 6]} />
      </mesh>
      <mesh position={[0, 17.2, 0]} material={M.dark}>
        <boxGeometry args={[2.6, 0.5, 0.9]} />
      </mesh>
      <sprite ref={glowRef} position={[0, 16.8, 0]} scale={[9, 9, 1]}>
        <spriteMaterial map={lampTexture()} color="#fff2cc" transparent opacity={0} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>
      <mesh ref={poolRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.018, 0]}>
        <circleGeometry args={[16, 16]} />
        <meshBasicMaterial color="#ffe4a8" transparent opacity={0} depthWrite={false} blending={THREE.AdditiveBlending} />
      </mesh>
    </group>
  );
}

/** Boarding stairs parked up to the forward left door. */
function BoardingStairs({ position }) {
  return (
    <group position={position} rotation={[0, Math.PI / 2, 0]}>
      <mesh position={[0, 0.35, 0]} material={M.tire}><boxGeometry args={[1.9, 0.5, 4.8]} /></mesh>
      <mesh position={[0, 1.95, 0.8]} rotation={[-0.56, 0, 0]} material={M.white} castShadow><boxGeometry args={[1.55, 0.35, 5.2]} /></mesh>
      <mesh position={[0.78, 2.55, 0.8]} rotation={[-0.56, 0, 0]} material={M.yellow}><boxGeometry args={[0.1, 0.9, 5.2]} /></mesh>
      <mesh position={[-0.78, 2.55, 0.8]} rotation={[-0.56, 0, 0]} material={M.yellow}><boxGeometry args={[0.1, 0.9, 5.2]} /></mesh>
      <mesh position={[0, 3.25, 3.05]} material={M.white}><boxGeometry args={[1.7, 0.28, 1.3]} /></mesh>
    </group>
  );
}

/** Compact pushback tug facing the airliner nose wheel. */
function PushbackTug({ position }) {
  return (
    <group position={position}>
      <mesh position={[0, 0.65, 0]} material={M.yellow} castShadow><boxGeometry args={[2.3, 1.0, 4.1]} /></mesh>
      <mesh position={[0, 1.35, 0.7]} material={M.white}><boxGeometry args={[1.9, 0.7, 1.5]} /></mesh>
      <mesh position={[0, 1.4, -0.02]} material={M.glass}><boxGeometry args={[1.75, 0.5, 0.14]} /></mesh>
      <mesh position={[0, 0.35, 2.7]} material={M.orange}><boxGeometry args={[0.25, 0.2, 1.6]} /></mesh>
    </group>
  );
}

/** Aviation fuel tanker truck. */
function FuelTruck({ position, yaw = 0 }) {
  return (
    <group position={position} rotation={[0, yaw, 0]}>
      <mesh position={[0, 0.9, 2.6]} material={M.white} castShadow><boxGeometry args={[2.2, 1.6, 2.2]} /></mesh>
      <mesh position={[0, 1.35, 3.65]} material={M.glass}><boxGeometry args={[2.0, 0.65, 0.15]} /></mesh>
      <mesh position={[0, 1.3, -1.2]} rotation={[Math.PI / 2, 0, 0]} material={M.metal} castShadow><cylinderGeometry args={[1.05, 1.05, 5.4, 10]} /></mesh>
      <mesh position={[0, 0.55, -0.5]} material={M.dark}><boxGeometry args={[2.1, 0.5, 6.8]} /></mesh>
      <mesh position={[0, 1.4, -1.2]} material={M.orange}><boxGeometry args={[2.16, 0.35, 2.8]} /></mesh>
    </group>
  );
}

/** Airport utility van / ramp taxi. */
function ServiceVan({ position, yaw = 0 }) {
  return (
    <group position={position} rotation={[0, yaw, 0]}>
      <mesh position={[0, 0.95, 0]} material={M.yellow} castShadow><boxGeometry args={[1.95, 1.5, 4.4]} /></mesh>
      <mesh position={[0, 1.25, 1.45]} material={M.glass}><boxGeometry args={[1.78, 0.55, 1.3]} /></mesh>
      <mesh position={[0, 0.35, 0]} material={M.tire}><boxGeometry args={[2.0, 0.45, 3.6]} /></mesh>
    </group>
  );
}

/** Baggage tractor pulling two luggage carts. */
function BaggageTrain({ position }) {
  return (
    <group position={position}>
      <mesh position={[0, 0.75, -3.2]} material={M.white} castShadow><boxGeometry args={[1.5, 1.1, 2.4]} /></mesh>
      {[0, 3.2].map((dz) => (
        <group key={dz} position={[0, 0, dz]}>
          <mesh position={[0, 0.55, 0]} material={M.dark}><boxGeometry args={[1.55, 0.35, 2.5]} /></mesh>
          <mesh position={[0, 1.15, 0]} material={M.orange} castShadow><boxGeometry args={[1.35, 0.9, 2.0]} /></mesh>
        </group>
      ))}
    </group>
  );
}

/** Animated airport shuttle / fuel truck cruising gently along the ramp service lane. */
function MovingRampVehicle({ originX, originZ, yaw, spanM = 28, speed = 3.2, phase = 0 }) {
  const ref = useRef();
  const beaconRef = useRef();
  useFrame(({ clock }) => {
    const t = clock.elapsedTime * (speed / spanM) + phase;
    const u = Math.sin(t) * spanM * 0.5;
    const dir = Math.cos(t) >= 0 ? 1 : -1;
    if (ref.current) {
      ref.current.position.set(originX + Math.cos(yaw) * u, 0, originZ - Math.sin(yaw) * u);
      ref.current.rotation.y = yaw + (dir > 0 ? Math.PI / 2 : -Math.PI / 2);
    }
    if (beaconRef.current) {
      beaconRef.current.material.opacity = (Math.sin(clock.elapsedTime * 5.2 + phase) > 0.35) ? 0.95 : 0.12;
    }
  });
  return (
    <group ref={ref}>
      <mesh position={[0, 0.95, 0]} material={M.yellow} castShadow><boxGeometry args={[2.0, 1.5, 4.6]} /></mesh>
      <mesh position={[0, 1.32, 1.45]} material={M.glass}><boxGeometry args={[1.82, 0.52, 1.35]} /></mesh>
      <mesh position={[0, 0.35, 0]} material={M.tire}><boxGeometry args={[2.05, 0.45, 3.8]} /></mesh>
      <sprite ref={beaconRef} position={[0, 2.0, 0]} scale={[1.8, 1.8, 1]}>
        <spriteMaterial map={lampTexture()} color="#ffaa00" transparent opacity={0.8} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
      </sprite>
    </group>
  );
}

/** Parked A320/B737-class narrowbody or B777-class widebody airliner + jetway + GSE. */
function ParkedAirliner({ spec, index, icao }) {
  const s = spec.wide ? 1.38 : 1.0;
  const trim = LIVERY_MATS[spec.livery % LIVERY_MATS.length];
  const r = 1.98 * s;
  const len = 32 * s;
  const span = 34 * s;
  const bellyY = 3.25 * s;

  return (
    <group position={[spec.x, 0, spec.z]} rotation={[0, spec.yaw, 0]}>
      <StandMarking label={`G${index + 1}`} sizeM={Math.round(44 * s)} isAirliner />

      <mesh position={[0, bellyY, 0]} rotation={[Math.PI / 2, 0, 0]} material={M.fuselage} castShadow receiveShadow>
        <cylinderGeometry args={[r, r, len * 0.74, 14]} />
      </mesh>
      <mesh position={[0, bellyY - 0.1 * s, -len * 0.45]} rotation={[-Math.PI / 2, 0, 0]} material={M.fuselage} castShadow>
        <coneGeometry args={[r, len * 0.16, 14]} />
      </mesh>
      <mesh position={[0, bellyY + 0.35 * s, len * 0.46]} rotation={[Math.PI / 2, 0, 0]} material={M.fuselage} castShadow>
        <coneGeometry args={[r * 0.92, len * 0.22, 12]} />
      </mesh>
      <mesh position={[0, bellyY + 0.65 * s, -len * 0.41]} material={M.glass}>
        <boxGeometry args={[r * 1.15, 0.55 * s, 1.3 * s]} />
      </mesh>
      <mesh position={[0, bellyY + 0.25 * s, -0.5 * s]} material={M.cabinLit}>
        <boxGeometry args={[r * 2.02, 0.36 * s, len * 0.64]} />
      </mesh>
      <mesh position={[0, bellyY - 0.35 * s, 0]} material={trim}>
        <boxGeometry args={[r * 2.01, 0.35 * s, len * 0.68]} />
      </mesh>

      {[-1, 1].map((side) => (
        <group key={side}>
          <mesh position={[side * span * 0.24, bellyY - 0.75 * s, 0.6 * s]} rotation={[0, side * -0.44, side * 0.05]} material={M.wing} castShadow>
            <boxGeometry args={[span * 0.48, 0.45 * s, 4.4 * s]} />
          </mesh>
          <mesh position={[side * span * 0.48, bellyY + 0.25 * s, 4.2 * s]} rotation={[0, side * -0.25, side * -0.18]} material={trim}>
            <boxGeometry args={[0.25 * s, 2.2 * s, 1.6 * s]} />
          </mesh>
          <mesh position={[side * 5.8 * s, bellyY - 1.55 * s, -1.6 * s]} rotation={[Math.PI / 2, 0, 0]} material={M.fuselage} castShadow>
            <cylinderGeometry args={[1.05 * s, 0.92 * s, 4.2 * s, 12]} />
          </mesh>
          <mesh position={[side * 5.8 * s, bellyY - 1.55 * s, -3.72 * s]} rotation={[Math.PI / 2, 0, 0]} material={M.dark}>
            <cylinderGeometry args={[0.88 * s, 0.88 * s, 0.2 * s, 10]} />
          </mesh>
          <mesh position={[side * 3.1 * s, (bellyY - 1.2 * s) * 0.5, 1.2 * s]} material={M.metal}>
            <cylinderGeometry args={[0.18 * s, 0.18 * s, bellyY - 1.2 * s, 8]} />
          </mesh>
          <mesh position={[side * 3.1 * s, 0.55 * s, 1.2 * s]} rotation={[0, 0, Math.PI / 2]} material={M.tire}>
            <cylinderGeometry args={[0.55 * s, 0.55 * s, 0.9 * s, 10]} />
          </mesh>
        </group>
      ))}
      <mesh position={[0, (bellyY - 1.2 * s) * 0.5, -len * 0.34]} material={M.metal}>
        <cylinderGeometry args={[0.14 * s, 0.14 * s, bellyY - 1.2 * s, 8]} />
      </mesh>
      <mesh position={[0, 0.42 * s, -len * 0.34]} rotation={[0, 0, Math.PI / 2]} material={M.tire}>
        <cylinderGeometry args={[0.42 * s, 0.42 * s, 0.55 * s, 10]} />
      </mesh>

      <mesh position={[0, bellyY + 0.55 * s, len * 0.43]} material={M.wing}>
        <boxGeometry args={[11.2 * s, 0.28 * s, 2.4 * s]} />
      </mesh>
      <mesh position={[0, bellyY + 4.1 * s, len * 0.41]} rotation={[-0.38, 0, 0]} material={trim} castShadow>
        <boxGeometry args={[0.38 * s, 6.2 * s, 4.4 * s]} />
      </mesh>

      <PushbackTug position={[0, 0, -len * 0.47 - 2.6]} />
      {index % 2 === 0
        ? <Jetway position={[r + 0.5, 0, -len * 0.26]} scale={s * 0.92} />
        : (spec.hasStairs && <BoardingStairs position={[r + 3.2, 0, -len * 0.22]} />)}
      {spec.hasFuel && <FuelTruck position={[-span * 0.24 - 1.5, 0, -3.5 * s]} yaw={0.18} />}
      {spec.hasBaggage && <BaggageTrain position={[-r - 5.2, 0, len * 0.22]} />}
      {index % 2 === 0 && <FloodlightMast position={[-span * 0.42, 0, -len * 0.48]} icao={icao} />}
    </group>
  );
}

/** Parked high-wing Cessna-style GA single with painted stand bay. */
function ParkedGa({ spec, index }) {
  const trim = LIVERY_MATS[spec.livery % LIVERY_MATS.length];
  return (
    <group position={[spec.x, 0, spec.z]} rotation={[0, spec.yaw, 0]}>
      <StandMarking label={`T${index + 1}`} sizeM={14} isAirliner={false} />
      <mesh position={[0, 1.32, 0.2]} material={M.fuselage} castShadow><boxGeometry args={[1.18, 1.02, 4.4]} /></mesh>
      <mesh position={[0, 1.24, -2.15]} rotation={[-Math.PI / 2, 0, 0]} material={M.fuselage}><coneGeometry args={[0.56, 1.05, 8]} /></mesh>
      <mesh position={[0, 1.35, 3.1]} rotation={[Math.PI / 2, 0, 0]} material={M.fuselage}><coneGeometry args={[0.52, 2.2, 6]} /></mesh>
      <mesh position={[0, 1.62, -0.55]} rotation={[0.42, 0, 0]} material={M.glass}><boxGeometry args={[1.0, 0.42, 0.9]} /></mesh>
      <mesh position={[0, 1.88, -0.1]} material={M.fuselage} castShadow><boxGeometry args={[10.8, 0.16, 1.4]} /></mesh>
      <mesh position={[4.5, 1.9, -0.1]} material={trim}><boxGeometry args={[2.0, 0.13, 1.1]} /></mesh>
      <mesh position={[-4.5, 1.9, -0.1]} material={trim}><boxGeometry args={[2.0, 0.13, 1.1]} /></mesh>
      <mesh position={[0, 1.56, 3.35]} material={M.fuselage}><boxGeometry args={[3.4, 0.11, 0.8]} /></mesh>
      <mesh position={[0, 2.25, 3.35]} rotation={[-0.36, 0, 0]} material={trim}><boxGeometry args={[0.14, 1.55, 1.0]} /></mesh>
      <mesh position={[0, 0.55, -1.65]} material={M.metal}><cylinderGeometry args={[0.06, 0.06, 1.1, 6]} /></mesh>
      <mesh position={[1.05, 0.45, 0.25]} material={M.metal}><boxGeometry args={[0.12, 0.9, 0.18]} /></mesh>
      <mesh position={[-1.05, 0.45, 0.25]} material={M.metal}><boxGeometry args={[0.12, 0.9, 0.18]} /></mesh>
    </group>
  );
}

export function AirportRampProps({ icao, runwayGeoms }) {
  const layout = useMemo(() => {
    const sc = getOsmAirportScenery(icao);
    return computeRampPlacements(icao, sc, runwayGeoms);
  }, [icao, runwayGeoms]);

  useFrame(() => {
    const n = nightnessNow(icao);
    M.cabinLit.emissiveIntensity = n > 0.05 ? 0.5 + n * 1.4 : 0.15;
    M.jetwayGlass.emissiveIntensity = 0.06 + n * 0.8;
  });

  if (!layout.airliners.length && !layout.ga.length && !layout.vans.length) return null;

  return (
    <group name="airport-ramp-props">
      {layout.airliners.map((spec, i) => (
        <ParkedAirliner key={`a-${i}`} spec={spec} index={i} icao={icao} />
      ))}
      {layout.ga.map((spec, i) => (
        <ParkedGa key={`g-${i}`} spec={spec} index={i} />
      ))}
      {layout.vans.map((spec, i) => (
        spec.kind === 'fuel'
          ? <FuelTruck key={`v-${i}`} position={[spec.x, 0, spec.z]} yaw={spec.yaw} />
          : (i < 2
            ? <MovingRampVehicle key={`mv-${i}`} originX={spec.x} originZ={spec.z} yaw={spec.yaw} spanM={20} speed={3.0} phase={i * 1.7} />
            : <ServiceVan key={`v-${i}`} position={[spec.x, 0, spec.z]} yaw={spec.yaw} />)
      ))}
    </group>
  );
}
