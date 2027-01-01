/**
 * Curated real-world landmark registry across ALL 6 catalogue airports.
 *
 * Each landmark uses its real WGS84 coordinates and supports:
 *   1. Dropping a free CC-BY / public-domain `.glb` hero model directly into
 *      `public/models/landmarks/<file>` (replaces the procedural silhouette
 *      automatically with zero code edits).
 *   2. An immediate, recognizable procedural silhouette rendered by
 *      `Landmarks.jsx` whenever no custom `.glb` is present, so every airport
 *      feels geographically distinct out of the box.
 */

export const LANDMARKS = Object.freeze([
  // ── OMDB — Dubai ────────────────────────────────────────────────────────
  {
    id: 'burj-khalifa',
    airport: 'OMDB',
    name: 'Burj Khalifa',
    kind: 'spire-tower',
    file: '/models/landmarks/burj-khalifa.glb',
    latDeg: 25.1972,
    lonDeg: 55.2744,
    elevOffsetM: 0,
    rotationDeg: 0,
    scale: 1,
    beaconHeightM: 828,
  },
  {
    id: 'burj-al-arab',
    airport: 'OMDB',
    name: 'Burj Al Arab',
    kind: 'sail-hotel',
    file: '/models/landmarks/burj-al-arab.glb',
    latDeg: 25.1412,
    lonDeg: 55.1852,
    elevOffsetM: 0,
    rotationDeg: 35,
    scale: 1,
    beaconHeightM: 321,
  },
  {
    id: 'dubai-frame',
    airport: 'OMDB',
    name: 'Dubai Frame',
    kind: 'golden-frame',
    file: '/models/landmarks/dubai-frame.glb',
    latDeg: 25.2355,
    lonDeg: 55.3003,
    elevOffsetM: 0,
    rotationDeg: 18,
    scale: 1,
    beaconHeightM: 150,
  },
  {
    id: 'museum-of-the-future',
    airport: 'OMDB',
    name: 'Museum of the Future',
    kind: 'torus-museum',
    file: '/models/landmarks/museum-of-the-future.glb',
    latDeg: 25.2192,
    lonDeg: 55.2819,
    elevOffsetM: 0,
    rotationDeg: 45,
    scale: 1,
    beaconHeightM: 77,
  },

  // ── KHAF — Half Moon Bay (Coastal California) ───────────────────────────
  {
    id: 'pillar-point-radome',
    airport: 'KHAF',
    name: 'Pillar Point Radar Dome',
    kind: 'radome',
    file: '/models/landmarks/pillar-point-radome.glb',
    latDeg: 37.4981,
    lonDeg: -122.4995,
    elevOffsetM: 52,
    rotationDeg: 0,
    scale: 1,
    beaconHeightM: 34,
  },
  {
    id: 'point-montara-lighthouse',
    airport: 'KHAF',
    name: 'Point Montara Lighthouse',
    kind: 'lighthouse',
    file: '/models/landmarks/point-montara-lighthouse.glb',
    latDeg: 37.5364,
    lonDeg: -122.5194,
    elevOffsetM: 8,
    rotationDeg: 0,
    scale: 1,
    beaconHeightM: 22,
  },
  {
    id: 'golden-gate-bridge',
    airport: 'KHAF',
    name: 'Golden Gate Bridge',
    kind: 'suspension-bridge',
    file: '/models/landmarks/golden-gate-bridge.glb',
    latDeg: 37.8199,
    lonDeg: -122.4783,
    elevOffsetM: 0,
    rotationDeg: 0,
    scale: 1,
    beaconHeightM: 227,
  },

  // ── KSQL — San Carlos (Silicon Valley / Bay) ────────────────────────────
  {
    id: 'san-mateo-bridge',
    airport: 'KSQL',
    name: 'San Mateo–Hayward Bridge',
    kind: 'arch-bridge',
    file: '/models/landmarks/san-mateo-bridge.glb',
    latDeg: 37.5858,
    lonDeg: -122.2533,
    elevOffsetM: 0,
    rotationDeg: 18,
    scale: 1,
    beaconHeightM: 42,
  },
  {
    id: 'redwood-shores-towers',
    airport: 'KSQL',
    name: 'Redwood Shores Campus Towers',
    kind: 'twin-glass',
    file: '/models/landmarks/redwood-shores-towers.glb',
    latDeg: 37.5305,
    lonDeg: -122.2625,
    elevOffsetM: 0,
    rotationDeg: 0,
    scale: 1,
    beaconHeightM: 68,
  },

  // ── KPAO — Palo Alto (Stanford / South Bay) ─────────────────────────────
  {
    id: 'hoover-tower',
    airport: 'KPAO',
    name: 'Stanford Hoover Tower',
    kind: 'campanile',
    file: '/models/landmarks/hoover-tower.glb',
    latDeg: 37.4276,
    lonDeg: -122.1670,
    elevOffsetM: 12,
    rotationDeg: 0,
    scale: 1,
    beaconHeightM: 87,
  },
  {
    id: 'dumbarton-bridge',
    airport: 'KPAO',
    name: 'Dumbarton Bridge',
    kind: 'arch-bridge',
    file: '/models/landmarks/dumbarton-bridge.glb',
    latDeg: 37.5045,
    lonDeg: -122.1205,
    elevOffsetM: 0,
    rotationDeg: -22,
    scale: 1,
    beaconHeightM: 38,
  },

  // ── LOWI — Innsbruck (Tyrolean Alps) ────────────────────────────────────
  {
    id: 'bergisel-ski-jump',
    airport: 'LOWI',
    name: 'Bergisel Ski Jump',
    kind: 'ski-jump',
    file: '/models/landmarks/bergisel-ski-jump.glb',
    latDeg: 47.2491,
    lonDeg: 11.3996,
    elevOffsetM: 145,
    rotationDeg: 15,
    scale: 1,
    beaconHeightM: 50,
  },

  // ── EGHI — Southampton (UK Port & Solent) ───────────────────────────────
  {
    id: 'itchen-bridge',
    airport: 'EGHI',
    name: 'Itchen Bridge',
    kind: 'arch-bridge',
    file: '/models/landmarks/itchen-bridge.glb',
    latDeg: 50.8962,
    lonDeg: -1.3847,
    elevOffsetM: 0,
    rotationDeg: 8,
    scale: 1,
    beaconHeightM: 32,
  },
  {
    id: 'southampton-port-cranes',
    airport: 'EGHI',
    name: 'Southampton Container Port Cranes',
    kind: 'port-cranes',
    file: '/models/landmarks/southampton-port-cranes.glb',
    latDeg: 50.9035,
    lonDeg: -1.4395,
    elevOffsetM: 0,
    rotationDeg: -15,
    scale: 1,
    beaconHeightM: 68,
  },
  {
    id: 'spinnaker-tower',
    airport: 'EGHI',
    name: 'Spinnaker Tower',
    kind: 'sail-hotel',
    file: '/models/landmarks/spinnaker-tower.glb',
    latDeg: 50.7955,
    lonDeg: -1.1086,
    elevOffsetM: 0,
    rotationDeg: 0,
    scale: 0.55,
    beaconHeightM: 170,
  },
]);

export function getLandmarksForAirport(icao) {
  if (!icao) return [];
  const key = icao.trim().toUpperCase();
  return LANDMARKS.filter((l) => l.airport === key);
}
