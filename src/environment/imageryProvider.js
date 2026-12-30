/**
 * Geographic aerial-imagery provider selection for RealTerrain.jsx.
 *
 * Deliberately decoupled from the elevation source (`AWS Terrarium`, global):
 * changing the aerial imagery overlay (or disabling it in terrain-only fallback)
 * does not alter the terrain mesh or coordinate frame.
 *
 * ── Sources, coverage, resolution & licences ──
 *   1. USGS NAIP (`usgs-naip`)
 *      - Coverage : Contiguous US (CONUS) only
 *      - Native   : ~1 m/px (`z <= 16`)
 *      - Licence  : Public Domain (USGS / USDA NAIP), zero API key
 *
 *   2. basemap.at Austria Orthophoto (`basemap-at-ortho`)
 *      - Coverage : Austria (`WGS84BoundingBox` from WMTSCapabilities.xml)
 *      - Native   : ~0.3 m/px (capped at `z <= 17`, ~0.8 m/px at 47.26°N, matching
 *        CONUS NAIP without z18–z20 tile explosion; out-of-coverage/z0 tiles fall
 *        back cleanly to `EOX_S2_2016`)
 *      - Licence  : Creative Commons Attribution 4.0 International (CC BY 4.0)
 *
 *   3. EOX Sentinel-2 Cloudless 2016 (`eox-s2-2016`)
 *      - Layer ID : `s2cloudless_3857` (verified in WMTSCapabilities.xml; note that
 *        the layer ID `s2cloudless-2016_3857` returns HTTP 404 while `s2cloudless_3857`
 *        serves the 2016 CC BY 4.0 release with HTTP 200)
 *      - Coverage : Global (used for non-CONUS/non-Austria locations such as EGHI, OMDB)
 *      - Native   : ~10 m/px (`levels: 16`, z0..z15 — noticeably coarser than NAIP
 *        at runway close-up; not photorealistic)
 *      - Licence  : Creative Commons Attribution 4.0 International (CC BY 4.0)
 *        "Sentinel-2 cloudless - https://s2maps.eu by EOX IT Services GmbH
 *        (Contains modified Copernicus Sentinel data 2016)"
 *
 *   4. Terrain-only fallback (`terrain-only`)
 *      - Rendered via shaded bare AWS Terrarium elevation mesh when an external
 *        imagery service fails reachability checks or is unavailable.
 */

export const CONUS_BBOX = Object.freeze({
  minLat: 24.0,
  maxLat: 49.5,
  minLon: -125.5,
  maxLon: -66.5,
});

export const AUSTRIA_BBOX = Object.freeze({
  minLat: 46.35877,
  maxLat: 49.037872,
  minLon: 8.782379,
  maxLon: 17.5,
});

export const IMAGERY_PROVIDERS = Object.freeze({
  USGS_NAIP: Object.freeze({
    id: 'usgs-naip',
    label: 'USGS NAIP Orthoimagery',
    url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 16,
    approxResolutionM: 1,
    coverage: 'CONUS only',
    license: 'Public domain (USGS / USDA NAIP)',
    attribution: 'USGS The National Map: Orthoimagery (Public domain)',
  }),
  BASEMAP_AT: Object.freeze({
    id: 'basemap-at-ortho',
    label: 'basemap.at Austria Orthophoto (~0.8 m)',
    url: 'https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg',
    fallbackUrl: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg',
    fallbackMaxZoom: 15,
    maxZoom: 17,
    approxResolutionM: 0.8,
    coverage: 'Austria (basemap.at)',
    license: 'CC BY 4.0',
    attribution: 'basemap.at — Österreich Orthofoto 30cm (CC BY 4.0)',
  }),
  EOX_S2_2016: Object.freeze({
    id: 'eox-s2-2016',
    label: 'EOX Sentinel-2 Cloudless (2016)',
    url: 'https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg',
    maxZoom: 15,
    approxResolutionM: 10,
    coverage: 'Global (~10 m native)',
    license: 'CC BY 4.0',
    attribution: 'Sentinel-2 cloudless - https://s2maps.eu by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016)',
  }),
  TERRAIN_ONLY: Object.freeze({
    id: 'terrain-only',
    label: 'Shaded Elevation Only (No Aerial Overlay)',
    url: null,
    maxZoom: 0,
    approxResolutionM: null,
    coverage: 'Global (DEM only)',
    license: 'Open data (AWS Terrarium)',
    attribution: 'AWS Open Data Terrain Tiles',
  }),
});

function withinBbox(coord, bbox) {
  const lat = coord?.latDeg;
  const lon = coord?.lonDeg;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  return (
    lat >= bbox.minLat
    && lat <= bbox.maxLat
    && lon >= bbox.minLon
    && lon <= bbox.maxLon
  );
}

/** Check whether coordinates sit inside the contiguous United States NAIP footprint. */
export function isWithinConus(coord) {
  return withinBbox(coord, CONUS_BBOX);
}

/** Check whether coordinates sit inside the Austria `basemap.at` orthophoto footprint. */
export function isWithinAustria(coord) {
  return withinBbox(coord, AUSTRIA_BBOX);
}

/**
 * Resolve an out-of-coverage or `z0` regional tile URL to the global fallback
 * template when zoom is within `fallbackMaxZoom`.
 */
export function resolveFallbackTileUrl(provider, failedUrl) {
  if (!provider?.fallbackUrl || !failedUrl) return null;
  const m = String(failedUrl).match(/\/(\d+)\/(\d+)\/(\d+)\.[a-z0-9]+(?:\?.*)?$/i);
  if (!m) return null;
  const z = Number(m[1]);
  const y = m[2];
  const x = m[3];
  const maxFb = Number.isFinite(provider.fallbackMaxZoom) ? provider.fallbackMaxZoom : 15;
  if (z > maxFb) return null;
  return provider.fallbackUrl
    .replace('{z}', String(z))
    .replace('{y}', y)
    .replace('{x}', x);
}

/**
 * Select the appropriate imagery provider metadata for an airport coordinate.
 * Selection depends ONLY on coverage and reachability mode — never on the
 * elevation source (`TerrariumMeshPlugin`).
 */
export function selectImageryProvider(airport, { preferTerrainOnly = false } = {}) {
  if (preferTerrainOnly) return IMAGERY_PROVIDERS.TERRAIN_ONLY;
  if (isWithinConus(airport)) return IMAGERY_PROVIDERS.USGS_NAIP;
  if (isWithinAustria(airport)) return IMAGERY_PROVIDERS.BASEMAP_AT;
  return IMAGERY_PROVIDERS.EOX_S2_2016;
}

/** Convert geodetic WGS84 coordinates to Web Mercator slippy-map tile `(x, y)` at zoom `z`. */
export function latLonToTileXY(latDeg, lonDeg, z) {
  const n = 2 ** z;
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, latDeg));
  const latRad = (clampedLat * Math.PI) / 180;
  const x = Math.max(0, Math.min(n - 1, Math.floor(((lonDeg + 180) / 360) * n)));
  const y = Math.max(
    0,
    Math.min(
      n - 1,
      Math.floor(((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n),
    ),
  );
  return { x, y, z };
}

/** Build a concrete probe URL for a given provider + airport coordinate. */
export function sampleTileUrlFor(provider, airport, zoom = 13) {
  if (!provider?.url || !Number.isFinite(airport?.latDeg) || !Number.isFinite(airport?.lonDeg)) {
    return null;
  }
  const z = Math.min(zoom, provider.maxZoom || zoom);
  const { x, y } = latLonToTileXY(airport.latDeg, airport.lonDeg, z);
  return provider.url
    .replace('{z}', String(z))
    .replace('{x}', String(x))
    .replace('{y}', String(y));
}

const _probeCache = new Map();

/**
 * Verify that an external imagery endpoint answers cleanly before committing the
 * tile overlay. Falls back cleanly to `TERRAIN_ONLY` when offline/unreachable.
 */
export async function probeImageryProvider(provider, airport, {
  fetchImpl = globalThis.fetch, timeoutMs = 12000, signal = null,
} = {}) {
  if (signal?.aborted) return { ok: false, aborted: true, provider: IMAGERY_PROVIDERS.TERRAIN_ONLY, status: 0 };
  if (!provider?.url) return { ok: true, provider, status: null };
  if (typeof fetchImpl !== 'function') return { ok: true, provider, status: null };

  const url = sampleTileUrlFor(provider, airport, 13);
  if (!url) return { ok: false, provider: IMAGERY_PROVIDERS.TERRAIN_ONLY, status: null };

  const useCache = fetchImpl === globalThis.fetch;
  const cacheKey = `${provider.id}:${url}`;
  if (useCache && _probeCache.has(cacheKey)) {
    return _probeCache.get(cacheKey);
  }

  const runProbe = async () => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const onExternalAbort = () => controller?.abort();
    if (signal && controller) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      const res = await fetchImpl(url, { method: 'GET', signal: controller?.signal });
      if (signal?.aborted) return { ok: false, aborted: true, provider: IMAGERY_PROVIDERS.TERRAIN_ONLY, status: 0 };
      if (res.ok) return { ok: true, provider, status: res.status };
      return { ok: false, provider: IMAGERY_PROVIDERS.TERRAIN_ONLY, status: res.status };
    } catch {
      return {
        ok: false,
        aborted: Boolean(signal?.aborted),
        provider: IMAGERY_PROVIDERS.TERRAIN_ONLY,
        status: 0,
      };
    } finally {
      if (timer) clearTimeout(timer);
      if (signal && controller) signal.removeEventListener('abort', onExternalAbort);
    }
  };

  if (!useCache) return runProbe();

  const promise = runProbe().then((result) => {
    if (!result.ok || result.aborted) _probeCache.delete(cacheKey);
    return result;
  });
  _probeCache.set(cacheKey, promise);
  return promise;
}
