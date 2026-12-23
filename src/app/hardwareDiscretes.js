/**
 * The Tier-3 discrete controls, shared by both places they are displayed.
 *
 * `HardwarePanel` (in flight) and `HardwareSetupCard` (airport selection) show
 * the same switches, so the list lives here rather than in either of them. Two
 * copies would drift the first time a control is added to the sketch, and the
 * failure would be silent: one screen would simply never show the new switch.
 *
 * ── `kind` IS NOT DECORATION ──
 * It is the difference between a control whose POSITION is the state and one
 * whose PRESS is an event, which is the single most likely misdiagnosis at
 * this panel:
 *
 *   switch — a slide switch. Lit means the simulator believes that system is
 *            ON. Mirrored straight across on every sample.
 *   hold   — the starter. Cranks for exactly as long as it is held, so it is a
 *            LEVEL despite being a pushbutton. Latching it would burn it out.
 *   press  — momentary. Advances one step per RISING EDGE, so a lit chip says
 *            "pressed right now" and says nothing about what it last did.
 *
 * Order follows the physical panel, left to right.
 */
export const DISCRETES = [
  { key: 'masterSwitch', label: 'MSTR', kind: 'switch' },
  { key: 'avionicsSwitch', label: 'AVN', kind: 'switch' },
  { key: 'parkingBrake', label: 'PBRK', kind: 'switch' },
  { key: 'starterButton', label: 'STRT', kind: 'hold' },
  { key: 'magnetosButton', label: 'MAG', kind: 'press' },
  { key: 'fuelSelectorButton', label: 'FUEL', kind: 'press' },
  { key: 'flapsButton', label: 'FLAP', kind: 'press' },
  { key: 'encoderButton', label: 'HDG', kind: 'press' },
];

export const KIND_HINT = {
  switch: 'slide switch — its position IS the state',
  hold: 'held — acts for as long as it is pressed',
  press: 'momentary — advances one step per press',
};

/**
 * The discretes a given sample actually carries.
 *
 * A sketch with no fuel selector gets no FUEL chip at all, rather than a
 * permanently-dark one that reads as a broken switch: `undefined` means "no
 * such control on this panel", whereas `0` means "this control is off".
 *
 * @param {object|null|undefined} sample a parsed control sample
 */
export function visibleDiscretes(sample) {
  if (!sample) return [];
  return DISCRETES.filter((d) => sample[d.key] !== undefined);
}
