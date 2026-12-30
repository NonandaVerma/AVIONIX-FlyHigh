/**
 * How readable the instrument panel is.
 *
 * Pure: ambient light, the panel-light knob and the electrical bus in; a
 * brightness and a tint out. No React, no canvas — so "can the pilot read the
 * altimeter right now" is a question with a testable answer.
 *
 * ── WHY THE PANEL NEEDS LIGHTING AT ALL ──
 * The instruments in this simulator are drawn to a canvas, which means they
 * are equally legible at midnight and at midday unless something says
 * otherwise. That is the single most unrealistic thing about night flying in
 * a simulator: in a real aeroplane an unlit panel at night is simply
 * unreadable, and turning the panel lights on is a checklist item precisely
 * because forgetting it matters.
 *
 * ── AND WHY IT IS GATED BY THE BUS ──
 * Panel lights are an electrical load like any other. With the master off
 * they do not come on, however far the knob is turned — which is the same
 * rule `electricalFuel.js` already applies to the starter and the avionics,
 * and it is what makes a flat battery at night a real problem rather than a
 * number on a gauge.
 */

/**
 * How readable an UNLIT panel is at night.
 *
 * Not zero. Some light always reaches the panel — instrument faces are
 * luminous, the glass displays emit their own light, and there is skyglow
 * through the windscreen. More practically, a panel that went to pure black
 * would make the simulator unusable rather than realistic, and the pilot
 * could not even find the switch that fixes it.
 */
export const UNLIT_FLOOR = 0.42;

/**
 * How much of a dial's MARKINGS stay visible with no panel lighting.
 *
 * ── WHY THIS IS SEPARATE FROM BRIGHTNESS ──
 * Aircraft instruments are self-luminous. The numbers, pointers, lubber lines
 * and arc limits are painted in a phosphorescent compound that glows on its
 * own, which is why a pilot can still read an attitude indicator after a
 * total electrical failure at night.
 *
 * Dimming the whole dial as one image gets this exactly backwards: the FACE
 * should go dark while the MARKINGS stay readable. A first version crushed
 * the entire panel to 18% brightness and turned the attitude horizon,
 * airspeed and altimeter into unreadable black circles — which is not what
 * an unlit cockpit looks like, and is unusable besides.
 */
export const PHOSPHOR_FLOOR = 0.62;

/** The colour self-luminous markings glow. Radium and its successors are green. */
export const PHOSPHOR_TINT = '#8fffc4';

/** Brightness of a fully-lit panel, relative to daylight. */
export const LIT_LEVEL = 0.92;

/**
 * Night panel lighting is RED-SHIFTED, as cockpit flood lighting is.
 *
 * Red light preserves dark adaptation, which is why it has been the
 * convention since long before anyone could choose. Applied as a tint rather
 * than a filter so the instrument markings keep their own colours — a red
 * wash over a red-and-white airspeed arc would hide exactly the distinction
 * the arc exists to make.
 */
export const NIGHT_TINT = '#ffb98a';

/**
 * Panel lighting state.
 *
 * @param {object} s
 * @param {number} s.nightness   0 day, 1 full dark (from `daylightModel`)
 * @param {number} s.panelLights knob position, 0..1
 * @param {boolean} s.powered    is the bus live? (master on, volts up)
 * @returns {{brightness:number, tint:string, tintStrength:number, lit:boolean,
 *            unreadable:boolean}}
 */
export function cockpitLighting({ nightness = 0, panelLights = 0, powered = false }) {
  const knob = Math.min(1, Math.max(0, panelLights));
  /*
    No power, no light. The knob position is remembered — a real one does not
    spring back — but it has no effect until the bus is live, which is what
    makes "master on" a prerequisite rather than a formality.
  */
  const effective = powered ? knob : 0;

  /*
    In daylight the panel is lit by the sun through the windscreen and the
    knob makes no visible difference, exactly as in the aeroplane: panel
    lights at midday are invisible, not twice as bright.
  */
  const dayBrightness = 1;
  const nightBrightness = UNLIT_FLOOR + (LIT_LEVEL - UNLIT_FLOOR) * effective;
  const brightness = dayBrightness + (nightBrightness - dayBrightness) * nightness;

  /*
    How strongly the self-luminous markings read.

    Strongest when it is dark and NOTHING is lighting the panel — which is
    precisely when a pilot depends on them. It fades out as the flood lighting
    comes up, because a lit dial is read by reflected light and the glow stops
    being the thing you see.
  */
  const phosphor = nightness * (1 - effective * 0.75);

  return {
    brightness,
    phosphor,
    phosphorTint: PHOSPHOR_TINT,
    tint: NIGHT_TINT,
    /*
      Tint only where there is lighting to be tinted: full at night with the
      lights on, absent in daylight, and absent at night with them off —
      because an unlit panel is not red, it is dark.
    */
    tintStrength: nightness * effective * 0.55,
    lit: effective > 0.02,
    /*
      The honest warning. Dark enough to matter, and nothing lighting it —
      the state a pilot discovers by not being able to read the altimeter.
    */
    unreadable: nightness > 0.6 && effective <= 0.02,
    /*
      WHY it cannot be read, not merely that it cannot.

      The first version always said "press L". With the master off that is
      wrong advice — L sets the knob perfectly well and nothing happens,
      because panel lights are an electrical load. Being told to press a key
      that cannot work is worse than being told nothing: it sends the pilot
      looking for a bug instead of for the master switch.
    */
    blockedBy: !powered ? 'POWER' : (knob <= 0.02 ? 'SWITCH' : null),
  };
}

/**
 * A CSS filter string for the 2D instrument strip.
 *
 * Kept here beside the model so the 2D panel and the 3D cockpit texture
 * cannot drift apart: both ask this module how bright the panel is, and
 * neither decides for itself.
 */
export function panelFilter(state) {
  const b = state.brightness.toFixed(3);
  /*
    Contrast RISES as the panel dims.

    This is what keeps an unlit dial readable rather than merely dark. The
    markings are the brightest thing on the face, so lifting contrast pushes
    them further from the background instead of flattening everything toward
    grey together — which is roughly what self-luminous paint does to the eye
    anyway.
  */
  const c = (1 + (1 - state.brightness) * 0.95).toFixed(3);
  const sepia = state.tintStrength.toFixed(3);
  /*
    A touch of extra saturation at night keeps the red and green arcs of the
    airspeed indicator distinguishable. A dim image desaturates, and those
    arcs ARE the information on that instrument.
  */
  const sat = (1 + state.phosphor * 0.35).toFixed(3);
  return `brightness(${b}) contrast(${c}) saturate(${sat}) sepia(${sepia})`;
}
