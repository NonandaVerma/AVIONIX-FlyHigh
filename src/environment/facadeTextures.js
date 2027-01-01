/**
 * Procedural facade & roadway CanvasTextures for OSM regional cities.
 *
 * Zero network requests, zero external assets, zero licensing constraints:
 * every texture is synthesized once onto a small repeating canvas with real
 * architectural proportions (skyscrapers use glass curtain walls with warm/cool
 * night windows; town buildings use stucco/masonry rows; roads carry subtle
 * lane markings). Emissive maps let buildings light up organically as solar
 * nightness rises instead of looking like dark flat silhouettes.
 */
import * as THREE from 'three';

function hash01(seed) {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return { canvas, ctx: canvas.getContext('2d') };
}

function finalizeTexture(canvas, { isColor = true } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Skyscraper / commercial glass curtain wall (1 tile = ~16 m wide × 16 m tall,
 * i.e. ~4 stories × 6 window bays).
 */
function buildGlassFacade() {
  const size = 256;
  const { canvas: albC, ctx: alb } = makeCanvas(size, size);
  const { canvas: emC, ctx: em } = makeCanvas(size, size);

  alb.fillStyle = '#a9c0d6';
  alb.fillRect(0, 0, size, size);
  em.fillStyle = '#000000';
  em.fillRect(0, 0, size, size);

  const cols = 6;
  const rows = 4;
  const cw = size / cols;
  const rh = size / rows;

  for (let r = 0; r < rows; r++) {
    // Sunlit concrete/aluminum spandrel slab
    alb.fillStyle = '#c8d6e4';
    alb.fillRect(0, r * rh, size, rh * 0.24);
    alb.fillStyle = '#738ca6';
    alb.fillRect(0, r * rh + rh * 0.24, size, 2);

    for (let c = 0; c < cols; c++) {
      const x = c * cw + 3;
      const y = r * rh + rh * 0.28;
      const w = cw - 6;
      const h = rh * 0.66;
      const v = hash01(r * 17 + c * 31 + 1.7);

      // Bright sky-blue reflective glass panes (no env map needed to read as glass)
      const g = alb.createLinearGradient(x, y, x, y + h);
      const tint = Math.round(v * 28);
      g.addColorStop(0, `rgb(${112 + tint}, ${156 + tint}, ${196 + tint})`);
      g.addColorStop(1, `rgb(${78 + tint}, ${118 + tint}, ${158 + tint})`);
      alb.fillStyle = g;
      alb.fillRect(x, y, w, h);

      // Crisp mullion edge highlight
      alb.strokeStyle = 'rgba(232, 242, 252, 0.45)';
      alb.lineWidth = 1;
      alb.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

      // Emissive office windows at night (~38% lit, mix of cool LED & warm)
      if (v > 0.62) {
        em.fillStyle = v > 0.84 ? '#fff1d0' : (v > 0.72 ? '#cce5ff' : '#ffd89a');
        em.globalAlpha = 0.55 + (v - 0.62) * 1.1;
        em.fillRect(x + 2, y + 2, w - 4, h - 4);
        em.globalAlpha = 1;
      }
    }
  }

  return {
    map: finalizeTexture(albC, { isColor: true }),
    emissiveMap: finalizeTexture(emC, { isColor: true }),
  };
}

/**
 * Residential / town stucco-and-window facade (1 tile = ~16 m × 16 m).
 */
function buildTownFacade() {
  const size = 256;
  const { canvas: albC, ctx: alb } = makeCanvas(size, size);
  const { canvas: emC, ctx: em } = makeCanvas(size, size);

  alb.fillStyle = '#ece6dc';
  alb.fillRect(0, 0, size, size);
  em.fillStyle = '#000000';
  em.fillRect(0, 0, size, size);

  // Subtle horizontal plaster/masonry texture
  for (let i = 0; i < 64; i++) {
    const shade = 206 + Math.round(hash01(i * 9.3) * 18);
    alb.fillStyle = `rgba(${shade}, ${shade - 4}, ${shade - 10}, 0.22)`;
    alb.fillRect(0, i * 4, size, 2);
  }

  const cols = 4;
  const rows = 4;
  const cw = size / cols;
  const rh = size / rows;

  for (let r = 0; r < rows; r++) {
    // Faint floor ledge
    alb.fillStyle = 'rgba(130, 122, 110, 0.26)';
    alb.fillRect(0, r * rh, size, 3);

    for (let c = 0; c < cols; c++) {
      const w = cw * 0.42;
      const h = rh * 0.46;
      const x = c * cw + (cw - w) * 0.5;
      const y = r * rh + rh * 0.28;
      const v = hash01(r * 23 + c * 47 + 4.1);

      alb.fillStyle = '#334252';
      alb.fillRect(x, y, w, h);
      alb.strokeStyle = '#efeae0';
      alb.lineWidth = 2;
      alb.strokeRect(x, y, w, h);

      // Warm domestic night windows (~30% lit)
      if (v > 0.7) {
        em.fillStyle = v > 0.88 ? '#ffe7b3' : '#ffc875';
        em.globalAlpha = 0.6 + (v - 0.7) * 1.2;
        em.fillRect(x + 2, y + 2, w - 4, h - 4);
        em.globalAlpha = 1;
      }
    }
  }

  return {
    map: finalizeTexture(albC, { isColor: true }),
    emissiveMap: finalizeTexture(emC, { isColor: true }),
  };
}

/**
 * Asphalt roadway texture with faint centre dashes and edge shoulders.
 */
function buildRoadTexture() {
  const { canvas, ctx } = makeCanvas(128, 128);
  ctx.fillStyle = '#363b42';
  ctx.fillRect(0, 0, 128, 128);

  // Subtle aggregate speckle
  for (let i = 0; i < 600; i++) {
    const x = Math.floor(hash01(i * 3.1) * 128);
    const y = Math.floor(hash01(i * 7.7) * 128);
    const l = 48 + Math.round(hash01(i * 11.3) * 24);
    ctx.fillStyle = `rgb(${l},${l + 2},${l + 5})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Edge shoulder lines
  ctx.fillStyle = 'rgba(220, 224, 228, 0.55)';
  ctx.fillRect(6, 0, 3, 128);
  ctx.fillRect(119, 0, 3, 128);

  // Dashed lane divider
  ctx.fillStyle = 'rgba(242, 206, 112, 0.72)';
  ctx.fillRect(62, 12, 4, 38);
  ctx.fillRect(62, 76, 4, 38);

  return finalizeTexture(canvas, { isColor: true });
}

/**
 * Corrugated steel hangar siding with recessed structural seams (1 tile = ~16 m).
 */
function buildHangarFacade() {
  const { canvas, ctx } = makeCanvas(256, 256);
  ctx.fillStyle = '#aeb6be';
  ctx.fillRect(0, 0, 256, 256);

  // Fine vertical corrugated metal ribs
  for (let x = 0; x < 256; x += 4) {
    ctx.fillStyle = (x % 8 === 0) ? 'rgba(255,255,255,0.16)' : 'rgba(40,50,62,0.12)';
    ctx.fillRect(x, 0, 2, 256);
  }
  // Horizontal fascia & lower wainscot band
  ctx.fillStyle = '#5c6b7a';
  ctx.fillRect(0, 0, 256, 22);
  ctx.fillStyle = '#475563';
  ctx.fillRect(0, 210, 256, 46);
  // Wide rolling hangar door outline
  ctx.strokeStyle = 'rgba(30, 38, 46, 0.55)';
  ctx.lineWidth = 3;
  ctx.strokeRect(24, 68, 208, 184);
  ctx.strokeStyle = 'rgba(255,255,255,0.18)';
  ctx.lineWidth = 1;
  for (let dx = 76; dx < 232; dx += 52) {
    ctx.beginPath(); ctx.moveTo(dx, 68); ctx.lineTo(dx, 252); ctx.stroke();
  }
  // Subtle clerestory window strip
  ctx.fillStyle = '#6c8ea8';
  ctx.fillRect(16, 34, 224, 16);

  return finalizeTexture(canvas, { isColor: true });
}

/**
 * Seamless subtle water wave/ripple pattern for OSM rivers, lakes & bays.
 */
function buildWaterTexture() {
  const { canvas, ctx } = makeCanvas(256, 256);
  ctx.fillStyle = '#1b5f78';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 420; i++) {
    const x = hash01(i * 4.3 + 1.1) * 256;
    const y = hash01(i * 9.7 + 2.3) * 256;
    const w = 14 + hash01(i * 5.9) * 32;
    const light = hash01(i * 13.1) > 0.5;
    ctx.fillStyle = light ? 'rgba(130, 208, 232, 0.16)' : 'rgba(8, 38, 56, 0.18)';
    ctx.fillRect(x, y, w, 2);
  }
  return finalizeTexture(canvas, { isColor: true });
}

let cached = null;

/** Lazily create and share procedural facade/road/water textures across chunks. */
export function getFacadeTextures() {
  if (cached) return cached;
  if (typeof document === 'undefined') return null;
  cached = {
    glass: buildGlassFacade(),
    town: buildTownFacade(),
    hangar: buildHangarFacade(),
    road: buildRoadTexture(),
    water: buildWaterTexture(),
  };
  return cached;
}
