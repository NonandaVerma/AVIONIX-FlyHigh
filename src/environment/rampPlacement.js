/**
 * Pure deterministic apron placement generator for parked aircraft (airliners
 * and GA singles) and ground support vehicles (fuel trucks, service vans).
 *
 * Strictly stays inside real OpenStreetMap apron polygons and outside every
 * runway clearance zone and the player spawn origin. Zero Three.js imports so
 * Node unit tests verify every airport cleanly.
 */

const AIRPORT_RAMP_PROFILE = {
  OMDB: { mode: 'commercial', maxAirliners: 10, maxGa: 0, widebodyChance: 0.45 },
  EGHI: { mode: 'commercial', maxAirliners: 5, maxGa: 2, widebodyChance: 0.0 },
  LOWI: { mode: 'commercial', maxAirliners: 4, maxGa: 2, widebodyChance: 0.0 },
  KHAF: { mode: 'ga', maxAirliners: 0, maxGa: 6, widebodyChance: 0.0 },
  KSQL: { mode: 'ga', maxAirliners: 0, maxGa: 7, widebodyChance: 0.0 },
  KPAO: { mode: 'ga', maxAirliners: 0, maxGa: 6, widebodyChance: 0.0 },
};

export const LIVERY_COLORS = [
  '#0b4f8c',
  '#c82b39',
  '#0e7a6d',
  '#1c3f6e',
  '#d68222',
  '#2664a8',
];

function polygonArea(ring) {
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
    const hit = ((zi > z) !== (zj > z))
      && (x < ((xj - xi) * (z - zi)) / ((zj - zi) || 1e-9) + xi);
    if (hit) inside = !inside;
  }
  return inside;
}

function minDistToEdges(x, z, ring) {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[(i + 1) % ring.length];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - x0) * dx + (z - z0) * dz) / l2));
    const d = Math.hypot(x - (x0 + dx * t), z - (z0 + dz * t));
    if (d < best) best = d;
  }
  return best;
}

function insideAnyRunway(x, z, runwayGeoms, padM = 35) {
  for (const rw of runwayGeoms ?? []) {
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
  return false;
}

/** Deterministic PRNG (mulberry32). */
function seededRand(seed) {
  let t = seed >>> 0;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Compute deterministic, collision-free apron placements for parked aircraft
 * and ground support vehicles.
 */
export function computeRampPlacements(icao, osmScenery, runwayGeoms = []) {
  const key = String(icao ?? '').toUpperCase();
  const profile = AIRPORT_RAMP_PROFILE[key] ?? {
    mode: 'ga',
    maxAirliners: 0,
    maxGa: 4,
    widebodyChance: 0,
  };
  const aprons = [...(osmScenery?.aprons ?? [])]
    .filter((a) => Array.isArray(a?.ring) && a.ring.length >= 3)
    .map((a) => ({ ring: a.ring, area: polygonArea(a.ring) }))
    .filter((a) => a.area >= 900)
    .sort((a, b) => b.area - a.area)
    .slice(0, 12);

  if (!aprons.length) return { airliners: [], ga: [], vans: [] };

  let seed = 1337;
  for (let i = 0; i < key.length; i++) seed = (seed * 31 + key.charCodeAt(i)) >>> 0;
  const rand = seededRand(seed);

  const primaryRw = runwayGeoms?.find((g) => g.isPrimary) ?? runwayGeoms?.[0];
  const baseHeading = primaryRw ? -primaryRw.headingRad + Math.PI / 2 : 0;

  const placed = [];
  const airliners = [];
  const ga = [];
  const vans = [];

  const isClear = (x, z, radiusM, ring, edgePadM) => {
    if (!pointInRing(x, z, ring)) return false;
    if (minDistToEdges(x, z, ring) < edgePadM) return false;
    if (insideAnyRunway(x, z, runwayGeoms, radiusM + 26)) return false;
    if (Math.hypot(x, z) < 42 + radiusM) return false;
    for (const p of placed) {
      if (Math.hypot(x - p.x, z - p.z) < p.r + radiusM) return false;
    }
    return true;
  };

  for (const apron of aprons) {
    let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
    for (const [x, z] of apron.ring) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }

    if (airliners.length < profile.maxAirliners && apron.area >= 4500) {
      const step = 54;
      for (let gx = minX + 26; gx <= maxX - 26; gx += step) {
        for (let gz = minZ + 26; gz <= maxZ - 26; gz += step) {
          if (airliners.length >= profile.maxAirliners) break;
          const x = gx + (rand() - 0.5) * 6;
          const z = gz + (rand() - 0.5) * 6;
          const isWide = rand() < profile.widebodyChance;
          const radiusM = isWide ? 34 : 24;
          if (!isClear(x, z, radiusM, apron.ring, isWide ? 24 : 18)) continue;
          const yaw = baseHeading + (rand() > 0.5 ? 0 : Math.PI) + (rand() - 0.5) * 0.08;
          airliners.push({
            x,
            z,
            yaw,
            wide: isWide,
            livery: Math.floor(rand() * LIVERY_COLORS.length),
            hasStairs: true,
            hasFuel: rand() > 0.25,
            hasBaggage: rand() > 0.35,
          });
          placed.push({ x, z, r: radiusM });
        }
      }
    }

    if (ga.length < profile.maxGa && apron.area >= 1200) {
      const step = 21;
      for (let gx = minX + 12; gx <= maxX - 12; gx += step) {
        for (let gz = minZ + 12; gz <= maxZ - 12; gz += step) {
          if (ga.length >= profile.maxGa) break;
          const x = gx + (rand() - 0.5) * 3;
          const z = gz + (rand() - 0.5) * 3;
          if (!isClear(x, z, 11, apron.ring, 9)) continue;
          ga.push({
            x,
            z,
            yaw: baseHeading + (rand() - 0.5) * 0.25,
            livery: Math.floor(rand() * LIVERY_COLORS.length),
          });
          placed.push({ x, z, r: 10 });
        }
      }
    }

    if (vans.length < (profile.mode === 'commercial' ? 8 : 3)) {
      const step = 30;
      for (let gx = minX + 10; gx <= maxX - 10; gx += step) {
        for (let gz = minZ + 10; gz <= maxZ - 10; gz += step) {
          if (vans.length >= (profile.mode === 'commercial' ? 8 : 3)) break;
          if (!isClear(gx, gz, 6.5, apron.ring, 5)) continue;
          vans.push({
            x: gx,
            z: gz,
            yaw: rand() * Math.PI * 2,
            kind: vans.length % 3 === 0 ? 'fuel' : 'van',
          });
          placed.push({ x: gx, z: gz, r: 6.5 });
        }
      }
    }
  }

  return { airliners, ga, vans };
}
