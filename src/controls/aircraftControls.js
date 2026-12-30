/**
 * THE aircraft control state. One owner, one write path.
 *
 * ── Why this exists ──
 * Before Phase 2 there were two places a control value could live:
 * `simulation.controls` (what the FDM worker actually receives) and
 * `useSimStore.controls` (what the HUD renders). Five different modules wrote
 * to one, the other, or both, in whatever order they happened to run. That is
 * exactly the "duplicate or conflicting control state" the brief forbids, and
 * it had already produced real bugs: a lever that moved but did not fly, and a
 * HUD slider that disagreed with the aeroplane.
 *
 * Everything now goes through here:
 *
 *     input device -> aircraftControls -> simulation (authoritative)
 *                                      -> useSimStore (a MIRROR, for rendering)
 *
 * The store is downstream. It is never read back as truth, and nothing else
 * may call `setControl` on it for an aircraft control.
 *
 * The 3D cockpit does not read this module either — it animates from
 * TELEMETRY, i.e. what JSBSim reports back. A command is a request; the
 * cockpit shows the answer.
 */
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { useSimStore } from '../store/useSimStore.js';
import { clamp } from '../utils/units.js';
import { FLAP_DETENTS } from './keyBindings.js';

/** Controls whose value the HUD renders, and therefore mirrors into the store. */
const MIRRORED = new Set([
  'throttle', 'mixture', 'flap', 'parkingBrake', 'brake',
  'elevatorTrim', 'magnetos', 'starter', 'gear',
  /*
    Lighting, and the master that gates it.

    The HUD draws a switch per light, and a switch that cannot show its own
    position is not a switch. `master` joins them because the panel dims a
    selected light when the bus is dead — the switch really is on and really
    is doing nothing, and that is the state worth showing.
  */
  'master', 'beacon', 'navLights', 'strobe', 'taxiLight', 'landingLight', 'panelLights',
]);

/** Read the current commanded value. The FDM channel is the source of truth. */
export function getControl(key) {
  return simulation.controls?.[key] ?? 0;
}

/**
 * Write one or more controls. This is the ONLY way an aircraft control value
 * should change anywhere in the application.
 */
export function setControls(patch) {
  simulation.setControls(patch);
  const store = useSimStore.getState();
  for (const [k, v] of Object.entries(patch)) {
    if (MIRRORED.has(k)) store.setControl(k, v);
  }
}

/** Convenience for a single control. */
export const setControl = (key, value) => setControls({ [key]: value });

/** Move a control by a delta, clamped. Returns the new value. */
export function nudge(key, delta, min, max) {
  const next = clamp(getControl(key) + delta, min, max);
  setControl(key, next);
  return next;
}

/* ───────────────────────── discrete aircraft actions ──────────────────── */

/**
 * Step the flaps to the next detent, wrapping at the top.
 *
 * The COMMAND jumps between detents, which is correct — a 172S flap switch is
 * detented. The SURFACE does not: JSBSim runs the electric flap motor at its
 * own rate, so the aerodynamic effect and the visible flaps travel over
 * several seconds. That is why `T.FLAP_POS` (actual) is what the cockpit and
 * the exterior animate from, never this value.
 */
export function cycleFlaps() {
  const current = getControl('flap');
  const index = FLAP_DETENTS.findIndex((d) => Math.abs(d - current) < 0.05);
  const next = FLAP_DETENTS[(index + 1) % FLAP_DETENTS.length];
  setControl('flap', next);
  return next;
}

export function setFlapDetent(index) {
  const value = FLAP_DETENTS[clamp(index, 0, FLAP_DETENTS.length - 1)];
  setControl('flap', value);
  return value;
}

export function toggleParkingBrake() {
  const next = getControl('parkingBrake') ? 0 : 1;
  setControl('parkingBrake', next);
  return next;
}

/** Magneto selector: OFF → R → L → BOTH, matching `propulsion/magneto_cmd`. */
export const MAGNETO_LABELS = ['OFF', 'R', 'L', 'BOTH'];
export function cycleMagnetos() {
  const next = (Math.round(getControl('magnetos')) + 1) % 4;
  setControl('magnetos', next);
  return next;
}
export function setMagnetos(position) {
  const next = clamp(Math.round(position), 0, 3);
  setControl('magnetos', next);
  return next;
}

/**
 * Starter. Momentary by design: `engage` while the key is held at START,
 * `release` when it springs back. Nothing here decides whether the engine
 * catches — JSBSim does, from fuel, mixture, magnetos and cranking speed.
 */
export const engageStarter = () => setControl('starter', 1);
export const releaseStarter = () => setControl('starter', 0);
