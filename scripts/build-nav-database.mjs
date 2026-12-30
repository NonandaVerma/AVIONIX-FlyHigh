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
 * ── Why SEVERAL centres and not one ──
 * The simulator is no longer a single-field trainer. Each supported airport
 * needs the navigation records around it, and those regions are nowhere near
 * each other — KHAF and EGHI are 5,300 NM apart. So the filter is a LIST of
 * boxes, unioned.
 *
 * Centres are named by ICAO and their coordinates are then looked up IN THE
 * SOURCE DATA. That is deliberate: typing a latitude into this file would be
 * inventing navigation data, which is the one thing a navigation database must
 * never contain. The only thing hardcoded here is an identifier.
 *
 * KSQL and KPAO need no centre of their own — both fall inside the KHAF box
 * (0.25 deg and 0.39 deg away respectively), so they are already covered.
 * OMDB sits in the UAE (~25.25N, 55.37E), so it carries its own centre box.
 *
 * Source: https://davidmegginson.github.io/ourairports-data/
 * Licence: public domain (CC0). Attribution is kept in the generated file.
 *
 *   node scripts/build-nav-database.mjs data/ourairports/airports.csv data/ourairports/runways.csv
 */
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { KHAF } from '../src/environment/airports.js';

const airportsCsv = process.argv[2];
const runwaysCsv = process.argv[3];
if (!airportsCsv || !runwaysCsv) {
  throw new Error('usage: build-nav-database.mjs <airports.csv> <runways.csv>');
}

/** Half-width of each box, degrees. ~1.5 deg is roughly 90 NM of latitude. */
const BOX_DEG = 1.5;
/** Airport types worth navigating to. Heliports and closed fields are noise. */
const KEEP_TYPES = new Set(['large_airport', 'medium_airport', 'small_airport']);

/**
 * The regions to include, named by ICAO. Coordinates come from the dataset.
 *
 * NOTE on the box shape: BOX_DEG is applied to latitude and longitude alike,
 * so a box is narrower east-west in ground distance the further it sits from
 * the equator. At EGHI (50.95N) 1.5 deg of longitude is ~59 NM against ~90 NM
 * at the equator. That is accepted rather than corrected — it keeps this
 * filter trivially auditable, and the result is still a generous local area.
 */
const CENTRE_IDENTS = ['KHAF', 'EGHI', 'OMDB', 'LOWI'];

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

const allAirportRows = parseCsv(readFileSync(airportsCsv, 'utf8'));

/**
 * Resolve each centre's coordinates FROM THE DATASET, never from this file.
 */
const centres = CENTRE_IDENTS.map((ident) => {
  const row = allAirportRows.find((a) => a.ident === ident);
  if (!row) throw new Error(`centre "${ident}" is not present in ${airportsCsv}`);
  const latDeg = Number(row.latitude_deg);
  const lonDeg = Number(row.longitude_deg);
  if (!Number.isFinite(latDeg) || !Number.isFinite(lonDeg)) {
    throw new Error(`centre "${ident}" has unusable coordinates in the source data`);
  }
  return { ident, latDeg, lonDeg, name: row.name, country: row.iso_country };
});

/*
  Cross-check the KHAF centre against the hand-curated record the simulator
  actually flies from. These two must not be allowed to drift apart: the box is
  built from the dataset, while the scene origin comes from airports.js, and a
  silent disagreement would quietly shift which records are "local".
*/
const khafCentre = centres.find((c) => c.ident === KHAF.icao);
if (khafCentre) {
  const dLat = Math.abs(khafCentre.latDeg - KHAF.latDeg);
  const dLon = Math.abs(khafCentre.lonDeg - KHAF.lonDeg);
  if (dLat > 1e-6 || dLon > 1e-6) {
    throw new Error(
      `${KHAF.icao} disagrees between airports.js and the dataset `
      + `(d-lat ${dLat.toExponential(2)}, d-lon ${dLon.toExponential(2)})`,
    );
  }
}

/** Inside ANY centre's box. */
const inBox = (lat, lon) => centres.some(
  (c) => Math.abs(lat - c.latDeg) <= BOX_DEG && Math.abs(lon - c.lonDeg) <= BOX_DEG,
);

/** Which centres cover a point — recorded so coverage is auditable. */
const centresCovering = (lat, lon) => centres
  .filter((c) => Math.abs(lat - c.latDeg) <= BOX_DEG && Math.abs(lon - c.lonDeg) <= BOX_DEG)
  .map((c) => c.ident);

const airports = allAirportRows
  // The country filter was dropped when the second centre was added: it was a
  // cheap way to trim the dataset while everything was Californian, and it
  // would now silently exclude every airport in the United Kingdom.
  .filter((a) => KEEP_TYPES.has(a.type))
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
    centres: centres.map((c) => ({
      ident: c.ident,
      name: c.name,
      country: c.country,
      latDeg: c.latDeg,
      lonDeg: c.lonDeg,
      airports: airports.filter((a) => centresCovering(a.latDeg, a.lonDeg).includes(c.ident)).length,
    })),
    halfWidthDeg: BOX_DEG,
    types: [...KEEP_TYPES],
  },
  airports,
  runways,
};

mkdirSync('src/navigation', { recursive: true });
writeFileSync('src/navigation/navDatabase.json', JSON.stringify(out));
const bytes = JSON.stringify(out).length;
for (const c of out.filter.centres) {
  console.log(`  ${c.ident} (${c.name}, ${c.country}): ${c.airports} airports within ${BOX_DEG} deg`);
}
console.log(`airports: ${airports.length}  runways: ${runways.length}  size: ${(bytes / 1024).toFixed(0)} kB`);
console.log('wrote src/navigation/navDatabase.json');
