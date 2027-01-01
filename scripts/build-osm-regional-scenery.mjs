/**
 * Build committed regional OpenStreetMap scenery per airport — **v2 Tiled 12 km Edition**:
 *   - Spatial chunks (`public/scenery/chunks/<icao>/manifest.json` + `<cx>_<cz>.json`)
 *     covering a **12 km** radius by default (configurable via `--radius=`), enabling
 *     smooth streaming/disposal as the aircraft flies!
 *   - Real multi-part skyscraper tiers (`building:part`, `min_height`, `height`),
 *     real `roof:shape` (`gabled`, `hipped`, `pyramidal`, `dome`, `flat`), and real
 *     OSM `building:colour` / `roof:colour` tinting.
 *   - Real 3D roadways & raised bridges (`highway=motorway|trunk|primary|secondary|tertiary`,
 *     `bridge=yes`, `layer=*`) with terrain-sampled vertices and concrete bridge decks/piers.
 *   - Valley/hillside forest trees (`natural=wood` / `landuse=forest`), night streetlights,
 *     and rooftop red aviation obstruction beacons.
 *   - Also preserves legacy compact `public/scenery/osm-regional-<icao>.json` output.
 *
 * Source: OpenStreetMap (Overpass API, ODbL 1.0) + AWS Open Data Terrarium Tiles (z=14)
 * Usage:
 *   node scripts/build-osm-regional-scenery.mjs
 *   node scripts/build-osm-regional-scenery.mjs --airport=OMDB --radius=12000
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { listAirports } from '../src/environment/airportCatalogue.js';
import { originFor } from '../src/environment/airports.js';
import { computeRunwaysGeometry } from '../src/environment/runwayGeometry.js';
import { createTerrariumSampler } from './lib/terrariumSampler.mjs';
import { DEG_TO_RAD, FT_TO_M, RAD_TO_DEG, geodeticToEnu } from '../src/utils/units.js';

const args = Object.fromEntries(
  process.argv.slice(2)
    .filter((a) => a.startsWith('--'))
    .map((a) => {
      const [k, v] = a.slice(2).split('=');
      return [k, v ?? '1'];
    }),
);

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

const RADIUS_M = Number(args.radius) || 15000;
const CHUNK_SIZE_M = Number(args['chunk-size']) || 2500;
const MAX_REGIONAL_BUILDINGS = Number(args['max-buildings']) || 10000;
const MAX_TREES = 8000;
const MAX_STREETLIGHTS = 6000;
const MAX_ROADS = 3500;
const FILTER_AIRPORT = args.airport ? String(args.airport).trim().toUpperCase() : null;

const ROAD_WIDTH_M = {
  motorway: 16,
  trunk: 13,
  primary: 11,
  secondary: 9,
  tertiary: 7.5,
  residential: 6,
};

const airportPhaseAData = JSON.parse(
  readFileSync(resolve(process.cwd(), 'src/environment/osmAirportScenery.json'), 'utf8'),
);

const round1 = (n) => Math.round(n * 10) / 10;

function parseMeters(raw) {
  if (raw == null) return null;
  const s = String(raw).trim().toLowerCase();
  const m = s.match(/^(-?\d+(?:\.\d+)?)\s*(m|ft|'|meters?)?$/);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val)) return null;
  return (m[2] === 'ft' || m[2] === "'") ? val * 0.3048 : val;
}

function normalizeColor(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  const named = {
    white: '#e8edf2', grey: '#9aa4b0', gray: '#9aa4b0', silver: '#bfc8d1',
    beige: '#d8ccb8', cream: '#e8e0cf', sand: '#d6c6a8', tan: '#c9b392',
    brown: '#8a6852', red: '#a65446', terracotta: '#a65842', orange: '#c27a4d',
    blue: '#5d84ad', black: '#3a4048', glass: '#6d95ba',
  };
  return named[s] ?? null;
}

function normalizeRoofShape(raw) {
  const s = String(raw ?? '').trim().toLowerCase();
  if (['flat', 'gabled', 'hipped', 'pyramidal', 'pyramid', 'dome', 'onion'].includes(s)) return s;
  return null;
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
  const bldg = String(tags?.building ?? tags?.['building:part'] ?? '').toLowerCase();
  const isCommercial = /commercial|office|retail|industrial|warehouse|hotel|hospital|university|school|public|civic|supermarket|tower|skyscraper|apartments/.test(bldg)
    || heightM >= 16
    || areaM2 >= 1800;
  if (isCommercial) return { style: 'commercial', roofTint: 'slate' };
  const roofMat = String(tags?.['roof:material'] ?? '').toLowerCase();
  const roofCol = String(tags?.['roof:colour'] ?? '').toLowerCase();
  const isTerracotta = roofMat.includes('tile') || /red|orange|brown|terracotta/.test(roofCol)
    || (country === 'AT' || country === 'GB');
  return { style: 'town', roofTint: isTerracotta ? 'terracotta' : 'slate' };
}

function resolveBuildingHeights(tags, style) {
  const explicitH = parseMeters(tags?.height ?? tags?.['building:height']);
  const explicitMin = parseMeters(tags?.min_height ?? tags?.['building:min_height']) ?? 0;
  if (Number.isFinite(explicitH) && explicitH >= 2.5 && explicitH <= 850) {
    return {
      minHeightM: round1(Math.max(0, Math.min(explicitH - 1.5, explicitMin))),
      heightM: round1(explicitH),
      heightQuality: 'PUBLISHED_HEIGHT',
    };
  }
  const levels = Number(tags?.['building:levels']);
  const minLevels = Number(tags?.['building:min_level']) || 0;
  if (Number.isFinite(levels) && levels > 0 && levels <= 200) {
    const perLevel = style === 'commercial' ? 3.6 : 3.0;
    const h = Math.max(3.0, levels * perLevel);
    return {
      minHeightM: round1(Math.max(0, Math.min(h - 1.5, minLevels * perLevel))),
      heightM: round1(h),
      heightQuality: 'LEVELS_DERIVED',
    };
  }
  return {
    minHeightM: 0,
    heightM: style === 'commercial' ? 12.0 : 7.0,
    heightQuality: 'TYPE_DEFAULT',
  };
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
            'User-Agent': 'AvionixFlightSimulator/2.0 (build-osm-regional-scenery)',
          },
          body: `data=${encodeURIComponent(query)}`,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 2500));
      }
    }
  }
  throw lastErr ?? new Error('Overpass query failed');
}

function chunkKey(x, z) {
  const ix = Math.floor(x / CHUNK_SIZE_M);
  const iz = Math.floor(z / CHUNK_SIZE_M);
  return { ix, iz, key: `${ix}_${iz}` };
}

function ensureChunk(map, x, z) {
  const { ix, iz, key } = chunkKey(x, z);
  let ch = map.get(key);
  if (!ch) {
    ch = {
      key,
      ix,
      iz,
      cx: round1((ix + 0.5) * CHUNK_SIZE_M),
      cz: round1((iz + 0.5) * CHUNK_SIZE_M),
      file: `${key}.json`,
      buildings: [],
      roads: [],
      water: [],
      trees: [],
      streetlights: [],
      obstructions: [],
    };
    map.set(key, ch);
  }
  return ch;
}

function stitchOuterNodeRings(members, wayMap) {
  const segs = [];
  for (const mem of members ?? []) {
    if (mem.type !== 'way' || (mem.role !== 'outer' && mem.role !== '')) continue;
    const w = wayMap.get(mem.ref);
    if (!w || !Array.isArray(w.nodes) || w.nodes.length < 2) continue;
    segs.push([...w.nodes]);
  }
  const rings = [];
  while (segs.length) {
    const chain = segs.shift();
    let changed = true;
    while (changed && chain[0] !== chain[chain.length - 1]) {
      changed = false;
      const head = chain[0];
      const tail = chain[chain.length - 1];
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        const sStart = s[0];
        const sEnd = s[s.length - 1];
        if (sStart === tail) {
          chain.push(...s.slice(1));
        } else if (sEnd === tail) {
          chain.push(...s.slice(0, -1).reverse());
        } else if (sEnd === head) {
          chain.unshift(...s.slice(0, -1));
        } else if (sStart === head) {
          chain.unshift(...s.slice(1).reverse());
        } else {
          continue;
        }
        segs.splice(i, 1);
        changed = true;
        break;
      }
    }
    if (chain.length >= 4) rings.push(chain);
  }
  return rings;
}

async function extractRegionalForAirport(ap, sampler) {
  const origin = originFor(ap);
  const elevM = ap.fieldElevationFt * FT_TO_M;
  const runways = computeRunwaysGeometry(ap, origin);
  const phaseA = airportPhaseAData.airports?.[ap.icao];
  const existingIds = new Set((phaseA?.buildings ?? []).map((b) => String(b.id)));
  const apronRings = (phaseA?.aprons ?? []).map((a) => a.ring).filter(Boolean);

  const insideClearZone = (x, z, padM = 55) => {
    for (const rw of runways) {
      const dx = x - rw.centerEnu.x;
      const dz = z - rw.centerEnu.z;
      const sinH = Math.sin(rw.headingRad);
      const cosH = Math.cos(rw.headingRad);
      // Inverse of Three.js `rotation.y = -headingRad` (local +X across, +Z along).
      const across = dx * cosH - dz * sinH;
      const along = dx * sinH + dz * cosH;
      if (Math.abs(along) <= rw.lengthM / 2 + padM && Math.abs(across) <= rw.widthM / 2 + padM) {
        return true;
      }
    }
    for (const apron of apronRings) {
      if (pointInRing(x, z, apron)) return true;
    }
    return false;
  };

  // Query multi-part towers (`building:part`), footprints, woods, and major highways/bridges.
  const query = `[out:json][timeout:120];
(
  way(around:${RADIUS_M},${ap.latDeg},${ap.lonDeg})["building:part"];
  way(around:${RADIUS_M},${ap.latDeg},${ap.lonDeg})["building"];
  way(around:${RADIUS_M},${ap.latDeg},${ap.lonDeg})["natural"="wood"];
  way(around:${RADIUS_M},${ap.latDeg},${ap.lonDeg})["landuse"="forest"];
  way(around:${RADIUS_M},${ap.latDeg},${ap.lonDeg})["natural"="water"];
  way(around:${RADIUS_M},${ap.latDeg},${ap.lonDeg})["waterway"="riverbank"];
  way(around:${RADIUS_M},${ap.latDeg},${ap.lonDeg})["landuse"="reservoir"];
  relation(around:${RADIUS_M},${ap.latDeg},${ap.lonDeg})["natural"="water"];
  relation(around:${RADIUS_M},${ap.latDeg},${ap.lonDeg})["waterway"="riverbank"];
  relation(around:${RADIUS_M},${ap.latDeg},${ap.lonDeg})["landuse"="reservoir"];
  relation(around:${RADIUS_M},${ap.latDeg},${ap.lonDeg})["natural"="wood"];
  relation(around:${RADIUS_M},${ap.latDeg},${ap.lonDeg})["landuse"="forest"];
  way(around:${RADIUS_M},${ap.latDeg},${ap.lonDeg})["highway"~"^(motorway|trunk|primary|secondary|tertiary)$"];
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
  const waterPolygons = [];
  const roadCandidates = [];

  for (const el of raw.elements ?? []) {
    if (el.type === 'way' && el.tags && Array.isArray(el.nodes)) {
      if (el.tags.highway) {
        const hw = String(el.tags.highway).toLowerCase();
        const isBridge = el.tags.bridge === 'yes' || el.tags.bridge === 'viaduct' || Number(el.tags.layer) > 0;
        const widthM = ROAD_WIDTH_M[hw] ?? 8;
        const geoPts = [];
        const line = [];
        for (const nid of el.nodes) {
          const nd = nodeMap.get(nid);
          if (!nd) continue;
          const enu = geodeticToEnu(nd.lat * DEG_TO_RAD, nd.lon * DEG_TO_RAD, elevM, origin);
          const p = [round1(enu.x), round1(enu.z)];
          const prev = line[line.length - 1];
          if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= 8 || isBridge) {
            line.push(p);
            geoPts.push([nd.lat, nd.lon]);
          }
        }
        if (line.length >= 2) {
          const [cx, cz] = line[Math.floor(line.length / 2)];
          if (!insideClearZone(cx, cz, 45)) {
            roadCandidates.push({
              hw,
              isArtery: /^(motorway|trunk|primary|secondary)/.test(hw),
              isBridge,
              layer: Math.max(0, Number(el.tags.layer) || (isBridge ? 1 : 0)),
              widthM,
              line,
              geoPts,
              cx,
              cz,
              dist: Math.hypot(cx, cz),
            });
          }
        }
        continue;
      }

      if (el.tags.natural === 'wood' || el.tags.landuse === 'forest') {
        const { pts } = toLocalRing(el.nodes, nodeMap, origin, elevM);
        if (pts.length >= 3 && polygonArea2D(pts) >= 400) forestPolygons.push(pts);
        continue;
      }

      if (el.tags.natural === 'water' || el.tags.waterway === 'riverbank' || el.tags.landuse === 'reservoir') {
        const { pts, geoPts } = toLocalRing(el.nodes, nodeMap, origin, elevM);
        if (pts.length >= 3 && polygonArea2D(pts) >= 2000 && geoPts.length > 0) {
          waterPolygons.push({ pts, lat: geoPts[0][0], lon: geoPts[0][1] });
        }
        continue;
      }

      const isPart = Boolean(el.tags['building:part'] && el.tags['building:part'] !== 'no');
      if (isPart || (el.tags.building && el.tags.building !== 'no')) {
        if (existingIds.has(String(el.id))) continue;
        if (el.tags.aeroway === 'terminal' || el.tags.aeroway === 'hangar' || el.tags.aeroway === 'tower') continue;
        const { pts, geoPts } = toLocalRing(el.nodes, nodeMap, origin, elevM);
        if (pts.length < 3) continue;
        const areaM2 = polygonArea2D(pts);
        if (areaM2 < (isPart ? 20 : 45)) continue;

        let cx = 0; let cz = 0; let latAvg = 0; let lonAvg = 0;
        for (let i = 0; i < pts.length; i++) {
          cx += pts[i][0]; cz += pts[i][1];
          latAvg += geoPts[i][0]; lonAvg += geoPts[i][1];
        }
        cx /= pts.length; cz /= pts.length;
        latAvg /= pts.length; lonAvg /= pts.length;
        if (insideClearZone(cx, cz, 55)) continue;

        const roughStyle = classifyRegionalBuilding(el.tags, areaM2, 0, ap.country);
        const { minHeightM, heightM, heightQuality } = resolveBuildingHeights(el.tags, roughStyle.style);
        const finalStyle = classifyRegionalBuilding(el.tags, areaM2, heightM, ap.country);
        const distM = Math.hypot(cx, cz);
        // Strongly prioritize real multi-part skyscrapers (`building:part`) & landmarks so
        // Burj Khalifa / downtown skylines stay intact across the full 12 km basin.
        const partBoost = isPart ? 4.5 : 1.0;
        const heightBoost = heightM >= 60 ? 5.0 : (heightM >= 20 ? 2.4 : 1.0);
        const score = (areaM2 * heightBoost * partBoost) / ((1 + distM / 1800) ** 0.72);

        candidateBuildings.push({
          style: finalStyle.style,
          roofTint: finalStyle.roofTint,
          roofShape: normalizeRoofShape(el.tags['roof:shape']),
          roofHeightM: parseMeters(el.tags['roof:height']),
          color: normalizeColor(el.tags['building:colour']),
          minHeightM,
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
    } else if (el.type === 'relation' && el.tags) {
      if (el.tags.natural === 'wood' || el.tags.landuse === 'forest') {
        for (const ringNodes of stitchOuterNodeRings(el.members, wayMap)) {
          const { pts } = toLocalRing(ringNodes, nodeMap, origin, elevM);
          if (pts.length >= 3 && polygonArea2D(pts) >= 400) forestPolygons.push(pts);
        }
      } else if (
        el.tags.natural === 'water'
        || el.tags.waterway === 'riverbank'
        || el.tags.landuse === 'reservoir'
      ) {
        for (const ringNodes of stitchOuterNodeRings(el.members, wayMap)) {
          const { pts, geoPts } = toLocalRing(ringNodes, nodeMap, origin, elevM);
          if (pts.length >= 3 && polygonArea2D(pts) >= 2000 && geoPts.length > 0) {
            waterPolygons.push({ pts, lat: geoPts[0][0], lon: geoPts[0][1] });
          }
        }
      }
    }
  }

  candidateBuildings.sort((a, b) => b.score - a.score);
  const selectedBuildings = candidateBuildings.slice(0, MAX_REGIONAL_BUILDINGS);

  const chunks = new Map();
  const legacyBuildings = [];
  const legacyObstructions = [];

  for (let i = 0; i < selectedBuildings.length; i++) {
    const b = selectedBuildings[i];
    const sampleCoords = [[b.latAvg, b.lonAvg]];
    if (b.geoPts.length >= 4) sampleCoords.push(b.geoPts[0], b.geoPts[Math.floor(b.geoPts.length / 2)]);
    let minY = Infinity;
    let sumY = 0;
    for (const [sla, slo] of sampleCoords) {
      const gy = await sampler.sampleSceneEnuY(sla, slo, origin, elevM);
      if (gy < minY) minY = gy;
      sumY += gy;
    }
    const avgY = sumY / sampleCoords.length;
    const rec = {
      s: b.style === 'commercial' ? 1 : 0,
      r: b.roofTint === 'terracotta' ? 1 : 0,
      q: b.heightQuality === 'PUBLISHED_HEIGHT' ? 2 : (b.heightQuality === 'LEVELS_DERIVED' ? 1 : 0),
      y0: round1(b.minHeightM > 0 ? avgY + b.minHeightM : minY - 3.5),
      y1: round1(avgY + b.heightM),
      ring: b.pts,
    };
    if (b.roofShape) rec.rs = b.roofShape;
    if (Number.isFinite(b.roofHeightM) && b.roofHeightM > 0) rec.rh = round1(b.roofHeightM);
    if (b.color) rec.c = b.color;

    const ch = ensureChunk(chunks, b.cx, b.cz);
    ch.buildings.push(rec);
    if (b.heightM >= 32) {
      const ob = [round1(b.cx), round1(rec.y1 + 1.2), round1(b.cz)];
      ch.obstructions.push(ob);
      if (legacyObstructions.length < 120) legacyObstructions.push(ob);
    }
    if (i < 1200) legacyBuildings.push(rec);
  }

  // 3D Roadways & raised bridges (prioritize bridges and major highways)
  roadCandidates.sort((a, b) => ((b.isBridge ? 20000 : 0) + (b.isArtery ? 6000 : 0) - b.dist) - ((a.isBridge ? 20000 : 0) + (a.isArtery ? 6000 : 0) - a.dist));
  const lampCandidates = [];
  for (const rd of roadCandidates.slice(0, MAX_ROADS)) {
    const pts3d = [];
    for (let i = 0; i < rd.line.length; i++) {
      const [x, z] = rd.line[i];
      const [la, lo] = rd.geoPts[i];
      const gy = await sampler.sampleSceneEnuY(la, lo, origin, elevM);
      const lift = rd.isBridge ? Math.max(5.5, rd.layer * 6.5) : 0;
      pts3d.push(rd.isBridge ? [x, z, round1(gy + lift), round1(gy)] : [x, z, round1(gy)]);
    }
    ensureChunk(chunks, rd.cx, rd.cz).roads.push({
      w: rd.widthM,
      ...(rd.isBridge ? { b: 1 } : {}),
      pts: pts3d,
    });

    // Streetlight points along road ribbons
    const step = rd.isArtery ? 90 : 140;
    let carry = 0;
    for (let i = 0; i < pts3d.length - 1; i++) {
      const [x0, z0, y0] = pts3d[i];
      const [x1, z1, y1] = pts3d[i + 1];
      const segLen = Math.hypot(x1 - x0, z1 - z0);
      if (segLen < 1) continue;
      let d = carry;
      while (d < segLen) {
        const t = d / segLen;
        const x = round1(x0 + (x1 - x0) * t);
        const z = round1(z0 + (z1 - z0) * t);
        const y = round1(y0 + (y1 - y0) * t + 5.5);
        lampCandidates.push({ x, y, z, kind: rd.isArtery ? 0 : 1, priority: (rd.isArtery ? 0 : 2500) + Math.hypot(x, z) });
        d += step;
      }
      carry = d - segLen;
    }
  }

  lampCandidates.sort((a, b) => a.priority - b.priority);
  const legacyStreetlights = [];
  for (const l of lampCandidates.slice(0, MAX_STREETLIGHTS)) {
    const pt = [l.x, l.y, l.z, l.kind];
    ensureChunk(chunks, l.x, l.z).streetlights.push(pt);
    if (legacyStreetlights.length < 2200) legacyStreetlights.push(pt);
  }

  // Forest trees
  const treeCandidates = [];
  for (let pIdx = 0; pIdx < forestPolygons.length; pIdx++) {
    const ring = forestPolygons[pIdx];
    let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
    for (const [x, z] of ring) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    const midDist = Math.hypot((minX + maxX) * 0.5, (minZ + maxZ) * 0.5);
    const step = midDist < 2200 ? 60 : 115;
    for (let gx = Math.floor(minX / step) * step; gx <= maxX; gx += step) {
      for (let gz = Math.floor(minZ / step) * step; gz <= maxZ; gz += step) {
        const seed = pIdx * 131 + gx * 0.17 + gz * 0.31;
        const x = round1(gx + (hash01(seed) - 0.5) * step * 0.72);
        const z = round1(gz + (hash01(seed + 19.3) - 0.5) * step * 0.72);
        const dist = Math.hypot(x, z);
        if (dist > RADIUS_M || insideClearZone(x, z, 65) || !pointInRing(x, z, ring)) continue;
        treeCandidates.push({ x, z, dist, scale: round1(0.75 + hash01(seed + 41.7) * 0.7) });
      }
    }
  }
  treeCandidates.sort((a, b) => a.dist - b.dist);
  const legacyTrees = [];
  for (const t of treeCandidates.slice(0, MAX_TREES)) {
    const { latDeg, lonDeg } = localXzToLatLon(t.x, t.z, origin);
    const gy = await sampler.sampleSceneEnuY(latDeg, lonDeg, origin, elevM);
    const rec = [t.x, round1(gy - 0.6), t.z, t.scale];
    ensureChunk(chunks, t.x, t.z).trees.push(rec);
    if (legacyTrees.length < 2400) legacyTrees.push(rec);
  }

  // Real water bodies (rivers, reservoirs, lakes, canals)
  for (const wp of waterPolygons.slice(0, 600)) {
    let cx = 0; let cz = 0;
    for (const [x, z] of wp.pts) { cx += x; cz += z; }
    cx /= wp.pts.length; cz /= wp.pts.length;
    if (insideClearZone(cx, cz, 45)) continue;
    const wy = await sampler.sampleSceneEnuY(wp.lat, wp.lon, origin, elevM);
    ensureChunk(chunks, cx, cz).water.push({ y: round1(wy + 0.15), ring: wp.pts });
  }

  // Write chunk directory + manifest
  const chunkDir = resolve(process.cwd(), `public/scenery/chunks/${ap.icao.toLowerCase()}`);
  mkdirSync(chunkDir, { recursive: true });
  const manifestChunks = [];
  for (const ch of chunks.values()) {
    const payload = {
      key: ch.key,
      buildings: ch.buildings,
      roads: ch.roads,
      water: ch.water,
      trees: ch.trees,
      streetlights: ch.streetlights,
      obstructions: ch.obstructions,
    };
    writeFileSync(resolve(chunkDir, ch.file), JSON.stringify(payload), 'utf8');
    manifestChunks.push({
      key: ch.key,
      file: ch.file,
      cx: ch.cx,
      cz: ch.cz,
      counts: {
        buildings: ch.buildings.length,
        roads: ch.roads.length,
        trees: ch.trees.length,
      },
    });
  }

  const meta = {
    source: 'OpenStreetMap (Overpass API) + AWS Terrarium z14 DEM',
    license: 'ODbL 1.0 (https://www.openstreetmap.org/copyright)',
    extractedAt: new Date().toISOString().slice(0, 10),
    radiusM: RADIUS_M,
    chunkSizeM: CHUNK_SIZE_M,
  };

  writeFileSync(resolve(chunkDir, 'manifest.json'), JSON.stringify({
    icao: ap.icao,
    meta,
    chunks: manifestChunks,
  }), 'utf8');

  return {
    icao: ap.icao,
    meta,
    counts: {
      buildings: selectedBuildings.length,
      totalBuildingsInRadius: candidateBuildings.length,
      roads: Math.min(MAX_ROADS, roadCandidates.length),
      trees: Math.min(MAX_TREES, treeCandidates.length),
      water: Math.min(600, waterPolygons.length),
      chunks: manifestChunks.length,
    },
    legacy: {
      icao: ap.icao,
      meta,
      buildings: legacyBuildings,
      trees: legacyTrees,
      streetlights: legacyStreetlights,
      obstructions: legacyObstructions,
    },
  };
}

const outDir = resolve(process.cwd(), 'public/scenery');
mkdirSync(outDir, { recursive: true });
const sampler = createTerrariumSampler({ zoom: 14 });
const airports = FILTER_AIRPORT ? listAirports().filter((a) => a.icao === FILTER_AIRPORT) : listAirports();

for (const ap of airports) {
  process.stdout.write(`Extracting ${RADIUS_M / 1000} km tiled scenery for ${ap.icao}... `);
  const res = await extractRegionalForAirport(ap, sampler);
  writeFileSync(resolve(outDir, `osm-regional-${ap.icao.toLowerCase()}.json`), JSON.stringify(res.legacy), 'utf8');
  console.log(
    `chunks=${res.counts.chunks}, buildings=${res.counts.buildings}/${res.counts.totalBuildingsInRadius}, `
    + `roads=${res.counts.roads}, trees=${res.counts.trees}, water=${res.counts.water}`,
  );
  await new Promise((r) => setTimeout(r, 1500));
}
console.log(`Terrarium tiles cached during extraction: ${sampler.getTileCount()}`);
