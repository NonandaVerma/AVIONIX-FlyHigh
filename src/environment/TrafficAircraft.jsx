/**
 * AI circuit traffic, rendered.
 *
 * Low-poly, instanced-cheap, and lit the way a real aeroplane is lit at
 * night. The positions come from `trafficEngine.js`, which is pure
 * arithmetic; this file knows three.js and nothing about circuits.
 *
 * ── THE LIGHTS ARE THE POINT AT NIGHT ──
 * At two miles on a dark night you do not see an aeroplane. You see a red
 * light, a green light and a white strobe, and from their arrangement you
 * work out which way it is going — that is the entire purpose of the
 * position-light convention:
 *
 *   RED on the left wingtip, GREEN on the right. If you see green on your
 *   left and red on your right, you are looking at an aeroplane coming
 *   towards you, and the geometry of that moment is why the colours are
 *   fixed by international agreement rather than by taste.
 *
 *   A WHITE strobe and a RED rotating beacon, which say "this aeroplane is
 *   running" from much further away than its shape is visible.
 *
 *   A LANDING LIGHT, which is on in the circuit and off on the ground —
 *   and which, because it points forward, is the first thing you see of an
 *   aeroplane on final.
 *
 * Getting the red and green the wrong way round would not look wrong. It
 * would quietly teach the opposite of the one rule the convention exists to
 * carry.
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

import { PHASE } from './trafficEngine.js';
import { trafficRuntime } from './trafficRuntime.js';
import { atcRuntime } from './atcRuntime.js';
import { radios } from '../navigation/radioState.js';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { lampTexture, haloTexture } from './lightSprites.js';
import { weather } from '../weather/weatherRuntime.js';
import { nightnessNow } from './nightness.js';

const DEG = Math.PI / 180;
const FT_TO_M = 0.3048;
const M_PER_DEG_LAT = (6378137 * Math.PI) / 180;

/** Wingspan of the light single these represent, metres. */
const SPAN_M = 11;

/** Strobe and beacon rates, hertz. */
const STROBE_HZ = 1.0;
const BEACON_HZ = 0.75;

/** Shared across every AI aeroplane — they are the same type. */
const BODY_MATERIAL = new THREE.MeshStandardMaterial({
  color: '#e9edf2', roughness: 0.55, metalness: 0.1,
});
const TRIM_MATERIAL = new THREE.MeshStandardMaterial({
  color: '#2f5d8a', roughness: 0.5, metalness: 0.15,
});


/** Geodetic to the scene's ENU metres. Three.js puts NORTH on NEGATIVE z. */
function toScene(latDeg, lonDeg, origin) {
  return {
    x: (lonDeg - origin.lonDeg) * M_PER_DEG_LAT * Math.cos(origin.latDeg * DEG),
    z: -(latDeg - origin.latDeg) * M_PER_DEG_LAT,
  };
}

/** A navigation light. */
function NavLight({ position, colour, scale = 0.5, refCb }) {
  return (
    <sprite ref={refCb} position={position} scale={[scale, scale, scale]}>
      <spriteMaterial
        map={lampTexture()}
        color={colour}
        transparent
        opacity={0}
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
      />
    </sprite>
  );
}

/** One aeroplane: a cheap airframe plus the lights that identify it. */
function Aircraft({ aircraft, origin }) {
  const group = useRef();
  const navLeft = useRef();
  const navRight = useRef();
  const tail = useRef();
  const strobeL = useRef();
  const strobeR = useRef();
  const beacon = useRef();
  const landing = useRef();
  const landingBeam = useRef();

  useFrame(() => {
    const g = group.current;
    if (!g) return;

    const p = toScene(aircraft.latDeg, aircraft.lonDeg, origin);
    g.position.set(p.x, aircraft.altAglFt * FT_TO_M, p.z);

    /*
      Scene heading. The engine reports a compass bearing (clockwise from
      north); three.js rotates anticlockwise about +Y with -Z as north, so
      the sign flips. Getting this wrong flies every aeroplane backwards
      round the circuit, which looks almost right from a distance.
    */
    g.rotation.y = -aircraft.headingDeg * DEG;

    // A gentle bank in the turns, so the circuit reads as flown, not slid.
    const turning = aircraft.phase === PHASE.CROSSWIND || aircraft.phase === PHASE.BASE;
    g.rotation.z = turning ? 18 * DEG : 0;

    const n = nightnessNow();
    const t = performance.now() / 1000;

    /*
      Position lights burn STEADILY whenever the aeroplane is running — they
      are not flashing lights, and the steady burn is what lets another pilot
      read the geometry at all. Dimmed but not extinguished by day, because
      they are genuinely still on.
    */
    const navOpacity = 0.25 + n * 0.75;
    for (const ref of [navLeft, navRight, tail]) {
      if (ref.current) ref.current.material.opacity = navOpacity;
    }

    // The strobes: brief, bright, synchronised with each other.
    const strobeOn = (t * STROBE_HZ) % 1 < 0.06;
    for (const ref of [strobeL, strobeR]) {
      if (ref.current) ref.current.material.opacity = strobeOn ? 1 : 0;
    }

    // The beacon: slower, red, and running whenever the engine is.
    const beaconOn = (t * BEACON_HZ) % 1 < 0.18;
    if (beacon.current) beacon.current.material.opacity = beaconOn ? 0.9 : 0.05;

    /*
      The landing light is ON in the circuit and OFF once clear of the
      runway. It is the first thing visible of an aeroplane on final, and a
      taxiing aeroplane with its landing light blazing is a well-known way
      to dazzle everybody else on the field.
    */
    const wantLanding = !(aircraft.phase === PHASE.HOLD_SHORT || aircraft.phase === PHASE.EXIT);
    if (landing.current) {
      landing.current.material.opacity = wantLanding ? 0.3 + n * 0.7 : 0;
      landing.current.visible = wantLanding;
    }
    if (landingBeam.current) {
      landingBeam.current.intensity = wantLanding ? n * 12 : 0;
      landingBeam.current.visible = wantLanding && n > 0.05;
    }
  });

  const half = SPAN_M / 2;

  return (
    <group ref={group}>
      {/* Fuselage, pointing along -z, which is the group's forward. */}
      <mesh rotation={[Math.PI / 2, 0, 0]} material={BODY_MATERIAL} castShadow>
        <capsuleGeometry args={[0.6, 5.4, 4, 8]} />
      </mesh>

      {/* Wing. */}
      <mesh position={[0, 0.25, 0.2]} material={BODY_MATERIAL} castShadow>
        <boxGeometry args={[SPAN_M, 0.18, 1.5]} />
      </mesh>

      {/* Tailplane and fin. */}
      <mesh position={[0, 0.3, 3.1]} material={BODY_MATERIAL}>
        <boxGeometry args={[3.6, 0.14, 0.9]} />
      </mesh>
      <mesh position={[0, 1.1, 3.2]} material={TRIM_MATERIAL}>
        <boxGeometry args={[0.14, 1.6, 1.1]} />
      </mesh>

      {/*
        RED on the LEFT wingtip, GREEN on the RIGHT. Forward is -z, so the
        aeroplane's left is +x. Reversing these would not look wrong — it
        would teach the opposite of the rule they exist to carry.
      */}
      <NavLight position={[half, 0.3, 0.2]} colour="#ff3b30" refCb={navLeft} />
      <NavLight position={[-half, 0.3, 0.2]} colour="#2bff7a" refCb={navRight} />
      {/* White, facing aft. */}
      <NavLight position={[0, 1.2, 3.4]} colour="#fff4e2" scale={0.4} refCb={tail} />

      {/* Strobes, outboard of the position lights. */}
      <NavLight position={[half + 0.1, 0.3, 0.2]} colour="#ffffff" scale={0.9} refCb={strobeL} />
      <NavLight position={[-half - 0.1, 0.3, 0.2]} colour="#ffffff" scale={0.9} refCb={strobeR} />

      {/* Red anti-collision beacon, on the fin. */}
      <NavLight position={[0, 1.9, 3.2]} colour="#ff3b30" scale={0.7} refCb={beacon} />

      {/* Landing light, and a real beam so it falls on the runway. */}
      <sprite ref={landing} position={[2.2, 0.1, -0.6]} scale={[1.6, 1.6, 1.6]}>
        <spriteMaterial
          map={haloTexture()}
          color="#fff6e0"
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </sprite>
      <spotLight
        ref={landingBeam}
        position={[2.2, 0.1, -0.6]}
        target-position={[2.2, -30, -260]}
        angle={0.18}
        penumbra={0.5}
        distance={340}
        decay={1.4}
        color="#fff6e0"
        intensity={0}
      />
    </group>
  );
}

/**
 * All the AI traffic in the circuit.
 *
 * @param {object} engine  `createTraffic()` result
 * @param {object} origin  `{ latDeg, lonDeg }` scene origin
 */
export function TrafficAircraft({ engine, origin }) {
  const fleet = engine?.aircraft ?? [];

  /*
    EXACTLY ONE DRIVER.

    The runtime advances the fleet and recomputes occupancy together, and
    this is the only thing that calls it. A first version advanced the
    engine here AND left the runtime to advance it too — so the traffic
    would have run at double speed while the occupancy the runway status
    lights read was never recomputed at all, leaving RWSL frozen on its
    initial value.

    The player is passed in as traffic because they are: an aeroplane on the
    runway is an aeroplane on the runway, and the lights must say so whether
    a human or the simulator put it there.
  */
  useFrame(() => {
    const nowSec = performance.now() / 1000;
    const t = simulation.ready ? simulation.current : null;
    const player = t ? {
      latDeg: (t[T.LAT] * 180) / Math.PI,
      lonDeg: (t[T.LON] * 180) / Math.PI,
      altAglFt: t[T.ALT_AGL] / FT_TO_M,
      onGround: t[T.ON_GROUND] > 0.5,
      speedKt: t[T.GROUND_SPEED] * 1.943844,
    } : null;
    trafficRuntime.tick(nowSec, player);

    /*
      The ATC link runs on the same tick, AFTER the traffic — the controller
      must act on this frame's occupancy, not last frame's. A clearance
      issued against a stale picture is the whole class of error the
      occupancy gate exists to prevent.
    */
    if (t) {
      atcRuntime.tick({
        comMHz: radios.com.active,
        avionicsOn: t[T.AVIONICS_ON] > 0.5,
        onGround: t[T.ON_GROUND] > 0.5,
        onRunway: trafficRuntime.occupancy.occupants.some((o) => o.id === 'PLAYER'),
        altAglFt: t[T.ALT_AGL] / FT_TO_M,
      });
    }
  });

  const key = useMemo(() => fleet.map((a) => a.id).join('|'), [fleet]);

  if (!engine || !origin) return null;
  return (
    <group name="ai-traffic">
      {fleet.map((a) => (
        <Aircraft key={`${key}-${a.id}`} aircraft={a} origin={origin} />
      ))}
    </group>
  );
}
