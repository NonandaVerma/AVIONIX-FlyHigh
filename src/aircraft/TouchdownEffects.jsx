/**
 * Touchdown tire smoke puffs rendered behind the main landing gear on the
 * exact `onGround: false → true` transition. Uses a small pooled buffer of
 * soft radial sprites so zero GC churn happens during landing.
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';

const MAX_PUFFS = 18;

function makeSmokeTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(240, 244, 248, 0.72)');
  g.addColorStop(0.5, 'rgba(218, 224, 232, 0.35)');
  g.addColorStop(1, 'rgba(210, 218, 228, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.needsUpdate = true;
  return t;
}

export function TouchdownEffects() {
  const prevOnGroundRef = useRef(true);
  const spawnIdxRef = useRef(0);
  const meshRefs = useRef([]);
  const puffs = useRef(
    Array.from({ length: MAX_PUFFS }, () => ({ active: false, age: 0, life: 1.6, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 })),
  ).current;

  const smokeTex = useMemo(() => makeSmokeTexture(), []);
  useEffect(() => () => smokeTex?.dispose(), [smokeTex]);

  useFrame((_, rawDt) => {
    if (!simulation.ready) return;
    const dt = Math.min(rawDt, 0.1);
    const t = simulation.current;
    const onGround = t[T.ON_GROUND] > 0.5;
    const gsMs = t[T.GROUND_SPEED];

    // Emit twin tire smoke bursts on landing touchdown
    if (onGround && !prevOnGroundRef.current && gsMs > 12) {
      for (const side of [-1.25, 1.25]) {
        for (let k = 0; k < 3; k++) {
          const idx = spawnIdxRef.current % MAX_PUFFS;
          spawnIdxRef.current += 1;
          const p = puffs[idx];
          p.active = true;
          p.age = 0;
          p.life = 1.15 + Math.random() * 0.55;
          p.x = side + (Math.random() - 0.5) * 0.35;
          p.y = -1.1;
          p.z = 0.25 + k * 0.45;
          p.vx = side * (0.6 + Math.random() * 0.5);
          p.vy = 0.55 + Math.random() * 0.65;
          p.vz = 4.5 + Math.random() * 2.5;
        }
      }
    }
    prevOnGroundRef.current = onGround;

    for (let i = 0; i < MAX_PUFFS; i++) {
      const sp = meshRefs.current[i];
      const p = puffs[i];
      if (!sp) continue;
      if (!p.active) {
        sp.visible = false;
        continue;
      }
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        sp.visible = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const frac = p.age / p.life;
      const s = 1.2 + frac * 4.8;
      sp.visible = true;
      sp.position.set(p.x, p.y, p.z);
      sp.scale.set(s, s, 1);
      sp.material.opacity = (1 - frac) * 0.62;
    }
  });

  if (!smokeTex) return null;

  return (
    <group name="touchdown-tire-smoke">
      {puffs.map((_, i) => (
        <sprite
          key={i}
          ref={(el) => { meshRefs.current[i] = el; }}
          visible={false}
        >
          <spriteMaterial map={smokeTex} transparent opacity={0} depthWrite={false} />
        </sprite>
      ))}
    </group>
  );
}
