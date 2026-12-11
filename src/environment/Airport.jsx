/**
 * The Phase 1 environment: ground, runway, markings, sky, sun.
 *
 * Composes the sky, lighting, procedural terrain, runway and airport
 * structures. Everything here is local and procedural — real USGS terrain and
 * NAIP imagery are Phase 4 and will replace Terrain.jsx without touching
 * anything else, because nothing depends on its internals.
 */
import { useMemo } from 'react';
import { Sky, Cloud, Clouds } from '@react-three/drei';
import * as THREE from 'three';
import { DEFAULT_AIRPORT } from './airports.js';
import { Suspense } from 'react';
import { Terrain, DistantHaze } from './Terrain.jsx';
import { RealTerrain } from './RealTerrain.jsx';
import { useSimStore } from '../store/useSimStore.js';
import { AirportStructures } from './AirportStructures.jsx';

const ASPHALT = '#2e3134';
const PAINT = '#e8e8e8';

/** Centreline dashes + threshold bars + touchdown zone, drawn as flat planes. */
function RunwayMarkings({ length, width }) {
  const marks = useMemo(() => {
    const out = [];
    // Centreline: 30 m stripes, 20 m gaps (close to real 120 ft / 80 ft).
    const stripe = 30;
    const gap = 20;
    for (let z = -length / 2 + 60; z < length / 2 - 60; z += stripe + gap) {
      out.push({ pos: [0, 0.02, z + stripe / 2], size: [0.9, stripe] });
    }
    // Threshold bars at both ends.
    for (const end of [-1, 1]) {
      for (let i = -3; i <= 3; i++) {
        if (i === 0) continue;
        out.push({
          pos: [i * 2.4, 0.02, end * (length / 2 - 12)],
          size: [1.5, 18],
        });
      }
      // Aiming point blocks.
      for (const side of [-1, 1]) {
        out.push({ pos: [side * 5, 0.02, end * (length / 2 - 150)], size: [3, 30] });
      }
    }
    return out;
  }, [length, width]);

  return (
    <group>
      {marks.map((m, i) => (
        <mesh key={i} position={m.pos} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={m.size} />
          <meshStandardMaterial color={PAINT} roughness={0.9} />
        </mesh>
      ))}
    </group>
  );
}

export function Airport({ airport = DEFAULT_AIRPORT }) {
  const useRealTerrain = useSimStore((s) => s.useRealTerrain);
  const { runway } = airport;
  // The runway is modelled along local Z and rotated to its true heading, so
  // the aircraft's JSBSim heading and the drawn runway agree.
  const headingRad = (runway.headingDeg * Math.PI) / 180;

  return (
    <group>
      {/*
        Sky.
        ── WHITE-SCREEN FIX ──
        rayleigh was 1.6 with turbidity 4. MEASURED at 3,500 ft, that rendered
        the sky as rgb(255,255,255) — pure white — and the higher you climbed
        the more of the frame it filled. That was the "screen goes white" bug.

        three.js's Sky shader applies its OWN internal tone mapping and ignores
        the renderer's, so `toneMappingExposure` has no effect on it at all
        (verified: 1.0 -> 0.55 changed the measured luminance by 0.0). The only
        control is the scattering parameters themselves, and above about
        rayleigh 1 the channels simply saturate.

        rayleigh 0.30 / turbidity 2.2 measures rgb(118,189,250) at 3,500 ft —
        an actual sky blue with headroom left.
      */}
      <Sky
        distance={450000}
        sunPosition={[-260, 340, -220]}
        turbidity={2.2}
        rayleigh={0.30}
        mieCoefficient={0.004}
        mieDirectionalG={0.80}
      />

      {/*
        Lighting. The aircraft was reading almost black on any surface facing
        away from the sun, because the only fill was one weak hemisphere light.
        Three sources now, which is what a daylight scene actually has:
          1. sky/ground hemisphere fill  — ambient skylight from above, warm
             bounce from the ground below (this is what rescues the underside)
          2. the sun                     — direction, shadows, specular
          3. a dim opposite-side fill    — stands in for atmospheric scatter so
             shadowed surfaces keep their shape instead of going flat black
        No emissive hacks: the materials are untouched.
      */}
      <hemisphereLight args={['#cfe2ff', '#8a8468', 1.35]} />
      <directionalLight position={[180, 120, 260]} intensity={0.45} color="#cfe0f5" />
      <directionalLight
        position={[-260, 340, -220]}
        intensity={2.9}
        color="#fff6ea"
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-120}
        shadow-camera-right={120}
        shadow-camera-top={120}
        shadow-camera-bottom={-120}
        shadow-camera-far={900}
        shadow-bias={-0.0004}
      />

      {/* Scattered cumulus at a plausible 3,000 ft base. Drei's Clouds are
          billboard-based — far cheaper than volumetrics and enough to give
          the sky depth and a sense of movement when flying. */}
      <Clouds material={THREE.MeshBasicMaterial} limit={220} range={9000}>
        <Cloud seed={1} segments={26} bounds={[2200, 120, 2200]} volume={420}
               color="#f4f7fa" opacity={0.55} position={[900, 915, -1400]} />
        <Cloud seed={7} segments={22} bounds={[1800, 100, 1800]} volume={360}
               color="#eef3f8" opacity={0.5} position={[-2200, 1050, 1800]} />
        <Cloud seed={13} segments={20} bounds={[1600, 90, 1600]} volume={320}
               color="#f6f9fb" opacity={0.45} position={[3200, 980, 2600]} />
      </Clouds>

      {/*
        Real terrain and aerial imagery, with the procedural terrain kept as a
        fallback. Both are never drawn at once — the procedural mesh would
        z-fight with the real one and hide it.

        The fallback is deliberate: the real terrain depends on two external
        tile services, and a simulator that shows nothing when the network is
        down is worse than one that shows an approximation.
      */}
      {useRealTerrain ? (
        <Suspense fallback={<Terrain />}>
          <RealTerrain airport={airport} />
        </Suspense>
      ) : (
        <>
          <Terrain />
          <DistantHaze />
        </>
      )}

      <group rotation={[0, -headingRad, 0]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
          <planeGeometry args={[runway.widthM, runway.lengthM]} />
          <meshStandardMaterial color={ASPHALT} roughness={0.95} />
        </mesh>
        <RunwayMarkings length={runway.lengthM} width={runway.widthM} />
        <AirportStructures runway={runway} realTerrain={useRealTerrain} />

      </group>
    </group>
  );
}
