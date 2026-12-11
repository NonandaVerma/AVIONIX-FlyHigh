/**
 * EGM96 geoid undulation lookup — converts between orthometric (MSL) heights
 * and WGS84 ellipsoidal heights.
 *
 * ── WHY THIS EXISTS ──
 * Terrain elevation and JSBSim altitude are measured from DIFFERENT surfaces,
 * and mixing them silently puts the terrain tens of metres from the aircraft.
 *
 *   AWS Terrarium tiles : heights above the EGM96 GEOID (orthometric / "MSL").
 *                         Stated by Tilezen's own docs.
 *   JSBSim position/h-sl: height above the WGS84 ELLIPSOID. Confirmed by
 *                         reading the source: GetAltitudeASL() returns
 *                         GetRadius() - GetSeaLevelRadius(), and
 *                         GetSeaLevelRadius() = a*ec/sqrt(1-e2*cos^2(lat))
 *                         with a = 20925646.32546 ft, the WGS84 semimajor
 *                         axis. There is no geoid model anywhere in JSBSim —
 *                         its bundled GeographicLib subset contains only
 *                         Geodesic, not Geoid.
 *
 * The relationship is:   h_ellipsoidal = H_orthometric + N
 * where N is the geoid undulation, which VARIES GEOGRAPHICALLY — roughly
 * -107 m to +85 m worldwide, and about -32 m in central California. A single
 * hard-coded constant would be wrong as soon as we fly somewhere else, so this
 * reads the real grid.
 *
 * ── DATA ──
 * `public/geoid/egm96-15.pgm`, the 15-arc-minute EGM96 grid distributed with
 * GeographicLib (1440x721, 16-bit). Source data is NGA's EGM96, which is in
 * the public domain. 2.0 MB uncompressed, downloaded once, served locally —
 * no API, no key, works offline.
 *
 * Header values read from the file itself:
 *   Offset -108, Scale 0.003, Origin 90N 0E, 1440x721, maxval 65535
 *   height_metres = Offset + Scale * pixel
 *   documented RMS bilinear error 0.040 m, max 1.152 m
 */

const GRID_URL = '/geoid/egm96-15.pgm';

let grid = null; // { w, h, offset, scale, data: Uint16Array }

/** Parse the GeographicLib geoid PGM (P5, 16-bit big-endian). */
export function parseGeoidPgm(buffer) {
  const bytes = new Uint8Array(buffer);

  // The header is ASCII up to and including the maxval line.
  let pos = 0;
  const readToken = () => {
    // Skip whitespace and '#' comment lines, but capture Offset/Scale from them.
    for (;;) {
      while (pos < bytes.length && /\s/.test(String.fromCharCode(bytes[pos]))) pos++;
      if (bytes[pos] === 0x23) {
        let line = '';
        while (pos < bytes.length && bytes[pos] !== 0x0a) line += String.fromCharCode(bytes[pos++]);
        const m = line.match(/#\s*(Offset|Scale)\s+(-?[\d.]+)/);
        if (m) meta[m[1].toLowerCase()] = parseFloat(m[2]);
        continue;
      }
      break;
    }
    let tok = '';
    while (pos < bytes.length && !/\s/.test(String.fromCharCode(bytes[pos]))) tok += String.fromCharCode(bytes[pos++]);
    return tok;
  };

  const meta = {};
  const magic = readToken();
  if (magic !== 'P5') throw new Error(`Expected P5 PGM, got "${magic}"`);
  const w = parseInt(readToken(), 10);
  const h = parseInt(readToken(), 10);
  const maxval = parseInt(readToken(), 10);
  pos++; // single whitespace byte after maxval

  if (maxval < 256) throw new Error('Expected a 16-bit geoid PGM');
  if (meta.offset === undefined || meta.scale === undefined) {
    throw new Error('Geoid PGM is missing its Offset/Scale header comments');
  }

  const data = new Uint16Array(w * h);
  for (let i = 0; i < w * h; i++) {
    data[i] = (bytes[pos + i * 2] << 8) | bytes[pos + i * 2 + 1]; // big-endian
  }
  return { w, h, offset: meta.offset, scale: meta.scale, data };
}

/** Load the grid once. Call before using geoidHeight(). */
export async function loadGeoid(url = GRID_URL) {
  if (grid) return grid;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Geoid grid fetch failed: HTTP ${res.status}`);
  grid = parseGeoidPgm(await res.arrayBuffer());
  return grid;
}

/** Inject an already-parsed grid (used by the Node-side tests). */
export function setGeoid(g) { grid = g; }
export function isGeoidLoaded() { return grid !== null; }

/**
 * Geoid undulation N in metres at a position, by bilinear interpolation.
 *
 * Grid layout: 1440 x 721 at 0.25 deg spacing, first row = 90N, first column
 * = 0E, longitudes increasing eastward and wrapping at 360.
 *
 * @returns {number} N, where h_ellipsoidal = H_orthometric + N
 */
export function geoidHeight(latDeg, lonDeg) {
  if (!grid) throw new Error('Geoid grid not loaded — call loadGeoid() first');
  const { w, h, offset, scale, data } = grid;

  const lon = ((lonDeg % 360) + 360) % 360;      // 0..360
  const fx = (lon / 360) * (w);                   // column, wraps
  const fy = ((90 - latDeg) / 180) * (h - 1);     // row, 0 = 90N

  const x0 = Math.floor(fx);
  const y0 = Math.min(h - 2, Math.max(0, Math.floor(fy)));
  const tx = fx - x0;
  const ty = fy - y0;
  const xa = ((x0 % w) + w) % w;
  const xb = (xa + 1) % w;

  const px = (x, y) => offset + scale * data[y * w + x];
  const v00 = px(xa, y0);
  const v10 = px(xb, y0);
  const v01 = px(xa, y0 + 1);
  const v11 = px(xb, y0 + 1);

  return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
}

/** Orthometric (terrain / "MSL") height → WGS84 ellipsoidal height. */
export const orthometricToEllipsoidal = (H, latDeg, lonDeg) => H + geoidHeight(latDeg, lonDeg);

/** WGS84 ellipsoidal height (JSBSim) → orthometric height (terrain tiles). */
export const ellipsoidalToOrthometric = (h, latDeg, lonDeg) => h - geoidHeight(latDeg, lonDeg);
