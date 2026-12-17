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
 *   2. EOX Sentinel-2 Cloudless 2016 (`eox-s2-2016`)
 *      - Layer ID : `s2cloudless_3857` (verified in WMTSCapabilities.xml; note that
 *        the layer ID `s2cloudless-2016_3857` returns HTTP 404 while `s2cloudless_3857`
 *        serves the 2016 CC BY 4.0 release with HTTP 200)
 *      - Coverage : Global (used for non-CONUS locations such as EGHI)
 *      - Native   : ~10 m/px (`levels: 16`, z0..z15 — noticeably coarser than NAIP
 *        at runway close-up; not photorealistic)
 *      - Licence  : Creative Commons Attribution 4.0 International (CC BY 4.0)
 *        "Sentinel-2 cloudless - https://s2maps.eu by EOX IT Services GmbH
 *        (Contains modified Copernicus Sentinel data 2016)"
 *
 *   3. Terrain-only fallback (`terrain-only`)
 *      - Rendered via shaded bare AWS Terrarium elevation mesh when an external
 *        imagery service fails reachability checks or is unavailable.
 */

export const CONUS_BBOX = Object.freeze({
  minLat: 24.0,
  maxLat: 49.5,
  minLon: -125.5,
  maxLon: -66.5,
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

/** Check whether coordinates sit inside the contiguous United States NAIP footprint. */
export function isWithinConus(coord) {
  const lat = coord?.latDeg;
  const lon = coord?.lonDeg;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  return (
    lat >= CONUS_BBOX.minLat
    && lat <= CONUS_BBOX.maxLat
    && lon >= CONUS_BBOX.minLon
    && lon <= CONUS_BBOX.maxLon
  );
}

/**
 * Select the appropriate imagery provider metadata for an airport coordinate.
 * Selection depends ONLY on coverage and reachability mode — never on the
 * elevation source (`TerrariumMeshPlugin`).
 */
export function selectImageryProvider(airport, { preferTerrainOnly = false } = {}) {
  if (preferTerrainOnly) return IMAGERY_PROVIDERS.TERRAIN_ONLY;
  return isWithinConus(airport) ? IMAGERY_PROVIDERS.USGS_NAIP : IMAGERY_PROVIDERS.EOX_S2_2016;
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
