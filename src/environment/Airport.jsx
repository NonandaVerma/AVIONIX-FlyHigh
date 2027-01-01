/**
 * The Phase 1 environment: ground, runway, markings, sky, sun.
 *
 * Composes the sky, lighting, procedural terrain, runway and airport
 * structures. Everything here is local and procedural — real USGS terrain and
 * NAIP imagery are Phase 4 and will replace Terrain.jsx without touching
 * anything else, because nothing depends on its internals.
 */
import { useEffect, useMemo, useRef, Suspense } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { weather } from '../weather/weatherRuntime.js';
import { DEFAULT_AIRPORT, originFor } from './airports.js';
import { computeRunwaysGeometry } from './runwayGeometry.js';
import { RunwayLightsNight } from './RunwayLightsNight.jsx';
import { TrafficAircraft } from './TrafficAircraft.jsx';
import { LiveTrafficAircraft } from './LiveTrafficAircraft.jsx';
import { trafficRuntime } from './trafficRuntime.js';
import { LightGun } from './LightGun.jsx';
import { atcRuntime } from './atcRuntime.js';
import { getSpawnConfig } from './spawnConfig.js';
import { Terrain, DistantHaze } from './Terrain.jsx';
import { RealTerrain } from './RealTerrain.jsx';
import { useSimStore } from '../store/useSimStore.js';
import { AirportStructures } from './AirportStructures.jsx';
import { WeatherVisuals } from '../weather/WeatherVisuals.jsx';

const ASPHALT = '#4a4f56';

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
  CON: '#63676c',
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

let cachedSkidTex = null;
function getSkidTexture() {
  if (typeof document === 'undefined') return null;
  if (cachedSkidTex) return cachedSkidTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 512);
  // Subtle, realistic worn rubber touchdown marks centered on the main-gear tracks
  for (let i = 0; i < 42; i++) {
    const lane = i % 2 === 0 ? -1 : 1;
    const x = 128 + lane * (24 + Math.random() * 26) + (Math.random() - 0.5) * 14;
    const len = 85 + Math.random() * 210;
    const y0 = 30 + Math.random() * (450 - len);
    const g = ctx.createLinearGradient(0, y0, 0, y0 + len);
    g.addColorStop(0, 'rgba(18, 20, 24, 0)');
    g.addColorStop(0.25, 'rgba(18, 20, 24, 0.14)');
    g.addColorStop(0.75, 'rgba(18, 20, 24, 0.10)');
    g.addColorStop(1, 'rgba(18, 20, 24, 0)');
    ctx.strokeStyle = g;
    ctx.lineWidth = 2 + Math.random() * 3.5;
    ctx.beginPath();
    ctx.moveTo(x, y0);
    ctx.lineTo(x + (Math.random() - 0.5) * 2, y0 + len);
    ctx.stroke();
  }
  cachedSkidTex = new THREE.CanvasTexture(c);
  return cachedSkidTex;
}

let cachedAsphaltTex = null;
function getAsphaltTexture() {
  if (typeof document === 'undefined') return null;
  if (cachedAsphaltTex) return cachedAsphaltTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#50555c';
  ctx.fillRect(0, 0, 256, 256);
  // Subtle aggregate grain + fine longitudinal groove/weather variation
  for (let i = 0; i < 6500; i++) {
    const x = Math.random() * 256;
    const y = Math.random() * 256;
    const v = 58 + Math.floor(Math.random() * 48);
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 5},0.35)`;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.strokeStyle = 'rgba(32,35,40,0.22)';
  ctx.lineWidth = 1;
  for (let y = 32; y < 256; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 52);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedAsphaltTex = tex;
  return tex;
}

const _rwyNumTexCache = new Map();
function getRunwayNumberTexture(label) {
  if (typeof document === 'undefined' || !label) return null;
  if (_rwyNumTexCache.has(label)) return _rwyNumTexCache.get(label);
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  ctx.fillStyle = '#eceff3';
  ctx.font = 'bold 124px "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  _rwyNumTexCache.set(label, tex);
  return tex;
}

let cachedChevronTex = null;
function getBlastPadChevronTexture() {
  if (typeof document === 'undefined') return null;
  if (cachedChevronTex) return cachedChevronTex;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#3f444b';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#d9b52c';
  ctx.lineWidth = 10;
  for (let y = 26; y <= 118; y += 44) {
    ctx.beginPath();
    ctx.moveTo(22, y + 28);
    ctx.lineTo(128, y - 16);
    ctx.lineTo(234, y + 28);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  cachedChevronTex = tex;
  return tex;
}

/** Runway surface mesh with asphalt grain, shoulders, blast pads, numbers & soft marks. */
function RunwaySurface({ geom }) {
  const matRef = useRef();
  const isPaved = !/GRASS|GRS|TURF|DIRT|GRVL/i.test(String(geom.surface ?? ''));
  const baseRough = surfaceRoughness(geom.surface);
  const skidTex = useMemo(() => (isPaved ? getSkidTexture() : null), [isPaved]);
  const asphaltTex = useMemo(() => (isPaved ? getAsphaltTexture() : null), [isPaved]);
  const chevronTex = useMemo(() => (isPaved ? getBlastPadChevronTexture() : null), [isPaved]);

  const [leLabel, heLabel] = useMemo(() => {
    const parts = String(geom.designator ?? '').split('/');
    return [parts[0]?.trim() || '', parts[1]?.trim() || ''];
  }, [geom.designator]);
  const leTex = useMemo(() => (isPaved ? getRunwayNumberTexture(leLabel) : null), [isPaved, leLabel]);
  const heTex = useMemo(() => (isPaved ? getRunwayNumberTexture(heLabel) : null), [isPaved, heLabel]);

  useFrame(() => {
    if (!matRef.current || !isPaved) return;
    const precip = weather.snapshot?.conditions?.precipMmHr ?? weather.snapshot?.precipMmHr ?? 0;
    const wetness = Math.min(1, Number(precip) / 4);
    matRef.current.roughness = baseRough - wetness * 0.62;
    matRef.current.metalness = wetness * 0.18;
  });

  useEffect(() => () => {}, []);

  return (
    <>
      {/* Paved shoulder apron border so runways sit grounded instead of sharp cut-outs */}
      {isPaved && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.004, 0]} receiveShadow>
          <planeGeometry args={[geom.widthM + 12, geom.lengthM + 6]} />
          <meshStandardMaterial color="#3c4047" roughness={0.97} />
        </mesh>
      )}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[geom.widthM, geom.lengthM]} />
        <meshStandardMaterial
          ref={matRef}
          color={isPaved ? '#c2c7ce' : surfaceColour(geom.surface)}
          map={asphaltTex}
          roughness={baseRough}
        />
      </mesh>
      {/* Yellow blast-pad chevron strips beyond both thresholds */}
      {chevronTex && [1, -1].map((dir) => (
        <mesh
          key={`bp-${dir}`}
          rotation={[-Math.PI / 2, 0, dir === 1 ? 0 : Math.PI]}
          position={[0, -0.001, dir * (geom.lengthM * 0.5 + 18)]}
          receiveShadow
        >
          <planeGeometry args={[geom.widthM + 4, 34]} />
          <meshStandardMaterial map={chevronTex} roughness={0.95} />
        </mesh>
      ))}
      {/* Crisp white runway side-edge stripes */}
      {isPaved && [-1, 1].map((side) => (
        <mesh
          key={`edge-${side}`}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[side * (geom.widthM * 0.5 - 1.1), 0.016, 0]}
          material={PAINT_MATERIAL}
        >
          <planeGeometry args={[0.75, Math.max(40, geom.lengthM - 10)]} />
        </mesh>
      ))}
      {/* Painted runway designator numbers (`02` / `20`, `12L` / `30R`, etc.) */}
      {leTex && (
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, 0.022, geom.lengthM / 2 - geom.leExtensionM - 48]}
        >
          <planeGeometry args={[Math.min(16, geom.widthM * 0.42), 20]} />
          <meshBasicMaterial map={leTex} transparent depthWrite={false} opacity={0.92} />
        </mesh>
      )}
      {heTex && (
        <mesh
          rotation={[-Math.PI / 2, 0, Math.PI]}
          position={[0, 0.022, -(geom.lengthM / 2 - geom.heExtensionM - 48)]}
        >
          <planeGeometry args={[Math.min(16, geom.widthM * 0.42), 20]} />
          <meshBasicMaterial map={heTex} transparent depthWrite={false} opacity={0.92} />
        </mesh>
      )}
      {/* Subtle worn rubber touchdown tracks */}
      {skidTex && [1, -1].map((dir) => {
        const offsetM = dir === 1 ? geom.leExtensionM : geom.heExtensionM;
        const z = dir * (geom.lengthM / 2 - offsetM - 165);
        return (
          <mesh key={dir} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.013, z]}>
            <planeGeometry args={[Math.min(18, geom.widthM * 0.48), 160]} />
            <meshBasicMaterial map={skidTex} transparent depthWrite={false} opacity={0.62} />
          </mesh>
        );
      })}
    </>
  );
}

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
        // ICAO touchdown zone bar pairs on longer runways
        if (length >= 1500) {
          for (const d of [300, 450, 600]) {
            if (d >= length * 0.42) continue;
            const zBar = threshZ - dir * d;
            if (d === 300) {
              out.push({ pos: [side * 5.2, 0.02, zBar], size: [1.6, 18] });
              out.push({ pos: [side * 7.8, 0.02, zBar], size: [1.6, 18] });
            } else {
              out.push({ pos: [side * 6.5, 0.02, zBar], size: [1.8, 18] });
            }
          }
        }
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
          <RunwaySurface geom={g} />
          <RunwayMarkings
            length={g.lengthM}
            width={g.widthM}
            leOffsetM={g.leExtensionM}
            heOffsetM={g.heExtensionM}
          />
        </group>
      ))}

      {/* Airport buildings, aprons, taxiways, parked aircraft, GSE, signs, and night ramp lighting */}
      <AirportStructures
        runway={primaryMetrics}
        primaryGeom={primaryGeom}
        runwayGeoms={runwayGeoms}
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
      <LiveTrafficAircraft
        airport={airport}
        origin={{ latDeg: airport.latDeg, lonDeg: airport.lonDeg }}
      />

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
