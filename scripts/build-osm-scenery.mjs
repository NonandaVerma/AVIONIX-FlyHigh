/**
 * Build committed OpenStreetMap airport scenery (Phase A: terminals, hangars,
 * control towers, on-field buildings, aprons, and taxiways).
 *
 * ── Why build-time extraction and not runtime fetching ──
 * Overpass API is shared public infrastructure that rate-limits and prohibits
 * production runtime traffic. Extracting once at build time into committed JSON
 * (mirroring `scripts/build-nav-database.mjs` -> `src/navigation/navDatabase.json`)
 * keeps the simulator 100% deterministic, fast, and offline-capable.
 *
 * Source: OpenStreetMap contributors via Overpass API
 * Licence: ODbL 1.0 (https://www.openstreetmap.org/copyright)
 *
 * Usage:
 *   node scripts/build-osm-scenery.mjs
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { listAirports } from '../src/environment/airportCatalogue.js';
import { originFor } from '../src/environment/airports.js';
import { computeRunwaysGeometry } from '../src/environment/runwayGeometry.js';
import { DEG_TO_RAD, FT_TO_M, geodeticToEnu } from '../src/utils/units.js';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const HEIGHT_QUALITY = Object.freeze({
  PUBLISHED_HEIGHT: 'PUBLISHED_HEIGHT',
  LEVELS_DERIVED: 'LEVELS_DERIVED',
  TYPE_DEFAULT: 'TYPE_DEFAULT',
});

const DEFAULT_HEIGHT_M = Object.freeze({
  tower: 22,
  terminal: 12,
  hangar: 8.5,
  other: 6.5,
});

function round2(n) {
  return Math.round(n * 100) / 100;
}

function parseMeters(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase();
  const m = s.match(/^(-?\d+(?:\.\d+)?)\s*(m|ft|'|meters?)?$/);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val)) return null;
  if (m[2] === 'ft' || m[2] === "'") return val * 0.3048;
  return val;
}

function classifyBuilding(tags) {
  const aero = String(tags?.aeroway ?? '').toLowerCase();
  const bldg = String(tags?.building ?? '').toLowerCase();
  const manMade = String(tags?.man_made ?? '').toLowerCase();
  const towerType = String(tags?.['tower:type'] ?? '').toLowerCase();
  const name = String(tags?.name ?? '').toLowerCase();

  if (aero === 'tower' || manMade === 'tower' || towerType.includes('control') || name.includes('control tower')) {
    return 'tower';
  }
  if (aero === 'terminal' || bldg === 'terminal' || name.includes('terminal')) {
    return 'terminal';
  }
  if (aero === 'hangar' || bldg === 'hangar' || name.includes('hangar')) {
    return 'hangar';
  }
  return 'other';
}

function resolveBuildingHeight(tags, kind) {
  const explicit = parseMeters(tags?.height ?? tags?.['building:height']);
  if (Number.isFinite(explicit) && explicit >= 2.0 && explicit <= 120) {
    return { heightM: round2(explicit), heightQuality: HEIGHT_QUALITY.PUBLISHED_HEIGHT };
  }
  const levelsRaw = Number(tags?.['building:levels']);
  if (Number.isFinite(levelsRaw) && levelsRaw > 0 && levelsRaw <= 40) {
    const perLevel = kind === 'terminal' ? 4.0 : (kind === 'tower' ? 3.8 : 3.2);
    return { heightM: round2(Math.max(3.0, levelsRaw * perLevel)), heightQuality: HEIGHT_QUALITY.LEVELS_DERIVED };
  }
  return { heightM: DEFAULT_HEIGHT_M[kind] ?? DEFAULT_HEIGHT_M.other, heightQuality: HEIGHT_QUALITY.TYPE_DEFAULT };
}

function polygonArea2D(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[(i + 1) % ring.length];
    sum += x0 * z1 - x1 * z0;
  }
  return Math.abs(sum) * 0.5;
}

function toLocalRing(nodeIds, nodeMap, origin, elevM, closed = true) {
  const pts = [];
  for (const nid of nodeIds) {
    const nd = nodeMap.get(nid);
    if (!nd) continue;
    const enu = geodeticToEnu(nd.lat * DEG_TO_RAD, nd.lon * DEG_TO_RAD, elevM, origin);
    const p = [round2(enu.x), round2(enu.z)];
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.15) {
      pts.push(p);
    }
  }
  if (closed && pts.length >= 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 0.2) {
      pts.pop();
    }
  }
  return pts;
}

async function queryOverpass(query) {
  let lastErr = null;
  for (const endpoint of OVERPASS_ENDPOINTS) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
            'Accept': 'application/json',
            'User-Agent': 'AircraftSimulator3D/1.0 (build-osm-scenery)',
          },
          body: 'data=' + encodeURIComponent(query),
        });
        if (res.ok) return await res.json();
        lastErr = new Error(`${endpoint} HTTP ${res.status}`);
      } catch (err) {
        lastErr = err;
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw lastErr ?? new Error('Overpass request failed');
}

async function extractAirportScenery(ap) {
  const origin = originFor(ap);
  const elevM = (ap.fieldElevationFt ?? 0) * FT_TO_M;
  const rwyGeoms = computeRunwaysGeometry(ap, origin);
  const maxHalfSpanM = rwyGeoms.reduce(
    (acc, g) => Math.max(acc, Math.hypot(g.centerEnu.x, g.centerEnu.z) + g.lengthM / 2),
    1000,
  );
  const radiusM = Math.min(3600, Math.max(2000, Math.round(maxHalfSpanM + 1000)));
  const defaultTaxiWidthM = ap.airportType === 'large_airport' ? 22 : 15;

  const query = `[out:json][timeout:45];
(
  way(around:${radiusM},${ap.latDeg},${ap.lonDeg})["aeroway"~"^(terminal|hangar|tower|apron|taxiway)$"];
  relation(around:${radiusM},${ap.latDeg},${ap.lonDeg})["aeroway"~"^(terminal|hangar|tower|apron|taxiway)$"];
  way(around:1600,${ap.latDeg},${ap.lonDeg})["man_made"="tower"]["tower:type"~"observation|air_traffic_control|radar"];
  way(around:${radiusM},${ap.latDeg},${ap.lonDeg})["aeroway"="aerodrome"]->.adw;
  relation(around:${radiusM},${ap.latDeg},${ap.lonDeg})["aeroway"="aerodrome"]->.adr;
  (.adw; .adr;)->.ad;
  .ad map_to_area->.adArea;
  way(area.adArea)["building"];
);
out body;
>;
out skel qt;`;

  const raw = await queryOverpass(query);
  const nodeMap = new Map();
  const wayMap = new Map();
  for (const el of raw.elements ?? []) {
    if (el.type === 'node') nodeMap.set(el.id, el);
    else if (el.type === 'way') wayMap.set(el.id, el);
  }

  const seenBuildings = new Set();
  const seenAprons = new Set();
  const seenTaxiways = new Set();
  const buildings = [];
  const aprons = [];
  const taxiways = [];

  const handlePolygonWay = (id, tags, nodeIds) => {
    const aero = String(tags?.aeroway ?? '').toLowerCase();
    const isApron = aero === 'apron';
    const isTaxiArea = aero === 'taxiway' && (tags?.area === 'yes' || nodeIds.length >= 4 && nodeIds[0] === nodeIds[nodeIds.length - 1]);
    const isBuilding = Boolean(tags?.building && tags.building !== 'no')
      || aero === 'terminal' || aero === 'hangar' || aero === 'tower'
      || tags?.man_made === 'tower';

    if (isApron) {
      if (seenAprons.has(id)) return;
      const ring = toLocalRing(nodeIds, nodeMap, origin, elevM, true);
      if (ring.length >= 3 && polygonArea2D(ring) >= 50) {
        seenAprons.add(id);
        aprons.push({ id, surface: tags.surface ?? null, ring });
      }
      return;
    }

    if (isTaxiArea && !isBuilding && tags?.area === 'yes') {
      if (seenAprons.has(`t:${id}`)) return;
      const ring = toLocalRing(nodeIds, nodeMap, origin, elevM, true);
      if (ring.length >= 3 && polygonArea2D(ring) >= 40) {
        seenAprons.add(`t:${id}`);
        aprons.push({ id: `t:${id}`, surface: tags.surface ?? null, ring });
      }
      return;
    }

    if (aero === 'taxiway') {
      if (seenTaxiways.has(id)) return;
      const line = toLocalRing(nodeIds, nodeMap, origin, elevM, false);
      if (line.length >= 2) {
        seenTaxiways.add(id);
        const w = parseMeters(tags?.width);
        taxiways.push({
          id,
          ref: tags?.ref ?? null,
          widthM: round2(Number.isFinite(w) && w >= 4 && w <= 45 ? w : defaultTaxiWidthM),
          surface: tags?.surface ?? null,
          points: line,
        });
      }
      return;
    }

    if (isBuilding) {
      if (seenBuildings.has(id)) return;
      const ring = toLocalRing(nodeIds, nodeMap, origin, elevM, true);
      if (ring.length < 3) return;
      const areaM2 = polygonArea2D(ring);
      if (areaM2 < 12) return;
      seenBuildings.add(id);
      const kind = classifyBuilding(tags);
      const { heightM, heightQuality } = resolveBuildingHeight(tags, kind);
      const minHeightRaw = parseMeters(tags?.min_height);
      const minHeightM = Number.isFinite(minHeightRaw) && minHeightRaw >= 0 && minHeightRaw < heightM
        ? round2(minHeightRaw)
        : 0;
      const roofShape = String(tags?.['roof:shape'] ?? 'flat').toLowerCase();
      let cx = 0;
      let cz = 0;
      for (const [px, pz] of ring) {
        cx += px;
        cz += pz;
      }
      cx /= ring.length;
      cz /= ring.length;
      const distM = Math.hypot(cx, cz);
      const kindPriority = kind === 'tower' ? 1e7 : (kind === 'terminal' ? 5e6 : (kind === 'hangar' ? 1e6 : 0));
      const score = kindPriority + areaM2 / (1 + distM / 800);
      buildings.push({
        id,
        kind,
        name: tags?.name ?? null,
        heightM,
        minHeightM,
        heightQuality,
        roofShape,
        ring,
        _score: score,
      });
    }
  };

  for (const el of raw.elements ?? []) {
    if (el.type === 'way' && el.tags && Array.isArray(el.nodes)) {
      handlePolygonWay(el.id, el.tags, el.nodes);
    } else if (el.type === 'relation' && el.tags && Array.isArray(el.members)) {
      for (let i = 0; i < el.members.length; i++) {
        const mem = el.members[i];
        if (mem.type === 'way' && (mem.role === 'outer' || mem.role === '')) {
          const w = wayMap.get(mem.ref);
          if (w && Array.isArray(w.nodes)) {
            handlePolygonWay(`r${el.id}:${w.id}`, { ...el.tags, ...(w.tags ?? {}) }, w.nodes);
          }
        }
      }
    }
  }

  const MAX_BUILDINGS_PER_AIRPORT = 250;
  buildings.sort((a, b) => b._score - a._score);
  const budgetedBuildings = buildings.slice(0, MAX_BUILDINGS_PER_AIRPORT).map(({ _score, ...rest }) => rest);

  return {
    icao: ap.icao,
    radiusM,
    buildings: budgetedBuildings,
    aprons,
    taxiways,
  };
}

const airports = listAirports();
const outAirports = {};
for (const ap of airports) {
  process.stdout.write(`Extracting ${ap.icao}... `);
  const entry = await extractAirportScenery(ap);
  outAirports[ap.icao] = entry;
  console.log(
    `buildings=${entry.buildings.length}, aprons=${entry.aprons.length}, taxiways=${entry.taxiways.length}`,
  );
  await new Promise((r) => setTimeout(r, 1400));
}

const payload = {
  meta: {
    source: 'OpenStreetMap (Overpass API)',
    license: 'ODbL 1.0 (https://www.openstreetmap.org/copyright)',
    extractedAt: new Date().toISOString().slice(0, 10),
    scope: 'Phase A airport facilities: terminals, hangars, control towers, on-field buildings, aprons, and taxiways',
  },
  airports: outAirports,
};

const outPath = resolve(process.cwd(), 'src/environment/osmAirportScenery.json');
writeFileSync(outPath, JSON.stringify(payload), 'utf8');
const kb = (Buffer.byteLength(JSON.stringify(payload), 'utf8') / 1024).toFixed(1);
console.log(`Wrote ${outPath} (${kb} KB)`);
