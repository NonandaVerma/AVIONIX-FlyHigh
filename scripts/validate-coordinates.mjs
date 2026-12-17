/**
 * Multi-Airport coordinate, datum and alignment validation.
 *
 * Usage:
 *   node scripts/validate-coordinates.mjs                # validates all catalogue airports
 *   node scripts/validate-coordinates.mjs KHAF EGHI      # validates specific ICAO(s)
 *
 * Runs headless in Node against the same modules the app uses. Every number
 * printed is computed from `src/environment/airportCatalogue.js` and
 * `public/geoid/egm96-15.pgm`, never asserted from memory.
 */
import { readFileSync } from 'node:fs';
import {
  parseGeoidPgm, setGeoid, geoidHeight, orthometricToEllipsoidal, ellipsoidalToOrthometric,
} from '../src/utils/geoid.js';
import { geodeticToEnu, FT_TO_M } from '../src/utils/units.js';
import { QUALITY, getAirport, listAirports } from '../src/environment/airportCatalogue.js';
import { originFor } from '../src/environment/airports.js';
import { distanceMeters, bearingDeg } from '../src/navigation/geo.js';

const args = process.argv.slice(2).map((s) => s.trim().toUpperCase()).filter(Boolean);
const targets = args.length ? args.map((id) => {
  const ap = getAirport(id);
  if (!ap) throw new Error(`Unknown ICAO "${id}" in airportCatalogue.js`);
  return ap;
}) : listAirports();

let fails = 0;
const summaryRows = [];

function check(label, ok, detail) {
  if (!ok) fails++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}`);
  if (detail) console.log(`         ${detail}`);
}

const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;
const EARTH_A = 6378137;

function enuToGeodetic(x, y, z, o) {
  const latRad = o.latRad - z / EARTH_A;
  const lonRad = o.lonRad + x / (EARTH_A * Math.cos(o.latRad));
  return { latRad, lonRad, altM: y + o.altM };
}

function latLonToTile(lat, lon, z) {
  const n = 2 ** z;
  const x = ((lon + 180) / 360) * n;
  const latR = rad(lat);
  const y = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
  return { x, y, tx: Math.floor(x), ty: Math.floor(y) };
}

console.log('='.repeat(78));
console.log('COORDINATE / DATUM / MULTI-AIRPORT ALIGNMENT VALIDATION');
console.log('Reference: OurAirports runways.csv + airports.csv (CC0 public domain)');
console.log(`Targets:   ${targets.map((a) => a.icao).join(', ')}`);
console.log('='.repeat(78));

// Load EGM96 geoid once for all airports
const pgm = parseGeoidPgm(readFileSync('public/geoid/egm96-15.pgm').buffer);
setGeoid(pgm);

check(
  'EGM96 geoid grid parses with the expected shape (1440x721)',
  pgm.w === 1440 && pgm.h === 721 && pgm.offset === -108 && Math.abs(pgm.scale - 0.003) < 1e-9,
  `${pgm.w}x${pgm.h}, offset ${pgm.offset}, scale ${pgm.scale}`,
);

for (const ap of targets) {
  console.log(`\n── ${ap.icao}: ${ap.name} (${ap.country}, elev ${ap.fieldElevationFt} ft ${ap.elevation.datum}) ──\n`);
  const origin = originFor(ap);

  // ENU round-trip sanity around this airport's latitude
  let worstRt = 0;
  for (const [dx, dz] of [[0, 0], [1000, 0], [0, 1000], [-5000, 7000], [30000, -30000], [-12345.6, 7891.2]]) {
    const g = enuToGeodetic(dx, 123.4, dz, origin);
    const back = geodeticToEnu(g.latRad, g.lonRad, g.altM, origin);
    worstRt = Math.max(worstRt, Math.hypot(back.x - dx, back.y - 123.4, back.z - dz));
  }
  check(
    `[${ap.icao}] ENU ↔ geodetic round-trip is lossless (< 0.001 m out to 30 km)`,
    worstRt < 0.001,
    `worst error ${(worstRt * 1000).toFixed(6)} mm`,
  );

  // Geoid undulation & ortho/ellipsoid round-trip at ARP
  const nArp = geoidHeight(ap.latDeg, ap.lonDeg);
  const hEll = orthometricToEllipsoidal(ap.fieldElevationFt * FT_TO_M, ap.latDeg, ap.lonDeg);
  check(
    `[${ap.icao}] Orthometric ↔ ellipsoidal height conversion round-trips cleanly`,
    Math.abs(ellipsoidalToOrthometric(hEll, ap.latDeg, ap.lonDeg) - ap.fieldElevationFt * FT_TO_M) < 1e-9 && Number.isFinite(nArp),
    `${(ap.fieldElevationFt * FT_TO_M).toFixed(2)} m ortho = ${hEll.toFixed(2)} m ellip (EGM96 N = ${nArp.toFixed(3)} m)`,
  );

  for (const rwy of ap.runways) {
    const { le, he } = rwy.ends;
    const measuredLen = distanceMeters(le, he);
    const publishedLen = rwy.publishedLengthM;
    const deltaLen = measuredLen - publishedLen;
    const recLen = rwy.reconciledLengthM ?? measuredLen;
    const recDelta = rwy.reconciledDiscrepancyM ?? deltaLen;
    const lenStatus = rwy.quality.length;
    const conv = rwy.endpointConvention ?? 'UNKNOWN';

    if (lenStatus === QUALITY.DISPUTED) {
      console.log(`[DISPUTED] [${ap.icao} RWY ${rwy.designator}] Published length disagrees with endpoints by ${deltaLen.toFixed(1)} m (convention=${conv}, Σdisp=${rwy.displacedSumM} m, adjΔ=${((measuredLen + rwy.displacedSumM) - publishedLen).toFixed(1)} m)`);
      console.log(`           endpoint-derived=${measuredLen.toFixed(1)} m, published=${publishedLen.toFixed(1)} m (${rwy.lengthFt} ft) — unconfirmed against national AIP`);
      check(
        `[${ap.icao} RWY ${rwy.designator}] Disputed runway length recorded honestly (both values kept, renderer uses endpoint-derived)`,
        rwy.quality.length === QUALITY.DISPUTED
          && Math.abs(rwy.publishedLengthM - publishedLen) < 0.2
          && Math.abs(rwy.derivedLengthM - measuredLen) < 0.2
          && rwy.recommendedRenderLengthM === rwy.derivedLengthM,
        `recommendedRenderLengthM=${rwy.recommendedRenderLengthM} m (${rwy.recommendedRenderLengthSource})`,
      );
    } else if (conv === 'DISPLACED_THRESHOLDS') {
      check(
        `[${ap.icao} RWY ${rwy.designator}] Displaced-threshold endpoints + Σdisplaced match published (< 20 m)`,
        Math.abs(recDelta) < 20,
        `endpoints ${measuredLen.toFixed(1)} m + Σdisp ${rwy.displacedSumM.toFixed(1)} m = ${recLen.toFixed(1)} m vs published ${publishedLen.toFixed(1)} m (Δ ${recDelta >= 0 ? '+' : ''}${recDelta.toFixed(1)} m)`,
      );
    } else {
      check(
        `[${ap.icao} RWY ${rwy.designator}] Runway length from endpoints matches published (< 20 m)`,
        Math.abs(deltaLen) < 20,
        `derived ${measuredLen.toFixed(1)} m vs published ${publishedLen.toFixed(1)} m (Δ ${deltaLen >= 0 ? '+' : ''}${deltaLen.toFixed(1)} m)`,
      );
    }

    const measuredBrg = bearingDeg(le, he);
    const brgErr = Math.abs(((measuredBrg - le.headingDegT + 540) % 360) - 180);
    check(
      `[${ap.icao} RWY ${rwy.designator}] Bearing from endpoints matches published true heading (< 1.0°)`,
      brgErr < 1.0,
      `derived ${measuredBrg.toFixed(2)}°T vs published ${le.headingDegT}°T (Δ ${brgErr.toFixed(2)}°)`,
    );

    const recipDiff = Math.abs(((he.headingDegT - le.headingDegT + 540) % 360) - 180);
    check(
      `[${ap.icao} RWY ${rwy.designator}] Reciprocal headings differ by 180.0°`,
      Math.abs(recipDiff - 180) < 0.001,
      `${le.headingDegT}° vs ${he.headingDegT}° (diff ${recipDiff.toFixed(1)}°)`,
    );

    if (rwy.slopePercent !== null) {
      check(
        `[${ap.icao} RWY ${rwy.designator}] Longitudinal slope within GA limits (< 2%)`,
        Math.abs(rwy.slopePercent) < 2.0,
        `${le.elevFt} ft (${le.ident}) to ${he.elevFt} ft (${he.ident}) → ${rwy.slopePercent.toFixed(2)}%`,
      );
    }

    // ENU projection survival
    const leEnu = geodeticToEnu(rad(le.latDeg), rad(le.lonDeg), (le.elevFt ?? ap.fieldElevationFt) * FT_TO_M, origin);
    const heEnu = geodeticToEnu(rad(he.latDeg), rad(he.lonDeg), (he.elevFt ?? ap.fieldElevationFt) * FT_TO_M, origin);
    const enuLen = Math.hypot(heEnu.x - leEnu.x, heEnu.z - leEnu.z);
    const enuBrg = (deg(Math.atan2(heEnu.x - leEnu.x, -(heEnu.z - leEnu.z))) + 360) % 360;

    const lenTolM = Math.max(2.0, measuredLen * 0.002);
    check(
      `[${ap.icao} RWY ${rwy.designator}] ENU projection preserves length (< ${lenTolM.toFixed(1)} m / 0.2%) & bearing (< 0.05°)` ,
      Math.abs(enuLen - measuredLen) < lenTolM && Math.abs(((enuBrg - measuredBrg + 540) % 360) - 180) < 0.05,
      `ENU ${enuLen.toFixed(1)} m / ${enuBrg.toFixed(2)}° vs geodesic ${measuredLen.toFixed(1)} m / ${measuredBrg.toFixed(2)}°`,
    );

    const mid = { x: (leEnu.x + heEnu.x) / 2, z: (leEnu.z + heEnu.z) / 2 };
    const arpToMidM = Math.hypot(mid.x, mid.z);

    if (ap.icao === 'KHAF') {
      check(
        `[${ap.icao}] ARP sits within 15 m of runway midpoint (Phase A centre approximation)`,
        arpToMidM < 15,
        `ARP → midpoint = ${arpToMidM.toFixed(1)} m`,
      );
    } else {
      console.log(`[ INFO ] [${ap.icao}] ARP → runway midpoint = ${arpToMidM.toFixed(1)} m (note: Phase E must spawn on runway end, not ARP)`);
    }

    summaryRows.push({
      icao: ap.icao,
      rwy: rwy.designator,
      derivedLenM: measuredLen.toFixed(1),
      dispSumM: (rwy.displacedSumM ?? 0).toFixed(1),
      pubLenM: publishedLen.toFixed(1),
      deltaLenM: `${recDelta >= 0 ? '+' : ''}${recDelta.toFixed(1)}`,
      conv,
      status: lenStatus,
      derivedBrg: `${measuredBrg.toFixed(2)}°`,
      pubHdg: `${le.headingDegT}°`,
      deltaHdg: `${brgErr.toFixed(2)}°`,
      arpMidM: arpToMidM.toFixed(1),
    });
  }

  // Tile bounds self-consistency across zooms 10..15 for this airport
  let ladderOk = true;
  for (const z of [10, 11, 12, 13, 14, 15]) {
    const t = latLonToTile(ap.latDeg, ap.lonDeg, z);
    const nw = {
      lon: (t.tx / 2 ** z) * 360 - 180,
      lat: deg(Math.atan(Math.sinh(Math.PI * (1 - (2 * t.ty) / 2 ** z)))),
    };
    const se = {
      lon: ((t.tx + 1) / 2 ** z) * 360 - 180,
      lat: deg(Math.atan(Math.sinh(Math.PI * (1 - (2 * (t.ty + 1)) / 2 ** z)))),
    };
    if (!(ap.lonDeg >= nw.lon && ap.lonDeg < se.lon && ap.latDeg <= nw.lat && ap.latDeg > se.lat)) {
      ladderOk = false;
    }
  }
  check(`[${ap.icao}] ARP lies inside computed slippy-map tiles for z10..z15`, ladderOk);

  if (ap.icao === 'KHAF') {
    const nKhaf = geoidHeight(ap.latDeg, ap.lonDeg);
    check(
      '[KHAF] EGM96 undulation agrees with NOAA/NGS GEOID18 (-33.062 m) within 1.5 m',
      Math.abs(nKhaf - -33.062) < 1.5,
      `EGM96 N = ${nKhaf.toFixed(3)} m`,
    );
    const t12 = latLonToTile(ap.latDeg, ap.lonDeg, 12);
    check(
      '[KHAF] z12 Terrarium tile index matches validated sample (654/1586)',
      t12.tx === 654 && t12.ty === 1586,
      `z12 = ${t12.tx}/${t12.ty}`,
    );
  }
}

console.log('\n── Global EGM96 spot checks ──\n');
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
}
check('EGM96 grid indexing matches 4 global reference spots (< 3.0 m)', worstSpot < 3.0, `worst dev ${worstSpot.toFixed(2)} m`);

console.log('\n── RESIDUALS SUMMARY TABLE ──\n');
console.log('ICAO  | RWY     | EndpLen(m) | Disp(m) | PubLen(m) | EffDelta(m) | Convention           | Status    | DerBrg  | PubHdg | dHdg  | ARP->Mid(m)');
console.log('------+---------+------------+---------+-----------+-------------+----------------------+-----------+---------+--------+-------+------------');
for (const r of summaryRows) {
  console.log(
    `${r.icao.padEnd(5)} | ${r.rwy.padEnd(7)} | ${r.derivedLenM.padStart(10)} | ${r.dispSumM.padStart(7)} | ${r.pubLenM.padStart(9)} | ${r.deltaLenM.padStart(11)} | ${r.conv.padEnd(20)} | ${r.status.padEnd(9)} | ${r.derivedBrg.padStart(7)} | ${r.pubHdg.padStart(6)} | ${r.deltaHdg.padStart(5)} | ${r.arpMidM.padStart(11)}`,
  );
}

console.log('\n' + '='.repeat(78));
console.log(fails === 0 ? 'ALL CHECKS PASSED' : `${fails} CHECK(S) FAILED`);
console.log('='.repeat(78));
process.exit(fails === 0 ? 0 : 1);
