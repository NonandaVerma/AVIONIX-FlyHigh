/**
 * COM / NAV radios, audio panel and transponder — simulated state.
 *
 * ── What this is, and what it very deliberately is not ──
 * Every control here has real state, real limits and real behaviour: tuning
 * steps are the correct ones, the frequency bands are the correct ones, a
 * transponder code is validated as octal, and nothing works without the
 * avionics bus.
 *
 * What it is NOT is a radio. There is no ATC, no traffic, no VOR or ILS
 * reception, and no transmission. Tuning 121.500 does not raise anybody, and
 * squawking 7700 is not seen by anyone. The project rule is that a control
 * must change a simulation variable — these change avionics state, and the
 * displays read it back — but claiming reception or communication would be a
 * lie about what exists.
 *
 * ── Why this is not in `aircraftControls` ──
 * A radio frequency does not move the aeroplane. Keeping it out of the FDM
 * control channel keeps the meaning of that channel exact.
 *
 * ── C172S Nav III ──
 * The real installation is a Garmin G1000 with two integrated COM/NAV radios
 * and a GTX 33 transponder, tuned through the PFD and MFD bezels. No Garmin
 * software, logic or artwork is reproduced here; this is an original
 * implementation of the standard behaviour those bands and steps require.
 */

/* ── Band limits and tuning steps ───────────────────────────────────────
 * COM: 118.000–136.975 MHz. The 25 kHz channel spacing used in the US gives
 *      760 channels; 8.33 kHz spacing is European and not modelled.
 * NAV: 108.00–117.95 MHz in 50 kHz steps.
 */
export const COM_MIN = 118.000;
export const COM_MAX = 136.975;
export const COM_STEP_MHZ = 0.025;
export const COM_WHOLE_STEP = 1.0;

export const NAV_MIN = 108.00;
export const NAV_MAX = 117.95;
export const NAV_STEP_MHZ = 0.05;
export const NAV_WHOLE_STEP = 1.0;

/** Transponder modes, in the order the mode knob passes through them. */
export const XPDR_MODES = ['OFF', 'SBY', 'ON', 'ALT'];

const round3 = (v) => Math.round(v * 1000) / 1000;

function wrapInto(value, min, max, step) {
  const steps = Math.round((max - min) / step);
  let n = Math.round((value - min) / step);
  n = ((n % (steps + 1)) + (steps + 1)) % (steps + 1);
  return round3(min + n * step);
}

const state = {
  com: { active: 122.800, standby: 118.600 }, // 122.800 is the US CTAF
  nav: { active: 108.00, standby: 110.00 },
  audio: { comSelected: true, navSelected: false, volume: 0.7 },
  xpdr: { code: '1200', mode: 'SBY', entry: null }, // 1200 = US VFR
};

/** Is the avionics bus live? Supplied by the caller from telemetry. */
let powered = false;

export const radios = {
  setPowered(v) { powered = Boolean(v); },
  get powered() { return powered; },

  get com() { return { ...state.com }; },
  get nav() { return { ...state.nav }; },
  get audio() { return { ...state.audio }; },
  get xpdr() { return { ...state.xpdr }; },

  /**
   * Tune the STANDBY frequency. Only standby is tunable, exactly as on the
   * real radio: the active frequency is changed by transferring, never by
   * tuning under it.
   *
   * `whole` tunes the MHz digits, otherwise the kHz digits. Both wrap at the
   * band edges rather than sticking, which is what the knobs do.
   */
  tuneCom(clicks, { whole = false } = {}) {
    if (!powered) return state.com.standby;
    const step = whole ? COM_WHOLE_STEP : COM_STEP_MHZ;
    state.com.standby = wrapInto(state.com.standby + clicks * step, COM_MIN, COM_MAX, COM_STEP_MHZ);
    return state.com.standby;
  },
  tuneNav(clicks, { whole = false } = {}) {
    if (!powered) return state.nav.standby;
    const step = whole ? NAV_WHOLE_STEP : NAV_STEP_MHZ;
    state.nav.standby = wrapInto(state.nav.standby + clicks * step, NAV_MIN, NAV_MAX, NAV_STEP_MHZ);
    return state.nav.standby;
  },

  /** Swap active and standby — the transfer arrow. */
  transferCom() {
    if (!powered) return { ...state.com };
    const a = state.com.active;
    state.com.active = state.com.standby;
    state.com.standby = a;
    return { ...state.com };
  },
  transferNav() {
    if (!powered) return { ...state.nav };
    const a = state.nav.active;
    state.nav.active = state.nav.standby;
    state.nav.standby = a;
    return { ...state.nav };
  },

  /* ── Audio panel ── */
  toggleAudioSource(which) {
    if (!powered) return { ...state.audio };
    if (which === 'com') state.audio.comSelected = !state.audio.comSelected;
    if (which === 'nav') state.audio.navSelected = !state.audio.navSelected;
    return { ...state.audio };
  },
  adjustVolume(delta) {
    if (!powered) return state.audio.volume;
    state.audio.volume = Math.max(0, Math.min(1, Math.round((state.audio.volume + delta) * 100) / 100));
    return state.audio.volume;
  },

  /* ── Transponder ──
   * A code is four OCTAL digits: 0–7 only. 8 and 9 are not valid and the
   * real unit will not accept them, so neither does this.
   */
  cycleXpdrMode(dir = 1) {
    // The mode knob is mechanical and works without the avionics bus; the
    // unit itself is dead without power, which is what `active` reports.
    const i = XPDR_MODES.indexOf(state.xpdr.mode);
    state.xpdr.mode = XPDR_MODES[(i + dir + XPDR_MODES.length) % XPDR_MODES.length];
    return state.xpdr.mode;
  },
  /** Push one digit of a code. Returns false if the digit is not octal. */
  pushXpdrDigit(digit) {
    if (!powered) return false;
    if (!/^[0-7]$/.test(String(digit))) return false;
    const entry = (state.xpdr.entry ?? '') + String(digit);
    if (entry.length >= 4) {
      state.xpdr.code = entry.slice(0, 4);
      state.xpdr.entry = null;
    } else {
      state.xpdr.entry = entry;
    }
    return true;
  },
  setXpdrCode(code) {
    if (!/^[0-7]{4}$/.test(String(code))) return false;
    state.xpdr.code = String(code);
    state.xpdr.entry = null;
    return true;
  },
  /** Is the transponder actually replying? Needs power AND a live mode. */
  get xpdrActive() {
    return powered && (state.xpdr.mode === 'ON' || state.xpdr.mode === 'ALT');
  },
};

/*
  Dev handle, so a headless test can tune the radio the way a pilot does
  rather than faking the state the app owns. Never read by anything that
  renders.
*/
if (typeof globalThis !== 'undefined' && import.meta.env?.DEV) {
  globalThis.__radios = radios;
}
