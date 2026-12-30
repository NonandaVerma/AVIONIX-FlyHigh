/**
 * Main-thread half of the simulation runtime.
 *
 * Owns the worker, keeps the last two telemetry snapshots, and exposes an
 * INTERPOLATED view for rendering. Deliberately NOT a React store: renderers
 * read `client.current` inside useFrame at display rate, so 120 Hz telemetry
 * never triggers a React re-render. Only discrete events reach Zustand.
 *
 * See docs/architecture/simulation-data-flow.md
 */
import { T, INTERPOLATED, CONTROL_DEFAULTS, ENVIRONMENT_DEFAULTS } from '../telemetry.js';
import { wrap2Pi } from '../../utils/units.js';

/** Shortest-path angular interpolation — stops heading jumping at the 0/360 seam. */
function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= 2 * Math.PI;
  while (d < -Math.PI) d += 2 * Math.PI;
  return a + d * t;
}
const ANGULAR = new Set([T.HEADING, T.PITCH, T.BANK, T.LAT, T.LON]);

export class SimulationClient {
  constructor() {
    this.worker = null;
    this.ready = false;
    this.error = null;

    /** Latest and previous raw snapshots from the worker. */
    this.latest = new Float64Array(T.LENGTH);
    this.previous = new Float64Array(T.LENGTH);
    /** Interpolated view — what renderers should read. */
    this.current = new Float64Array(T.LENGTH);

    this.alpha = 0;
    this.stepCount = 0;
    this.worstStepMs = 0;
    this.telemetryRate = 0;

    this.controls = { ...CONTROL_DEFAULTS };
    /**
     * Last environment sent to the FDM. Mirrors `controls`: a plain record of
     * what was dispatched, never a source of truth about the atmosphere — for
     * that, read what JSBSim reports back in T.WIND_*, T.OAT and T.AMBIENT_PRESSURE.
     */
    this.environment = { ...ENVIRONMENT_DEFAULTS };
    this._dirty = false;
    this._listeners = new Set();
    this._lastMessageAt = 0;
    this._currentLoadId = 0;
  }

  /** @param {(event: string, value: any) => void} fn */
  onEvent(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }
  _emit(event, value) {
    for (const fn of this._listeners) fn(event, value);
  }

  async start(startPosition, loadId = 0) {
    // Idempotent: React StrictMode mounts effects twice in development, and a
    // second FDM worker would be a second authoritative aircraft state.
    if (this.worker) return;
    this._currentLoadId = loadId;
    this.ready = false;
    this.error = null;

    this.worker = new Worker(new URL('../workers/fdm.worker.js', import.meta.url), {
      type: 'module',
    });

    this.worker.onmessage = ({ data }) => {
      switch (data.type) {
        case 'ready':
          if (data.loadId != null && data.loadId !== this._currentLoadId) return;
          this.ready = true;
          // Which JSBSim configuration actually loaded. Reported by the worker
          // rather than assumed by the client, so a verification run can prove
          // what it measured instead of trusting a URL parameter.
          this.aircraft = data.aircraft ?? null;
          this.latest.set(data.telemetry);
          this.previous.set(data.telemetry);
          this.current.set(data.telemetry);
          this._emit('ready', true);
          this.worker.postMessage({ type: 'start' });
          break;

        case 'relocated':
          // Strict generation check immediately before committing relocated telemetry.
          if (data.loadId != null && data.loadId !== this._currentLoadId) return;
          this.latest.set(data.telemetry);
          this.previous.set(data.telemetry);
          this.current.set(data.telemetry);
          this.ready = true;
          this.worker.postMessage({ type: 'start' });
          this._emit('relocated', { loadId: data.loadId, origin: data.origin });
          this._emit('ready', true);
          break;

        case 'telemetry': {
          // Discard pre-relocation batches that were already in transit.
          if (!this.ready) return;
          this.previous.set(this.latest);
          this.latest.set(data.buffer);
          this.alpha = data.alpha;
          this.stepCount = data.stepCount;
          this.worstStepMs = data.worstStepMs;
          const now = performance.now();
          // Guard dt: two batches can land in the same millisecond, and
          // 1000/0 poisons the running average with Infinity permanently.
          const dt = now - this._lastMessageAt;
          if (this._lastMessageAt && dt > 0.01) {
            this.telemetryRate = this.telemetryRate * 0.9 + (1000 / dt) * 0.1;
          }
          this._lastMessageAt = now;
          break;
        }

        case 'event':
          this._emit(data.event, data.value);
          break;

        case 'probe':
          this._probeResolve?.(data);
          break;

        /*
          The worker is the AUTHORITY on which failures are active, not the UI.

          The panel renders from this echo rather than from what it just sent,
          so a failure key the model rejected can never appear switched on in
          the cockpit while being gated by nothing — the one way a failure
          system can lie to an instructor.
        */
        case 'failures':
          this.failures = data.active;
          this._emit('failures', data);
          break;

        case 'error':
          this.error = data.message;
          console.error('[FDM worker]', data.message, data.stack);
          this._emit('error', data.message);
          break;
      }
    };

    // `?aircraft=<id>` selects an alternative JSBSim configuration. This is a
    // VERIFICATION hook, not a user feature: it exists so a candidate config
    // can be measured against production on identical code. Omitted, the
    // worker loads its production default.
    const requested = typeof location !== 'undefined'
      ? new URLSearchParams(location.search).get('aircraft')
      : null;
    this.worker.postMessage({
      type: 'init',
      payload: startPosition,
      aircraft: requested || undefined,
      loadId,
    });
  }

  /**
   * Relocate the running JSBSim worker to a new airport start position without
   * reloading the WASM binary or aircraft XMLs. Stale responses carrying an
   * earlier `loadId` are discarded before telemetry state commits.
   */
  async relocate(startPosition, loadId) {
    this._currentLoadId = loadId;
    if (!this.worker) return this.start(startPosition, loadId);
    this.ready = false;
    this.error = null;
    this.controls = { ...CONTROL_DEFAULTS };
    this._dirty = false;
    this.worker.postMessage({ type: 'pause' });
    this.worker.postMessage({ type: 'relocate', payload: startPosition, loadId });
  }

  /**
   * Advance the interpolated view. Call once per rendered frame, before anything
   * reads `current`.
   */
  update() {
    const t = this.alpha;
    const cur = this.current;
    cur.set(this.latest);
    for (let i = 0; i < INTERPOLATED.length; i++) {
      const slot = INTERPOLATED[i];
      const a = this.previous[slot];
      const b = this.latest[slot];
      cur[slot] = ANGULAR.has(slot) ? lerpAngle(a, b, t) : a + (b - a) * t;
    }
    cur[T.HEADING] = wrap2Pi(cur[T.HEADING]);
    return cur;
  }

  /** Queue control changes; flushed once per frame to avoid message spam. */
  setControls(partial) {
    let changed = false;
    for (const k in partial) {
      if (this.controls[k] !== partial[k]) {
        this.controls[k] = partial[k];
        changed = true;
      }
    }
    if (changed) this._dirty = true;
  }

  /**
   * Push environmental conditions to the FDM worker.
   *
   * Called by the weather engine at most twice a second (see
   * ENVIRONMENT_PUSH_MS), never from a render frame. Sent immediately rather
   * than queued to the frame flush, because unlike a control input an
   * environment update is already rate-limited at its source and has no
   * per-frame component.
   */
  setEnvironment(partial) {
    let changed = false;
    for (const k in partial) {
      if (this.environment[k] !== partial[k]) {
        this.environment[k] = partial[k];
        changed = true;
      }
    }
    if (!changed || !this.worker) return;
    this.worker.postMessage({ type: 'environment', payload: this.environment });
  }

  flushControls() {
    if (!this._dirty || !this.worker) return;
    this._dirty = false;
    this.worker.postMessage({ type: 'controls', payload: this.controls });
  }

  /** Read arbitrary JSBSim properties. Debugging only — not a render path. */
  probe(keys) {
    return new Promise((resolve) => {
      this._probeResolve = resolve;
      this.worker?.postMessage({ type: 'probe', payload: keys });
    });
  }

  /**
   * Inject or clear failures.
   *
   * Fire-and-forget: the worker echoes the state it actually adopted back as
   * a `failures` event, and that echo is what the UI renders. Nothing here
   * assumes the request was honoured.
   *
   * @param {object} map `{ engineFailure: true, alternator: false, ... }`
   */
  setFailures(map) { this.worker?.postMessage({ type: 'failures', payload: map }); }

  /** Everything healthy again — the instructor's panic button. */
  clearFailures() { this.worker?.postMessage({ type: 'failures', payload: { clearAll: true } }); }

  pause() { this.worker?.postMessage({ type: 'pause' }); }
  resume() { this.worker?.postMessage({ type: 'start' }); }
  reset() { this.worker?.postMessage({ type: 'reset' }); }
  dispose() { this.worker?.terminate(); this.worker = null; }
}

/** One instance for the app. */
export const simulation = new SimulationClient();
