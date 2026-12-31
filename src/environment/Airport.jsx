/**
 * The Phase 1 environment: ground, runway, markings, sky, sun.
 *
 * Composes the sky, lighting, procedural terrain, runway and airport
 * structures. Everything here is local and procedural — real USGS terrain and
 * NAIP imagery are Phase 4 and will replace Terrain.jsx without touching
 * anything else, because nothing depends on its internals.
 */
import { useMemo, Suspense } from 'react';
import * as THREE from 'three';
import { DEFAULT_AIRPORT, originFor } from './airports.js';
import { computeRunwaysGeometry } from './runwayGeometry.js';
import { RunwayLightsNight } from './RunwayLightsNight.jsx';
import { TrafficAircraft } from './TrafficAircraft.jsx';
import { trafficRuntime } from './trafficRuntime.js';
import { LightGun } from './LightGun.jsx';
import { atcRuntime } from './atcRuntime.js';
import { getSpawnConfig } from './spawnConfig.js';
import { Terrain, DistantHaze } from './Terrain.jsx';
import { RealTerrain } from './RealTerrain.jsx';
import { useSimStore } from '../store/useSimStore.js';
import { AirportStructures } from './AirportStructures.jsx';
import { WeatherVisuals } from '../weather/WeatherVisuals.jsx';

const ASPHALT = '#2e3134';

/**
 * Runway surface colours, by the OurAirports surface code.
 *
 * Not cosmetic. Innsbruck has a paved runway AND a parallel grass strip, and
 * drawing the grass one in asphalt would show the field as having two paved
 * runways — which is a different airport. The surface is published data; it
 * should be rendered rather than assumed.
 */
const SURFACE_COLOUR = {
  ASP: ASPHALT,
  CON: '#3a3d41',
  GRASS: '#4a5c35',
  GRS: '#4a5c35',
  TURF: '#4a5c35',
  GRVL: '#565049',
  DIRT: '#5a4a39',
  WATER: '#1d3c52',
};

/** Unknown surfaces fall back to asphalt — the commonest, and the safest guess. */
const surfaceColour = (surface) => SURFACE_COLOUR[String(surface ?? '').toUpperCase()] ?? ASPHALT;

/** Grass and gravel are rougher and far less reflective than pavement. */
const surfaceRoughness = (surface) =>
  (/GRASS|GRS|TURF|DIRT|GRVL/i.test(String(surface ?? '')) ? 1 : 0.95);
const PAINT = '#e8e8e8';

/**
 * One material for every runway marking on the field.
 *
 * R3F builds a NEW material for each `<meshStandardMaterial>` element, so the
 * forty-odd painted markings on a runway were carrying forty-odd identical
 * materials — same colour, same roughness, no texture, nothing to tell them
 * apart. Module-level because every marking at every airport wants the same
 * white paint, and they are immutable once built.
 *
 * This does not reduce draw calls: each marking is still its own mesh. What
 * it removes is redundant material state and the memory behind it.
 */
const PAINT_MATERIAL = new THREE.MeshStandardMaterial({
  color: PAINT,
  roughness: 0.9,
});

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
        <mesh
          key={i}
          position={m.pos}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
          material={PAINT_MATERIAL}
        >
          <planeGeometry args={m.size} />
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
  /*
    Which threshold the pilot is pointing at, so green and red land on the
    right ends and the amber caution zone is at the far end of the runway IN
    USE. Taken from the spawn configuration rather than assumed, because a
    field whose spawn moves to the other end would otherwise show every
    directional light backwards.
  */
  const activeEnd = useMemo(
    () => getSpawnConfig(airport)?.referenceEnd ?? 'le',
    [airport],
  );
  const resolvedOrigin = useMemo(() => origin ?? originFor(airport), [airport, origin]);
  const runwayGeoms = useMemo(
    () => computeRunwaysGeometry(airport, resolvedOrigin),
    [airport, resolvedOrigin],
  );
  const primaryGeom = runwayGeoms.find((g) => g.isPrimary) ?? runwayGeoms[0];
  const primaryMetrics = useMemo(
    () => ({
      lengthM: primaryGeom.lengthM,
      widthM: primaryGeom.widthM,
      /*
        The designator is needed by the holding-position signs, which name the
        runway they guard. Without it they render an empty red panel — a sign
        that still looks like a sign and says nothing, which is worse than no
        sign at all.
      */
      designator: primaryGeom.designator,
      // Which field, for the horizon glow — it differs enormously by place.
      icao: primaryGeom.icao,
    }),
    [primaryGeom.lengthM, primaryGeom.widthM, primaryGeom.designator, primaryGeom.icao],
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
      {/*
        The airport is passed so the sun is correct on the FIRST frame.
        Solar position needs only a position and a clock, both of which are
        known the moment a field is selected — waiting for the weather fetch
        meant opening on a hardcoded noon and flipping to night eight seconds
        later.
      */}
      <WeatherVisuals originAltM={airport.fieldElevationFt * 0.3048} airport={airport} />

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
            <meshStandardMaterial
              color={surfaceColour(g.surface)}
              roughness={surfaceRoughness(g.surface)}
            />
          </mesh>
          <RunwayMarkings
            length={g.lengthM}
            width={g.widthM}
            leOffsetM={g.leExtensionM}
            heOffsetM={g.heExtensionM}
          />
        </group>
      ))}

      {/* Airport buildings, aprons, taxiways, signs, and night ramp lighting */}
      <AirportStructures
        runway={primaryMetrics}
        primaryGeom={primaryGeom}
        realTerrain={useRealTerrain}
      />

      {/*
        Runway lighting, OUTSIDE the per-runway group on purpose.

        Those groups carry the runway's position and rotation, but the light
        layout is already computed in absolute scene ENU from the same
        geometry — rendering it inside would apply the transform twice and put
        the lights somewhere over the next county.
      */}
      {runwayGeoms.map((g) => (
        <RunwayLightsNight
          key={`lights-${g.designator}`}
          geometry={g}
          allRunways={runwayGeoms}
          origin={resolvedOrigin}
          activeEnd={activeEnd}
        />
      ))}

      {/*
        AI circuit traffic, on the PRIMARY runway only.

        One runway, because the traffic model separates aircraft from each
        other on a single circuit — putting independent fleets on two
        runways at Dubai would have them crossing in front of one another
        with nothing arbitrating, which is worse than no traffic at all.
      */}
      <TrafficScene airport={airport} runwayGeoms={runwayGeoms} origin={resolvedOrigin} />

      {/*
        The tower's signal lamp. Dark unless the radio is down at a towered
        field — which is the only circumstance in which it exists.
      */}
      <LightGun origin={{ latDeg: airport.latDeg, lonDeg: airport.lonDeg }} />
    </group>
  );
}


/**
 * Binds the traffic runtime to the field and renders the aeroplanes.
 *
 * Separated from `Airport` so the runtime is pointed at a runway in ONE
 * place. The lights, the instructor and the renderer all read the same
 * occupancy, and three independent copies of it would eventually disagree.
 */
function TrafficScene({ airport, runwayGeoms, origin }) {
  const runway = airport?.runways?.[0] ?? null;
  if (!runway || !runwayGeoms?.length) return null;

  trafficRuntime.setRunway(airport, runway, { count: 3, seed: 7 });
  atcRuntime.setAirport(airport, runway);
  const engine = trafficRuntime.engine;
  if (!engine) return null;

  return (
    <TrafficAircraft
      engine={engine}
      origin={{ latDeg: airport.latDeg, lonDeg: airport.lonDeg }}
    />
  );
}
