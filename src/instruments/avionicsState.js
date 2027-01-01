/**
 * Pilot-selected avionics settings: the values a pilot dials in, as opposed to
 * the values the aeroplane reports.
 *
 * ── Why these are not aircraft controls ──
 * A heading bug does not move the aeroplane. Neither does an altitude bug, a
 * barometric setting or arming the flight director. They are SELECTIONS: they
 * change what the displays show and what the flight director commands, not
 * what the airframe does. Putting them through `aircraftControls` would imply
 * they reach JSBSim, and they do not.
 *
 * They do still have real consequences — the barometric setting changes
 * indicated altitude, which is what the altimeter and the altitude tape read —
 * so they are kept in one place with a documented effect rather than scattered
 * through the renderers.
 *
 * Plain module, not React state: the PFD reads this every repaint and must
 * never trigger a re-render.
 */

/** Standard sea-level pressure. A 172S altimeter reads inches of mercury. */
export const STANDARD_BARO_IN_HG = 29.92;

/**
 * Altimeter setting range. A Kollsman window on a light aircraft runs roughly
 * 28.10 to 31.00 inHg, which covers any weather you would legally fly in.
 */
export const BARO_MIN = 28.10;
export const BARO_MAX = 31.00;
/** One click of the knob. Real altimeters adjust in hundredths. */
export const BARO_STEP = 0.01;

/** Standard conversion factor from Pascals to inches of mercury. */
export const PA_PER_IN_HG = 3386.389;

/** Convert sea-level pressure in Pascals to inHg, or null if invalid. */
export function pressurePaToInHg(pressurePa) {
  if (!Number.isFinite(pressurePa) || pressurePa <= 0) return null;
  return pressurePa / PA_PER_IN_HG;
}

/**
 * Feet of indicated altitude per inch of mercury.
 *
 * Near sea level the standard atmosphere loses about 1 inHg per 1,000 ft, so
 * winding the setting UP by 1.00 inHg makes the altimeter read 1,000 ft HIGHER.
 * This is the standard rule of thumb and is accurate to a few percent in the
 * altitude band a 172 operates in; above about 10,000 ft it would need the
 * full barometric formula.
 */
export const FEET_PER_IN_HG = 1000;

const state = {
  /** Kollsman setting, inHg. */
  baroInHg: STANDARD_BARO_IN_HG,
  /** Selected heading, degrees true. null = not set. */
  headingBug: null,
  /** Selected altitude, feet. null = not set. */
  altitudeBug: null,
  /** Flight director armed. */
  flightDirector: false,
};

export const avionics = {
  get baroInHg() { return state.baroInHg; },
  get headingBug() { return state.headingBug; },
  get altitudeBug() { return state.altitudeBug; },
  get flightDirector() { return state.flightDirector; },

  /** Wind the Kollsman knob. `clicks` may be negative. */
  adjustBaro(clicks) {
    const next = state.baroInHg + clicks * BARO_STEP;
    state.baroInHg = Math.min(BARO_MAX, Math.max(BARO_MIN, Math.round(next * 100) / 100));
    return state.baroInHg;
  },
  setBaro(value) {
    state.baroInHg = Math.min(BARO_MAX, Math.max(BARO_MIN, Math.round(value * 100) / 100));
    return state.baroInHg;
  },
  /** Sync Kollsman setting from a live QNH in Pascals (no-op if invalid). */
  syncBaroFromPressurePa(pressurePa) {
    const inHg = pressurePaToInHg(pressurePa);
    if (inHg === null) return null;
    return avionics.setBaro(inHg);
  },

  /** Heading bug, wrapped to 0–359. */
  adjustHeadingBug(deltaDeg, currentHeadingDeg = 0) {
    const from = state.headingBug ?? Math.round(currentHeadingDeg);
    state.headingBug = ((from + deltaDeg) % 360 + 360) % 360;
    return state.headingBug;
  },
  syncHeadingBug(currentHeadingDeg) {
    state.headingBug = ((Math.round(currentHeadingDeg) % 360) + 360) % 360;
    return state.headingBug;
  },

  /** Altitude bug, in 100 ft steps as a real selector works. */
  adjustAltitudeBug(deltaFt, currentAltFt = 0) {
    const from = state.altitudeBug ?? Math.round(currentAltFt / 100) * 100;
    state.altitudeBug = Math.max(0, Math.min(20000, from + deltaFt));
    return state.altitudeBug;
  },

  toggleFlightDirector() {
    state.flightDirector = !state.flightDirector;
    return state.flightDirector;
  },
};

/**
 * Indicated altitude: what the altimeter reads with the current setting.
 *
 * JSBSim reports TRUE altitude above sea level. An altimeter does not measure
 * that — it measures static pressure and converts it using whatever the pilot
 * has set in the Kollsman window. Setting 29.92 in a non-standard atmosphere
 * gives pressure altitude; setting the local QNH gives altitude above sea
 * level.
 *
 * The simulation's atmosphere IS standard, so true altitude equals pressure
 * altitude, and the only term that moves the needle is the setting itself.
 * That is a real effect, not a cosmetic one: set 30.92 and the altimeter
 * over-reads by 1,000 ft, exactly as it would in the aeroplane.
 *
 * It is a DISPLAY conversion, applied where the instrument is drawn. The
 * aircraft's true altitude in telemetry is untouched.
 */
export function indicatedAltitudeFt(trueAltFt, baroInHg = state.baroInHg) {
  return trueAltFt + (baroInHg - STANDARD_BARO_IN_HG) * FEET_PER_IN_HG;
}

/**
 * Flight-director command bars.
 *
 * This is OUR OWN simple director law, not a Garmin algorithm, and it is
 * documented as such: no Garmin software, logic or artwork is reproduced.
 *
 *   roll  command  = a proportional turn toward the selected heading, limited
 *                    to a standard 25 degree bank
 *   pitch command  = a proportional climb/descent toward the selected
 *                    altitude, limited to +/-10 degrees and shaped so it
 *                    flattens as the aircraft approaches the target
 *
 * The bars show what the aeroplane SHOULD be doing. The pilot flies the
 * aircraft symbol onto them; nothing here moves a control.
 *
 * Returns null when the director is off or nothing is selected, so the caller
 * draws nothing rather than drawing a meaningless zero.
 */
export function flightDirectorCommand({ headingDeg, altFt, trackErrorSource }) {
  if (!state.flightDirector) return null;
  if (state.headingBug === null && state.altitudeBug === null) return null;

  let rollDeg = 0;
  if (state.headingBug !== null) {
    let err = state.headingBug - headingDeg;
    while (err > 180) err -= 360;
    while (err < -180) err += 360;
    rollDeg = Math.max(-25, Math.min(25, err * 1.2));
  }

  let pitchDeg = 0;
  if (state.altitudeBug !== null) {
    const err = state.altitudeBug - altFt;
    // 500 ft of error commands about 5 degrees; flattens out close in.
    pitchDeg = Math.max(-10, Math.min(10, err / 100));
  }

  return { rollDeg, pitchDeg };
}

/*
  Dev-only handle, matching `window.__axisOwners` and `window.__input`.

  The autopilot verification needs to set a heading bug and read it back, and
  going through the `,` / `.` keys instead would test the keyboard rather than
  the autopilot — five degrees per press makes an arbitrary bug tedious to
  reach and couples the test to a binding it is not trying to verify.
*/
if (typeof window !== 'undefined' && import.meta.env?.DEV) {
  window.__avionics = avionics;
}
