/**
 * Airfield signage and runway guard lights, rendered.
 *
 * The layout and the colour code come entirely from `airfieldSigns.js`. This
 * file knows three.js and canvas and nothing about what the colours mean.
 *
 * ── SIGNS ARE INTERNALLY LIT ──
 * A real taxiway sign is a lit box, not a painted board: it glows from inside
 * and is readable at night without anything shining on it. That is why these
 * use a `MeshBasicMaterial` — unlit by the scene — rather than a standard
 * material that would go black the moment the sun went down, which is exactly
 * when the sign is needed most.
 *
 * In daylight they are simply legible surfaces, which is also correct.
 */
import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';

import {
  airfieldSigns, guardPhase, signWidthM,
  SIGN_COLOURS, SIGN_HEIGHT_M,
} from './airfieldSigns.js';
import { lampTexture } from './lightSprites.js';
import { weather } from '../weather/weatherRuntime.js';
import { solarPosition } from './solarPosition.js';
import { daylight } from './daylightModel.js';

function nightnessNow() {
  const snap = weather.snapshot;
  const lat = snap?.position?.latDeg;
  const lon = snap?.position?.lonDeg;
  const ms = snap?.time?.validTimeMs;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(ms)) return 0;
  return daylight(solarPosition(lat, lon, ms).elevationDeg).nightness;
}

/**
 * Draw one sign face to a canvas.
 *
 * Generated rather than authored as image files: the legends depend on the
 * runway designator, which comes from the airport catalogue, so a fixed set
 * of textures could only ever be right for one airport.
 */
function signTexture({ legend, type }) {
  const { face, legend: ink, border } = SIGN_COLOURS[type];
  const PX_PER_M = 128;
  const w = Math.round(signWidthM(legend) * PX_PER_M);
  const h = Math.round(SIGN_HEIGHT_M * PX_PER_M);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = face;
  ctx.fillRect(0, 0, w, h);

  /*
    The border, where the standard calls for one. On a location sign it is
    what distinguishes it from a distance-remaining sign — both are black
    panels, and only the border and the legend colour tell them apart.
  */
  if (border) {
    const b = Math.max(2, Math.round(h * 0.055));
    ctx.strokeStyle = border;
    ctx.lineWidth = b;
    ctx.strokeRect(b / 2, b / 2, w - b, h - b);
  }

  ctx.fillStyle = ink;
  ctx.font = `700 ${Math.round(h * 0.56)}px ui-monospace, Consolas, monospace`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(legend), w / 2, h * 0.54);

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return { tex, widthM: signWidthM(legend) };
}

/** One sign on its legs, with a guard-light pair where the standard wants one. */
function Sign({ spec }) {
  const { tex, widthM } = useMemo(() => signTexture(spec), [spec]);
  const faceRef = useRef();
  const guardA = useRef();
  const guardB = useRef();

  useFrame(() => {
    const n = nightnessNow();
    /*
      The face dims a little at night but never goes dark — it is lit from
      inside. Going to full brightness in daylight would make it glow, which
      is the mistake in the other direction.
    */
    if (faceRef.current) {
      const v = 1 - n * 0.25;
      faceRef.current.material.color.setScalar(v);
    }
    if (!spec.guard) return;

    /*
      The wig-wag. Exactly one lamp is lit at any instant: the alternation is
      the entire visual signature, and two lamps flashing together would read
      as an ordinary obstruction light.
    */
    const phase = guardPhase(performance.now() / 1000);
    const lit = n * 0.95;
    if (guardA.current) {
      guardA.current.material.opacity = phase === 0 ? lit : lit * 0.06;
      guardA.current.visible = n > 0.02;
    }
    if (guardB.current) {
      guardB.current.material.opacity = phase === 1 ? lit : lit * 0.06;
      guardB.current.visible = n > 0.02;
    }
  });

  const h = SIGN_HEIGHT_M;
  return (
    <group position={[spec.x, 0, spec.z]} rotation={[0, spec.facing, 0]}>
      {/* Legs, so the panel is not floating. */}
      {[-widthM / 2 + 0.12, widthM / 2 - 0.12].map((lx) => (
        <mesh key={lx} position={[lx, h * 0.3, 0]}>
          <cylinderGeometry args={[0.035, 0.035, h * 0.6, 6]} />
          <meshStandardMaterial color="#3d434a" roughness={0.9} />
        </mesh>
      ))}

      {/* The panel. Double-sided: a sign has a back, and a pilot taxiing the
          other way sees it. */}
      <mesh ref={faceRef} position={[0, h * 0.6 + h / 2, 0]}>
        <planeGeometry args={[widthM, h]} />
        <meshBasicMaterial map={tex} side={THREE.DoubleSide} toneMapped={false} />
      </mesh>

      {spec.guard && (
        <>
          <sprite ref={guardA} position={[-widthM / 2 - 0.9, 0.35, 0]} scale={[0.85, 0.85, 0.85]}>
            <spriteMaterial
              map={lampTexture()}
              color="#ffc400"
              transparent
              opacity={0}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </sprite>
          <sprite ref={guardB} position={[widthM / 2 + 0.9, 0.35, 0]} scale={[0.85, 0.85, 0.85]}>
            <spriteMaterial
              map={lampTexture()}
              color="#ffc400"
              transparent
              opacity={0}
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </sprite>
        </>
      )}
    </group>
  );
}

/**
 * @param {object} runway `{ lengthM, widthM, designator }`
 * @param {number} taxiwayX apron offset, from `AirportStructures`
 */
export function AirfieldSigns({ runway, taxiwayX }) {
  const specs = useMemo(() => airfieldSigns(runway, taxiwayX), [runway, taxiwayX]);
  return (
    <group name="airfield-signs">
      {specs.map((s, i) => <Sign key={`${s.type}-${s.legend}-${i}`} spec={s} />)}
    </group>
  );
}
