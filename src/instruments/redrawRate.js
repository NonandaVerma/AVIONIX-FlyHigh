/**
 * How often instrument canvases are repainted, and why it is not every frame.
 *
 * ── The measurement that motivated this ──
 * Attributing the cockpit's frame cost (scripts/perf-cockpit.mjs, and the
 * ?no-screens / ?no-dials experiment switches) gave:
 *
 *     baseline                     27.0 FPS
 *     glass screens not redrawn    37.5 FPS
 *     standby dials not redrawn    28.3 FPS
 *     neither redrawn              44.8 FPS
 *
 * Draw calls were unchanged throughout (399 -> 419). So the cost was never the
 * geometry everyone assumed: it was CPU-side 2D canvas painting plus a texture
 * upload per screen per frame. A 512x364 PFD uploaded 60 times a second is
 * ~45 MB/s of texture traffic for a picture that changes imperceptibly between
 * frames.
 *
 * ── Why capping is honest, not a cheat ──
 * This does NOT slow the simulation, change the timestep, or smooth any value.
 * JSBSim still runs at 120 Hz and the numbers drawn are the current telemetry
 * at the moment of painting. The only thing reduced is how often a picture of
 * those numbers is regenerated. A real electronic flight display refreshes at
 * a comparable rate.
 *
 * The round dials get a lower rate than the glass screens because a needle
 * sweeping a dial is far more forgiving than scrolling tape text.
 */

/** Glass PFD / engine page. */
export const SCREEN_HZ = 20;

/** Round dials — the six-pack and the cockpit standby gauges. */
export const DIAL_HZ = 15;

/**
 * Returns a function that answers "has enough time passed to repaint?".
 * Each caller gets its own clock, and the first call always repaints so an
 * instrument is never blank on its first frame.
 */
export function makeRateLimiter(hz) {
  const interval = 1000 / hz;
  let last = -Infinity;
  return (now = performance.now()) => {
    if (now - last < interval) return false;
    last = now;
    return true;
  };
}
