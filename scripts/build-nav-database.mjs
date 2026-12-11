/**
 * Build the local navigation database from OurAirports.
 *
 * ── Why a build step and not a runtime fetch ──
 * The full OurAirports dataset is ~12.8 MB of airports plus ~5 MB of runways.
 * Shipping that to a browser to fly circuits round one field would be absurd,
 * and fetching it at runtime would make the simulator depend on a third-party
 * host being up. So it is filtered ONCE, here, to a bounding box around the
 * operating area and written as a small JSON file the app imports directly.
 *
 * ── Why the data is not typed in by hand ──
 * Every coordinate below comes from the published dataset. Transcribing
 * airport positions from memory would be inventing navigation data, which is
 * the one thing a navigation system must never do.
 *
 * Source: https://davidmegginson.github.io/ourairports-data/
 * Licence: public domain (CC0). Attribution is kept in the generated file.
 *
 *   node scripts/build-nav-database.mjs <airports.csv> <runways.csv>
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { KHAF } from '../src/environment/airports.js';

const airportsCsv = process.argv[2];
const runwaysCsv = process.argv[3];
if (!airportsCsv || !runwaysCsv) {
  throw new Error('usage: build-nav-database.mjs <airports.csv> <runways.csv>');
}

/** Half-width of the box, degrees. ~1.5 deg is roughly 90 NM of latitude. */
const BOX_DEG = 1.5;
/** Airport types worth navigating to. Heliports and closed fields are noise. */
const KEEP_TYPES = new Set(['large_airport', 'medium_airport', 'small_airport']);

/** Minimal CSV reader: OurAirports quotes every field and escapes "" inside. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c !== '\r') field += c;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const header = rows.shift();
  return rows.filter((r) => r.length === header.length)
    .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
}

const inBox = (lat, lon) =>
  Math.abs(lat - KHAF.latDeg) <= BOX_DEG && Math.abs(lon - KHAF.lonDeg) <= BOX_DEG;

const airports = parseCsv(readFileSync(airportsCsv, 'utf8'))
  .filter((a) => KEEP_TYPES.has(a.type) && a.iso_country === 'US')
  .map((a) => ({
    ident: a.ident,
    name: a.name,
    type: a.type,
    latDeg: Number(a.latitude_deg),
    lonDeg: Number(a.longitude_deg),
    elevationFt: a.elevation_ft === '' ? null : Number(a.elevation_ft),
    municipality: a.municipality || null,
  }))
  .filter((a) => Number.isFinite(a.latDeg) && Number.isFinite(a.lonDeg) && inBox(a.latDeg, a.lonDeg))
  .sort((a, b) => a.ident.localeCompare(b.ident));

const keep = new Set(airports.map((a) => a.ident));

const runways = parseCsv(readFileSync(runwaysCsv, 'utf8'))
  .filter((r) => keep.has(r.airport_ident) && r.closed !== '1')
  .map((r) => ({
    airport: r.airport_ident,
    lengthFt: r.length_ft === '' ? null : Number(r.length_ft),
    widthFt: r.width_ft === '' ? null : Number(r.width_ft),
    surface: r.surface || null,
    le: {
      ident: r.le_ident,
      latDeg: r.le_latitude_deg === '' ? null : Number(r.le_latitude_deg),
      lonDeg: r.le_longitude_deg === '' ? null : Number(r.le_longitude_deg),
      headingDegT: r.le_heading_degT === '' ? null : Number(r.le_heading_degT),
    },
    he: {
      ident: r.he_ident,
      latDeg: r.he_latitude_deg === '' ? null : Number(r.he_latitude_deg),
      lonDeg: r.he_longitude_deg === '' ? null : Number(r.he_longitude_deg),
      headingDegT: r.he_heading_degT === '' ? null : Number(r.he_heading_degT),
    },
  }))
  // A runway with no end coordinates cannot be drawn or navigated to.
  .filter((r) => r.le.latDeg !== null && r.he.latDeg !== null);

const out = {
  source: 'OurAirports — https://davidmegginson.github.io/ourairports-data/',
  licence: 'Public domain (CC0)',
  generatedBy: 'scripts/build-nav-database.mjs',
  filter: {
    centre: { latDeg: KHAF.latDeg, lonDeg: KHAF.lonDeg, ident: KHAF.icao },
    halfWidthDeg: BOX_DEG,
    types: [...KEEP_TYPES],
  },
  airports,
  runways,
};

mkdirSync('src/navigation', { recursive: true });
writeFileSync('src/navigation/navDatabase.json', JSON.stringify(out));
const bytes = JSON.stringify(out).length;
console.log(`airports: ${airports.length}  runways: ${runways.length}  size: ${(bytes / 1024).toFixed(0)} kB`);
console.log('wrote src/navigation/navDatabase.json');
