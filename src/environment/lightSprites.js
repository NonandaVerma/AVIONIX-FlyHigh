/**
 * Shared textures for every light in the simulator.
 *
 * ── WHY THIS MODULE EXISTS ──
 * A three.js `SpriteMaterial` with no `map` renders a SOLID SQUARE. Several
 * lights were built that way — the wingtip nav lights, the aerodrome beacon,
 * the apron floods — and each one drew a flat coloured rectangle hanging in
 * the air instead of a glow. It is the single most obvious way to make a
 * lighting system look amateur, and it is caused by an omission rather than a
 * wrong value, so it does not look like a bug in the code at all.
 *
 * Centralising the textures makes that omission impossible: there is one
 * place that knows what a light looks like, every light asks it, and nothing
 * can be built without a map by forgetting to pass one.
 *
 * ── AND WHY THEY ARE CACHED ──
 * Each texture is a canvas draw plus a GPU upload. Building one per light
 * would mean dozens of identical uploads and dozens of separate texture
 * bindings; built once and shared, every light that wants the same falloff
 * uses the same GPU resource.
 */
import * as THREE from 'three';

const cache = new Map();

/**
 * A radial glow, as a texture.
 *
 * ── THE SHAPE OF A LIGHT ──
 * Not a linear fade. The eye sees a bright source through air as an intense,
 * nearly-saturated core with a long faint skirt — most of the apparent SIZE
 * is skirt and most of the apparent BRIGHTNESS is core. A linear gradient
 * gives a uniform fuzzy disc, which reads as a smudge rather than a lamp.
 *
 * @param {number} core   fraction of the radius held at full brightness
 * @param {number} skirt  how far the faint outer glow reaches, 0..1
 * @param {number} power  falloff steepness; higher is tighter
 */
export function glowTexture({ core = 0.08, skirt = 1, power = 2.6 } = {}) {
  const key = `${core}|${skirt}|${power}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const r = size / 2;

  /*
    Drawn per-pixel rather than with a canvas gradient.

    `createRadialGradient` interpolates linearly between the stops, so an
    exponential falloff would need a dozen hand-placed stops and would still
    be piecewise-linear between them — visible as faint rings on a large
    sprite. Evaluating the curve at every pixel costs 16k operations once and
    is exactly smooth.
  */
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5 - r) / r;
      const dy = (y + 0.5 - r) / r;
      const d = Math.hypot(dx, dy) / Math.max(1e-6, skirt);

      let a;
      if (d >= 1) a = 0;
      else if (d <= core) a = 1;
      else {
        const t = (d - core) / (1 - core);
        a = (1 - t) ** power;
      }

      const i = (y * size + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 255;
      img.data[i + 2] = 255;
      img.data[i + 3] = Math.round(Math.min(1, Math.max(0, a)) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  // No mipmaps: the sprite is always small on screen and mipmapping a glow
  // just makes distant lights fade out, which is the opposite of how a point
  // source behaves.
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  cache.set(key, tex);
  return tex;
}

/** The standard lamp: tight core, moderate skirt. Nav lights, beacons. */
export const lampTexture = () => glowTexture({ core: 0.1, skirt: 1, power: 2.8 });

/** A wide, soft bloom for the outer halo pass of a light field. */
export const haloTexture = () => glowTexture({ core: 0.02, skirt: 1, power: 3.4 });

/** A hard bright filament, drawn over a halo. */
export const coreTexture = () => glowTexture({ core: 0.22, skirt: 0.62, power: 4.5 });

/**
 * The pool a floodlight throws on the ground.
 *
 * Much softer-edged than a lamp: what you see is scattered light on a
 * surface, which has no sharp boundary at all. A hard-edged disc reads as a
 * painted circle on the tarmac — which is exactly how the first apron floods
 * looked.
 */
export const poolTexture = () => glowTexture({ core: 0, skirt: 1, power: 1.9 });
