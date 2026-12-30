/**
 * Build committed regional OpenStreetMap scenery per airport
 * (`public/scenery/osm-regional-<icao>.json`):
 *   - Surrounding town/city 3D buildings within ~3.8 km (budgeted &
 *     height-tagged, excluding on-airport buildings already in Phase A)
 *   - Valley/hillside forest trees from `natural=wood` / `landuse=forest`
 *     sampled up to ~4.2 km
 *   - True curved-Earth ground elevation (`y`) sampled from AWS Terrarium DEM
 *     (`z = 14`) so hillside neighborhoods and Alpine forests sit cleanly on slopes.
 *
 * Source: OpenStreetMap (ODbL 1.0) + AWS Open Data Terrarium Tiles
 * Usage:  node scripts/build-osm-regional-scenery.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { listAirports } from '../src/environment/airportCatalogue.js';
import { originFor } from '../src/environment/airports.js';
import { computeRunwaysGeometry } from '../src/environment/runwayGeometry.js';
import { createTerrariumSampler } from './lib/terrariumSampler.mjs';
import { DEG_TO_RAD, FT_TO_M, RAD_TO_DEG, geodeticToEnu } from '../src/utils/units.js';

const EARTH_RADIUS_M = 6378137;
function localXzToLatLon(x, z, origin) {
  const dLat = -z / EARTH_RADIUS_M;
  const dLon = x / (EARTH_RADIUS_M * Math.cos(origin.latRad));
  return {
    latDeg: (origin.latRad + dLat) * RAD_TO_DEG,
    lonDeg: (origin.lonRad + dLon) * RAD_TO_DEG,
  };
}

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const BUILDING_RADIUS_M = 3800;
const FOREST_RADIUS_M = 4200;
const ROAD_RADIUS_M = 4200;
const MAX_REGIONAL_BUILDINGS = 900;
const MAX_TREES = 2400;
const MAX_STREETLIGHTS = 2200;

const airportPhaseAData = JSON.parse(
  readFileSync(resolve(process.cwd(), 'src/environment/osmAirportScenery.json'), 'utf8'),
);

function round1(n) {
  return Math.round(n * 10) / 10;
}

function parseMeters(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase();
  const m = s.match(/^(-?\d+(?:\.\d+)?)\s*(m|ft|'|meters?)?$/);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val)) return null;
  return (m[2] === 'ft' || m[2] === "'") ? val * 0.3048 : val;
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

function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i];
    const [xj, zj] = ring[j];
    const intersect = ((zi > z) !== (zj > z))
      && (x < ((xj - xi) * (z - zi)) / ((zj - zi) || 1e-9) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

function hash01(seed) {
  const s = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

function toLocalRing(nodeIds, nodeMap, origin, elevM) {
  const pts = [];
  const geoPts = [];
  for (const nid of nodeIds) {
    const nd = nodeMap.get(nid);
    if (!nd) continue;
    const enu = geodeticToEnu(nd.lat * DEG_TO_RAD, nd.lon * DEG_TO_RAD, elevM, origin);
    const p = [round1(enu.x), round1(enu.z)];
    const prev = pts[pts.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.8) {
      pts.push(p);
      geoPts.push([nd.lat, nd.lon]);
    }
  }
  if (pts.length >= 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1.0) {
      pts.pop();
      geoPts.pop();
    }
  }
  return { pts, geoPts };
}

function classifyRegionalBuilding(tags, areaM2, heightM, country) {
  const bldg = String(tags?.building ?? '').toLowerCase();
  const isCommercial = /commercial|office|retail|industrial|warehouse|hotel|hospital|university|school|public|civic|supermarket/.test(bldg)
    || heightM >= 16
    || areaM2 >= 1800;
  if (isCommercial) return { style: 'commercial', roofTint: 'slate' };
  const roofMat = String(tags?.['roof:material'] ?? '').toLowerCase();
  const roofCol = String(tags?.['roof:colour'] ?? '').toLowerCase();
  const isTerracotta = roofMat.includes('tile') || /red|orange|brown|terracotta/.test(roofCol)
    || (country === 'AT' || country === 'GB');
  return { style: 'town', roofTint: isTerracotta ? 'terracotta' : 'slate' };
}

function resolveBuildingHeight(tags, style) {
  const explicit = parseMeters(tags?.height ?? tags?.['building:height']);
  if (Number.isFinite(explicit) && explicit >= 2.5 && explicit <= 350) {
    return { heightM: round1(explicit), heightQuality: 'PUBLISHED_HEIGHT' };
  }
  const levelsRaw = Number(tags?.['building:levels']);
  if (Number.isFinite(levelsRaw) && levelsRaw > 0 && levelsRaw <= 80) {
    const perLevel = style === 'commercial' ? 3.6 : 3.0;
    return { heightM: round1(Math.max(3.0, levelsRaw * perLevel)), heightQuality: 'LEVELS_DERIVED' };
  }
  return { heightM: style === 'commercial' ? 12.0 : 7.0, heightQuality: 'TYPE_DEFAULT' };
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
            'User-Agent': 'AircraftSimulator3D/1.0 (build-osm-regional-scenery)',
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

async function extractRegionalForAirport(ap, sampler) {
  const origin = originFor(ap);
  const elevM = (ap.fieldElevationFt ?? 0) * FT_TO_M;
  const rwyGeoms = computeRunwaysGeometry(ap, origin);
  const phaseA = airportPhaseAData?.airports?.[ap.icao];
  const existingBuildingIds = new Set((phaseA?.buildings ?? []).map((b) => String(b.id)));
  const apronRings = (phaseA?.aprons ?? []).map((a) => a.ring);

  const insideClearZone = (x, z, padM = 45) => {
    for (const rw of rwyGeoms) {
      const dx = x - rw.centerEnu.x;
      const dz = z - rw.centerEnu.z;
      const sinH = Math.sin(rw.headingRad);
      const cosH = Math.cos(rw.headingRad);
      const along = dx * sinH - dz * cosH;
      const across = dx * cosH + dz * sinH;
      if (Math.abs(along) <= rw.lengthM / 2 + padM && Math.abs(across) <= rw.widthM / 2 + padM) {
        return true;
      }
    }
    for (const apron of apronRings) {
      if (pointInRing(x, z, apron)) return true;
    }
    return false;
  };

  const query = `[out:json][timeout:60];
(
  way(around:${BUILDING_RADIUS_M},${ap.latDeg},${ap.lonDeg})["building"];
  way(around:${FOREST_RADIUS_M},${ap.latDeg},${ap.lonDeg})["natural"="wood"];
  way(around:${FOREST_RADIUS_M},${ap.latDeg},${ap.lonDeg})["landuse"="forest"];
  relation(around:${FOREST_RADIUS_M},${ap.latDeg},${ap.lonDeg})["natural"="wood"];
  relation(around:${FOREST_RADIUS_M},${ap.latDeg},${ap.lonDeg})["landuse"="forest"];
  way(around:${ROAD_RADIUS_M},${ap.latDeg},${ap.lonDeg})["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential)$"];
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

  const candidateBuildings = [];
  const forestPolygons = [];
  const roadPolylines = [];

  for (const el of raw.elements ?? []) {
    if (el.type === 'way' && el.tags && Array.isArray(el.nodes)) {
      if (el.tags.highway) {
        const line = [];
        for (const nid of el.nodes) {
          const nd = nodeMap.get(nid);
          if (!nd) continue;
          const enu = geodeticToEnu(nd.lat * DEG_TO_RAD, nd.lon * DEG_TO_RAD, elevM, origin);
          line.push([round1(enu.x), round1(enu.z)]);
        }
        if (line.length >= 2) {
          const isArtery = /^(motorway|trunk|primary|secondary)/.test(el.tags.highway);
          roadPolylines.push({ isArtery, line });
        }
        continue;
      }
      if (el.tags.natural === 'wood' || el.tags.landuse === 'forest') {
        const { pts } = toLocalRing(el.nodes, nodeMap, origin, elevM);
        if (pts.length >= 3 && polygonArea2D(pts) >= 400) {
          forestPolygons.push(pts);
        }
        continue;
      }
      if (el.tags.building && el.tags.building !== 'no') {
        if (existingBuildingIds.has(String(el.id))) continue;
        if (el.tags.aeroway === 'terminal' || el.tags.aeroway === 'hangar' || el.tags.aeroway === 'tower') continue;
        const { pts, geoPts } = toLocalRing(el.nodes, nodeMap, origin, elevM);
        if (pts.length < 3) continue;
        const areaM2 = polygonArea2D(pts);
        if (areaM2 < 45) continue;

        let cx = 0; let cz = 0;
        let latAvg = 0; let lonAvg = 0;
        for (let i = 0; i < pts.length; i++) {
          cx += pts[i][0];
          cz += pts[i][1];
          latAvg += geoPts[i][0];
          lonAvg += geoPts[i][1];
        }
        cx /= pts.length; cz /= pts.length;
        latAvg /= pts.length; lonAvg /= pts.length;

        if (insideClearZone(cx, cz, 55)) continue;

        const roughStyle = classifyRegionalBuilding(el.tags, areaM2, 0, ap.country);
        const { heightM, heightQuality } = resolveBuildingHeight(el.tags, roughStyle.style);
        const finalStyle = classifyRegionalBuilding(el.tags, areaM2, heightM, ap.country);
        const distM = Math.hypot(cx, cz);
        const heightBoost = heightM >= 16 ? 2.5 : 1.0;
        const score = (areaM2 * heightBoost) / ((1 + distM / 600) ** 1.3);

        candidateBuildings.push({
          style: finalStyle.style,
          roofTint: finalStyle.roofTint,
          heightM,
          heightQuality,
          pts,
          geoPts,
          latAvg,
          lonAvg,
          cx,
          cz,
          score,
        });
      }
    } else if (el.type === 'relation' && el.tags && (el.tags.natural === 'wood' || el.tags.landuse === 'forest')) {
      for (const mem of el.members ?? []) {
        if (mem.type === 'way' && (mem.role === 'outer' || mem.role === '')) {
          const w = wayMap.get(mem.ref);
          if (w && Array.isArray(w.nodes)) {
            const { pts } = toLocalRing(w.nodes, nodeMap, origin, elevM);
            if (pts.length >= 3 && polygonArea2D(pts) >= 400) {
              forestPolygons.push(pts);
            }
          }
        }
      }
    }
  }

  candidateBuildings.sort((a, b) => b.score - a.score);
  const selectedBuildings = candidateBuildings.slice(0, MAX_REGIONAL_BUILDINGS);

  // Sample true Terrarium terrain elevation at centroid + corners so hillside buildings seat cleanly
  const buildings = [];
  for (const b of selectedBuildings) {
    const sampleCoords = [[b.latAvg, b.lonAvg]];
    if (b.geoPts.length >= 4) {
      sampleCoords.push(b.geoPts[0], b.geoPts[Math.floor(b.geoPts.length / 2)]);
    }
    let minY = Infinity;
    let sumY = 0;
    for (const [sla, slo] of sampleCoords) {
      const gy = await sampler.sampleSceneEnuY(sla, slo, origin, elevM);
      if (gy < minY) minY = gy;
      sumY += gy;
    }
    const avgY = sumY / sampleCoords.length;
    buildings.push({
      s: b.style === 'commercial' ? 1 : 0, // 0=town, 1=commercial
      r: b.roofTint === 'terracotta' ? 1 : 0, // 0=slate, 1=terracotta
      q: b.heightQuality === 'PUBLISHED_HEIGHT' ? 2 : (b.heightQuality === 'LEVELS_DERIVED' ? 1 : 0),
      y0: round1(minY - 3.5),
      y1: round1(avgY + b.heightM),
      ring: b.pts,
    });
  }

  // Sample trees inside forest polygons (inner band denser than outer valley walls)
  const treeCandidates = [];
  for (let pIdx = 0; pIdx < forestPolygons.length; pIdx++) {
    const ring = forestPolygons[pIdx];
    let minX = Infinity; let maxX = -Infinity;
    let minZ = Infinity; let maxZ = -Infinity;
    for (const [x, z] of ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const midDist = Math.hypot((minX + maxX) * 0.5, (minZ + maxZ) * 0.5);
    const step = midDist < 1900 ? 55 : 85;
    const gx0 = Math.floor(minX / step) * step;
    const gz0 = Math.floor(minZ / step) * step;

    for (let gx = gx0; gx <= maxX; gx += step) {
      for (let gz = gz0; gz <= maxZ; gz += step) {
        const seed = pIdx * 131 + gx * 0.17 + gz * 0.31;
        const x = round1(gx + (hash01(seed) - 0.5) * step * 0.72);
        const z = round1(gz + (hash01(seed + 19.3) - 0.5) * step * 0.72);
        const dist = Math.hypot(x, z);
        if (dist > FOREST_RADIUS_M) continue;
        if (insideClearZone(x, z, 65)) continue;
        if (!pointInRing(x, z, ring)) continue;
        treeCandidates.push({
          x,
          z,
          dist,
          scale: round1(0.75 + hash01(seed + 41.7) * 0.65),
        });
      }
    }
  }

  treeCandidates.sort((a, b) => a.dist - b.dist);
  const selectedTrees = treeCandidates.slice(0, MAX_TREES);
  const trees = [];
  for (const t of selectedTrees) {
    const { latDeg, lonDeg } = localXzToLatLon(t.x, t.z, origin);
    const gy = await sampler.sampleSceneEnuY(latDeg, lonDeg, origin, elevM);
    trees.push([t.x, round1(gy - 0.6), t.z, t.scale]);
  }

  // Sample roadway streetlight clusters along major arteries and residential streets
  const lampCandidates = [];
  for (const rd of roadPolylines) {
    const step = rd.isArtery ? 75 : 115;
    let carry = 0;
    for (let i = 0; i < rd.line.length - 1; i++) {
      const [x0, z0] = rd.line[i];
      const [x1, z1] = rd.line[i + 1];
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      if (segLen < 1) continue;
      let d = carry;
      while (d < segLen) {
        const t = d / segLen;
        const x = round1(x0 + (x1 - x0) * t);
        const z = round1(z0 + (z1 - z0) * t);
        const dist = Math.hypot(x, z);
        if (dist <= ROAD_RADIUS_M && !insideClearZone(x, z, 35)) {
          const priority = (rd.isArtery ? 0 : 1200) + dist;
          lampCandidates.push({ x, z, kind: rd.isArtery ? 0 : 1, priority });
        }
        d += step;
      }
      carry = d - segLen;
    }
  }
  lampCandidates.sort((a, b) => a.priority - b.priority);
  const streetlights = [];
  for (const l of lampCandidates.slice(0, MAX_STREETLIGHTS)) {
    const { latDeg, lonDeg } = localXzToLatLon(l.x, l.z, origin);
    const gy = await sampler.sampleSceneEnuY(latDeg, lonDeg, origin, elevM);
    streetlights.push([l.x, round1(gy + 5.5), l.z, l.kind]);
  }

  // Tall buildings >= 32 m carry rooftop red aviation obstruction beacons
  const obstructions = [];
  for (let i = 0; i < selectedBuildings.length && obstructions.length < 80; i++) {
    const sb = selectedBuildings[i];
    const b = buildings[i];
    if (sb.heightM >= 32) {
      obstructions.push([round1(sb.cx), round1(b.y1 + 1.2), round1(sb.cz)]);
    }
  }

  return {
    icao: ap.icao,
    meta: {
      source: 'OpenStreetMap (Overpass API) + AWS Terrarium z14 DEM',
      license: 'ODbL 1.0 (https://www.openstreetmap.org/copyright)',
      extractedAt: new Date().toISOString().slice(0, 10),
    },
    counts: {
      buildings: buildings.length,
      totalBuildingsInRadius: candidateBuildings.length,
      forestPolygons: forestPolygons.length,
      trees: trees.length,
      streetlights: streetlights.length,
      obstructions: obstructions.length,
    },
    buildings,
    trees,
    streetlights,
    obstructions,
  };
}

const outDir = resolve(process.cwd(), 'public/scenery');
mkdirSync(outDir, { recursive: true });
const sampler = createTerrariumSampler({ zoom: 14 });

for (const ap of listAirports()) {
  process.stdout.write(`Extracting regional scenery for ${ap.icao}... `);
  const data = await extractRegionalForAirport(ap, sampler);
  const outPath = resolve(outDir, `osm-regional-${ap.icao.toLowerCase()}.json`);
  const json = JSON.stringify(data);
  writeFileSync(outPath, json, 'utf8');
  console.log(
    `buildings=${data.counts.buildings}/${data.counts.totalBuildingsInRadius}, `
    + `trees=${data.counts.trees}, lamps=${data.counts.streetlights}, obstr=${data.counts.obstructions}, `
    + `file=${(Buffer.byteLength(json) / 1024).toFixed(1)} KB`,
  );
  await new Promise((r) => setTimeout(r, 1400));
}
console.log(`Terrarium tiles cached during extraction: ${sampler.getTileCount()}`);
