/**
 * Who is allowed to command a flight-control axis right now.
 *
 * ── The bug this exists to kill ──
 * Several things can command elevator, aileron and rudder: the keyboard, the
 * HUD sliders, the 3D yoke, an automated flight test, later an autopilot. Each
 * of them wants to spring the axis back to neutral when the pilot lets go. If
 * they all do that unconditionally, every one of them is writing 0 to every
 * axis sixty times a second, and whichever runs last wins.
 *
 * The symptom is a control that feels heavy, sticky, or snaps back while you
 * are still holding it — and an automated test whose inputs evaporate after a
 * few hundred milliseconds. Both were happening here.
 *
 * ── The rule ──
 * An input device claims an axis when the pilot touches it and holds the claim
 * until the axis is back at neutral — spring-back is part of the input, not a
 * separate background process. While an axis is claimed, nobody else writes to
 * it. An unclaimed axis is free for anyone.
 *
 * This is deliberately a plain module, not React state: it is read every frame
 * by several rAF loops and must never trigger a re-render.
 */

const owners = { elevator: null, aileron: null, rudder: null };

/** Take the axis. Later claims win — the pilot's most recent action is the one they mean. */
export function claimAxis(axis, who) {
  owners[axis] = who;
}

/** Give it up, but only if you still hold it; a stale release must not steal. */
export function releaseAxis(axis, who) {
  if (owners[axis] === who) owners[axis] = null;
}

/** May `who` write this axis? True when they hold it, or nobody does. */
export function ownsAxis(axis, who) {
  return owners[axis] === null || owners[axis] === who;
}

/**
 * Strict form: does `who` actually HOLD this axis right now?
 *
 * The difference from `ownsAxis` matters. Writing a value is allowed when the
 * axis is free — that is how a test, the autopilot or the keyboard get to
 * command it at all. But SPRING-BACK must never run on a free axis: a slider
 * easing an unowned axis toward neutral silently cancels whatever else just
 * commanded it. (Found exactly that way: an automated input decayed to zero
 * within half a second because three idle sliders were easing it.)
 */
export function holdsAxis(axis, who) {
  return owners[axis] === who;
}

/** Diagnostics only — never branch on this in simulation logic. */
export function axisOwners() {
  return { ...owners };
}

if (typeof window !== 'undefined' && import.meta.env?.DEV) {
  window.__axisOwners = axisOwners;
}
