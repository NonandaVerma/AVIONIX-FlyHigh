/**
 * The airport at night, beyond the runway itself.
 *
 * Mounted inside the runway group, so positions are in the RUNWAY-LOCAL frame
 * and line up with `AirportStructures` without anyone converting anything:
 * x across the runway, z along it.
 *
 * ── WHY THIS IS NOT JUST SCENERY ──
 * A runway lit in isolation reads as a strip of lights floating in a void,
 * which is exactly how the first night build looked. In reality the runway is
 * the DARKEST part of an airfield at night — the apron, the hangars and the
 * terminal are far brighter, and that contrast is what makes the whole place
 * read as a place.
 *
 * The beacon is the one piece here that carries real information rather than
 * atmosphere: alternating GREEN and WHITE identifies a lighted civil land
 * aerodrome, and it is how a pilot finds the field from ten miles out before
 * any runway lighting is resolvable.
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

import { weather } from '../weather/weatherRuntime.js';
import { getAirport } from './airportCatalogue.js';
import { solarPosition } from './solarPosition.js';
import { daylight } from './daylightModel.js';
import { lampTexture, poolTexture } from './lightSprites.js';
import { ringCentroid } from './osmSceneryGeometry.js';

/** How dark it is. Falls back to selected airport + wall clock before weather lands. */
export function nightnessNow(icao = null) {
  const snap = weather.snapshot;
  const ap = icao ? getAirport(icao) : null;
  const lat = snap?.position?.latDeg ?? ap?.latDeg;
  const lon = snap?.position?.lonDeg ?? ap?.lonDeg;
  const ms = snap?.time?.validTimeMs ?? Date.now();
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(ms)) return 0;
  return daylight(solarPosition(lat, lon, ms).elevationDeg).nightness;
}

/**
 * The rotating aerodrome beacon.
 *
 * GREEN and WHITE alternating, about 30 flashes a minute — the international
 * signal for a lighted civil land aerodrome. A military field alternates two
 * whites and a green; a water aerodrome is yellow. The colour IS the
 * identification, which is why it is not simply a flashing white lamp.
 */
function Beacon({ position = [0, 14, 0], icao = null }) {
  const ref = useRef();
  const spriteRef = useRef();
  const green = useMemo(() => new THREE.Color('#19ff7a'), []);
  const white = useMemo(() => new THREE.Color('#ffffff'), []);

  useFrame(() => {
    const n = nightnessNow(icao);
    const t = performance.now() / 1000;
    /*
      Two sweeps per rotation, one of each colour. The sharp power curve is
      what makes it a sweep rather than a blink: the beam passes the observer
      and the apparent brightness rises and falls smoothly.
    */
    const period = 2.0;
    const p = (t % period) / period;
    const greenPhase = Math.max(0, Math.sin(p * Math.PI * 2)) ** 8;
    const whitePhase = Math.max(0, Math.sin((p + 0.5) * Math.PI * 2)) ** 8;
    const level = Math.max(greenPhase, whitePhase) * n;
    const colour = greenPhase >= whitePhase ? green : white;

    if (ref.current) {
      ref.current.material.color.copy(colour);
      ref.current.material.emissive.copy(colour);
      ref.current.material.emissiveIntensity = level * 8;
      ref.current.visible = level > 0.02;
    }
    if (spriteRef.current) {
      spriteRef.current.material.color.copy(colour);
      spriteRef.current.material.opacity = level * 0.9;
      spriteRef.current.visible = level > 0.02;
      const s = 6 + level * 10;
      spriteRef.current.scale.set(s, s, s);
    }
  });

  return (
    <group position={position}>
      {/* The tower it sits on, so it is not a light floating in the air. */}
      <mesh position={[0, -7, 0]}>
        <cylinderGeometry args={[0.35, 0.6, 14, 8]} />
        <meshStandardMaterial color="#4a5058" roughness={0.9} />
      </mesh>
      <mesh ref={ref}>
        <sphereGeometry args={[0.7, 12, 10]} />
        <meshStandardMaterial emissiveIntensity={0} toneMapped={false} />
      </mesh>
      {/* Without a `map` this drew a solid square on the tower. */}
      <sprite ref={spriteRef}>
        <spriteMaterial
          map={lampTexture()}
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </sprite>
    </group>
  );
}

/**
 * An apron floodlight: a mast, and the pool of light it throws.
 *
 * The pool is a flat disc rather than a real spotlight because a spot light
 * per mast would be several more shadow-casting lights in the scene for a
 * surface that is already flat and unshadowed. What a pilot sees from the air
 * is the lit ground, and that is what this draws.
 */
function ApronFlood({ position, radius = 34, icao = null }) {
  const poolRef = useRef();
  const lampRef = useRef();
  useFrame(() => {
    const n = nightnessNow(icao);
    if (poolRef.current) {
      poolRef.current.material.opacity = n * 0.34;
      poolRef.current.visible = n > 0.02;
    }
    if (lampRef.current) {
      lampRef.current.material.emissiveIntensity = n * 5;
      lampRef.current.visible = n > 0.02;
    }
  });
  return (
    <group position={position}>
      <mesh position={[0, 5, 0]}>
        <cylinderGeometry args={[0.18, 0.28, 10, 6]} />
        <meshStandardMaterial color="#4a5058" roughness={0.9} />
      </mesh>
      <mesh ref={lampRef} position={[0, 10.2, 0]}>
        <boxGeometry args={[1.1, 0.4, 0.6]} />
        <meshStandardMaterial
          color="#fff3d6"
          emissive="#fff3d6"
          emissiveIntensity={0}
          toneMapped={false}
        />
      </mesh>
      {/* The lit ground beneath it. */}
      {/*
        A plane with a soft radial texture, not a flat disc.

        Scattered light on a surface has no edge at all; a hard-edged circle
        reads as a painted marking on the tarmac rather than as illumination,
        which is how the first version looked.
      */}
      <mesh ref={poolRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.06, 0]}>
        <planeGeometry args={[radius * 2, radius * 2]} />
        <meshBasicMaterial
          map={poolTexture()}
          color="#ffe4b0"
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
    </group>
  );
}

/** A row of lit windows on a building face. */
function LitWindows({ position, rotation = 0, count = 6, width = 1.6, height = 1.1, gap = 2.6 }) {
  const ref = useRef();
  useFrame(() => {
    const n = nightnessNow();
    if (!ref.current) return;
    ref.current.visible = n > 0.05;
    ref.current.children.forEach((child, i) => {
      /*
        Not every window is lit, and the ones that are differ. A uniformly lit
        facade reads as a texture; an uneven one reads as a building with
        people in it.
      */
      const seed = Math.sin(i * 12.9898) * 43758.5453;
      const occupied = (seed - Math.floor(seed)) > 0.25;
      child.material.opacity = occupied ? n * (0.55 + (seed % 1) * 0.35) : 0;
    });
  });
  return (
    <group ref={ref} position={position} rotation={[0, rotation, 0]}>
      {Array.from({ length: count }, (_, i) => (
        <mesh key={i} position={[(i - (count - 1) / 2) * gap, 0, 0]}>
          <planeGeometry args={[width, height]} />
          <meshBasicMaterial
            color="#ffd98a"
            transparent
            opacity={0}
            depthWrite={false}
            side={THREE.DoubleSide}
            toneMapped={false}
          />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Light domes on the horizon.
 *
 * ── WHY A SIMULATOR NEEDS THESE ──
 * An airfield at night sits in a landscape, and in most of the world that
 * landscape glows. The Bay Area fields in this simulator are ringed by one of
 * the brightest conurbations on earth; Dubai more so. Without any of it the
 * horizon is absolute black, the airfield reads as a lit island in a void,
 * and the eye loses the horizon entirely — which is also how a pilot loses
 * attitude awareness, so the absence is not merely cosmetic.
 *
 * Deliberately crude: a handful of wide, very faint additive sprites sitting
 * on the horizon. Modelling actual settlements would need population data per
 * airport and would look no better from 1,000 ft.
 */
function CityGlow({ sources, icao = null }) {
  const ref = useRef();
  useFrame(() => {
    const n = nightnessNow(icao);
    if (!ref.current) return;
    ref.current.visible = n > 0.03;
    ref.current.children.forEach((child, i) => {
      // A slow, tiny shimmer so the domes do not read as painted-on decals.
      const t = performance.now() / 1000;
      const flicker = 0.94 + 0.06 * Math.sin(t * 0.3 + i * 2.1);
      child.material.opacity = n * (sources[i]?.intensity ?? 0.5) * flicker;
    });
  });

  return (
    <group ref={ref}>
      {sources.map((src, i) => (
        <sprite
          key={i}
          position={[src.x, src.y ?? 120, src.z]}
          scale={[src.width, src.width * 0.34, 1]}
        >
          <spriteMaterial
            map={poolTexture()}
            color={src.colour ?? '#ffb866'}
            transparent
            opacity={0}
            depthWrite={false}
            depthTest={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </sprite>
      ))}
    </group>
  );
}

/**
 * Where the glow sits, per field.
 *
 * Bearings and relative brightness are from the real geography — the
 * peninsula fields look across the bay at San Francisco and the East Bay, and
 * the ocean side is genuinely dark. Getting that asymmetry right is most of
 * the effect: a uniform ring of glow reads as a vignette, whereas one bright
 * side and one black one reads as a place.
 */
const CITY_GLOW = {
  /* KHAF faces the Pacific: dark to the west, the peninsula behind it. */
  KHAF: [
    { x: 9000, z: -2000, width: 14000, intensity: 0.5 },
    { x: 6000, z: 9000, width: 9000, intensity: 0.3 },
  ],
  /* KSQL and KPAO sit inside the conurbation — bright on nearly every side. */
  KSQL: [
    { x: 9000, z: -4000, width: 16000, intensity: 0.7 },
    { x: -8000, z: 4000, width: 14000, intensity: 0.6 },
    { x: 2000, z: 12000, width: 12000, intensity: 0.5 },
  ],
  KPAO: [
    { x: 9000, z: -4000, width: 16000, intensity: 0.7 },
    { x: -8000, z: 4000, width: 14000, intensity: 0.6 },
  ],
  /*
    Innsbruck. The city fills the valley floor immediately north of the
    runway and the mountains either side are BLACK — no roads, no villages
    above the treeline. That contrast is the whole character of the place at
    night: a bright ribbon along the valley with nothing at all above it, and
    it is what makes the terrain read as terrain rather than as empty sky.
  */
  LOWI: [
    { x: -1500, z: -2600, width: 9000, intensity: 0.75, colour: '#ffd9a0' },
    { x: 6000, z: -1800, width: 7000, intensity: 0.4, colour: '#ffcf92' },
  ],
  EGHI: [
    { x: -7000, z: -3000, width: 12000, intensity: 0.55 },
    { x: 6000, z: 6000, width: 9000, intensity: 0.35 },
  ],
  /* Dubai. Brighter than anywhere else here, and desert-dark inland. */
  OMDB: [
    { x: -11000, z: -5000, width: 22000, intensity: 0.95, colour: '#ffd79a' },
    { x: 4000, z: -12000, width: 16000, intensity: 0.7, colour: '#ffcb86' },
  ],
};

/**
 * @param {number} taxiwayX  the apron's x offset, from `AirportStructures`
 */
export function AirportNightLights({
  taxiwayX = 100,
  icao = null,
  osmScenery = null,
  runwayPos = [0, 0, 0],
  runwayRot = [0, 0, 0],
}) {
  const apronX = taxiwayX + 40;
  /*
    No entry for an airport means NO glow, not a default one. An invented
    skyline around a field that sits in open country would be worse than a
    black horizon — it would be a confident lie about where you are.
  */
  const glow = CITY_GLOW[icao] ?? [];

  const osmLightAnchors = useMemo(() => {
    if (!osmScenery) return null;
    const towerBldg = osmScenery.buildings?.find((b) => b.kind === 'tower');
    const towerPt = towerBldg ? ringCentroid(towerBldg.ring) : null;
    const beaconPos = towerPt
      ? [towerPt.x, (towerBldg.heightM ?? 22) + 1.0, towerPt.z]
      : null;

    const floods = [];
    for (const a of (osmScenery.aprons ?? []).slice(0, 6)) {
      const c = ringCentroid(a.ring);
      if (c) floods.push([c.x, 0, c.z]);
    }
    return { beaconPos, floods };
  }, [osmScenery]);

  return (
    <group name="airport-night-lights">
      {/* Runway-local lighting: city glow, fallback beacon, procedural apron lights */}
      <group position={runwayPos} rotation={runwayRot}>
        {glow.length > 0 && <CityGlow sources={glow} icao={icao} />}
        {(!osmLightAnchors || !osmLightAnchors.beaconPos) && (
          <Beacon position={[taxiwayX + 95, 14, -180]} icao={icao} />
        )}
        {!osmLightAnchors && (
          <>
            <ApronFlood position={[apronX, 0, -320]} icao={icao} />
            <ApronFlood position={[apronX, 0, -250]} icao={icao} />
            <ApronFlood position={[apronX, 0, -180]} icao={icao} />
            <ApronFlood position={[apronX + 50, 0, -250]} radius={28} icao={icao} />
            <LitWindows position={[taxiwayX + 59, 3.2, -300]} rotation={-Math.PI / 2} count={5} />
            <LitWindows position={[taxiwayX + 59, 3.2, -255]} rotation={-Math.PI / 2} count={5} />
            <LitWindows position={[taxiwayX + 59, 3.4, -210]} rotation={-Math.PI / 2} count={7} />
          </>
        )}
      </group>

      {/* Scene-ENU lights aligned to actual OSM tower and aprons */}
      {osmLightAnchors?.beaconPos && <Beacon position={osmLightAnchors.beaconPos} icao={icao} />}
      {osmLightAnchors?.floods.map((pos, idx) => (
        <ApronFlood key={idx} position={pos} radius={26} icao={icao} />
      ))}
    </group>
  );
}
