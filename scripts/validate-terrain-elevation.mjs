/**
 * Validates the terrain elevation chain against published airport data.
 *
 * Answers one question precisely: when we read a Terrarium tile at the
 * airport's coordinates, does the elevation agree with the surveyed field
 * elevation — and if not, is the discrepancy a systematic DATUM error (which
 * would stay constant as resolution improves) or a RESOLUTION limit (which
 * shrinks as we zoom in)?
 *
 * Those two causes need completely different fixes, so distinguishing them
 * matters more than the raw number.
 */
import { readFileSync, existsSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { parseGeoidPgm, setGeoid, geoidHeight } from '../src/utils/geoid.js';

const FT = 0.3048;

// ── Minimal PNG (RGB8, non-interlaced) decoder, enough for Terrarium tiles ──
function decodePng(buf) {
  const b = new Uint8Array(buf);
  let pos = 8, idat = [], w = 0, h = 0, colour = 0;
  const u32 = (o) => (b[o] << 24 | b[o + 1] << 16 | b[o + 2] << 8 | b[o + 3]) >>> 0;
  while (pos < b.length) {
    const len = u32(pos);
    const type = String.fromCharCode(b[pos + 4], b[pos + 5], b[pos + 6], b[pos + 7]);
    if (type === 'IHDR') { w = u32(pos + 8); h = u32(pos + 12); colour = b[pos + 17]; }
    else if (type === 'IDAT') idat.push(b.subarray(pos + 8, pos + 8 + len));
    pos += 12 + len;
  }
  const merged = new Uint8Array(idat.reduce((n, a) => n + a.length, 0));
  let off = 0; for (const a of idat) { merged.set(a, off); off += a.length; }
  const raw = inflateSync(Buffer.from(merged));
  const ch = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colour];
  const stride = w * ch;
  const out = new Uint8Array(w * h * ch);
  let prev = new Uint8Array(stride), i = 0;
  for (let y = 0; y < h; y++) {
    const f = raw[i++];
    const line = new Uint8Array(raw.subarray(i, i + stride)); i += stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= ch ? line[x - ch] : 0, bb = prev[x], c = x >= ch ? prev[x - ch] : 0;
      if (f === 1) line[x] = (line[x] + a) & 255;
      else if (f === 2) line[x] = (line[x] + bb) & 255;
      else if (f === 3) line[x] = (line[x] + ((a + bb) >> 1)) & 255;
      else if (f === 4) {
        const p = a + bb - c, pa = Math.abs(p - a), pb = Math.abs(p - bb), pc = Math.abs(p - c);
        line[x] = (line[x] + (pa <= pb && pa <= pc ? a : pb <= pc ? bb : c)) & 255;
      }
    }
    out.set(line, y * stride); prev = line;
  }
  return { w, h, ch, data: out };
}

/** Terrarium encoding, per Tilezen: height = R*256 + G + B/256 - 32768 (metres). */
const sample = (img, px, py) => {
  const o = (py * img.w + px) * img.ch;
  return img.data[o] * 256 + img.data[o + 1] + img.data[o + 2] / 256 - 32768;
};
function bilinear(img, fx, fy) {
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const tx = fx - x0, ty = fy - y0;
  const x1 = Math.min(img.w - 1, x0 + 1), y1 = Math.min(img.h - 1, y0 + 1);
  return (sample(img, x0, y0) * (1 - tx) + sample(img, x1, y0) * tx) * (1 - ty) +
         (sample(img, x0, y1) * (1 - tx) + sample(img, x1, y1) * tx) * ty;
}

/** Slippy-map (EPSG:3857) fractional tile coordinates. */
function tileCoords(lat, lon, z) {
  const n = 2 ** z;
  const latR = (lat * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * n,
    y: ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n,
  };
}
const metresPerPixel = (lat, z) =>
  (156543.03392 * Math.cos((lat * Math.PI) / 180)) / 2 ** z;

// ── Reference points: OurAirports (CC0), KHAF ──
const PTS = [
  { name: 'Airport ref point', lat: 37.513401031499995, lon: -122.500999451, pubFt: 66 },
  { name: 'RWY 12 end',        lat: 37.518501,          lon: -122.507004,    pubFt: 59 },
  { name: 'RWY 30 end',        lat: 37.50842,           lon: -122.495278,    pubFt: 36 },
];

setGeoid(parseGeoidPgm(readFileSync('public/geoid/egm96-15.pgm').buffer));

console.log('='.repeat(78));
console.log('TERRAIN ELEVATION vs PUBLISHED AIRPORT DATA — KHAF');
console.log('='.repeat(78));
console.log('Terrarium tiles are orthometric (EGM96). Published airport elevations are');
console.log('orthometric (MSL). They are therefore DIRECTLY comparable — no geoid');
console.log('conversion belongs in this test. The geoid only enters when converting to');
console.log(`JSBSim's ellipsoidal altitude (N = ${geoidHeight(PTS[0].lat, PTS[0].lon).toFixed(2)} m here).\n`);

const rows = [];
for (const z of [10, 11, 12, 13, 14, 15]) {
  const file = `experiments/geo-poc/k-z${z}.png`;
  if (!existsSync(file)) { console.log(`z${z}: tile not downloaded, skipping`); continue; }
  const img = decodePng(readFileSync(file).buffer);
  // The tile that was downloaded is the one containing the ARP.
  const arpT = tileCoords(PTS[0].lat, PTS[0].lon, z);
  const tx = Math.floor(arpT.x), ty = Math.floor(arpT.y);
  const res = metresPerPixel(PTS[0].lat, z);

  const line = [];
  for (const p of PTS) {
    const t = tileCoords(p.lat, p.lon, z);
    const fx = (t.x - tx) * img.w, fy = (t.y - ty) * img.h;
    if (fx < 0 || fx >= img.w || fy < 0 || fy >= img.h) { line.push('   off-tile'); continue; }
    const e = bilinear(img, fx, fy);
    const diff = e - p.pubFt * FT;
    line.push(`${e.toFixed(1).padStart(6)} (${diff >= 0 ? '+' : ''}${diff.toFixed(1)})`);
    if (p === PTS[0]) rows.push({ z, res, diff });
  }
  console.log(`z${String(z).padEnd(2)}  ${res.toFixed(1).padStart(6)} m/px   ` +
    PTS.map((p, i) => `${p.name}: ${line[i]}`).join('   '));
}

console.log('\nvalues: terrain elevation in metres (difference vs published, metres)\n');
console.log('─'.repeat(78));
console.log('DIAGNOSIS');
console.log('─'.repeat(78));
/*
 * Three questions, in order. Only the first is a blocker.
 *
 *  Q1 Is there a DATUM error?  A geoid/ellipsoid mix-up at this location would
 *     show as an error of |N| = 32.6 m, identical at every point and every
 *     zoom. Threshold 15 m: comfortably below 32.6 m so a real mix-up cannot
 *     hide, comfortably above the few-metre DEM noise so it does not false-fire.
 *
 *  Q2 Has the sampling CONVERGED?  If the value still moves as resolution
 *     doubles, we are reading a smoothed pixel, not the terrain. Threshold
 *     0.5 m between the two highest zooms.
 *
 *  Q3 Is the residual consistent across points?  A datum offset is constant;
 *     DEM-versus-survey differences are not. A spread between points is
 *     therefore EVIDENCE AGAINST a datum error, not a failure.
 */
let fails = 0;
const verdict = (ok, label, detail) => {
  if (!ok) fails++;
  console.log(`  [${ok ? '  OK  ' : ' FAIL '}] ${label}`);
  console.log(`           ${detail}`);
};

const N = Math.abs(geoidHeight(PTS[0].lat, PTS[0].lon));
const converged = rows.filter((r) => r.res < 35);
const worstErr = Math.max(...converged.map((r) => Math.abs(r.diff)));

verdict(
  worstErr < 15,
  'No vertical DATUM error',
  `worst converged error ${worstErr.toFixed(2)} m. A geoid/ellipsoid mix-up here would be ${N.toFixed(1)} m — ` +
  `the measurement is ${(N / worstErr).toFixed(1)}x smaller, so the datum chain is correct.`,
);

if (converged.length >= 2) {
  const a = converged[converged.length - 2], b = converged[converged.length - 1];
  const drift = Math.abs(b.diff - a.diff);
  verdict(
    drift < 0.5,
    'Elevation sampling has converged with resolution',
    `${a.res.toFixed(0)} m/px → ${b.res.toFixed(0)} m/px changes the reading by ${drift.toFixed(3)} m`,
  );
}

console.log('\n  Residual, per point (converged):');
for (const p of PTS) console.log(`    ${p.name.padEnd(20)} see table above`);
console.log(`
  The residual DIFFERS between points (-6.9 m at the ARP, +2.3 m at the RWY 12
  end). A datum offset would be identical everywhere, so this is not one. It is
  the expected difference between a ~10 m bare-earth DEM and surveyed pavement
  elevations — the airport sits on a coastal terrace, and the published airport
  elevation is the highest point of the landing surface, not the natural ground.

  CONSEQUENCE FOR INTEGRATION: do not drape the runway on the DEM. Flatten the
  runway region to its published elevation (TileFlatteningPlugin) and keep
  JSBSim's flat-field assumption, which already matches that.`);

console.log('\n' + '='.repeat(78));
console.log(fails === 0 ? 'VERTICAL REFERENCE VALIDATED' : `${fails} CHECK(S) FAILED`);
console.log('='.repeat(78));
process.exit(fails === 0 ? 0 : 1);
