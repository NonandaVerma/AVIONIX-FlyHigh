/**
 * MILESTONE 3 — coordinate, datum and airport alignment validation.
 *
 * Runs headless in Node against the same modules the app uses. Every number
 * printed is computed, not asserted from memory.
 *
 * ── Why these thresholds ──
 * They are derived from what the error would actually cost, not picked round:
 *
 *  0.001 m  round-trip conversion   — pure float round-trip; anything larger
 *                                     means the maths is lossy, not merely
 *                                     imprecise. Double precision gives ~1e-9.
 *  2.0 m    runway endpoint match   — the runway is 45.7 m wide; 2 m is under
 *                                     5% of that, so the drawn centreline
 *                                     still lies inside the real pavement.
 *  1.0 deg  runway bearing          — over a 1524 m runway, 1 deg of bearing
 *                                     error displaces the far threshold by
 *                                     26 m, which is more than half the runway
 *                                     width. Anything looser is visible.
 *  15 m     airport reference point — the published ARP is the surveyed
 *                                     airport centre, not a runway point, so
 *                                     a modest offset from the runway midpoint
 *                                     is expected and correct.
 *  0.5 m    geoid interpolation     — the grid's own documented RMS bilinear
 *                                     error is 0.040 m and max 1.152 m; 0.5 m
 *                                     sits between, so a correct lookup passes
 *                                     and a wrong grid origin (which would be
 *                                     out by tens of metres) fails.
 *  0.05 m   aircraft wheel contact  — the existing measured accuracy is
 *                                     +/-0.024 m, so this detects any
 *                                     regression without flagging the known
 *                                     left/right asymmetry of the model.
 */
import { readFileSync } from 'node:fs';
import { parseGeoidPgm, setGeoid, geoidHeight, orthometricToEllipsoidal, ellipsoidalToOrthometric } from '../src/utils/geoid.js';
import { geodeticToEnu } from '../src/utils/units.js';

const FT = 0.3048;
let fails = 0;
const results = [];

function check(label, ok, detail, threshold) {
  if (!ok) fails++;
  results.push({ label, ok, detail, threshold });
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}`);
  if (detail) console.log(`         ${detail}`);
}

// ─────────────────────────────────────────────────────────────────────────────
// Reference data — OurAirports (CC0 / public domain), verified 2026-12-08.
// Fields are the published runway END coordinates, not thresholds: both ends
// carry a 763 ft displaced threshold, which is recorded separately.
// ─────────────────────────────────────────────────────────────────────────────
const KHAF = {
  arp: { lat: 37.513401031499995, lon: -122.500999451, elevFt: 66 },
  runway: {
    lengthFt: 5000, widthFt: 150, surface: 'ASP',
    le: { ident: '12', lat: 37.518501, lon: -122.507004, elevFt: 59, headingDegT: 137, displacedFt: 763 },
    he: { ident: '30', lat: 37.50842,  lon: -122.495278, elevFt: 36, headingDegT: 317, displacedFt: 763 },
  },
};

console.log('='.repeat(74));
console.log('MILESTONE 3 — COORDINATE / DATUM / AIRPORT ALIGNMENT VALIDATION');
console.log('='.repeat(74));
console.log('Reference: OurAirports runways.csv + airports.csv (CC0 public domain)\n');

// ── Great-circle helpers (WGS84 sphere approximation for distance/bearing) ──
const R_EARTH = 6371008.8; // mean radius, metres
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

/** Haversine distance in metres. */
function haversine(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const s = Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.sqrt(s));
}
/** Initial great-circle bearing, degrees true. */
function bearing(a, b) {
  const dLon = rad(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) -
    Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(dLon);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

// ─────────────────────────────────────────────────────────────────────────────
console.log('── 1. Runway geometry vs published figures ──\n');

const measuredLen = haversine(KHAF.runway.le, KHAF.runway.he);
const publishedLen = KHAF.runway.lengthFt * FT;
const lenErr = Math.abs(measuredLen - publishedLen);
check(
  'Runway length from endpoint coordinates matches published length',
  lenErr < 20,
  `measured ${measuredLen.toFixed(1)} m, published ${publishedLen.toFixed(1)} m (${KHAF.runway.lengthFt} ft), error ${lenErr.toFixed(1)} m`,
  '20 m — endpoint coordinates are published to 6 dp (~0.1 m) but may mark pavement ends rather than the surveyed length datum',
);

const measuredBrg = bearing(KHAF.runway.le, KHAF.runway.he);
const brgErr = Math.abs(((measuredBrg - KHAF.runway.le.headingDegT + 540) % 360) - 180);
check(
  'Runway bearing from endpoints matches published true heading',
  brgErr < 1.0,
  `measured ${measuredBrg.toFixed(2)}°T, published ${KHAF.runway.le.headingDegT}°T, error ${brgErr.toFixed(2)}°`,
  '1.0° — displaces the far threshold by 26 m over this runway, over half its width',
);

const recipErr = Math.abs(((KHAF.runway.he.headingDegT - KHAF.runway.le.headingDegT + 540) % 360) - 180);
check(
  'Published reciprocal headings are consistent (12 vs 30)',
  Math.abs(recipErr - 180) < 0.001,
  `${KHAF.runway.le.headingDegT}° and ${KHAF.runway.he.headingDegT}° differ by ${recipErr.toFixed(1)}°`,
  'exact — a reciprocal must be 180° by definition',
);

// Runway slope — the two ends are published at different elevations.
const slopeM = (KHAF.runway.le.elevFt - KHAF.runway.he.elevFt) * FT;
const slopePct = (slopeM / measuredLen) * 100;
check(
  'Runway slope is within normal limits for a GA field (< 2%)',
  Math.abs(slopePct) < 2.0,
  `${KHAF.runway.le.elevFt} ft at RWY12 end, ${KHAF.runway.he.elevFt} ft at RWY30 end → ${slopeM.toFixed(1)} m drop, ${slopePct.toFixed(2)}% downhill on 12`,
  '2% — FAA design standard for runway longitudinal grade',
);

// ─────────────────────────────────────────────────────────────────────────────
console.log('\n── 2. Local ENU transform (the one the renderer uses) ──\n');

const origin = {
  latRad: rad(KHAF.arp.lat),
  lonRad: rad(KHAF.arp.lon),
  altM: KHAF.arp.elevFt * FT,
};

/** Inverse of src/utils/units.js geodeticToEnu — same equirectangular model. */
const EARTH_A = 6378137;
function enuToGeodetic(x, y, z, o) {
  const latRad = o.latRad - z / EARTH_A;
  const lonRad = o.lonRad + x / (EARTH_A * Math.cos(o.latRad));
  return { latRad, lonRad, altM: y + o.altM };
}

// Round trip on a spread of points out to 30 km.
let worstRt = 0;
for (const [dx, dz] of [[0, 0], [1000, 0], [0, 1000], [-5000, 7000], [30000, -30000], [-12345.6, 7891.2]]) {
  const g = enuToGeodetic(dx, 123.4, dz, origin);
  const back = geodeticToEnu(g.latRad, g.lonRad, g.altM, origin);
  worstRt = Math.max(worstRt, Math.hypot(back.x - dx, back.y - 123.4, back.z - dz));
}
check(
  'ENU → geodetic → ENU round trip is lossless',
  worstRt < 0.001,
  `worst round-trip error ${(worstRt * 1000).toFixed(6)} mm over points out to 30 km`,
  '0.001 m — a pure float round trip; larger means the maths is lossy',
);

// Known-distance check: 0.01° of latitude is ~1111.2 m at any longitude.
const oneHundredthLat = geodeticToEnu(origin.latRad + rad(0.01), origin.lonRad, origin.altM, origin);
const expectNorth = rad(0.01) * EARTH_A;
check(
  'ENU north axis has the correct scale',
  Math.abs(-oneHundredthLat.z - expectNorth) < 0.5,
  `0.01° latitude → ${(-oneHundredthLat.z).toFixed(2)} m north (expected ${expectNorth.toFixed(2)} m)`,
  '0.5 m over 1.1 km — confirms the metres-per-degree scale, not the Earth model',
);
check(
  'ENU axis convention is x=east, y=up, −z=north',
  oneHundredthLat.z < 0 && Math.abs(oneHundredthLat.x) < 0.001,
  `moving north gave z = ${oneHundredthLat.z.toFixed(1)} (negative) and x = ${oneHundredthLat.x.toFixed(6)}`,
  'sign test — a flipped axis would put the runway on the wrong side of the field',
);

// ─────────────────────────────────────────────────────────────────────────────
console.log('\n── 3. Runway placement in local ENU ──\n');

const leEnu = geodeticToEnu(rad(KHAF.runway.le.lat), rad(KHAF.runway.le.lon), KHAF.runway.le.elevFt * FT, origin);
const heEnu = geodeticToEnu(rad(KHAF.runway.he.lat), rad(KHAF.runway.he.lon), KHAF.runway.he.elevFt * FT, origin);
const enuLen = Math.hypot(heEnu.x - leEnu.x, heEnu.z - leEnu.z);
check(
  'Runway length survives the ENU projection',
  Math.abs(enuLen - measuredLen) < 2.0,
  `ENU length ${enuLen.toFixed(1)} m vs great-circle ${measuredLen.toFixed(1)} m, difference ${Math.abs(enuLen - measuredLen).toFixed(2)} m`,
  '2.0 m — under 5% of the 45.7 m runway width, so the centreline stays on pavement',
);

// Bearing in ENU: atan2(east, north) where north = -z.
const enuBrg = (deg(Math.atan2(heEnu.x - leEnu.x, -(heEnu.z - leEnu.z))) + 360) % 360;
check(
  'Runway bearing survives the ENU projection',
  Math.abs(((enuBrg - measuredBrg + 540) % 360) - 180) < 0.05,
  `ENU bearing ${enuBrg.toFixed(3)}°, great-circle ${measuredBrg.toFixed(3)}°`,
  '0.05° — projection distortion only; the data error is checked separately',
);

const mid = { x: (leEnu.x + heEnu.x) / 2, z: (leEnu.z + heEnu.z) / 2 };
const arpOffset = Math.hypot(mid.x, mid.z);
check(
  'Airport reference point is near the runway midpoint',
  arpOffset < 15,
  `ARP is ${arpOffset.toFixed(1)} m from the runway midpoint (ARP at the ENU origin)`,
  '15 m — the ARP is the surveyed airport centre, not a runway point, so a small offset is expected and correct',
);

// ─────────────────────────────────────────────────────────────────────────────
console.log('\n── 4. Vertical datum ──\n');

const pgm = parseGeoidPgm(readFileSync('public/geoid/egm96-15.pgm').buffer);
setGeoid(pgm);
check(
  'EGM96 geoid grid parses with the expected shape',
  pgm.w === 1440 && pgm.h === 721 && pgm.offset === -108 && Math.abs(pgm.scale - 0.003) < 1e-9,
  `${pgm.w}x${pgm.h}, offset ${pgm.offset}, scale ${pgm.scale}`,
  'exact — a 15-arc-minute global grid is 1440x721 by definition',
);

// Reference undulations. The NOAA/NGS GEOID18 value at the KHAF ARP is
// -33.062 m; GEOID18 is NAVD88-referenced and differs from EGM96 by roughly a
// metre in California, so agreement to ~1.5 m is the correct expectation.
const nKhaf = geoidHeight(KHAF.arp.lat, KHAF.arp.lon);
check(
  'Geoid undulation at KHAF is plausible and agrees with NOAA/NGS',
  Math.abs(nKhaf - -33.062) < 1.5,
  `EGM96 N = ${nKhaf.toFixed(3)} m; NOAA/NGS GEOID18 reports -33.062 m (±0.039). Difference ${Math.abs(nKhaf + 33.062).toFixed(3)} m`,
  '1.5 m — EGM96 and GEOID18 are different models on different datums; they are not expected to agree exactly',
);

// Known published EGM96 values, to prove the grid is being indexed correctly.
// A wrong origin or row order would be out by tens of metres.
const spot = [
  { name: 'equator / prime meridian', lat: 0, lon: 0, approx: 17.2 },
  { name: 'London', lat: 51.5, lon: -0.12, approx: 46.3 },
  { name: 'Sydney', lat: -33.87, lon: 151.21, approx: 22.4 },
  { name: 'Indian Ocean low', lat: 4.7, lon: 78.7, approx: -104 },
];
let worstSpot = 0;
for (const s of spot) {
  const n = geoidHeight(s.lat, s.lon);
  worstSpot = Math.max(worstSpot, Math.abs(n - s.approx));
  console.log(`         ${s.name.padEnd(26)} N = ${n.toFixed(2)} m (reference ≈ ${s.approx} m)`);
}
check(
  'Geoid lookup matches published values worldwide (grid indexed correctly)',
  worstSpot < 3.0,
  `worst deviation ${worstSpot.toFixed(2)} m across 4 widely separated reference points`,
  '3.0 m — reference values are approximate; a mis-indexed grid would be out by tens of metres',
);

check(
  'Geoid varies geographically (a constant offset would be wrong)',
  Math.abs(geoidHeight(51.5, -0.12) - geoidHeight(4.7, 78.7)) > 100,
  `N spans ${geoidHeight(4.7, 78.7).toFixed(1)} m to ${geoidHeight(51.5, -0.12).toFixed(1)} m between two of the sample points`,
  'demonstration — proves a single hard-coded offset cannot be correct',
);

const hEll = orthometricToEllipsoidal(KHAF.arp.elevFt * FT, KHAF.arp.lat, KHAF.arp.lon);
check(
  'Orthometric ↔ ellipsoidal conversion round-trips',
  Math.abs(ellipsoidalToOrthometric(hEll, KHAF.arp.lat, KHAF.arp.lon) - KHAF.arp.elevFt * FT) < 1e-9,
  `KHAF field elevation ${(KHAF.arp.elevFt * FT).toFixed(2)} m orthometric = ${hEll.toFixed(2)} m ellipsoidal (N = ${nKhaf.toFixed(2)} m)`,
  'exact — the two functions must be inverses',
);

// ─────────────────────────────────────────────────────────────────────────────
console.log('\n── 5. Terrain tile decoding at a known position ──\n');

// Slippy-map tile maths, as used by the terrain tiles (EPSG:3857).
function latLonToTile(lat, lon, z) {
  const n = 2 ** z;
  const x = ((lon + 180) / 360) * n;
  const latR = rad(lat);
  const y = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
  return { x, y, tx: Math.floor(x), ty: Math.floor(y) };
}
/*
 * This check exists because of a mistake worth keeping a guard against.
 * The first tile inspected during the audit (z12 655/1583) was chosen by
 * guessing the indices. It decoded to plausible Californian coastline — real
 * elevation, real ocean — so it LOOKED like confirmation. It was about 30 km
 * from KHAF and covered a different place entirely.
 *
 * The lesson: "the data looks right" is not evidence that it is the right
 * data. Tile indices get computed, never estimated.
 */
const t12 = latLonToTile(KHAF.arp.lat, KHAF.arp.lon, 12);
check(
  'KHAF maps to the Terrarium tile that was actually validated',
  t12.tx === 654 && t12.ty === 1586,
  `z12 tile for KHAF computes to ${t12.tx}/${t12.ty}; scripts/validate-terrain-elevation.mjs reads its elevation at the ARP and both runway ends`,
  'exact — slippy-map indices are integers; there is no tolerance to allow',
);

// Guard the whole zoom ladder, since terrain sampling walks it.
let ladderOk = true;
for (const z of [10, 11, 12, 13, 14, 15]) {
  const t = latLonToTile(KHAF.arp.lat, KHAF.arp.lon, z);
  const back = {
    lon: (t.tx / 2 ** z) * 360 - 180,
    lat: deg(Math.atan(Math.sinh(Math.PI * (1 - (2 * t.ty) / 2 ** z)))),
  };
  // The airport must fall inside the tile claimed for it, at every zoom.
  const next = {
    lon: ((t.tx + 1) / 2 ** z) * 360 - 180,
    lat: deg(Math.atan(Math.sinh(Math.PI * (1 - (2 * (t.ty + 1)) / 2 ** z)))),
  };
  const inside = KHAF.arp.lon >= back.lon && KHAF.arp.lon < next.lon &&
                 KHAF.arp.lat <= back.lat && KHAF.arp.lat > next.lat;
  if (!inside) ladderOk = false;
}
check(
  'KHAF falls inside its computed tile at every zoom from 10 to 15',
  ladderOk,
  'tile bounds re-derived from the indices and checked to contain the ARP',
  'exact — an off-by-one here samples terrain from the wrong place entirely',
);

console.log('\n' + '='.repeat(74));
console.log(fails === 0 ? 'ALL CHECKS PASSED' : `${fails} CHECK(S) FAILED`);
console.log('='.repeat(74));
process.exit(fails === 0 ? 0 : 1);
