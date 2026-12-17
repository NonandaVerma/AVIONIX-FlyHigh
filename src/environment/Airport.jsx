/**
 * The Phase 1 environment: ground, runway, markings, sky, sun.
 *
 * Composes the sky, lighting, procedural terrain, runway and airport
 * structures. Everything here is local and procedural — real USGS terrain and
 * NAIP imagery are Phase 4 and will replace Terrain.jsx without touching
 * anything else, because nothing depends on its internals.
 */
import { useMemo, Suspense } from 'react';
import { DEFAULT_AIRPORT, originFor } from './airports.js';
import { computeRunwayGeometry } from './runwayGeometry.js';
import { Terrain, DistantHaze } from './Terrain.jsx';
import { RealTerrain } from './RealTerrain.jsx';
import { useSimStore } from '../store/useSimStore.js';
import { AirportStructures } from './AirportStructures.jsx';
import { WeatherVisuals } from '../weather/WeatherVisuals.jsx';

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

export function Airport({
  airport = DEFAULT_AIRPORT,
  origin = null,
  loadId = null,
  onTerrainStage,
  onTerrainReady,
}) {
  const useRealTerrain = useSimStore((s) => s.useRealTerrain);
  const resolvedOrigin = useMemo(() => origin ?? originFor(airport), [airport, origin]);
  const rwyGeom = useMemo(
    () => computeRunwayGeometry(airport, resolvedOrigin),
    [airport, resolvedOrigin],
  );
  const rwyMetrics = useMemo(
    () => ({ lengthM: rwyGeom.lengthM, widthM: rwyGeom.widthM }),
    [rwyGeom.lengthM, rwyGeom.widthM],
  );

  return (
    <group>
      {/*
        Sky, sunlight, cloud decks, fog and precipitation — all driven by the
        weather engine rather than hardcoded here.

        ── WHAT MOVED, AND WHAT WAS PRESERVED ──
        This used to be a fixed <Sky>, three fixed lights and three fixed
        <Cloud> billboards. Every one of those values is now the FALLBACK in
        weatherVisualModel.js#CLEAR_DAY, returned unchanged whenever the
        weather engine has no data — so a network failure restores exactly the
        appearance this file used to have, rather than producing a broken one.

        The white-screen investigation recorded here is preserved as a
        constraint rather than a constant: three.js's Sky shader applies its
        own tone mapping and ignores the renderer's, so above about rayleigh 1
        the channels saturate to pure white. weatherVisualModel.js keeps
        rayleigh inside [0.16, 0.30] for that reason, and says so.
      */}
      <WeatherVisuals originAltM={airport.fieldElevationFt * 0.3048} />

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
          <RealTerrain
            airport={airport}
            loadId={loadId}
            onStageChange={onTerrainStage}
            onReady={onTerrainReady}
          />
        </Suspense>
      ) : (
        <>
          <Terrain />
          <DistantHaze />
        </>
      )}

      {/* Phase D: Runway centred at endpoint midpoint in local ENU and oriented
          along the true endpoint vector (le at +lengthM/2, he at -lengthM/2). */}
      <group
        name="airport-runway-group"
        position={[rwyGeom.centerEnu.x, 0, rwyGeom.centerEnu.z]}
        rotation={[0, -rwyGeom.headingRad, 0]}
      >
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
          <planeGeometry args={[rwyGeom.widthM, rwyGeom.lengthM]} />
          <meshStandardMaterial color={ASPHALT} roughness={0.95} />
        </mesh>
        <RunwayMarkings length={rwyGeom.lengthM} width={rwyGeom.widthM} />
        <AirportStructures runway={rwyMetrics} realTerrain={useRealTerrain} />

      </group>
    </group>
  );
}
