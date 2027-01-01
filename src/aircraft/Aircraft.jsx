/**
 * The player's aircraft in the world.
 *
 * Owns ONE thing: placing and orienting the aircraft from the authoritative
 * JSBSim pose. The visual representation lives in KrAircraftModel (the
 * imported Cessna 172 GLB), so the exterior asset can be replaced without
 * touching the simulation-to-render transform — as it just was: the previous
 * osmosikum model has been deleted, because its ailerons and flaps were merged
 * into the wing and could never animate.
 *
 * The previous primitive airframe is kept at PrimitiveAircraft.jsx.bak purely
 * as a record of the measurements that were derived from it; it is not built
 * and not imported.
 *
 * CRITICAL: this component RENDERS state. It never computes it.
 */
import { useRef, Suspense } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { geodeticToEnu } from '../utils/units.js';
import { KrAircraftModel } from './KrAircraftModel.jsx';
import { ExteriorLights } from './ExteriorLights.jsx';
import { TouchdownEffects } from './TouchdownEffects.jsx';

/**
 * Shown only while the GLB downloads — now 3.4 MB rather than 33 MB, so this
 * is rarely seen at all. Deliberately crude: it exists so the aircraft
 * occupies its place on the runway during loading, not to be looked at.
 */
function LoadingPlaceholder() {
  return (
    <mesh position={[0, -0.6, 0]}>
      <boxGeometry args={[9, 0.3, 7]} />
      <meshStandardMaterial color="#8d949b" transparent opacity={0.3} />
    </mesh>
  );
}

export function Aircraft({ origin, onPose, interiorView = false }) {
  const root = useRef();
  const euler = useRef(new THREE.Euler(0, 0, 0, 'YXZ')).current;

  useFrame(() => {
    if (!simulation.ready || !root.current) return;
    const t = simulation.current;

    // Position: geodetic (authoritative) -> local ENU metres
    const p = geodeticToEnu(t[T.LAT], t[T.LON], t[T.ALT_MSL], origin);
    root.current.position.set(p.x, p.y, p.z);

    // Attitude: JSBSim Euler angles -> Three.js.
    // World is x=east, y=up, -z=north; body is x=right, y=up, -z=forward.
    // Heading is clockwise from north, a NEGATIVE rotation about +Y.
    // Bank is right-wing-down positive, NEGATIVE about +Z (z is aft).
    // Order YXZ applies roll, then pitch, then yaw - the aerospace sequence.
    euler.set(t[T.PITCH], -t[T.HEADING], -t[T.BANK], 'YXZ');
    root.current.quaternion.setFromEuler(euler);

    onPose?.(root.current.position, root.current.quaternion);
  });

  return (
    <group ref={root}>
      <Suspense fallback={<LoadingPlaceholder />}>
        <KrAircraftModel interiorView={interiorView} />
      </Suspense>
      {/*
        Inside the aircraft group, so every lamp is positioned in BODY axes
        and follows the aeroplane with no transform of its own. Mounting them
        in the scene instead would have meant recomputing five positions from
        the attitude every frame — five more chances to be subtly wrong.
      */}
      <ExteriorLights />
      <TouchdownEffects />
    </group>
  );
}
