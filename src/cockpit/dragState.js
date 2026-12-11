/**
 * Shared flag: is the user currently dragging a cockpit control?
 *
 * Cockpit controls are R3F mesh handlers; head-look is a DOM listener on the
 * canvas. R3F's stopPropagation only stops R3F's own propagation, so without
 * this flag a lever drag ALSO swung the pilot's head — and because the view
 * moved mid-drag, subsequent clicks landed on the wrong place.
 *
 * A module-level mutable object rather than state: it is read inside pointer
 * handlers and must be synchronous.
 */
export const dragState = { active: false };
