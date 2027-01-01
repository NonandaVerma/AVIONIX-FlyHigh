/**
 * Lightweight procedural sky PMREM environment map.
 *
 * Bakes a smooth zenith → horizon → warm solar glow → ground bounce gradient
 * into `scene.environment` using `THREE.PMREMGenerator` so metallic fuselages,
 * cockpit windshields, airliners, sculpted road cars, glass skyscrapers,
 * rivers, and wet runways reflect the REAL time-of-day sky & sunset instead of
 * flat shading — with zero network fetches and negligible GPU cost.
 */
import { useEffect, useRef } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';

function makeSkyEnvCanvas(sunElevDeg) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d');

  // Blend smoothly from night (-8°) → golden twilight (0°..10°) → crisp day (20°+)
  const day = Math.max(0, Math.min(1, (sunElevDeg + 4) / 22));
  const dusk = Math.max(0, 1 - Math.abs(sunElevDeg - 4) / 14);

  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  if (day > 0.65) {
    grad.addColorStop(0.0, '#1e4b85');
    grad.addColorStop(0.42, '#6ea4d4');
    grad.addColorStop(0.50, dusk > 0.25 ? '#f2c496' : '#cfe2f2');
    grad.addColorStop(0.56, '#7a7568');
    grad.addColorStop(1.0, '#363b36');
  } else if (day > 0.15) {
    grad.addColorStop(0.0, '#102448');
    grad.addColorStop(0.38, '#3f5b82');
    grad.addColorStop(0.50, '#e58e58');
    grad.addColorStop(0.56, '#423936');
    grad.addColorStop(1.0, '#1c2026');
  } else {
    grad.addColorStop(0.0, '#071124');
    grad.addColorStop(0.44, '#13243e');
    grad.addColorStop(0.50, '#223654');
    grad.addColorStop(0.58, '#171d24');
    grad.addColorStop(1.0, '#0d1218');
  }
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Soft solar bounce highlight on the horizon
  if (sunElevDeg > -6) {
    const sy = Math.max(20, Math.min(126, 128 - (sunElevDeg / 90) * 110));
    const rg = ctx.createRadialGradient(256, sy, 4, 256, sy, 90);
    rg.addColorStop(0, day > 0.5 ? 'rgba(255,248,225,0.85)' : 'rgba(255,170,100,0.75)');
    rg.addColorStop(1, 'rgba(255,220,180,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(150, Math.max(0, sy - 90), 212, 180);
  }
  return c;
}

export function SkyEnvMap({ sunElevationDeg = 25 }) {
  const { gl, scene } = useThree();
  const bucketRef = useRef(null);
  const rtRef = useRef(null);

  useEffect(() => {
    // Quantize to 6° buckets so the cubemap re-bakes only a few times per day.
    const bucket = Math.round(sunElevationDeg / 6);
    if (bucketRef.current === bucket) return;
    bucketRef.current = bucket;

    const pmrem = new THREE.PMREMGenerator(gl);
    const canvas = makeSkyEnvCanvas(sunElevationDeg);
    const tex = new THREE.CanvasTexture(canvas);
    tex.mapping = THREE.EquirectangularReflectionMapping;
    tex.colorSpace = THREE.SRGBColorSpace;

    const nextRt = pmrem.fromEquirectangular(tex);
    tex.dispose();
    pmrem.dispose();

    const prevRt = rtRef.current;
    rtRef.current = nextRt;
    scene.environment = nextRt.texture;
    prevRt?.dispose();
  }, [gl, scene, sunElevationDeg]);

  useEffect(() => () => {
    rtRef.current?.dispose();
    rtRef.current = null;
  }, []);

  return null;
}
