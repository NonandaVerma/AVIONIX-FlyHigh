/**
 * Sculpted instanced moving road traffic (day AND night) gliding along real
 * 3D OSM highway ribbons in both directions, tailored to each airport's region.
 *
 * Each vehicle is built from 7 aligned instanced layers so cars look like real
 * automobiles up close instead of moving bricks:
 *   1. Lower body / bumpers / hood / trunk
 *   2. Tapered cabin greenhouse / roof (wider base, angled front/rear windshields)
 *   3. Dark tinted windshield & side-glass band
 *   4. Four corner rubber wheels
 *   5. Separate left + right white headlights
 *   6. Separate left + right red taillights
 */
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { nightnessNow } from './nightness.js';

export const REGION_TRAFFIC_PROFILE = {
  OMDB: {
    name: 'Dubai',
    leftHand: false,
    speedRange: [24, 34],
    maxVehicles: 110,
    colors: ['#f5f7fa', '#e2e8f0', '#1e242b', '#c7b89c', '#cbd5e1', '#9a3412', '#1e3a5f'],
  },
  KHAF: {
    name: 'Coastal California (Hwy 1)',
    leftHand: false,
    speedRange: [15, 22],
    maxVehicles: 65,
    colors: ['#e5e7eb', '#3b82f6', '#d6b48c', '#b91c1c', '#4b5563', '#0f766e', '#fef3c7'],
  },
  KSQL: {
    name: 'Silicon Valley',
    leftHand: false,
    speedRange: [19, 27],
    maxVehicles: 85,
    colors: ['#f8fafc', '#1f2937', '#2563eb', '#94a3b8', '#dc2626', '#0d9488'],
  },
  KPAO: {
    name: 'Silicon Valley',
    leftHand: false,
    speedRange: [19, 27],
    maxVehicles: 85,
    colors: ['#f8fafc', '#1f2937', '#2563eb', '#94a3b8', '#dc2626', '#0d9488'],
  },
  EGHI: {
    name: 'Southampton (UK)',
    leftHand: true,
    speedRange: [16, 24],
    maxVehicles: 85,
    colors: ['#f1f5f9', '#b91c1c', '#1d4ed8', '#334155', '#e2e8f0', '#475569'],
  },
  LOWI: {
    name: 'Tyrolean Alps',
    leftHand: false,
    speedRange: [15, 23],
    maxVehicles: 75,
    colors: ['#e5e7eb', '#475569', '#dc2626', '#1e40af', '#f8fafc', '#0f766e'],
  },
};

function seededRand(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/** Build deterministic vehicle tracks along real OSM road polylines. */
function buildVehicles(roads, icao) {
  if (!Array.isArray(roads) || !roads.length) return [];
  const key = String(icao ?? '').toUpperCase();
  const profile = REGION_TRAFFIC_PROFILE[key] ?? REGION_TRAFFIC_PROFILE.KSQL;
  let seed = 4242;
  for (let i = 0; i < key.length; i++) seed = (seed * 33 + key.charCodeAt(i)) >>> 0;
  const rand = seededRand(seed);

  const usable = roads.filter((r) => Array.isArray(r?.pts) && r.pts.length >= 2);
  if (!usable.length) return [];

  const vehicles = [];
  for (const r of usable) {
    if (vehicles.length >= profile.maxVehicles) break;
    const segs = [];
    let total = 0;
    for (let i = 0; i < r.pts.length - 1; i++) {
      const a = r.pts[i];
      const b = r.pts[i + 1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1) continue;
      segs.push({
        x0: a[0], z0: a[1], y0: a[2] ?? 0,
        x1: b[0], z1: b[1], y1: b[2] ?? 0,
        len,
        s0: total,
        tx: (b[0] - a[0]) / len,
        tz: (b[1] - a[1]) / len,
      });
      total += len;
    }
    if (total < 60) continue;

    const count = Math.min(4, Math.max(1, Math.floor(total / 260)));
    const laneOffset = Math.min(3.0, Math.max(1.8, (r.w ?? 9) * 0.24));
    for (let k = 0; k < count; k++) {
      if (vehicles.length >= profile.maxVehicles) break;
      const dir = k % 2 === 0 ? 1 : -1;
      const [vMin, vMax] = profile.speedRange;
      const isBusOrVan = rand() < 0.16;
      vehicles.push({
        segs,
        total,
        s: rand() * total,
        dir,
        speed: vMin + rand() * (vMax - vMin),
        lane: (profile.leftHand ? -1 : 1) * laneOffset * dir,
        color: profile.colors[Math.floor(rand() * profile.colors.length)],
        isBusOrVan,
        sx: isBusOrVan ? 2.2 : 1.82,
        sy: isBusOrVan ? 1.55 : 0.72,
        sz: isBusOrVan ? 6.1 : 4.45,
        cabH: isBusOrVan ? 0.85 : 0.62,
        cabL: isBusOrVan ? 5.2 : 2.35,
        cabZ: isBusOrVan ? 0.25 : -0.22,
      });
    }
  }
  return vehicles;
}

/** Tapered automotive cabin silhouette along +Z forward. */
function makeCabinGeometry() {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  shape.lineTo(0.5, 0);
  shape.lineTo(0.32, 1);
  shape.lineTo(-0.38, 1);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
  geo.rotateY(Math.PI / 2); // profile spans Z instead of X
  geo.translate(-0.5, 0, 0); // center width on X = 0
  return geo;
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

export function RoadTraffic({ roads, icao }) {
  const bodyRef = useRef();
  const cabRef = useRef();
  const glassRef = useRef();
  const wheelRef = useRef();
  const headRef = useRef();
  const tailRef = useRef();

  const vehicles = useMemo(() => buildVehicles(roads, icao), [roads, icao]);

  const geos = useMemo(() => {
    const wheel = new THREE.CylinderGeometry(0.34, 0.34, 0.28, 8);
    wheel.rotateZ(Math.PI / 2);
    return {
      body: new THREE.BoxGeometry(1, 1, 1),
      cab: makeCabinGeometry(),
      glass: new THREE.BoxGeometry(1, 1, 1),
      wheel,
      light: new THREE.BoxGeometry(0.34, 0.18, 0.22),
    };
  }, []);

  const mats = useMemo(() => ({
    body: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.36, metalness: 0.18 }),
    glass: new THREE.MeshStandardMaterial({ color: '#1b2b3d', roughness: 0.18, metalness: 0.25 }),
    wheel: new THREE.MeshStandardMaterial({ color: '#1b1f24', roughness: 0.92, metalness: 0.02 }),
    head: new THREE.MeshBasicMaterial({
      color: '#fff6d8',
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
    tail: new THREE.MeshBasicMaterial({
      color: '#ff2b2b',
      transparent: true,
      opacity: 0.35,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  }), []);

  useEffect(() => () => {
    for (const g of Object.values(geos)) g.dispose();
    for (const m of Object.values(mats)) m.dispose();
  }, [geos, mats]);

  useEffect(() => {
    if (!bodyRef.current || !cabRef.current || !vehicles.length) return;
    for (let i = 0; i < vehicles.length; i++) {
      _color.set(vehicles[i].color);
      bodyRef.current.setColorAt(i, _color);
      cabRef.current.setColorAt(i, _color);
    }
    if (bodyRef.current.instanceColor) bodyRef.current.instanceColor.needsUpdate = true;
    if (cabRef.current.instanceColor) cabRef.current.instanceColor.needsUpdate = true;
  }, [vehicles]);

  useFrame((_, rawDt) => {
    if (!vehicles.length || !bodyRef.current || !cabRef.current || !glassRef.current) return;
    if (!wheelRef.current || !headRef.current || !tailRef.current) return;

    const dt = Math.min(rawDt, 0.1);
    const n = nightnessNow(icao);
    mats.head.opacity = 0.24 + n * 0.76;
    mats.tail.opacity = 0.24 + n * 0.76;

    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      v.s = (v.s + v.dir * v.speed * dt) % v.total;
      if (v.s < 0) v.s += v.total;

      let seg = v.segs[0];
      for (let j = 0; j < v.segs.length; j++) {
        if (v.s <= v.segs[j].s0 + v.segs[j].len) {
          seg = v.segs[j];
          break;
        }
      }
      const t = (v.s - seg.s0) / seg.len;
      const nx = -seg.tz;
      const nz = seg.tx;
      const fx = seg.tx * v.dir;
      const fz = seg.tz * v.dir;
      const rx = fz; // vehicle local +X right vector
      const rz = -fx;
      const px = seg.x0 + (seg.x1 - seg.x0) * t + nx * v.lane;
      const pz = seg.z0 + (seg.z1 - seg.z0) * t + nz * v.lane;
      const py = seg.y0 + (seg.y1 - seg.y0) * t;
      const yaw = Math.atan2(fx, fz);

      // 1. Lower sculpted chassis / hood / trunk
      const chassisBaseY = py + 0.62;
      _dummy.position.set(px, chassisBaseY + v.sy * 0.5, pz);
      _dummy.rotation.set(0, yaw, 0);
      _dummy.scale.set(v.sx, v.sy, v.sz);
      _dummy.updateMatrix();
      bodyRef.current.setMatrixAt(i, _dummy.matrix);

      // 2. Tapered cabin greenhouse / roof
      _dummy.position.set(px + fx * v.cabZ, chassisBaseY + v.sy - 0.04, pz + fz * v.cabZ);
      _dummy.scale.set(v.sx * 0.88, v.cabH, v.cabL);
      _dummy.updateMatrix();
      cabRef.current.setMatrixAt(i, _dummy.matrix);

      // 3. Dark tinted windshield & side windows band
      _dummy.position.set(px + fx * v.cabZ, chassisBaseY + v.sy + v.cabH * 0.44, pz + fz * v.cabZ);
      _dummy.scale.set(v.sx * 0.90, v.cabH * 0.56, v.cabL * 0.72);
      _dummy.updateMatrix();
      glassRef.current.setMatrixAt(i, _dummy.matrix);

      // 4. Four corner rubber wheels
      const wheelX = v.sx * 0.47;
      const wheelZ = v.sz * 0.31;
      const wheelBase = i * 4;
      const corners = [
        [wheelX, wheelZ], [-wheelX, wheelZ],
        [wheelX, -wheelZ], [-wheelX, -wheelZ],
      ];
      for (let w = 0; w < 4; w++) {
        const [cx, cz] = corners[w];
        _dummy.position.set(px + rx * cx + fx * cz, py + 0.68, pz + rz * cx + fz * cz);
        _dummy.scale.set(1, 1, 1);
        _dummy.updateMatrix();
        wheelRef.current.setMatrixAt(wheelBase + w, _dummy.matrix);
      }

      // 5. Dual left + right white headlights
      const hlOffX = v.sx * 0.34;
      const hlFront = v.sz * 0.5 + 0.08;
      const lightScale = 1.0 + n * 1.6;
      for (let s = 0; s < 2; s++) {
        const side = s === 0 ? -1 : 1;
        _dummy.position.set(
          px + rx * (hlOffX * side) + fx * hlFront,
          chassisBaseY + v.sy * 0.55,
          pz + rz * (hlOffX * side) + fz * hlFront,
        );
        _dummy.scale.set(lightScale, 1 + n * 1.1, 1 + n * 1.3);
        _dummy.updateMatrix();
        headRef.current.setMatrixAt(i * 2 + s, _dummy.matrix);

        // 6. Dual left + right red taillights
        _dummy.position.set(
          px + rx * (hlOffX * side) - fx * hlFront,
          chassisBaseY + v.sy * 0.58,
          pz + rz * (hlOffX * side) - fz * hlFront,
        );
        _dummy.scale.set(lightScale, 1 + n * 1.0, 1 + n * 1.1);
        _dummy.updateMatrix();
        tailRef.current.setMatrixAt(i * 2 + s, _dummy.matrix);
      }
    }

    bodyRef.current.instanceMatrix.needsUpdate = true;
    cabRef.current.instanceMatrix.needsUpdate = true;
    glassRef.current.instanceMatrix.needsUpdate = true;
    wheelRef.current.instanceMatrix.needsUpdate = true;
    headRef.current.instanceMatrix.needsUpdate = true;
    tailRef.current.instanceMatrix.needsUpdate = true;
  });

  if (!vehicles.length) return null;

  return (
    <group name="regional-road-traffic">
      <instancedMesh ref={bodyRef} args={[geos.body, mats.body, vehicles.length]} frustumCulled={false} castShadow />
      <instancedMesh ref={cabRef} args={[geos.cab, mats.body, vehicles.length]} frustumCulled={false} />
      <instancedMesh ref={glassRef} args={[geos.glass, mats.glass, vehicles.length]} frustumCulled={false} />
      <instancedMesh ref={wheelRef} args={[geos.wheel, mats.wheel, vehicles.length * 4]} frustumCulled={false} />
      <instancedMesh ref={headRef} args={[geos.light, mats.head, vehicles.length * 2]} frustumCulled={false} />
      <instancedMesh ref={tailRef} args={[geos.light, mats.tail, vehicles.length * 2]} frustumCulled={false} />
    </group>
  );
}
