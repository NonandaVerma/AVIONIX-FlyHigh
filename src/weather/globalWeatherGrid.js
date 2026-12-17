/**
 * GlobalWeatherGrid — the spatial structure the weather engine evaluates on.
 *
 * The aircraft is at an arbitrary point. Weather sources answer at points we
 * choose. Fetching "wherever the aeroplane happens to be" would mean a new,
 * uncacheable request every few seconds and a visible jump every time the
 * answer changed. Instead the world is divided into a fixed lat/lon lattice at
 * `GRID_STEP_DEG`, requests are only ever made FOR LATTICE NODES, and the
 * value at the aircraft is interpolated between the four surrounding nodes.
 *
 * Three consequences, all intended:
 *   - A node is requested once and reused for everything inside its cell and
 *     the three neighbouring cells. Along a route, each 0.5 degree of travel
 *     costs at most a couple of new nodes.
 *   - Because the lattice is fixed in space rather than relative to the
 *     aircraft, re-entering a cell is a cache hit, not a refetch.
 *   - Bilinear weights vary continuously across a cell and reach the node
 *     value exactly at a node, so crossing a cell boundary is smooth: both
 *     cells agree on the value along their shared edge.
 *
 * ── LONGITUDE WRAPPING ──
 * Node longitudes are normalised to [-180, 180). A cell straddling the
 * antimeridian has corners at, say, +179.5 and -180.0; `lonSpan()` measures
 * the short way round, so the interpolation weight is correct there and the
 * date line is not a wall. Verified by test.
 *
 * ── POLES ──
 * Latitude is clamped to +/-89.5 so a node is never requested at a pole, where
 * longitude is degenerate and models disagree. Documented limitation: weather
 * above 89.5 degrees latitude is evaluated as if at 89.5.
 */
import { GRID_STEP_DEG, GRID_TTL_MS, MAX_NEAREST_SUBSTITUTE_M, QUALITY } from './constants.js';
import { distanceMeters } from '../navigation/geo.js';
import { fetchColumns } from './providers/openMeteoProvider.js';

export const MAX_ABS_LAT = 89.5;

/** Normalise a longitude to [-180, 180). */
export function normaliseLon(lon) {
  let l = ((lon + 180) % 360 + 360) % 360 - 180;
  if (l === 180) l = -180;
  // Guard against -0 so node keys are stable strings.
  return l === 0 ? 0 : l;
}

/** Shortest signed longitude difference b - a, in [-180, 180). */
export function lonSpan(a, b) {
  return ((b - a + 540) % 360) - 180;
}

const snapDown = (v, step) => Math.floor(v / step + 1e-9) * step;

/** Stable key for a lattice node. Rounded so float noise cannot split a node. */
export const nodeKey = (latDeg, lonDeg) =>
  `${latDeg.toFixed(3)}:${normaliseLon(lonDeg).toFixed(3)}`;

/**
 * The four lattice nodes surrounding a position, with bilinear weights.
 *
 * Returns corners ordered SW, SE, NW, NE. Weights sum to 1. At a node the
 * corresponding weight is 1 and the others 0, so a node's own value is
 * reproduced exactly — the property that makes cell crossings continuous.
 */
export function cellCorners(latDeg, lonDeg, step = GRID_STEP_DEG) {
  const lat = Math.max(-MAX_ABS_LAT, Math.min(MAX_ABS_LAT, latDeg));
  const lon = normaliseLon(lonDeg);

  const lat0 = Math.max(-MAX_ABS_LAT, Math.min(MAX_ABS_LAT - step, snapDown(lat, step)));
  const lat1 = Math.min(MAX_ABS_LAT, lat0 + step);
  const lon0 = snapDown(lon, step);
  const lon1 = lon0 + step; // may exceed 180; normalised in the key only

  const fLat = lat1 > lat0 ? (lat - lat0) / (lat1 - lat0) : 0;
  const dLon = lonSpan(lon0, lon);
  const fLon = step > 0 ? Math.max(0, Math.min(1, dLon / step)) : 0;

  return [
    { latDeg: lat0, lonDeg: normaliseLon(lon0), weight: (1 - fLat) * (1 - fLon), corner: 'SW' },
    { latDeg: lat0, lonDeg: normaliseLon(lon1), weight: (1 - fLat) * fLon, corner: 'SE' },
    { latDeg: lat1, lonDeg: normaliseLon(lon0), weight: fLat * (1 - fLon), corner: 'NW' },
    { latDeg: lat1, lonDeg: normaliseLon(lon1), weight: fLat * fLon, corner: 'NE' },
  ];
}

export class GlobalWeatherGrid {
  /**
   * @param {object} opts
   * @param {import('./weatherCache.js').WeatherCache} opts.cache
   * @param {typeof fetchColumns} [opts.fetchColumnsImpl] injectable for tests
   */
  constructor({
    cache,
    fetchColumnsImpl = fetchColumns,
    step = GRID_STEP_DEG,
    ttlMs = GRID_TTL_MS,
    model = null,
    now = () => Date.now(),
  }) {
    this.cache = cache;
    this._fetchColumns = fetchColumnsImpl;
    this.step = step;
    this.ttlMs = ttlMs;
    this.model = model;
    this._now = now;
    /** Nodes currently being fetched, so a batch is never duplicated. */
    this._pending = new Map();
    this.lastError = null;
  }

  _key(lat, lon) { return `grid:${this.model ?? 'best'}:${nodeKey(lat, lon)}`; }

  /** Synchronous read of a node. Never fetches. */
  getNode(latDeg, lonDeg) {
    return this.cache.getCached(this._key(latDeg, lonDeg));
  }

  /**
   * Ensure the nodes around a position (and optionally some distance ahead)
   * are loaded. Safe to call every tick: nodes already fresh cost nothing, and
   * a node already being fetched is awaited rather than re-requested.
   *
   * @param {number} latDeg
   * @param {number} lonDeg
   * @param {object} [opts]
   * @param {Array<{latDeg:number, lonDeg:number}>} [opts.prefetch] extra points
   *   (e.g. a few minutes ahead on track) whose nodes should also be loaded.
   */
  async ensure(latDeg, lonDeg, { prefetch = [], signal = null } = {}) {
    const wanted = new Map();
    const add = (c) => {
      const k = this._key(c.latDeg, c.lonDeg);
      if (!wanted.has(k)) wanted.set(k, { latDeg: c.latDeg, lonDeg: c.lonDeg, key: k });
    };
    for (const c of cellCorners(latDeg, lonDeg, this.step)) add(c);
    for (const p of prefetch) {
      for (const c of cellCorners(p.latDeg, p.lonDeg, this.step)) add(c);
    }

    const missing = [];
    for (const n of wanted.values()) {
      if (this.cache.isFresh(n.key)) {
        // Counted explicitly: the grid reaches the cache through isFresh/set
        // rather than through cache.get(), so without this the cache's own
        // counters would report zero grid activity — and any test asserting
        // "weather is cached, not refetched" would be asserting nothing.
        this.cache.stats.hits++;
        continue;
      }
      if (this._pending.has(n.key)) continue;
      missing.push(n);
    }
    if (!missing.length) {
      // Still await anything already in flight for the four primary corners,
      // so a caller that awaits ensure() really does get data when it can.
      const inflight = [...wanted.values()]
        .map((n) => this._pending.get(n.key))
        .filter(Boolean);
      if (inflight.length) {
        this.cache.stats.deduped += inflight.length;
        await Promise.allSettled(inflight);
      }
      return;
    }

    // One HTTP request per batch of up to 8 nodes — Open-Meteo takes
    // comma-separated coordinates, so four corners plus a prefetch cell is a
    // single round trip rather than eight.
    const BATCH = 8;
    const batches = [];
    for (let i = 0; i < missing.length; i += BATCH) batches.push(missing.slice(i, i + BATCH));

    await Promise.allSettled(batches.map((batch) => this._loadBatch(batch, signal)));
  }

  async _loadBatch(batch, signal = null) {
    const promise = (async () => {
      // One batch == one HTTP request, however many nodes it carries.
      this.cache.stats.fetches++;
      this.cache.stats.gridNodesFetched = (this.cache.stats.gridNodesFetched ?? 0) + batch.length;
      const columns = await this._fetchColumns(
        batch.map((n) => ({ latDeg: n.latDeg, lonDeg: n.lonDeg })),
        { now: this._now, model: this.model, signal },
      );
      if (signal?.aborted) return columns;
      for (let i = 0; i < batch.length; i++) {
        // Store the node under the LATTICE coordinate we asked for, not the
        // provider's nearest-cell centre. Otherwise two aircraft positions
        // could resolve to the same provider cell but different keys and
        // refetch each other's data forever.
        this.cache.set(batch[i].key, { ...columns[i], nodeLatDeg: batch[i].latDeg, nodeLonDeg: batch[i].lonDeg }, this.ttlMs);
      }
      return columns;
    })();

    for (const n of batch) this._pending.set(n.key, promise);
    try {
      await promise;
      this.lastError = null;
    } catch (err) {
      if (!signal?.aborted) {
        this.lastError = err?.message ?? String(err);
        // Record the failure against each node so the cache's backoff applies
        // and an unreachable provider is not retried once a second.
        for (const n of batch) this.cache._noteFailure(n.key);
      }
    } finally {
      for (const n of batch) this._pending.delete(n.key);
    }
  }

  /**
   * The corner columns available for a position, with their weights
   * renormalised over whichever corners actually resolved.
   *
   * ── MISSING-DATA POLICY ──
   *  - All four corners present -> full bilinear interpolation.
   *  - Some present -> the available corners' weights are renormalised. This
   *    is still an interpolation of real model data, just a lopsided one, and
   *    is reported as such.
   *  - None present -> the nearest cached node ANYWHERE is offered, but only
   *    if it lies within MAX_NEAREST_SUBSTITUTE_M; the result is flagged
   *    `substituted` with its distance so the caller can label it honestly.
   *  - Nothing within that distance -> null, and the caller falls back to ISA.
   */
  resolve(latDeg, lonDeg) {
    const corners = cellCorners(latDeg, lonDeg, this.step);
    const resolved = [];
    let anyStale = false;

    for (const c of corners) {
      if (c.weight <= 0) continue;
      const hit = this.cache.getCached(this._key(c.latDeg, c.lonDeg));
      if (!hit?.value) continue;
      if (hit.status === 'stale') anyStale = true;
      resolved.push({ ...c, column: hit.value, status: hit.status, ageMs: hit.ageMs });
    }

    if (resolved.length) {
      const total = resolved.reduce((s, r) => s + r.weight, 0);
      for (const r of resolved) r.weight /= total;
      return {
        corners: resolved,
        complete: resolved.length === corners.filter((c) => c.weight > 0).length,
        stale: anyStale,
        substituted: false,
        quality: resolved.length === 1 && resolved[0].weight === 1
          ? QUALITY.FORECAST
          : QUALITY.INTERPOLATED,
      };
    }

    const nearest = this._nearestCached(latDeg, lonDeg);
    if (nearest) {
      return {
        corners: [{ ...nearest, weight: 1 }],
        complete: false,
        stale: nearest.status === 'stale',
        substituted: true,
        substituteDistanceM: nearest.distanceM,
        quality: QUALITY.FORECAST,
      };
    }
    return null;
  }

  /** Nearest cached node within the documented substitution radius. */
  _nearestCached(latDeg, lonDeg) {
    let best = null;
    for (const [key, entry] of this.cache._entries) {
      if (!key.startsWith('grid:') || !entry.value) continue;
      const col = entry.value;
      const d = distanceMeters(
        { latDeg, lonDeg },
        { latDeg: col.nodeLatDeg ?? col.latDeg, lonDeg: col.nodeLonDeg ?? col.lonDeg },
      );
      if (d > MAX_NEAREST_SUBSTITUTE_M) continue;
      if (!best || d < best.distanceM) {
        best = {
          latDeg: col.nodeLatDeg ?? col.latDeg,
          lonDeg: col.nodeLonDeg ?? col.lonDeg,
          column: col,
          distanceM: d,
          status: this.cache.getCached(key)?.status ?? 'fresh',
          corner: 'NEAREST',
        };
      }
    }
    return best;
  }
}
