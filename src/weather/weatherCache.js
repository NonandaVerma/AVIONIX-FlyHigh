/**
 * WeatherCache — freshness, deduplication, stale-serving and failure memory.
 *
 * This module is the reason the simulator can fly for an hour across a
 * continent on a few dozen HTTP requests. Four behaviours, each of which
 * exists because of a specific failure mode:
 *
 *  1. TTL. An entry younger than its TTL is returned without a network call.
 *     Without this, a 1 Hz engine tick would be a 1 Hz fetch.
 *  2. In-flight deduplication. Two callers asking for the same key while a
 *     request is open share the one promise. Without this, the four corners of
 *     a grid cell crossing would each kick off their own duplicate fetch.
 *  3. Stale-while-error. A failed refresh does not delete good data; the old
 *     value keeps being served, relabelled STALE, until it truly expires.
 *     A simulator that loses its weather because one request timed out is
 *     worse than one flying slightly old weather and saying so.
 *  4. Failure backoff. A key that just failed is not retried immediately.
 *     Without this, an unreachable provider is hammered once per tick.
 *
 * Nothing here knows what weather is. It caches opaque values by string key.
 */
import { STALE_AFTER_MS, EXPIRE_AFTER_MS } from './constants.js';

/** Backoff after consecutive failures: 5 s, 15 s, 45 s, capped at 2 min. */
const BACKOFF_MS = [5000, 15000, 45000, 120000];

export class WeatherCache {
  /**
   * @param {object} [opts]
   * @param {() => number} [opts.now] injectable clock, for tests
   * @param {number} [opts.maxEntries] LRU bound; a long flight would otherwise
   *   accumulate a grid cell per 0.5 degrees crossed, forever.
   */
  constructor({ now = () => Date.now(), maxEntries = 512 } = {}) {
    this._now = now;
    this._maxEntries = maxEntries;
    /** key -> {value, storedAt, ttlMs, failures, nextRetryAt} */
    this._entries = new Map();
    /** key -> Promise, for in-flight deduplication */
    this._inflight = new Map();
    this.stats = { hits: 0, misses: 0, deduped: 0, fetches: 0, failures: 0, staleServes: 0 };
  }

  /** Age of an entry in ms, or Infinity if absent. */
  ageOf(key) {
    const e = this._entries.get(key);
    return e ? this._now() - e.storedAt : Infinity;
  }

  /** The raw entry, regardless of freshness. Null if absent or expired. */
  peek(key) {
    const e = this._entries.get(key);
    if (!e) return null;
    if (this._now() - e.storedAt > EXPIRE_AFTER_MS) {
      this._entries.delete(key);
      return null;
    }
    return e;
  }

  /** True when a cached value exists and is still inside its TTL. */
  isFresh(key) {
    const e = this.peek(key);
    return !!e && this._now() - e.storedAt <= e.ttlMs;
  }

  /** True when a cached value exists but is older than the staleness budget. */
  isStale(key) {
    const e = this.peek(key);
    return !!e && this._now() - e.storedAt > STALE_AFTER_MS;
  }

  set(key, value, ttlMs) {
    this._entries.delete(key); // re-insert so Map iteration order is LRU
    this._entries.set(key, {
      value, storedAt: this._now(), ttlMs, failures: 0, nextRetryAt: 0,
    });
    this._evict();
  }

  _evict() {
    while (this._entries.size > this._maxEntries) {
      const oldest = this._entries.keys().next().value;
      this._entries.delete(oldest);
    }
  }

  /**
   * @param {string} key
   * @param {string|null} [reason] why it failed, REMEMBERED so that a later
   *   request suppressed by backoff can still say what originally went wrong.
   *   Reporting a bare "backoff" tells the user only that we gave up, not why,
   *   which is useless exactly when they are trying to diagnose a dead
   *   provider.
   */
  _noteFailure(key, reason = null) {
    this.stats.failures++;
    const e = this._entries.get(key);
    const failures = (e?.failures ?? 0) + 1;
    const backoff = BACKOFF_MS[Math.min(failures - 1, BACKOFF_MS.length - 1)];
    const nextRetryAt = this._now() + backoff;
    if (e) {
      e.failures = failures;
      e.nextRetryAt = nextRetryAt;
      e.lastError = reason ?? e.lastError ?? null;
    } else {
      // Remember the failure even with no value, so backoff applies to a key
      // that has never succeeded. Marked with value===undefined.
      this._entries.set(key, {
        value: undefined, storedAt: this._now(), ttlMs: 0, failures, nextRetryAt,
        lastError: reason ?? null,
      });
    }
  }

  _inBackoff(key) {
    const e = this._entries.get(key);
    return !!e && e.nextRetryAt > this._now();
  }

  /**
   * The main entry point: return a cached value, or fetch and cache one.
   *
   * @param {string} key
   * @param {() => Promise<any>} loader
   * @param {number} ttlMs
   * @returns {Promise<{value:any, status:'fresh'|'stale'|'missing', ageMs:number}>}
   *   `status` is the caller's cue for how to label the data. `value` is null
   *   only when nothing usable exists at all.
   */
  async get(key, loader, ttlMs, { signal = null } = {}) {
    const entry = this.peek(key);

    if (entry && entry.value !== undefined && this._now() - entry.storedAt <= entry.ttlMs) {
      this.stats.hits++;
      return this._result(entry);
    }

    const pending = this._inflight.get(key);
    if (pending) {
      this.stats.deduped++;
      return pending;
    }

    // A recent failure: serve whatever we still have rather than retrying now.
    if (this._inBackoff(key)) {
      if (entry && entry.value !== undefined) {
        this.stats.staleServes++;
        return this._result(entry, true);
      }
      const failed = this._entries.get(key);
      const since = failed?.nextRetryAt != null
        ? Math.max(0, Math.round((failed.nextRetryAt - this._now()) / 1000))
        : null;
      return {
        value: null,
        status: 'missing',
        ageMs: Infinity,
        // Carry the ORIGINAL failure through, not just the fact of backing off.
        error: failed?.lastError
          ? `${failed.lastError} (retrying in ${since ?? '?'} s, ${failed.failures} failure(s))`
          : 'backoff',
      };
    }

    this.stats.misses++;
    const promise = (async () => {
      try {
        this.stats.fetches++;
        const value = await loader();
        this.set(key, value, ttlMs);
        return this._result(this._entries.get(key));
      } catch (err) {
        if (signal?.aborted) {
          return { value: null, status: 'missing', ageMs: Infinity, aborted: true, error: 'aborted' };
        }
        this._noteFailure(key, err?.message ?? String(err));
        const old = this._entries.get(key);
        if (old && old.value !== undefined) {
          this.stats.staleServes++;
          return { ...this._result(old, true), error: err?.message ?? String(err) };
        }
        return {
          value: null, status: 'missing', ageMs: Infinity, error: err?.message ?? String(err),
        };
      } finally {
        this._inflight.delete(key);
      }
    })();

    this._inflight.set(key, promise);
    return promise;
  }

  _result(entry, forceStale = false) {
    const ageMs = this._now() - entry.storedAt;
    const status = forceStale || ageMs > STALE_AFTER_MS ? 'stale' : 'fresh';
    return { value: entry.value, status, ageMs };
  }

  /** Synchronous read for the render/telemetry path. Never triggers a fetch. */
  getCached(key) {
    const e = this.peek(key);
    if (!e || e.value === undefined) return null;
    return this._result(e);
  }

  clear() { this._entries.clear(); this._inflight.clear(); }

  get size() { return this._entries.size; }
}
