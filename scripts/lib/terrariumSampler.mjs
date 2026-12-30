/**
 * Pure-Node AWS Terrarium DEM elevation sampler (`z = 14`, zero npm deps).
 *
 * Uses the exact same Terrarium RGB encoding (`(R*256 + G + B/256) - 32768`)
 * and `geodeticToEnu` curved-WGS84 frame as `RealTerrain.jsx` so build-time
 * OSM city buildings and valley trees land cleanly on mountain slopes.
 */
import { inflateSync } from 'node:zlib';
import * as THREE from 'three';
import { WGS84_ELLIPSOID } from '3d-tiles-renderer';
import { latLonToTileXY } from '../../src/environment/imageryProvider.js';
import { DEG_TO_RAD } from '../../src/utils/units.js';

const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const TILE_ZOOM = 14;

function decodePngRgb(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('Invalid PNG signature');
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idat = [];
  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported Terrarium PNG format bitDepth=${bitDepth} colorType=${colorType}`);
  }
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = inflateSync(Buffer.concat(idat));
  const pixels = new Uint8Array(width * height * bpp);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    const filter = raw[rowStart];
    const dstRow = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const val = raw[rowStart + 1 + x];
      const a = x >= bpp ? pixels[dstRow + x - bpp] : 0;
      const b = y > 0 ? pixels[prevRow + x] : 0;
      const c = (x >= bpp && y > 0) ? pixels[prevRow + x - bpp] : 0;
      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        const pr = pa <= pb && pa <= pc ? a : (pb <= pc ? b : c);
        recon = (val + pr) & 0xff;
      }
      pixels[dstRow + x] = recon;
    }
  }

  const elev = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const p = i * bpp;
    elev[i] = (pixels[p] * 256 + pixels[p + 1] + pixels[p + 2] / 256) - 32768;
  }
  return { width, height, elev };
}

export function createTerrariumSampler({ zoom = TILE_ZOOM } = {}) {
  const tileCache = new Map();

  async function loadTile(tx, ty) {
    const key = `${zoom}/${tx}/${ty}`;
    if (tileCache.has(key)) return tileCache.get(key);
    const promise = (async () => {
      const url = TERRARIUM_URL
        .replace('{z}', String(zoom))
        .replace('{x}', String(tx))
        .replace('{y}', String(ty));
      const res = await fetch(url);
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      return decodePngRgb(buf);
    })();
    tileCache.set(key, promise);
    return promise;
  }

  async function sampleMslM(latDeg, lonDeg) {
    const { x: tx, y: ty } = latLonToTileXY(latDeg, lonDeg, zoom);
    const grid = await loadTile(tx, ty);
    if (!grid) return null;

    const n = 2 ** zoom;
    const clampedLat = Math.max(-85.0511, Math.min(85.0511, latDeg));
    const latRad = clampedLat * DEG_TO_RAD;
    const fx = (((lonDeg + 180) / 360) * n - tx) * (grid.width - 1);
    const fy = (((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n - ty) * (grid.height - 1);

    const x0 = Math.max(0, Math.min(grid.width - 2, Math.floor(fx)));
    const y0 = Math.max(0, Math.min(grid.height - 2, Math.floor(fy)));
    const dx = Math.max(0, Math.min(1, fx - x0));
    const dy = Math.max(0, Math.min(1, fy - y0));

    const e00 = grid.elev[y0 * grid.width + x0];
    const e10 = grid.elev[y0 * grid.width + (x0 + 1)];
    const e01 = grid.elev[(y0 + 1) * grid.width + x0];
    const e11 = grid.elev[(y0 + 1) * grid.width + (x0 + 1)];

    return (
      e00 * (1 - dx) * (1 - dy)
      + e10 * dx * (1 - dy)
      + e01 * (1 - dx) * dy
      + e11 * dx * dy
    );
  }

  const frameCache = new WeakMap();
  const tmpVec = new THREE.Vector3();

  function getOriginFrame(origin) {
    let m = frameCache.get(origin);
    if (!m) {
      const enuToEcef = new THREE.Matrix4();
      WGS84_ELLIPSOID.getEastNorthUpFrame(origin.latRad, origin.lonRad, origin.altM, enuToEcef);
      const ecefToEnu = enuToEcef.invert();
      const toThree = new THREE.Matrix4().makeRotationX(-Math.PI / 2);
      m = toThree.multiply(ecefToEnu);
      frameCache.set(origin, m);
    }
    return m;
  }

  async function sampleSceneEnuY(latDeg, lonDeg, origin, fallbackFieldM) {
    const mslM = (await sampleMslM(latDeg, lonDeg)) ?? fallbackFieldM;
    WGS84_ELLIPSOID.getCartographicToPosition(latDeg * DEG_TO_RAD, lonDeg * DEG_TO_RAD, mslM, tmpVec);
    tmpVec.applyMatrix4(getOriginFrame(origin));
    return tmpVec.y;
  }

  return { sampleMslM, sampleSceneEnuY, getTileCount: () => tileCache.size };
}
