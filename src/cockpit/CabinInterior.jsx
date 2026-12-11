/**
 * Cessna 172P cabin interior.
 *
 * Replaces the five flat planes of the blockout with the structure that
 * actually makes a cockpit read as one: a wrapped windshield with a centre
 * post and A-pillars, framed side windows, door cards with armrests, seats,
 * a headliner, and rudder pedals.
 *
 * Everything is positioned relative to the pilot's eyepoint (left seat — see
 * aircraft/geometry.js), in body metres: x right, y up, -z forward.
 *
 * Proportions follow the real aircraft: 1.0 m cabin width, ~1.27 m from the
 * eye to the windshield base, roof about 0.45 m above the eye.
 *
 * All geometry and materials are self-created. No external assets, so nothing
 * to licence (docs/research/licensing-review.md §4).
 */
import * as THREE from 'three';
import { useMemo } from 'react';
import { AIRFRAME } from '../aircraft/geometry.js';

const EYE = new THREE.Vector3(...AIRFRAME.eyepoint);

/** Cabin half-width. A 172 cabin is ~1.0 m across at shoulder height. */
const HALF_W = 0.50;
const ROOF_Y = EYE.y + 0.44;
const FLOOR_Y = EYE.y - 0.98;
const REAR_Z = EYE.z + 1.15;

const TRIM_LIGHT = '#8e9298';   // upper side panels / headliner
const TRIM_DARK = '#3d4248';    // lower side panels, door cards
const SEAT_FABRIC = '#4a5058';
const METAL = '#9aa1a8';
const FRAME = '#6b7177';        // painted airframe structure inside the cabin

/**
 * The windshield. Two panes meeting at a centre post, raked back, with
 * A-pillars at the outboard edges. The glass is only faintly tinted: a
 * windshield you cannot see through defeats the point, and the brief
 * explicitly asks that it not dominate the view.
 */
function Windshield() {
  const glassMat = useMemo(
    () =>
      new THREE.MeshPhysicalMaterial({
        color: '#dfeaf2',
        transparent: true,
        opacity: 0.12,
        roughness: 0.03,
        metalness: 0,
        transmission: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
      }),
    [],
  );

  // Windshield spans from the coaming up to the roof, raked back ~32°.
  const baseZ = EYE.z - 0.92;
  const topZ = EYE.z - 0.52;
  const baseY = EYE.y - 0.16;
  const rake = Math.atan2(topZ - baseZ, ROOF_Y - baseY);

  const paneH = Math.hypot(ROOF_Y - baseY, topZ - baseZ);
  const midY = (baseY + ROOF_Y) / 2;
  const midZ = (baseZ + topZ) / 2;

  return (
    <group>
      {/* Glass, split either side of the centre post */}
      {[-1, 1].map((s) => (
        <mesh
          key={s}
          position={[s * (HALF_W / 2 + 0.01), midY, midZ]}
          rotation={[rake, 0, 0]}
          material={glassMat}
        >
          <planeGeometry args={[HALF_W - 0.03, paneH]} />
        </mesh>
      ))}

      {/* Centre post */}
      <mesh position={[0, midY, midZ + 0.004]} rotation={[rake, 0, 0]} castShadow>
        <boxGeometry args={[0.026, paneH, 0.022]} />
        <meshStandardMaterial color={FRAME} roughness={0.55} metalness={0.15} />
      </mesh>

      {/* A-pillars, outboard */}
      {[-1, 1].map((s) => (
        <mesh
          key={s}
          position={[s * (HALF_W + 0.012), midY, midZ + 0.01]}
          rotation={[rake, 0, s * 0.05]}
          castShadow
        >
          <boxGeometry args={[0.038, paneH, 0.034]} />
          <meshStandardMaterial color={FRAME} roughness={0.6} metalness={0.12} />
        </mesh>
      ))}

      {/* Upper frame where the windshield meets the roof */}
      <mesh position={[0, ROOF_Y - 0.012, topZ + 0.01]} castShadow>
        <boxGeometry args={[HALF_W * 2 + 0.08, 0.038, 0.05]} />
        <meshStandardMaterial color={FRAME} roughness={0.6} />
      </mesh>
    </group>
  );
}

/** Side window, its frame, the door card below it and an armrest. */
function DoorAndWindow({ side }) {
  const x = side * HALF_W;
  const winZ = EYE.z + 0.18;
  const winY = EYE.y + 0.02;
  const winW = 0.78;
  const winH = 0.42;

  return (
    <group>
      {/* Glass */}
      <mesh position={[x + side * 0.004, winY, winZ]} rotation={[0, -side * Math.PI / 2, 0]}>
        <planeGeometry args={[winW, winH]} />
        <meshPhysicalMaterial
          color="#dfeaf2"
          transparent
          opacity={0.1}
          roughness={0.04}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>

      {/* Window frame: four bars around the aperture */}
      {[
        [0, winH / 2 + 0.018, winW, 0.036],
        [0, -winH / 2 - 0.018, winW, 0.036],
      ].map(([dz, dy, w, h], i) => (
        <mesh key={'h' + i} position={[x, winY + dy, winZ + dz]} rotation={[0, -side * Math.PI / 2, 0]} castShadow>
          <boxGeometry args={[w + 0.07, h * 0.8, 0.026]} />
          <meshStandardMaterial color={FRAME} roughness={0.6} />
        </mesh>
      ))}
      {[-1, 1].map((e) => (
        <mesh
          key={'v' + e}
          position={[x, winY, winZ + e * (winW / 2 + 0.018)]}
          rotation={[0, -side * Math.PI / 2, 0]}
          castShadow
        >
          <boxGeometry args={[0.028, winH + 0.07, 0.026]} />
          <meshStandardMaterial color={FRAME} roughness={0.6} />
        </mesh>
      ))}

      {/* Upper side panel, above the window line, to the roof */}
      <mesh position={[x, winY + winH / 2 + 0.18, winZ]} rotation={[0, -side * Math.PI / 2, 0]}>
        <planeGeometry args={[1.3, 0.3]} />
        <meshStandardMaterial color={TRIM_LIGHT} roughness={0.95} side={THREE.DoubleSide} />
      </mesh>

      {/* Door card below the window */}
      <mesh position={[x, winY - winH / 2 - 0.26, winZ]} rotation={[0, -side * Math.PI / 2, 0]}>
        <planeGeometry args={[1.3, 0.5]} />
        <meshStandardMaterial color={TRIM_DARK} roughness={0.95} side={THREE.DoubleSide} />
      </mesh>

      {/* Armrest */}
      <mesh position={[x - side * 0.045, winY - winH / 2 - 0.1, winZ + 0.02]} castShadow>
        <boxGeometry args={[0.09, 0.05, 0.42]} />
        <meshStandardMaterial color={TRIM_DARK} roughness={0.85} />
      </mesh>

      {/* Door handle */}
      <mesh position={[x - side * 0.05, winY - winH / 2 - 0.18, winZ - 0.12]} castShadow>
        <boxGeometry args={[0.03, 0.03, 0.12]} />
        <meshStandardMaterial color={METAL} metalness={0.7} roughness={0.3} />
      </mesh>
    </group>
  );
}

/** A seat, roughly where a 172 seat is relative to the eye. */
function Seat({ x }) {
  const baseY = FLOOR_Y + 0.42;
  return (
    <group position={[x, 0, EYE.z + 0.30]}>
      {/* Squab */}
      <mesh position={[0, baseY, 0.06]} castShadow receiveShadow>
        <boxGeometry args={[0.46, 0.09, 0.44]} />
        <meshStandardMaterial color={SEAT_FABRIC} roughness={1} />
      </mesh>
      {/* Backrest, reclined */}
      <mesh position={[0, baseY + 0.3, 0.3]} rotation={[0.16, 0, 0]} castShadow>
        <boxGeometry args={[0.46, 0.58, 0.1]} />
        <meshStandardMaterial color={SEAT_FABRIC} roughness={1} />
      </mesh>
      {/* Head rest */}
      <mesh position={[0, baseY + 0.64, 0.36]} rotation={[0.16, 0, 0]} castShadow>
        <boxGeometry args={[0.28, 0.16, 0.09]} />
        <meshStandardMaterial color={SEAT_FABRIC} roughness={1} />
      </mesh>
      {/* Seat rails */}
      {[-1, 1].map((s) => (
        <mesh key={s} position={[s * 0.17, FLOOR_Y + 0.02, 0.08]}>
          <boxGeometry args={[0.04, 0.03, 0.5]} />
          <meshStandardMaterial color={METAL} metalness={0.6} roughness={0.4} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Rudder pedals. Visual only for now — they do not yet animate from telemetry.
 * Flagged rather than wired to a fake value: the rudder position IS available
 * (T.RUDDER_POS) and animating these is a small follow-up.
 */
function RudderPedals({ x }) {
  return (
    <group position={[x, FLOOR_Y + 0.13, EYE.z - 0.72]}>
      {[-0.11, 0.11].map((dx) => (
        <group key={dx} position={[dx, 0, 0]}>
          <mesh rotation={[0.5, 0, 0]} castShadow>
            <boxGeometry args={[0.1, 0.16, 0.025]} />
            <meshStandardMaterial color="#2b3036" roughness={0.85} />
          </mesh>
          <mesh position={[0, -0.07, 0.06]} rotation={[0.3, 0, 0]}>
            <boxGeometry args={[0.03, 0.14, 0.03]} />
            <meshStandardMaterial color={METAL} metalness={0.5} roughness={0.5} />
          </mesh>
        </group>
      ))}
    </group>
  );
}

export function CabinInterior() {
  return (
    <group>
      <Windshield />
      <DoorAndWindow side={-1} />
      <DoorAndWindow side={1} />

      {/* Headliner */}
      <mesh position={[0, ROOF_Y, EYE.z + 0.35]} rotation={[Math.PI / 2, 0, 0]}>
        <planeGeometry args={[HALF_W * 2, 1.8]} />
        <meshStandardMaterial color={TRIM_LIGHT} roughness={1} />
      </mesh>

      {/* Floor */}
      <mesh position={[0, FLOOR_Y, EYE.z + 0.1]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[HALF_W * 2, 1.9]} />
        <meshStandardMaterial color="#23262a" roughness={1} />
      </mesh>

      {/* Rear bulkhead / baggage area */}
      <mesh position={[0, EYE.y - 0.22, REAR_Z]}>
        <planeGeometry args={[HALF_W * 2, 1.4]} />
        <meshStandardMaterial color={TRIM_DARK} roughness={1} />
      </mesh>

      <Seat x={EYE.x} />
      <Seat x={EYE.x + 0.56} />
      <RudderPedals x={EYE.x} />
      <RudderPedals x={EYE.x + 0.56} />
    </group>
  );
}
