/**
 * Pure Three.js merged BufferGeometry builder for OpenStreetMap airport scenery.
 *
 * Groups all airport buildings and pavements into a minimal set of merged
 * geometries (typically 4–6 draw calls total per airport regardless of whether
 * the field has 11 buildings at EGHI or 250 at OMDB), and aligns pavement slightly
 * below runway `y = 0` (`y = -0.012`) so runways always take priority cleanly at
 * intersections without z-fighting.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const OSM_APRON_Y = -0.01;
export const OSM_TAXIWAY_Y = -0.012;
export const OSM_TAXI_CENTRELINE_Y = -0.005;

function signedAreaXZ(ring) {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const [x0, z0] = ring[i];
    const [x1, z1] = ring[(i + 1) % ring.length];
    sum += x0 * z1 - x1 * z0;
  }
  return sum * 0.5;
}

function orientCounterClockwiseXZ(ring) {
  return signedAreaXZ(ring) < 0 ? [...ring].reverse() : ring;
}

function buildGeometryFromArrays(positions, normals, uvs = null, colors = null) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  if (uvs) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  if (colors) geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

const DEFAULT_GLASS_HEX = '#dce7f2';
const DEFAULT_TOWN_HEX = '#ebe5dc';
const tmpRgb = new THREE.Color();

function parseBuildingColor(hex, fallbackHex) {
  try {
    tmpRgb.set(hex || fallbackHex);
    return [tmpRgb.r, tmpRgb.g, tmpRgb.b];
  } catch {
    tmpRgb.set(fallbackHex);
    return [tmpRgb.r, tmpRgb.g, tmpRgb.b];
  }
}

/** Real-meter UV scale so 1 tile of procedural facade covers ~16 m × 16 m. */
const FACADE_TILE_M = 16;

function pushTriangleUp(positions, normals, x0, z0, x1, z1, x2, z2, y) {
  // Ensure cross((p1 - p0), (p2 - p0)).y >= 0 so normal always faces +Y
  const crossY = (z1 - z0) * (x2 - x0) - (x1 - x0) * (z2 - z0);
  if (crossY >= 0) {
    positions.push(x0, y, z0, x1, y, z1, x2, y, z2);
  } else {
    positions.push(x0, y, z0, x2, y, z2, x1, y, z1);
  }
  normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
}

/**
 * Triangulate a flat XZ polygon ring cleanly onto horizontal plane `y` (+Y normal).
 */
export function buildFlatPolygonGeometry(ring, y = 0) {
  if (!Array.isArray(ring) || ring.length < 3) return null;
  const contour = ring.map(([x, z]) => new THREE.Vector2(x, z));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  if (!tris.length) return null;

  const positions = [];
  const normals = [];
  for (const [ia, ib, ic] of tris) {
    const a = contour[ia];
    const b = contour[ib];
    const c = contour[ic];
    pushTriangleUp(positions, normals, a.x, a.y, b.x, b.y, c.x, c.y, y);
  }
  return buildGeometryFromArrays(positions, normals);
}

/**
 * Build a crisp, flat-shaded building prism geometry with guaranteed outward
 * wall normals, +Y roof normals, optional real-meter UVs (`uvScaleM`), and
 * optional vertex colour (`vertexColorHex`).
 */
export function buildPrismGeometry(ring, yBottom, yTop, opts = null) {
  if (!Array.isArray(ring) || ring.length < 3 || !(yTop > yBottom)) return null;
  const ordered = orientCounterClockwiseXZ(ring);
  const contour = ordered.map(([x, z]) => new THREE.Vector2(x, z));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  if (!tris.length) return null;

  const useUv = Boolean(opts?.uv);
  const tileM = opts?.tileM ?? FACADE_TILE_M;
  const rgb = opts?.colorRgb ?? null;

  const positions = [];
  const normals = [];
  const uvs = useUv ? [] : null;
  const colors = rgb ? [] : null;

  const pushColor = (count) => {
    if (!colors) return;
    for (let k = 0; k < count; k++) colors.push(rgb[0], rgb[1], rgb[2]);
  };

  // Roof cap
  for (const [ia, ib, ic] of tris) {
    const a = ordered[ia];
    const b = ordered[ib];
    const c = ordered[ic];
    pushTriangleUp(positions, normals, a[0], a[1], b[0], b[1], c[0], c[1], yTop);
    if (uvs) uvs.push(a[0] / tileM, a[1] / tileM, b[0] / tileM, b[1] / tileM, c[0] / tileM, c[1] / tileM);
    pushColor(3);
  }

  // Exterior walls with outward normals
  const v0 = yBottom / tileM;
  const v1 = yTop / tileM;
  let uAcc = 0;
  for (let i = 0; i < ordered.length; i++) {
    const [x0, z0] = ordered[i];
    const [x1, z1] = ordered[(i + 1) % ordered.length];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) continue;

    // For CCW in (x, z), interior lies to the (+z) left of edge (0,0)->(1,0),
    // so outward normal is (+dz, 0, -dx) / len.
    const nx = dz / len;
    const nz = -dx / len;

    // Two triangles: (p0_bot, p1_top, p1_bot) and (p0_bot, p0_top, p1_top)
    positions.push(
      x0, yBottom, z0,
      x1, yTop, z1,
      x1, yBottom, z1,
      x0, yBottom, z0,
      x0, yTop, z0,
      x1, yTop, z1,
    );
    for (let k = 0; k < 6; k++) normals.push(nx, 0, nz);
    if (uvs) {
      const u0 = uAcc / tileM;
      const u1 = (uAcc + len) / tileM;
      uvs.push(u0, v0, u1, v1, u1, v0, u0, v0, u0, v1, u1, v1);
      uAcc += len;
    }
    pushColor(6);
  }

  return buildGeometryFromArrays(positions, normals, uvs, colors);
}

/**
 * Build a ribbon strip along an XZ polyline at elevation `y`, including corner
 * joint quads so sharp bends never show triangular gaps.
 */
export function buildPolylineRibbonGeometry(points, widthM, y) {
  if (!Array.isArray(points) || points.length < 2 || !(widthM > 0)) return null;
  const hw = widthM * 0.5;
  const positions = [];
  const normals = [];

  for (let i = 0; i < points.length - 1; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[i + 1];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.05) continue;

    const px = (-dz / len) * hw;
    const pz = (dx / len) * hw;

    const ax = x0 + px; const az = z0 + pz;
    const bx = x0 - px; const bz = z0 - pz;
    const cx = x1 - px; const cz = z1 - pz;
    const ex = x1 + px; const ez = z1 + pz;

    pushTriangleUp(positions, normals, ax, az, bx, bz, cx, cz, y);
    pushTriangleUp(positions, normals, ax, az, cx, cz, ex, ez, y);
  }

  // Fill polyline bend vertices with small chamfered octagon caps to eliminate miter wedges
  if (points.length >= 3 && hw >= 1.0) {
    const segs = 8;
    for (let i = 1; i < points.length - 1; i++) {
      const [vx, vz] = points[i];
      for (let s = 0; s < segs; s++) {
        const a0 = (s / segs) * Math.PI * 2;
        const a1 = ((s + 1) / segs) * Math.PI * 2;
        pushTriangleUp(
          positions,
          normals,
          vx,
          vz,
          vx + Math.cos(a0) * hw,
          vz + Math.sin(a0) * hw,
          vx + Math.cos(a1) * hw,
          vz + Math.sin(a1) * hw,
          y,
        );
      }
    }
  }

  return positions.length ? buildGeometryFromArrays(positions, normals) : null;
}

function safeMerge(geos) {
  if (!geos.length) return null;
  if (geos.length === 1) return geos[0];
  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  return merged;
}

function pushFaceWithOutwardNormal(positions, normals, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const ux = bx - ax; const uy = by - ay; const uz = bz - az;
  const vx = cx - ax; const vy = cy - ay; const vz = cz - az;
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-6) return;
  if (ny < 0) {
    // Flip winding so sloped roof face points upward (+Y)
    positions.push(ax, ay, az, cx, cy, cz, bx, by, bz);
    nx = -nx; ny = -ny; nz = -nz;
  } else {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  }
  nx /= len; ny /= len; nz /= len;
  normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
}

/**
 * Build a hipped/gabled/pyramidal/dome roof over a building ring, supporting
 * real OSM `roof:shape` tags while defaulting cleanly to hipped for 4-corner
 * footprints and flat caps for multi-corner footprints.
 */
export function buildRoofGeometry(ring, yBase, ridgeHeightM = 1.8, roofShape = null) {
  if (!Array.isArray(ring) || ring.length < 3) return null;
  const shape = String(roofShape ?? '').toLowerCase();
  if (shape === 'flat') {
    return buildPrismGeometry(ring, yBase, yBase + 0.5);
  }

  // Pyramidal spire / tower top (e.g. skyscrapers, churches, pavilions)
  if (shape === 'pyramidal' || shape === 'pyramid') {
    const ordered = orientCounterClockwiseXZ(ring);
    let cx = 0; let cz = 0;
    for (const [x, z] of ordered) { cx += x; cz += z; }
    cx /= ordered.length; cz /= ordered.length;
    const yTop = yBase + Math.max(ridgeHeightM, 2.5);
    const positions = [];
    const normals = [];
    for (let i = 0; i < ordered.length; i++) {
      const [x0, z0] = ordered[i];
      const [x1, z1] = ordered[(i + 1) % ordered.length];
      pushFaceWithOutwardNormal(positions, normals, x0, yBase, z0, x1, yBase, z1, cx, yTop, cz);
    }
    return positions.length ? buildGeometryFromArrays(positions, normals) : null;
  }

  // Low-poly hemisphere dome (mosques, stadiums, rotundas, observatories)
  if (shape === 'dome' || shape === 'onion') {
    let cx = 0; let cz = 0; let rSum = 0;
    for (const [x, z] of ring) { cx += x; cz += z; }
    cx /= ring.length; cz /= ring.length;
    for (const [x, z] of ring) rSum += Math.hypot(x - cx, z - cz);
    const r = Math.max(2, rSum / ring.length);
    const sphere = new THREE.SphereGeometry(r, 12, 6, 0, Math.PI * 2, 0, Math.PI * 0.5);
    sphere.scale(1, Math.min(1.4, Math.max(0.55, ridgeHeightM / r)), 1);
    sphere.translate(cx, yBase, cz);
    const nonIdx = sphere.toNonIndexed();
    sphere.dispose();
    // Strip uv so it merges cleanly with non-UV roof caps.
    nonIdx.deleteAttribute('uv');
    return nonIdx;
  }

  if (ring.length !== 4) {
    return buildPrismGeometry(ring, yBase, yBase + 0.6);
  }
  const [p0, p1, p2, p3] = orientCounterClockwiseXZ(ring);
  const d01 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const d12 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);

  let a = p0; let b = p1; let c = p2; let d = p3;
  if (d12 > d01) {
    a = p1; b = p2; c = p3; d = p0;
  }
  // Gabled keeps the ridge flush to the short ends; hipped pulls inward 22%.
  const inset = shape === 'gabled' ? 0.0 : 0.22;
  const endAx = (a[0] + d[0]) * 0.5;
  const endAz = (a[1] + d[1]) * 0.5;
  const endBx = (b[0] + c[0]) * 0.5;
  const endBz = (b[1] + c[1]) * 0.5;
  const qAx = endAx + (endBx - endAx) * inset;
  const qAz = endAz + (endBz - endAz) * inset;
  const qBx = endBx + (endAx - endBx) * inset;
  const qBz = endBz + (endAz - endBz) * inset;
  const yTop = yBase + ridgeHeightM;

  const positions = [];
  const normals = [];
  // Long slope a-b-qB-qA
  pushFaceWithOutwardNormal(positions, normals, a[0], yBase, a[1], b[0], yBase, b[1], qBx, yTop, qBz);
  pushFaceWithOutwardNormal(positions, normals, a[0], yBase, a[1], qBx, yTop, qBz, qAx, yTop, qAz);
  // Hip / gable b-c-qB
  pushFaceWithOutwardNormal(positions, normals, b[0], yBase, b[1], c[0], yBase, c[1], qBx, yTop, qBz);
  // Long slope c-d-qA-qB
  pushFaceWithOutwardNormal(positions, normals, c[0], yBase, c[1], d[0], yBase, d[1], qAx, yTop, qAz);
  pushFaceWithOutwardNormal(positions, normals, c[0], yBase, c[1], qAx, yTop, qAz, qBx, yTop, qBz);
  // Hip / gable d-a-qA
  pushFaceWithOutwardNormal(positions, normals, d[0], yBase, d[1], a[0], yBase, a[1], qAx, yTop, qAz);

  return positions.length ? buildGeometryFromArrays(positions, normals) : null;
}

/**
 * Compile regional town/city buildings (including OSM `building:part` tiers,
 * `roof:shape`, and real `building:colour` vertex tints) into 4 merged
 * BufferGeometries with real-meter UVs so procedural facade + night-window
 * textures align accurately across every wall.
 */
export function buildOsmRegionalBuildingGeometries(buildings) {
  if (!Array.isArray(buildings) || buildings.length === 0) return null;

  const commercialWalls = [];
  const townWalls = [];
  const terracottaRoofs = [];
  const slateRoofs = [];

  for (const b of buildings) {
    if (!b?.ring || b.ring.length < 3) continue;
    const isCommercial = b.s === 1;
    const colorRgb = parseBuildingColor(b.c, isCommercial ? DEFAULT_GLASS_HEX : DEFAULT_TOWN_HEX);
    const prism = buildPrismGeometry(b.ring, b.y0, b.y1, { uv: true, colorRgb });
    if (!prism) continue;

    if (isCommercial) {
      commercialWalls.push(prism);
      const roof = b.rs && b.rs !== 'flat'
        ? buildRoofGeometry(b.ring, b.y1, b.rh ?? 3.5, b.rs)
        : buildPrismGeometry(b.ring, b.y1, b.y1 + 0.5);
      if (roof) slateRoofs.push(roof);
    } else {
      townWalls.push(prism);
      const roof = buildRoofGeometry(b.ring, b.y1, b.rh ?? 1.8, b.rs ?? null);
      if (roof) {
        if (b.r === 1) terracottaRoofs.push(roof);
        else slateRoofs.push(roof);
      }
    }
  }

  return {
    commercialWalls: safeMerge(commercialWalls),
    townWalls: safeMerge(townWalls),
    terracottaRoofs: safeMerge(terracottaRoofs),
    slateRoofs: safeMerge(slateRoofs),
  };
}

/**
 * Build textured ribbon strip with UV coordinates along road travel axis so
 * asphalt lane dashes follow curves accurately.
 */
function buildRoadRibbonGeometry(points, widthM, yOffset = 0, { isBridge = false, bridgeDeckThickM = 1.6 } = {}) {
  if (!Array.isArray(points) || points.length < 2 || !(widthM > 0)) return null;
  const hw = widthM * 0.5;
  const pos = [];
  const norm = [];
  const uv = [];
  let dist = 0;

  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    const x0 = p0[0]; const y0 = (p0[2] ?? 0) + yOffset; const z0 = p0[1];
    const x1 = p1[0]; const y1 = (p1[2] ?? 0) + yOffset; const z1 = p1[1];
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz);
    if (len < 0.25) continue;

    const px = (-dz / len) * hw;
    const pz = (dx / len) * hw;
    const v0 = dist / 14;
    const v1 = (dist + len) / 14;

    // Top deck (facing +Y)
    pos.push(
      x0 + px, y0, z0 + pz,
      x0 - px, y0, z0 - pz,
      x1 - px, y1, z1 - pz,
      x0 + px, y0, z0 + pz,
      x1 - px, y1, z1 - pz,
      x1 + px, y1, z1 + pz,
    );
    for (let k = 0; k < 6; k++) norm.push(0, 1, 0);
    uv.push(0, v0, 1, v0, 1, v1, 0, v0, 1, v1, 0, v1);

    // Side concrete parapets for bridges
    if (isBridge) {
      const sideNx = -dz / len;
      const sideNz = dx / len;
      for (const s of [-1, 1]) {
        const sx0 = x0 + s * px; const sz0 = z0 + s * pz;
        const sx1 = x1 + s * px; const sz1 = z1 + s * pz;
        pos.push(
          sx0, y0 - bridgeDeckThickM, sz0,
          sx1, y1, sz1,
          sx1, y1 - bridgeDeckThickM, sz1,
          sx0, y0 - bridgeDeckThickM, sz0,
          sx0, y0, sz0,
          sx1, y1, sz1,
        );
        for (let k = 0; k < 6; k++) norm.push(s * sideNx, 0, s * sideNz);
        uv.push(0, v0, 0.2, v1, 0.2, v0, 0, v0, 0, v1, 0.2, v1);
      }
    }

    dist += len;
  }

  return pos.length ? buildGeometryFromArrays(pos, norm, uv) : null;
}

/**
 * Compile regional 3D roadways, raised bridge decks, and bridge support piers
 * extending cleanly down to terrain/water level.
 *
 * Expected road item: `{ w: widthM, b?: 1 (bridge), l?: layer, pts: [[x, z, y], ...] }`
 */
export function buildOsmRoadAndBridgeGeometries(roads) {
  if (!Array.isArray(roads) || roads.length === 0) return null;

  const roadGeos = [];
  const bridgeGeos = [];
  const pierGeos = [];

  for (const r of roads) {
    if (!Array.isArray(r?.pts) || r.pts.length < 2) continue;
    const widthM = r.w ?? 9;
    const isBridge = Boolean(r.b);
    if (isBridge) {
      const deck = buildRoadRibbonGeometry(r.pts, widthM, 0.4, { isBridge: true });
      if (deck) bridgeGeos.push(deck);

      // Vertical concrete piers spaced ~45 m along bridge deck down to ground/water
      let acc = 22;
      for (let i = 0; i < r.pts.length - 1; i++) {
        const [x0, z0, y0 = 0, g0 = 0] = r.pts[i];
        const [x1, z1, y1 = 0, g1 = 0] = r.pts[i + 1];
        const segLen = Math.hypot(x1 - x0, z1 - z0);
        if (segLen < 1) continue;
        while (acc < segLen) {
          const t = acc / segLen;
          const px = x0 + (x1 - x0) * t;
          const pz = z0 + (z1 - z0) * t;
          const topY = y0 + (y1 - y0) * t - 0.8;
          const baseY = Math.min(g0 + (g1 - g0) * t, topY - 2) - 1.5;
          const pierH = topY - baseY;
          if (pierH > 2) {
            const pier = new THREE.BoxGeometry(Math.min(2.6, widthM * 0.25), pierH, Math.min(2.6, widthM * 0.25));
            pier.translate(px, baseY + pierH * 0.5, pz);
            const nonIdx = pier.toNonIndexed();
            pier.dispose();
            nonIdx.deleteAttribute('uv');
            pierGeos.push(nonIdx);
          }
          acc += 45;
        }
        acc -= segLen;
      }
    } else {
      const strip = buildRoadRibbonGeometry(r.pts, widthM, 0.35, { isBridge: false });
      if (strip) roadGeos.push(strip);
    }
  }

  return {
    roads: safeMerge(roadGeos),
    bridges: safeMerge(bridgeGeos),
    bridgePiers: safeMerge(pierGeos),
  };
}

/**
 * Build merged 2-tier conifer foliage BufferGeometry centered at tree base y = 0.
 */
export function buildTreeCrownGeometry() {
  const lower = new THREE.ConeGeometry(3.2, 6.5, 6);
  lower.translate(0, 5.4, 0);
  const upper = new THREE.ConeGeometry(2.3, 5.2, 6);
  upper.translate(0, 8.6, 0);
  const merged = mergeGeometries([lower.toNonIndexed(), upper.toNonIndexed()], false);
  lower.dispose();
  upper.dispose();
  return merged;
}

const ARTERY_LAMP_RGB = [1.0, 0.94, 0.82];
const STREET_LAMP_RGB = [1.0, 0.69, 0.32];
const WINDOW_WARM_RGB = [1.0, 0.84, 0.52];
const WINDOW_COOL_RGB = [0.85, 0.92, 1.0];

/**
 * Compile regional OSM streetlights, scattered lit facade windows, and tall-building
 * red aviation obstruction beacons into three single-draw-call Points geometries.
 */
export function buildOsmNightLightsGeometries(data) {
  if (!data) return null;

  let streetlights = null;
  if (data.streetlights?.length) {
    const pos = [];
    const col = [];
    for (const [x, y, z, kind] of data.streetlights) {
      pos.push(x, y, z);
      const rgb = kind === 0 ? ARTERY_LAMP_RGB : STREET_LAMP_RGB;
      col.push(rgb[0], rgb[1], rgb[2]);
    }
    streetlights = new THREE.BufferGeometry();
    streetlights.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    streetlights.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  }

  let obstructions = null;
  if (data.obstructions?.length) {
    const pos = [];
    for (const [x, y, z] of data.obstructions) {
      pos.push(x, y, z);
    }
    obstructions = new THREE.BufferGeometry();
    obstructions.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  }

  let windows = null;
  if (data.buildings?.length) {
    const pos = [];
    const col = [];
    for (let bi = 0; bi < data.buildings.length; bi++) {
      const b = data.buildings[bi];
      if (!b?.ring?.length) continue;
      // Deterministic sparse occupancy so city faces read naturally at night
      const span = b.y1 - b.y0;
      const groundH = Math.max(4, span - 3.5);
      const floors = Math.max(1, Math.min(6, Math.floor(groundH / 4.2)));
      for (let f = 0; f < floors; f++) {
        const seed = Math.sin(bi * 17.13 + f * 31.7) * 43758.5453;
        const frac = seed - Math.floor(seed);
        if (frac < 0.45) continue;
        const edgeIdx = Math.floor(frac * b.ring.length) % b.ring.length;
        const [x0, z0] = b.ring[edgeIdx];
        const [x1, z1] = b.ring[(edgeIdx + 1) % b.ring.length];
        const mx = (x0 + x1) * 0.5;
        const mz = (z0 + z1) * 0.5;
        const wy = b.y0 + 3.5 + (f + 0.5) * (groundH / floors);
        pos.push(mx, wy, mz);
        const rgb = (b.s === 1 && frac > 0.78) ? WINDOW_COOL_RGB : WINDOW_WARM_RGB;
        col.push(rgb[0], rgb[1], rgb[2]);
      }
    }
    if (pos.length) {
      windows = new THREE.BufferGeometry();
      windows.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      windows.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    }
  }

  return { streetlights, obstructions, windows };
}

/**
 * Compile all OSM airport buildings, aprons, and taxiways into merged
 * draw-call-efficient Three.js BufferGeometries.
 */
export function buildOsmSceneryGeometries(scenery) {
  if (!scenery) return null;

  const byKind = {
    terminal: [],
    hangar: [],
    tower: [],
    towerCab: [],
    other: [],
    pavement: [],
    centreline: [],
  };

  for (const b of scenery.buildings ?? []) {
    const y0 = b.minHeightM ?? 0;
    const y1 = b.heightM ?? 6.5;
    if (b.kind === 'tower' && y1 - y0 >= 6) {
      const cabH = 3.2;
      const shaft = buildPrismGeometry(b.ring, y0, y1 - cabH, { uv: true });
      const cab = buildPrismGeometry(b.ring, y1 - cabH, y1, { uv: true });
      if (shaft) byKind.tower.push(shaft);
      if (cab) byKind.towerCab.push(cab);
    } else {
      const bucket = byKind[b.kind] ?? byKind.other;
      const prism = buildPrismGeometry(b.ring, y0, y1, { uv: true });
      if (prism) bucket.push(prism);
    }
  }

  for (const a of scenery.aprons ?? []) {
    const poly = buildFlatPolygonGeometry(a.ring, OSM_APRON_Y);
    if (poly) byKind.pavement.push(poly);
  }

  for (const tw of scenery.taxiways ?? []) {
    const strip = buildPolylineRibbonGeometry(tw.points, tw.widthM ?? 15, OSM_TAXIWAY_Y);
    if (strip) byKind.pavement.push(strip);
    const line = buildPolylineRibbonGeometry(tw.points, 0.45, OSM_TAXI_CENTRELINE_Y);
    if (line) byKind.centreline.push(line);
  }

  return {
    terminal: safeMerge(byKind.terminal),
    hangar: safeMerge(byKind.hangar),
    tower: safeMerge(byKind.tower),
    towerCab: safeMerge(byKind.towerCab),
    other: safeMerge(byKind.other),
    pavement: safeMerge(byKind.pavement),
    centreline: safeMerge(byKind.centreline),
  };
}

/** Compute centroid of a 2D XZ polygon ring. */
export function ringCentroid(ring) {
  if (!ring?.length) return null;
  let sx = 0;
  let sz = 0;
  for (const [x, z] of ring) {
    sx += x;
    sz += z;
  }
  return { x: sx / ring.length, z: sz / ring.length };
}

/**
 * Compute terrain-flattening specs matching `RunwayFlattening` for OSM apron
 * polygons so DEM bumps cannot protrude through real-world airport aprons.
 */
export function computeApronFlattenSpecs(aprons, flatMslM) {
  if (!Array.isArray(aprons) || !Number.isFinite(flatMslM)) return [];
  const specs = [];
  for (const a of aprons) {
    if (!a?.ring?.length) continue;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of a.ring) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const halfW = (maxX - minX) / 2;
    const halfL = (maxZ - minZ) / 2;
    if (halfW < 5 || halfL < 5) continue;
    specs.push({
      cx: (minX + maxX) / 2,
      cz: (minZ + maxZ) / 2,
      sinH: 0,
      cosH: 1,
      halfW,
      halfL,
      flatMslM,
    });
  }
  return specs;
}

/**
 * Compile real OSM water polygons (`natural=water`, `waterway=riverbank`, etc.)
 * into a single UV-mapped surface geometry at each polygon's sampled elevation.
 * Expected item: `{ y: number, ring: [[x, z], ...] }`
 */
export function buildOsmWaterGeometries(water) {
  if (!Array.isArray(water) || water.length === 0) return null;
  const geos = [];
  for (const w of water) {
    if (!Array.isArray(w?.ring) || w.ring.length < 3) continue;
    const contour = w.ring.map(([x, z]) => new THREE.Vector2(x, z));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    if (!tris.length) continue;
    const pos = [];
    const norm = [];
    const uv = [];
    const y = Number.isFinite(w.y) ? w.y : 0.15;
    for (const [ia, ib, ic] of tris) {
      const a = contour[ia]; const b = contour[ib]; const c = contour[ic];
      pushTriangleUp(pos, norm, a.x, a.y, b.x, b.y, c.x, c.y, y);
      uv.push(a.x / 60, a.y / 60, b.x / 60, b.y / 60, c.x / 60, c.y / 60);
    }
    geos.push(buildGeometryFromArrays(pos, norm, uv));
  }
  return safeMerge(geos);
}

/**
 * Compute compact terrain-flattening specs along OSM taxiway segments so
 * coarse DEM undulations never poke up across taxiways or airport infields.
 */
export function computeTaxiwayFlattenSpecs(taxiways, flatMslM) {
  if (!Array.isArray(taxiways) || !Number.isFinite(flatMslM)) return [];
  const specs = [];
  for (const tw of taxiways) {
    const pts = tw?.points;
    if (!Array.isArray(pts) || pts.length < 2) continue;
    const halfW = Math.max(24, (tw.widthM ?? 15) * 0.5 + 18);
    for (let i = 0; i < pts.length - 1; i++) {
      const [x0, z0] = pts[i];
      const [x1, z1] = pts[i + 1];
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 6) continue;
      // Heading convention matching RunwayFlattening: along = dx*sinH - dz*cosH
      const sinH = dx / len;
      const cosH = -dz / len;
      specs.push({
        cx: (x0 + x1) * 0.5,
        cz: (z0 + z1) * 0.5,
        sinH,
        cosH,
        halfW,
        halfL: len * 0.5 + 12,
        flatMslM,
      });
    }
  }
  return specs;
}
