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
import { computeRunwaysGeometry } from './runwayGeometry.js';
import { Terrain, DistantHaze } from './Terrain.jsx';
import { RealTerrain } from './RealTerrain.jsx';
import { useSimStore } from '../store/useSimStore.js';
import { AirportStructures, RunwayLights } from './AirportStructures.jsx';
import { WeatherVisuals } from '../weather/WeatherVisuals.jsx';

const ASPHALT = '#2e3134';
const PAINT = '#e8e8e8';

/** Centreline dashes + threshold bars + touchdown zone, drawn as flat planes. */
function RunwayMarkings({ length, width, leOffsetM = 0, heOffsetM = 0 }) {
  const marks = useMemo(() => {
    const out = [];
    // Local +Z is the LE end; local -Z is the HE end. When endpoints encode
    // displaced thresholds, piano keys & aiming points sit at the thresholds
    // (`±(length/2 - offset)`) while full paved asphalt spans `length`.
    const leThreshZ = length / 2 - leOffsetM;
    const heThreshZ = -(length / 2 - heOffsetM);

    // Centreline: 30 m stripes, 20 m gaps between thresholds.
    const stripe = 30;
    const gap = 20;
    for (let z = heThreshZ + 60; z < leThreshZ - 60; z += stripe + gap) {
      out.push({ pos: [0, 0.02, z + stripe / 2], size: [0.9, stripe] });
    }
    // Threshold bars + aiming point blocks at each threshold.
    const ends = [
      { dir: 1, threshZ: leThreshZ },
      { dir: -1, threshZ: heThreshZ },
    ];
    for (const { dir, threshZ } of ends) {
      for (let i = -3; i <= 3; i++) {
        if (i === 0) continue;
        out.push({
          pos: [i * 2.4, 0.02, threshZ - dir * 12],
          size: [1.5, 18],
        });
      }
      for (const side of [-1, 1]) {
        out.push({ pos: [side * 5, 0.02, threshZ - dir * 150], size: [3, 30] });
      }
    }
    return out;
  }, [length, width, leOffsetM, heOffsetM]);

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
  const runwayGeoms = useMemo(
    () => computeRunwaysGeometry(airport, resolvedOrigin),
    [airport, resolvedOrigin],
  );
  const primaryGeom = runwayGeoms.find((g) => g.isPrimary) ?? runwayGeoms[0];
  const primaryMetrics = useMemo(
    () => ({ lengthM: primaryGeom.lengthM, widthM: primaryGeom.widthM }),
    [primaryGeom.lengthM, primaryGeom.widthM],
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

      {/* Phase D + OMDB: Render all airport runways centred at their true ENU
          midpoints; primary runway retains `airport-runway-group` + structures. */}
      {runwayGeoms.map((g) => (
        <group
          key={g.designator}
          name={g === primaryGeom ? 'airport-runway-group' : `airport-runway-${g.designator}`}
          position={[g.centerEnu.x, 0, g.centerEnu.z]}
          rotation={[0, -g.headingRad, 0]}
        >
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
            <planeGeometry args={[g.widthM, g.lengthM]} />
            <meshStandardMaterial color={ASPHALT} roughness={0.95} />
          </mesh>
          <RunwayMarkings
            length={g.lengthM}
            width={g.widthM}
            leOffsetM={g.leExtensionM}
            heOffsetM={g.heExtensionM}
          />
          {g === primaryGeom ? (
            <AirportStructures runway={primaryMetrics} realTerrain={useRealTerrain} />
          ) : (
            <RunwayLights length={g.lengthM} width={g.widthM} />
          )}
        </group>
      ))}
    </group>
  );
}
