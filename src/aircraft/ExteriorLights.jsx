/**
 * The aeroplane's own lights.
 *
 * Mounted inside the aircraft group, so every position is in BODY axes and
 * the lights follow the aeroplane without anyone computing a transform:
 * x right, y up, -z forward.
 *
 * ── WHY EACH ONE EXISTS, WHICH IS ALSO WHY IT LOOKS AS IT DOES ──
 *
 *   NAV      Port RED, starboard GREEN, tail WHITE. The oldest convention in
 *            transport: the colours tell another pilot which way you are
 *            pointing in the dark. Steady, never flashing.
 *
 *   BEACON   A red rotating light on the fin. It means THE ENGINE IS RUNNING
 *            OR ABOUT TO — it goes on before the starter and off after
 *            shutdown, and it is the signal that keeps people away from the
 *            propeller. Modelled as a slow pulse rather than a spinning
 *            mirror, which is what it looks like from outside anyway.
 *
 *   STROBE   Brilliant white at the wingtips, roughly once a second. On when
 *            entering a runway, off in cloud and on the ground near others —
 *            they are blinding at close range.
 *
 *   TAXI     A wide, soft pool just ahead of the nosewheel.
 *   LANDING  A narrow, far-reaching beam down the runway.
 *
 * ── THEY ARE LOADS, NOT DECORATION ──
 * Every one draws current through `electricalFuel.js`. Nothing here decides
 * whether a light is on: it reads the control, and the control is gated by
 * the bus like every other load, which is what makes leaving the landing
 * light on with a failed alternator a real mistake with a real consequence.
 */
import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { lampTexture } from '../environment/lightSprites.js';

/** Body-axis positions, metres. C172 wingspan 11 m, length 8.3 m. */
const MOUNT = {
  navPort: [-5.5, 0.1, 0.2],
  navStarboard: [5.5, 0.1, 0.2],
  navTail: [0, 1.5, 3.9],
  beacon: [0, 1.75, 2.6],
  strobePort: [-5.5, 0.1, 0.2],
  strobeStarboard: [5.5, 0.1, 0.2],
  taxi: [0, -0.55, -1.4],
  landing: [-2.6, 0.0, -0.35],
};

const COLOUR = {
  port: '#ff2d2d',
  starboard: '#19ff5a',
  white: '#ffffff',
  beacon: '#ff2a1a',
  beam: '#fff2d8',
};

/**
 * One glowing bulb.
 *
 * A small emissive sphere plus a sprite halo: the sphere is the lamp itself
 * and the sprite is the scatter around it, which is what makes a light read
 * as a light rather than as a coloured dot on the wingtip.
 */
function Bulb({ position, colour, on, intensity = 1, size = 0.055 }) {
  const ref = useRef();
  const spriteRef = useRef();
  useFrame(() => {
    const v = on() ? intensity : 0;
    if (ref.current) {
      ref.current.material.emissiveIntensity = v * 4;
      ref.current.visible = v > 0.01;
    }
    if (spriteRef.current) {
      spriteRef.current.material.opacity = v * 0.75;
      spriteRef.current.visible = v > 0.01;
      // The halo swells a little with intensity, as a brighter source does.
      /*
        A nav light is a lamp a few centimetres across. The halo should read
        as a glow AROUND it, not as an object in its own right — a wingtip
        light that measures a metre is a lantern, not an aeroplane.
      */
      const s = 0.55 + v * 0.5;
      spriteRef.current.scale.set(s, s, s);
    }
  });
  return (
    <group position={position}>
      <mesh ref={ref}>
        <sphereGeometry args={[size, 10, 8]} />
        <meshStandardMaterial
          color={colour}
          emissive={colour}
          emissiveIntensity={0}
          toneMapped={false}
        />
      </mesh>
      {/*
        The `map` is NOT optional.

        A `SpriteMaterial` without one renders a solid square — which is
        exactly what the wingtips showed: large flat red and green rectangles
        hanging beside the aeroplane instead of lights.
      */}
      <sprite ref={spriteRef} scale={[0.8, 0.8, 0.8]}>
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
    </group>
  );
}

/**
 * A forward beam that actually falls on the ground.
 *
 * A `SpotLight` rather than a glowing object, because the point of a landing
 * light is not that you can see the lamp — it is that you can see the runway.
 * Without a real cone the taxi and landing lights would be two bright dots on
 * the nose and the tarmac ahead would stay black, which is the opposite of
 * what they are for.
 */
function Beam({ position, on, angle, distance, intensity, tiltDeg = -8 }) {
  const ref = useRef();
  const targetRef = useRef();
  useFrame(() => {
    if (!ref.current) return;
    const v = on() ? intensity : 0;
    ref.current.intensity = v;
    ref.current.visible = v > 0.01;
    if (targetRef.current) ref.current.target = targetRef.current;
  });
  const rad = (tiltDeg * Math.PI) / 180;
  return (
    <group position={position}>
      <spotLight
        ref={ref}
        angle={angle}
        distance={distance}
        penumbra={0.55}
        decay={1.1}
        intensity={0}
        color={COLOUR.beam}
      />
      {/* The aim point: forward and slightly down, in body axes. */}
      <object3D ref={targetRef} position={[0, Math.tan(rad) * 40, -40]} />
    </group>
  );
}

export function ExteriorLights() {
  /*
    Read the CONTROL, not a prop.

    These are switches on the aeroplane, and the control path is already the
    single source of truth for every other switch. Threading five booleans
    down through the aircraft component would have created a second place for
    them to be wrong.
  */
  const c = () => simulation.controls ?? {};
  const powered = () => {
    const t = simulation.current;
    return !!t && t[T.MASTER_ON] > 0.5 && t[T.BUS_VOLTS] > 18;
  };
  const on = (key) => () => powered() && !!c()[key];

  /** Strobes fire roughly once a second, in a brief double flash. */
  const strobeOn = () => {
    if (!powered() || !c().strobe) return false;
    const p = (performance.now() / 1000) % 1.2;
    return p < 0.05 || (p > 0.12 && p < 0.17);
  };

  /*
    The beacon is a slow pulse, not a blink: a rotating mirror sweeps past the
    observer, so what you see is a smooth rise and fall rather than a switch.
  */
  const beaconLevel = () => {
    if (!powered() || !c().beacon) return 0;
    const p = (performance.now() / 1000) % 1.4;
    return Math.max(0, Math.sin(p * Math.PI / 1.4) ** 6);
  };

  const beaconRef = useRef();
  const beaconGlowRef = useRef();
  useFrame(() => {
    const v = beaconLevel();
    if (beaconRef.current) {
      beaconRef.current.material.emissiveIntensity = v * 6;
      beaconRef.current.visible = v > 0.02;
    }
    /*
      The beacon needs the glow more than the others do: a rotating light is
      recognised by the BLOOM swelling and fading, not by a dot changing
      brightness. Without it the fin carried a dull red bead that was easy to
      miss entirely.
    */
    if (beaconGlowRef.current) {
      beaconGlowRef.current.material.opacity = v * 0.85;
      beaconGlowRef.current.visible = v > 0.02;
      const s = 0.6 + v * 1.5;
      beaconGlowRef.current.scale.set(s, s, s);
    }
  });

  return (
    <group name="exterior-lights">
      {/* Position lights — steady, and the colours mean which way I face. */}
      <Bulb position={MOUNT.navPort} colour={COLOUR.port} on={on('navLights')} />
      <Bulb position={MOUNT.navStarboard} colour={COLOUR.starboard} on={on('navLights')} />
      <Bulb position={MOUNT.navTail} colour={COLOUR.white} on={on('navLights')} size={0.08} />

      {/* Anti-collision beacon on the fin. */}
      <sprite ref={beaconGlowRef} position={MOUNT.beacon}>
        <spriteMaterial
          map={lampTexture()}
          color={COLOUR.beacon}
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </sprite>
      <mesh ref={beaconRef} position={MOUNT.beacon}>
        <sphereGeometry args={[0.07, 10, 8]} />
        <meshStandardMaterial
          color={COLOUR.beacon}
          emissive={COLOUR.beacon}
          emissiveIntensity={0}
          toneMapped={false}
        />
      </mesh>

      {/* Wingtip strobes. */}
      <Bulb position={MOUNT.strobePort} colour={COLOUR.white} on={strobeOn} intensity={1.6} size={0.13} />
      <Bulb position={MOUNT.strobeStarboard} colour={COLOUR.white} on={strobeOn} intensity={1.6} size={0.13} />

      {/* Beams that light the ground, which is the entire point of them. */}
      <Beam position={MOUNT.taxi} on={on('taxiLight')} angle={0.75} distance={90} intensity={55} tiltDeg={-16} />
      <Beam position={MOUNT.landing} on={on('landingLight')} angle={0.34} distance={420} intensity={220} tiltDeg={-5} />
    </group>
  );
}
