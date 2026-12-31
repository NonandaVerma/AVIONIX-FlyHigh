/**
 * The tower's signal lamp, rendered.
 *
 * ── WHY A HAND-HELD LAMP STILL MATTERS ──
 * Radios fail. When one does at a towered field, the controller does not
 * stop controlling — they pick up a signal lamp, aim it at the aeroplane,
 * and fall back to the only vocabulary that survives a dead radio: a
 * coloured light, steady or flashing.
 *
 * It is the oldest instruction set in aviation and the one a pilot is least
 * likely to have practised, which is exactly why a simulator should be able
 * to shine one at you.
 *
 * ── IT IS AIMED, NOT BROADCAST ──
 * A light gun is pointed at ONE aeroplane. That is a large part of what
 * makes it readable from the cockpit: the beam is in your eyes rather than
 * somewhere on the field, and you know it is meant for you. So this tracks
 * the aircraft rather than sitting in a fixed direction.
 *
 * The meanings live in `atcEngine.js` and the decision to show one at all in
 * `atcRuntime.js`. This file knows three.js and nothing about clearances.
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

import { atcRuntime } from './atcRuntime.js';
import { LIGHT_GUN, LIGHT_GUN_MEANING } from './atcEngine.js';
import { haloTexture } from './lightSprites.js';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';

const DEG = Math.PI / 180;
const M_PER_DEG_LAT = (6378137 * Math.PI) / 180;

/** Flash rate of a flashing signal, hertz. */
const FLASH_HZ = 2.2;

/** The alternating signal swaps colour at this rate. */
const ALTERNATE_HZ = 1.4;

const GREEN = new THREE.Color('#2bff7a');
const RED = new THREE.Color('#ff3b30');

/**
 * Where the tower cab is, in scene metres.
 *
 * Offset from the airport reference point rather than placed on a real
 * structure: the OSM tower is present at some fields and not others, and a
 * signal that only appears at airports with good building data would be a
 * worse failure than one at an approximate height.
 */
const TOWER = { x: 180, y: 26, z: -140 };

export function LightGun({ origin }) {
  const sprite = useRef();
  const beam = useRef();
  const colour = useMemo(() => new THREE.Color(), []);
  const texture = useMemo(() => haloTexture(), []);
  const target = useMemo(() => new THREE.Object3D(), []);

  useFrame(() => {
    const signal = atcRuntime.lightGun;
    const s = sprite.current;
    const b = beam.current;
    if (!s || !b) return;

    if (!signal) {
      s.visible = false;
      b.intensity = 0;
      b.visible = false;
      return;
    }

    const meaning = LIGHT_GUN_MEANING[signal];
    const t = performance.now() / 1000;

    /*
      Steady or flashing is half the signal's meaning — steady green and
      flashing green are different instructions, and a renderer that showed
      them identically would destroy the distinction entirely.
    */
    let lit = 1;
    if (signal === LIGHT_GUN.ALTERNATING_RED_GREEN) {
      colour.copy((t * ALTERNATE_HZ) % 1 < 0.5 ? RED : GREEN);
    } else {
      colour.set(meaning?.colour ?? '#ffffff');
      if (meaning?.flashing) lit = (t * FLASH_HZ) % 1 < 0.45 ? 1 : 0;
    }

    s.visible = lit > 0;
    s.material.color.copy(colour);
    s.material.opacity = lit;

    b.visible = lit > 0;
    b.color.copy(colour);
    b.intensity = lit * 40;

    /*
      Aim it at the aeroplane. A light gun is pointed at ONE aircraft, and
      that is what makes it readable from the cockpit — the beam is in your
      eyes, not somewhere on the field.
    */
    if (simulation.ready && origin) {
      const tel = simulation.current;
      const lat = (tel[T.LAT] * 180) / Math.PI;
      const lon = (tel[T.LON] * 180) / Math.PI;
      target.position.set(
        (lon - origin.lonDeg) * M_PER_DEG_LAT * Math.cos(origin.latDeg * DEG),
        Math.max(1, tel[T.ALT_AGL]),
        -(lat - origin.latDeg) * M_PER_DEG_LAT,
      );
      target.updateMatrixWorld();
    }
  });

  return (
    <group name="light-gun" position={[TOWER.x, TOWER.y, TOWER.z]}>
      <primitive object={target} />
      <sprite ref={sprite} visible={false} scale={[6, 6, 6]}>
        <spriteMaterial
          map={texture}
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </sprite>
      <spotLight
        ref={beam}
        visible={false}
        target={target}
        angle={0.07}
        penumbra={0.35}
        distance={5000}
        decay={1.1}
        intensity={0}
      />
    </group>
  );
}
