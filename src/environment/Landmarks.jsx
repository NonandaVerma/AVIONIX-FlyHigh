/**
 * Hero landmark renderer across all 6 airports.
 *
 * Probes each registered landmark for an optional CC-BY / public-domain `.glb`
 * file (`HEAD` check skipping Vite's `index.html` SPA fallback). If a `.glb` is
 * present, renders the `.glb`; otherwise renders a crisp, recognizable
 * procedural architectural silhouette at the exact real-world WGS84 coordinates
 * with night aviation beacons and architectural glow.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getLandmarksForAirport } from './landmarkRegistry.js';
import { getAirport } from './airportCatalogue.js';
import { originFor } from './airports.js';
import { DEG_TO_RAD, geodeticToEnu } from '../utils/units.js';
import { nightnessNow } from './AirportNightLights.jsx';
import { lampTexture } from './lightSprites.js';

const LM = {
  glass: new THREE.MeshStandardMaterial({
    color: '#c9dfef', emissive: '#6bb8e8', emissiveIntensity: 0.12, roughness: 0.35, metalness: 0.12,
  }),
  silver: new THREE.MeshStandardMaterial({
    color: '#dce3ea', emissive: '#93c5fd', emissiveIntensity: 0.08, roughness: 0.38, metalness: 0.14,
  }),
  gold: new THREE.MeshStandardMaterial({
    color: '#d9a43d', emissive: '#f59e0b', emissiveIntensity: 0.18, roughness: 0.34, metalness: 0.16,
  }),
  white: new THREE.MeshStandardMaterial({
    color: '#f1f5f9', roughness: 0.45, metalness: 0.04,
  }),
  red: new THREE.MeshStandardMaterial({
    color: '#b83b2a', roughness: 0.55, metalness: 0.05,
  }),
  cream: new THREE.MeshStandardMaterial({
    color: '#e6dcc8', roughness: 0.72, metalness: 0.02,
  }),
  concrete: new THREE.MeshStandardMaterial({
    color: '#9aa2ac', roughness: 0.85, metalness: 0.02,
  }),
  blue: new THREE.MeshStandardMaterial({
    color: '#2563a8', roughness: 0.5, metalness: 0.06,
  }),
};

/** Procedural silhouette matching each real landmark type. */
function ProceduralLandmark({ kind }) {
  switch (kind) {
    case 'spire-tower': // Burj Khalifa (828 m tapered Y-plan setbacks + spire)
      return (
        <group>
          {[
            [0, 120, 44, 240],
            [0, 310, 32, 190],
            [0, 455, 22, 140],
            [0, 565, 14, 100],
            [0, 660, 8, 100],
          ].map(([x, y, r, h], i) => (
            <mesh key={i} position={[x, y, 0]} material={LM.glass} castShadow>
              <cylinderGeometry args={[r * 0.72, r, h, 9]} />
            </mesh>
          ))}
          <mesh position={[0, 768, 0]} material={LM.silver}>
            <cylinderGeometry args={[0.9, 5.2, 120, 8]} />
          </mesh>
        </group>
      );

    case 'sail-hotel': // Burj Al Arab / Spinnaker Tower sail silhouette
      return (
        <group>
          <mesh position={[0, 140, 0]} material={LM.white} castShadow>
            <cylinderGeometry args={[18, 42, 280, 10, 1, false, -Math.PI * 0.5, Math.PI]} />
          </mesh>
          <mesh position={[0, 155, -24]} rotation={[0.08, 0, 0]} material={LM.blue}>
            <boxGeometry args={[28, 290, 12]} />
          </mesh>
          <mesh position={[0, 295, 0]} material={LM.silver}>
            <cylinderGeometry args={[1.4, 3.2, 52, 8]} />
          </mesh>
          <mesh position={[0, 212, 26]} material={LM.silver}>
            <cylinderGeometry args={[14, 14, 4, 12]} />
          </mesh>
        </group>
      );

    case 'golden-frame': // Dubai Frame (150 m × 93 m golden rectangle)
      return (
        <group>
          <mesh position={[-42, 75, 0]} material={LM.gold} castShadow>
            <boxGeometry args={[16, 150, 14]} />
          </mesh>
          <mesh position={[42, 75, 0]} material={LM.gold} castShadow>
            <boxGeometry args={[16, 150, 14]} />
          </mesh>
          <mesh position={[0, 142, 0]} material={LM.gold} castShadow>
            <boxGeometry args={[100, 16, 14]} />
          </mesh>
          <mesh position={[0, 8, 0]} material={LM.gold}>
            <boxGeometry args={[100, 16, 16]} />
          </mesh>
        </group>
      );

    case 'torus-museum': // Museum of the Future (77 m silver torus)
      return (
        <group>
          <mesh position={[0, 42, 0]} material={LM.silver} castShadow>
            <torusGeometry args={[28, 12, 14, 24]} />
          </mesh>
          <mesh position={[0, 6, 0]} material={LM.concrete}>
            <cylinderGeometry args={[38, 44, 12, 16]} />
          </mesh>
        </group>
      );

    case 'radome': // Pillar Point Air Force Station white golf-ball radome
      return (
        <group>
          <mesh position={[0, 8, 0]} material={LM.concrete}>
            <cylinderGeometry args={[11, 13, 16, 12]} />
          </mesh>
          <mesh position={[0, 24, 0]} material={LM.white} castShadow>
            <sphereGeometry args={[13.5, 16, 12]} />
          </mesh>
        </group>
      );

    case 'lighthouse': // Point Montara red/white lighthouse
      return (
        <group>
          <mesh position={[0, 10, 0]} material={LM.white} castShadow>
            <cylinderGeometry args={[2.2, 3.6, 20, 10]} />
          </mesh>
          <mesh position={[0, 13, 0]} material={LM.red}>
            <cylinderGeometry args={[2.7, 3.0, 4.5, 10]} />
          </mesh>
          <mesh position={[0, 21, 0]} material={LM.gold}>
            <cylinderGeometry args={[1.6, 1.8, 2.4, 8]} />
          </mesh>
        </group>
      );

    case 'campanile': // Stanford Hoover Tower
      return (
        <group>
          <mesh position={[0, 36, 0]} material={LM.cream} castShadow>
            <boxGeometry args={[13, 72, 13]} />
          </mesh>
          <mesh position={[0, 76, 0]} material={LM.red}>
            <coneGeometry args={[9.5, 14, 8]} />
          </mesh>
        </group>
      );

    case 'twin-glass': // Redwood Shores Towers
      return (
        <group>
          <mesh position={[-18, 32, 0]} material={LM.glass} castShadow>
            <cylinderGeometry args={[10, 10, 64, 12]} />
          </mesh>
          <mesh position={[18, 28, 8]} material={LM.glass} castShadow>
            <cylinderGeometry args={[9.5, 9.5, 56, 12]} />
          </mesh>
        </group>
      );

    case 'suspension-bridge': // Golden Gate Bridge (International Orange twin towers)
      return (
        <group>
          {[-260, 260].map((x) => (
            <group key={x} position={[x, 0, 0]}>
              <mesh position={[0, 113, -15]} material={LM.red} castShadow>
                <boxGeometry args={[14, 226, 14]} />
              </mesh>
              <mesh position={[0, 113, 15]} material={LM.red} castShadow>
                <boxGeometry args={[14, 226, 14]} />
              </mesh>
              <mesh position={[0, 200, 0]} material={LM.red}>
                <boxGeometry args={[12, 12, 34]} />
              </mesh>
              <mesh position={[0, 130, 0]} material={LM.red}>
                <boxGeometry args={[12, 10, 34]} />
              </mesh>
            </group>
          ))}
          <mesh position={[0, 67, 0]} material={LM.red}>
            <boxGeometry args={[960, 8, 28]} />
          </mesh>
        </group>
      );

    case 'arch-bridge': // San Mateo / Dumbarton / Itchen Bridge
      return (
        <group>
          <mesh position={[0, 26, 0]} material={LM.concrete} castShadow>
            <boxGeometry args={[420, 6, 18]} />
          </mesh>
          {[-140, -70, 0, 70, 140].map((x) => (
            <mesh key={x} position={[x, 12, 0]} material={LM.concrete}>
              <boxGeometry args={[8, 26, 14]} />
            </mesh>
          ))}
        </group>
      );

    case 'ski-jump': // Bergisel Ski Jump (Zaha Hadid tower + curved ramp)
      return (
        <group>
          <mesh position={[0, 25, -22]} rotation={[0.16, 0, 0]} material={LM.silver} castShadow>
            <boxGeometry args={[12, 50, 14]} />
          </mesh>
          <mesh position={[0, 48, -26]} material={LM.glass}>
            <boxGeometry args={[16, 8, 18]} />
          </mesh>
          <mesh position={[0, 20, 26]} rotation={[0.56, 0, 0]} material={LM.concrete}>
            <boxGeometry args={[9, 4, 96]} />
          </mesh>
        </group>
      );

    case 'port-cranes': // Southampton container port gantry cranes
      return (
        <group>
          {[-90, -30, 30, 90].map((x) => (
            <group key={x} position={[x, 0, 0]}>
              <mesh position={[-6, 30, 0]} material={LM.red}>
                <boxGeometry args={[3, 60, 4]} />
              </mesh>
              <mesh position={[6, 30, 0]} material={LM.red}>
                <boxGeometry args={[3, 60, 4]} />
              </mesh>
              <mesh position={[0, 46, 22]} material={LM.blue}>
                <boxGeometry args={[5, 4, 68]} />
              </mesh>
            </group>
          ))}
        </group>
      );

    default:
      return null;
  }
}

const _probeCache = new Map();

function probeExists(url) {
  if (_probeCache.has(url)) return _probeCache.get(url);
  const p = fetch(url, { method: 'HEAD' })
    .then((r) => {
      const ct = (r.headers.get('content-type') ?? '').toLowerCase();
      return r.ok && !ct.includes('text/html');
    })
    .catch(() => false);
  _probeCache.set(url, p);
  return p;
}

function LandmarkModel({ spec, origin, icao }) {
  const [scene, setScene] = useState(null);
  const beaconRef = useRef();

  const pos = useMemo(() => {
    if (!origin) return [0, 0, 0];
    const enu = geodeticToEnu(
      spec.latDeg * DEG_TO_RAD,
      spec.lonDeg * DEG_TO_RAD,
      origin.altM + (spec.elevOffsetM ?? 0),
      origin,
    );
    return [enu.x, enu.y, enu.z];
  }, [spec, origin]);

  useEffect(() => {
    let alive = true;
    const loader = new GLTFLoader();
    probeExists(spec.file).then((ok) => {
      if (!alive || !ok) return;
      loader.load(spec.file, (gltf) => {
        if (!alive) return;
        gltf.scene.traverse((obj) => {
          if (obj.isMesh) {
            obj.castShadow = true;
            obj.receiveShadow = true;
          }
        });
        setScene(gltf.scene);
      }, undefined, () => {});
    });
    return () => { alive = false; };
  }, [spec.file]);

  useFrame(() => {
    const n = nightnessNow(icao);
    LM.glass.emissiveIntensity = 0.08 + n * 0.9;
    LM.gold.emissiveIntensity = 0.14 + n * 1.1;
    LM.silver.emissiveIntensity = 0.06 + n * 0.55;
    if (!beaconRef.current) return;
    beaconRef.current.visible = n > 0.04;
    const pulse = 0.5 + 0.5 * Math.sin((performance.now() / 1000) * 3.1);
    beaconRef.current.material.opacity = n * (0.45 + 0.55 * pulse);
  });

  return (
    <group
      name={`landmark-${spec.id}`}
      position={pos}
      rotation={[0, (spec.rotationDeg ?? 0) * DEG_TO_RAD, 0]}
      scale={spec.scale ?? 1}
    >
      {scene ? <primitive object={scene} /> : <ProceduralLandmark kind={spec.kind} />}
      {spec.beaconHeightM > 0 && (
        <sprite ref={beaconRef} position={[0, spec.beaconHeightM + 3, 0]} scale={[16, 16, 1]}>
          <spriteMaterial
            color="#ff2626"
            map={lampTexture()}
            transparent
            opacity={0}
            depthWrite={false}
            toneMapped={false}
          />
        </sprite>
      )}
    </group>
  );
}

export function Landmarks({ icao }) {
  const list = useMemo(() => getLandmarksForAirport(icao), [icao]);
  const origin = useMemo(() => {
    const ap = icao ? getAirport(icao) : null;
    return ap ? originFor(ap) : null;
  }, [icao]);

  if (!list.length || !origin) return null;
  return (
    <group name="hero-landmarks">
      {list.map((spec) => (
        <LandmarkModel key={spec.id} spec={spec} origin={origin} icao={icao} />
      ))}
    </group>
  );
}
