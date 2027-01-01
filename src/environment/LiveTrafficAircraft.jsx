/**
 * Renders live real-world ADS-B aircraft from `liveTrafficRuntime` at their
 * real geodetic positions and altitudes, smoothly dead-reckoned between polls.
 *
 * Upgraded close-up commercial airliner & GA silhouettes so clicking `Watch`
 * on any live flight shows an authentic Airbus/Boeing-class jet descending
 * through the sky with swept wings, winglets, turbofans, cockpit glass,
 * cabin windows, and blinking lights.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import {
  liveTrafficRuntime,
  TRAFFIC_MODES,
  estimateLivePosition,
} from './liveTrafficRuntime.js';
import { lampTexture } from './lightSprites.js';
import { nightnessNow } from './nightness.js';

const DEG = Math.PI / 180;
const FT_TO_M = 0.3048;
const M_PER_DEG_LAT = (6378137 * Math.PI) / 180;

const MAT = {
  white: new THREE.MeshStandardMaterial({ color: '#f1f5f9', roughness: 0.34, metalness: 0.14 }),
  wing: new THREE.MeshStandardMaterial({ color: '#d6dde6', roughness: 0.42, metalness: 0.12 }),
  glass: new THREE.MeshStandardMaterial({ color: '#1e354d', roughness: 0.18, metalness: 0.25 }),
  cabinLit: new THREE.MeshStandardMaterial({
    color: '#25374a',
    emissive: '#ffdf9e',
    emissiveIntensity: 0.6,
    roughness: 0.3,
    metalness: 0.08,
  }),
  dark: new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.72, metalness: 0.12 }),
};

const TAIL_COLORS = ['#0c5ea8', '#c82b39', '#0e7a6d', '#1c3f6e', '#d68222', '#2563eb'];
const TAIL_MATS = TAIL_COLORS.map(
  (color) => new THREE.MeshStandardMaterial({ color, roughness: 0.36, metalness: 0.1 }),
);

function tailMatFor(id) {
  let h = 0;
  const s = String(id ?? '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return TAIL_MATS[h % TAIL_MATS.length];
}

function makeLabelTexture(ac) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 56;
  const ctx = c.getContext('2d');
  const accent = ac.phase === 'APPROACHING' ? '#fbbf24'
    : ac.phase === 'DEPARTING' ? '#38bdf8'
      : '#cbd5e1';
  const shortPhase = ac.phase === 'APPROACHING' ? 'APP'
    : ac.phase === 'DEPARTING' ? 'DEP'
      : ac.phase === 'GROUND' ? 'GND' : 'OVR';

  ctx.fillStyle = 'rgba(6, 20, 48, 0.86)';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(4, 4, 248, 48, 14);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 20px ui-monospace, monospace';
  ctx.fillText(`${ac.callsign}${ac.typeCode ? ` · ${ac.typeCode}` : ''}`.slice(0, 18), 16, 26);

  ctx.fillStyle = accent;
  ctx.font = 'bold 16px ui-monospace, monospace';
  ctx.fillText(`${shortPhase} ${Math.round(ac.altMslFt)}ft · ${ac.distanceNm.toFixed(1)}nm`, 16, 44);

  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

function LiveNavSprite({ position, color, scale = 1.6, spriteRef }) {
  return (
    <sprite ref={spriteRef} position={position} scale={[scale, scale, scale]}>
      <spriteMaterial
        map={lampTexture()}
        color={color}
        transparent
        opacity={0.85}
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
      />
    </sprite>
  );
}

function LiveAirframe({ ac, origin, showLabels, isWatched }) {
  const grpRef = useRef();
  const strobeRef = useRef();
  const labelRef = useRef();
  const trim = useMemo(() => tailMatFor(ac.id), [ac.id]);

  const labelTex = useMemo(
    () => (showLabels && !isWatched && ac.distanceNm <= 18 ? makeLabelTexture(ac) : null),
    [showLabels, isWatched, ac.callsign, ac.typeCode, ac.phase, Math.round(ac.altMslFt / 100), Math.round(ac.distanceNm)],
  );

  useEffect(() => () => labelTex?.dispose(), [labelTex]);

  useFrame(({ camera }) => {
    const g = grpRef.current;
    if (!g) return;
    const est = estimateLivePosition(ac, Date.now());
    const x = (est.lonDeg - origin.lonDeg) * M_PER_DEG_LAT * Math.cos(origin.latDeg * DEG);
    const z = -(est.latDeg - origin.latDeg) * M_PER_DEG_LAT;
    const y = Math.max(2, est.altAglFt * FT_TO_M);
    g.position.set(x, y, z);
    g.rotation.y = -ac.trackDeg * DEG;

    const pitchRad = Math.max(-0.14, Math.min(0.18, (ac.vertRateFpm || 0) / 14000));
    g.rotation.x = pitchRad;

    const distCam = camera.position.distanceTo(g.position);
    if (labelRef.current) {
      const s = Math.max(28, Math.min(950, distCam * 0.085));
      labelRef.current.scale.set(s * 2.1, s * 0.46, 1);
      labelRef.current.position.y = Math.max(22, distCam * 0.032);
    }
    if (strobeRef.current) {
      const n = nightnessNow();
      const on = ((performance.now() / 1000) * 1.1) % 1 < 0.1;
      strobeRef.current.material.opacity = on ? 1 : (0.2 + n * 0.25);
      const glowScale = isWatched ? 3.5 : Math.max(3.5, Math.min(180, distCam * 0.025));
      strobeRef.current.scale.set(glowScale, glowScale, glowScale);
    }
  });

  const isWide = /^(A33|A34|A35|A38|B74|B76|B77|B78)/.test(ac.typeCode ?? '');
  const s = isWide ? 1.32 : 1.0;

  return (
    <group ref={grpRef}>
      {ac.isLarge ? (
        <group scale={[s, s, s]}>
          {/* Fuselage + tapered nose & tail cones */}
          <mesh rotation={[Math.PI / 2, 0, 0]} material={MAT.white}>
            <cylinderGeometry args={[1.95, 1.95, 24, 16]} />
          </mesh>
          <mesh position={[0, -0.08, -14.8]} rotation={[-Math.PI / 2, 0, 0]} material={MAT.white}>
            <coneGeometry args={[1.95, 5.6, 16]} />
          </mesh>
          <mesh position={[0, 0.35, 15.6]} rotation={[Math.PI / 2, 0, 0]} material={MAT.white}>
            <coneGeometry args={[1.85, 7.2, 14]} />
          </mesh>
          {/* Cockpit glass, cabin windows & belly stripe */}
          <mesh position={[0, 0.65, -13.2]} material={MAT.glass}>
            <boxGeometry args={[2.3, 0.55, 1.4]} />
          </mesh>
          <mesh position={[0, 0.28, -0.6]} material={MAT.cabinLit}>
            <boxGeometry args={[3.94, 0.34, 21]} />
          </mesh>
          <mesh position={[0, -0.38, 0]} material={trim}>
            <boxGeometry args={[3.92, 0.34, 22]} />
          </mesh>
          {/* Swept wings + winglets + turbofan nacelles */}
          {[-1, 1].map((side) => (
            <group key={side}>
              <mesh position={[side * 8.2, -0.65, 0.8]} rotation={[0, side * -0.44, side * 0.05]} material={MAT.wing}>
                <boxGeometry args={[16.2, 0.42, 4.2]} />
              </mesh>
              <mesh position={[side * 16.0, 0.35, 4.4]} rotation={[0, side * -0.25, side * -0.18]} material={trim}>
                <boxGeometry args={[0.28, 2.2, 1.6]} />
              </mesh>
              <mesh position={[side * 5.6, -1.5, -1.6]} rotation={[Math.PI / 2, 0, 0]} material={MAT.white}>
                <cylinderGeometry args={[1.05, 0.92, 4.1, 14]} />
              </mesh>
              <mesh position={[side * 5.6, -1.5, -3.68]} rotation={[Math.PI / 2, 0, 0]} material={MAT.dark}>
                <cylinderGeometry args={[0.88, 0.88, 0.2, 12]} />
              </mesh>
            </group>
          ))}
          {/* Horizontal stabilizer & swept vertical fin */}
          <mesh position={[0, 0.65, 14.5]} material={MAT.wing}>
            <boxGeometry args={[11.2, 0.28, 2.4]} />
          </mesh>
          <mesh position={[0, 4.0, 14.0]} rotation={[-0.38, 0, 0]} material={trim}>
            <boxGeometry args={[0.38, 6.2, 4.4]} />
          </mesh>
          <LiveNavSprite position={[16.2, 0.4, 4.4]} color="#ff3b30" scale={isWatched ? 2.2 : 5.5} />
          <LiveNavSprite position={[-16.2, 0.4, 4.4]} color="#2bff7a" scale={isWatched ? 2.2 : 5.5} />
          <LiveNavSprite position={[0, -0.2, -16.8]} color="#fff5d6" scale={isWatched ? 3.2 : 5.5} />
        </group>
      ) : (
        <group>
          <mesh material={MAT.white}>
            <boxGeometry args={[1.25, 1.02, 4.5]} />
          </mesh>
          <mesh position={[0, -0.05, -2.8]} rotation={[-Math.PI / 2, 0, 0]} material={MAT.white}>
            <coneGeometry args={[0.58, 1.1, 8]} />
          </mesh>
          <mesh position={[0, 0.35, -0.8]} material={MAT.glass}>
            <boxGeometry args={[1.05, 0.42, 1.1]} />
          </mesh>
          <mesh position={[0, 0.6, -0.2]} material={MAT.wing}>
            <boxGeometry args={[11.2, 0.16, 1.4]} />
          </mesh>
          <mesh position={[0, 1.15, 2.8]} rotation={[-0.35, 0, 0]} material={trim}>
            <boxGeometry args={[0.16, 1.65, 1.0]} />
          </mesh>
          <LiveNavSprite position={[5.7, 0.6, -0.2]} color="#ff3b30" scale={isWatched ? 1.2 : 2.8} />
          <LiveNavSprite position={[-5.7, 0.6, -0.2]} color="#2bff7a" scale={isWatched ? 1.2 : 2.8} />
        </group>
      )}

      <LiveNavSprite position={[0, ac.isLarge ? 7.2 * s : 2.1, ac.isLarge ? 14.2 * s : 2.8]} color="#fff5d6" scale={6} spriteRef={strobeRef} />

      {labelTex && (
        <sprite ref={labelRef} position={[0, 34, 0]}>
          <spriteMaterial map={labelTex} transparent depthWrite={false} depthTest={false} toneMapped={false} />
        </sprite>
      )}
    </group>
  );
}

export function LiveTrafficAircraft({ airport, origin }) {
  const [snap, setSnap] = useState(() => ({
    mode: liveTrafficRuntime.mode,
    labelsEnabled: liveTrafficRuntime.labelsEnabled,
    watchedId: liveTrafficRuntime.watchedId,
    aircraft: liveTrafficRuntime.aircraft,
  }));

  useEffect(() => {
    liveTrafficRuntime.setAirport(airport);
    const unsub = liveTrafficRuntime.subscribe(() => {
      setSnap({
        mode: liveTrafficRuntime.mode,
        labelsEnabled: liveTrafficRuntime.labelsEnabled,
        watchedId: liveTrafficRuntime.watchedId,
        aircraft: liveTrafficRuntime.aircraft,
      });
    });
    return unsub;
  }, [airport]);

  if (snap.mode !== TRAFFIC_MODES.LIVE || !snap.aircraft.length || !origin) return null;
  return (
    <group name="live-adsb-traffic">
      {snap.aircraft.map((ac) => (
        <LiveAirframe
          key={ac.id}
          ac={ac}
          origin={origin}
          showLabels={snap.labelsEnabled}
          isWatched={snap.watchedId === ac.id}
        />
      ))}
    </group>
  );
}
