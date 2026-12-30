import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { listAirports } from '../../../src/environment/airportCatalogue.js';
import { getOsmAirportScenery, OSM_SCENERY_META } from '../../../src/environment/osmScenery.js';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  OSM_APRON_Y,
  OSM_TAXIWAY_Y,
  OSM_TAXI_CENTRELINE_Y,
  buildFlatPolygonGeometry,
  buildPrismGeometry,
  buildRoofGeometry,
  buildPolylineRibbonGeometry,
  buildOsmSceneryGeometries,
  buildOsmRegionalBuildingGeometries,
  buildOsmNightLightsGeometries,
  buildTreeCrownGeometry,
  computeApronFlattenSpecs,
} from '../../../src/environment/osmSceneryGeometry.js';

test('osmAirportScenery.json carries valid ODbL metadata and real features for all catalogue airports', () => {
  assert.match(OSM_SCENERY_META.license, /ODbL/);
  for (const ap of listAirports()) {
    const sc = getOsmAirportScenery(ap.icao);
    assert.ok(sc, `${ap.icao} should have committed OSM scenery`);
    assert.ok(sc.buildings.length >= 10, `${ap.icao} buildings=${sc.buildings.length}`);
    assert.ok(sc.aprons.length >= 1, `${ap.icao} aprons=${sc.aprons.length}`);
    assert.ok(sc.taxiways.length >= 5, `${ap.icao} taxiways=${sc.taxiways.length}`);
    assert.ok(sc.buildings.length <= 250, `${ap.icao} building budget respected`);
  }
});

test('buildPrismGeometry produces exact Scene ENU bounds, +Y roof normals, and outward wall normals', () => {
  // Rectangle x=[10, 30], z=[20, 40], height=[0, 12]
  const ring = [[10, 20], [30, 20], [30, 40], [10, 40]];
  const geo = buildPrismGeometry(ring, 0, 12);
  assert.ok(geo);
  geo.computeBoundingBox();
  assert.deepEqual(
    [geo.boundingBox.min.x, geo.boundingBox.min.y, geo.boundingBox.min.z],
    [10, 0, 20],
  );
  assert.deepEqual(
    [geo.boundingBox.max.x, geo.boundingBox.max.y, geo.boundingBox.max.z],
    [30, 12, 40],
  );

  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const center = new THREE.Vector3(20, 6, 30);
  let roofCount = 0;
  let wallCount = 0;

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(norm, i);
    if (n.y > 0.9) {
      roofCount++;
      assert.equal(v.y, 12);
    } else {
      wallCount++;
      const outward = v.clone().sub(center);
      outward.y = 0;
      assert.ok(n.dot(outward) > 0, `wall normal must point outward at ${v.toArray()}`);
    }
  }
  assert.ok(roofCount >= 6);
  assert.ok(wallCount >= 24);
  geo.dispose();
});

test('pavement & centreline layers stay strictly beneath y=0 runways so intersections never z-fight', () => {
  assert.ok(OSM_TAXIWAY_Y < OSM_APRON_Y);
  assert.ok(OSM_APRON_Y < OSM_TAXI_CENTRELINE_Y);
  assert.ok(OSM_TAXI_CENTRELINE_Y < 0);

  const strip = buildPolylineRibbonGeometry([[0, 0], [100, 0], [150, 50]], 16, OSM_TAXIWAY_Y);
  assert.ok(strip);
  strip.computeBoundingBox();
  assert.ok(Math.abs(strip.boundingBox.min.y - OSM_TAXIWAY_Y) < 1e-6);
  assert.ok(Math.abs(strip.boundingBox.max.y - OSM_TAXIWAY_Y) < 1e-6);
  strip.dispose();

  const poly = buildFlatPolygonGeometry([[0, 0], [50, 0], [50, 50], [0, 50]], OSM_APRON_Y);
  assert.ok(poly);
  poly.dispose();
});

test('buildOsmSceneryGeometries compiles LOWI & OMDB into minimal merged geometries cleanly', () => {
  for (const icao of ['LOWI', 'OMDB', 'KHAF']) {
    const sc = getOsmAirportScenery(icao);
    const merged = buildOsmSceneryGeometries(sc);
    assert.ok(merged.pavement, `${icao} merged pavement exists`);
    assert.ok(merged.centreline, `${icao} merged centreline exists`);
    assert.ok(merged.hangar || merged.terminal || merged.other, `${icao} merged buildings exist`);
    for (const g of Object.values(merged)) g?.dispose();
  }

  const flattenSpecs = computeApronFlattenSpecs(getOsmAirportScenery('LOWI').aprons, 581.1);
  assert.ok(flattenSpecs.length >= 1);
  assert.equal(flattenSpecs[0].flatMslM, 581.1);
});

test('regional hipped roofs, commercial walls, and tree crowns compile cleanly with upward normals', () => {
  const roof = buildRoofGeometry([[0, 0], [12, 0], [12, 8], [0, 8]], 7.0, 2.0);
  assert.ok(roof);
  roof.computeBoundingBox();
  assert.equal(roof.boundingBox.min.y, 7.0);
  assert.equal(roof.boundingBox.max.y, 9.0);
  const norm = roof.getAttribute('normal');
  for (let i = 0; i < norm.count; i++) {
    assert.ok(norm.getY(i) > 0, 'all pitched roof face normals must point upward');
  }
  roof.dispose();

  const regionalGeos = buildOsmRegionalBuildingGeometries([
    { s: 0, r: 1, q: 0, y0: 0, y1: 7, ring: [[0, 0], [10, 0], [10, 8], [0, 8]] },
    { s: 1, r: 0, q: 2, y0: -2, y1: 24, ring: [[20, 0], [40, 0], [40, 20], [20, 20]] },
  ]);
  assert.ok(regionalGeos.townWalls);
  assert.ok(regionalGeos.terracottaRoofs);
  assert.ok(regionalGeos.commercialWalls);
  assert.ok(regionalGeos.slateRoofs);
  for (const g of Object.values(regionalGeos)) g?.dispose();

  const crown = buildTreeCrownGeometry();
  assert.ok(crown);
  crown.computeBoundingBox();
  assert.ok(crown.boundingBox.max.y > 10);
  crown.dispose();

  const nightGeos = buildOsmNightLightsGeometries({
    streetlights: [[10, 5.5, 20, 0], [50, 5.5, 80, 1]],
    obstructions: [[100, 45, 120]],
    buildings: [{ s: 1, r: 0, q: 2, y0: -2, y1: 35, ring: [[0, 0], [20, 0], [20, 20], [0, 20]] }],
  });
  assert.equal(nightGeos.streetlights.getAttribute('position').count, 2);
  assert.equal(nightGeos.streetlights.getAttribute('color').count, 2);
  assert.equal(nightGeos.obstructions.getAttribute('position').count, 1);
  nightGeos.streetlights.dispose();
  nightGeos.obstructions.dispose();
  nightGeos.windows?.dispose();
});

test('all 6 public/scenery/osm-regional-*.json files exist and contain slope-sampled buildings & trees', () => {
  for (const ap of listAirports()) {
    const p = resolve(process.cwd(), `public/scenery/osm-regional-${ap.icao.toLowerCase()}.json`);
    const data = JSON.parse(readFileSync(p, 'utf8'));
    assert.equal(data.icao, ap.icao);
    assert.ok(Array.isArray(data.buildings) && data.buildings.length > 0, `${ap.icao} regional buildings`);
    assert.ok(Array.isArray(data.trees), `${ap.icao} trees array`);
    for (const b of data.buildings.slice(0, 10)) {
      assert.ok(Number.isFinite(b.y0) && Number.isFinite(b.y1) && b.y1 > b.y0);
    }
  }
});
