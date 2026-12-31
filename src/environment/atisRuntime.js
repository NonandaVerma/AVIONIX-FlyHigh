/**
 * The ATIS/AWOS receiver — what you hear when you tune the frequency.
 *
 * Holds the current broadcast, decides whether the aeroplane can hear it, and
 * speaks it. The WORDS come from `atisBroadcast.js`, which is pure and
 * tested; this file owns only the radio logic and the browser's speech
 * synthesiser.
 *
 * ── WHAT MAKES IT AUDIBLE ──
 * Two conditions, both real:
 *
 *   The avionics bus is live. A dead radio receives nothing, which is the
 *   correct and occasionally expensive answer.
 *
 *   COM1 is tuned to the field's broadcast frequency. Not near it — on it.
 *   One 25 kHz channel off and you hear silence, which is exactly what a
 *   mistuned radio gives you.
 *
 * ── IT DOES NOT LOOP ──
 * A real ATIS repeats forever, and a simulator that faithfully reproduced
 * that would be unbearable within ninety seconds. So it speaks once when you
 * tune in, again only if the content materially changes, and otherwise waits
 * to be replayed. The text stays on screen throughout, which is what a pilot
 * writing it down actually needs.
 *
 * ── SPEECH IS OPTIONAL, TEXT IS NOT ──
 * `speechSynthesis` is absent in headless browsers, varies in voice quality,
 * and is sometimes disabled outright. None of that may break the feature:
 * the broadcast is always available as text, and speech is an enhancement
 * layered on top. A muted user must lose nothing but the audio.
 */
import { buildBroadcast, broadcastService, tunedToBroadcast, BROADCAST } from './atisBroadcast.js';
import { lightingFor } from './airportLighting.js';

const state = {
  icao: null,
  broadcast: null,
  /** The text last spoken, so an unchanged broadcast is not repeated. */
  spokenText: null,
  /** Whether the radio could hear it last time we looked. */
  receivable: false,
  speaking: false,
  enabled: true,
};

const listeners = new Set();

function emit() {
  for (const fn of listeners) {
    // Guarded: a throwing subscriber must not take the radio down with it.
    try { fn(state.broadcast, state.receivable); } catch { /* ignore */ }
  }
}

/** The browser's synthesiser, or null where there isn't one. */
function synth() {
  return (typeof globalThis !== 'undefined' && globalThis.speechSynthesis) || null;
}

export const atisRuntime = {
  /** Subscribe to broadcast changes. Returns an unsubscribe. */
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },

  /** `true` when this browser can speak at all. */
  get canSpeak() { return Boolean(synth()) && typeof globalThis.SpeechSynthesisUtterance === 'function'; },

  get broadcast() { return state.broadcast; },
  get receivable() { return state.receivable; },
  get speaking() { return state.speaking; },
  get enabled() { return state.enabled; },

  /** Turn the audio off without losing the text. */
  setEnabled(on) {
    state.enabled = Boolean(on);
    if (!state.enabled) this.stop();
  },

  /**
   * Refresh the broadcast and decide whether it can be heard.
   *
   * @param {object} opts
   * @param {object} opts.airport    catalogue entry
   * @param {object} opts.snapshot   weather snapshot
   * @param {number} opts.comMHz     COM1 active frequency
   * @param {boolean} opts.powered   avionics bus live
   * @param {string} opts.runwayInUse
   */
  update({ airport, snapshot, comMHz, powered, runwayInUse = null } = {}) {
    if (!airport?.icao) return null;

    const service = broadcastService(airport.icao);
    if (service.type === BROADCAST.NONE) {
      if (state.broadcast) { state.broadcast = null; state.receivable = false; emit(); }
      return null;
    }

    const lighting = lightingFor(airport.icao, airport.runways?.[0]?.designator);
    const next = buildBroadcast({ airport, snapshot, lighting, runwayInUse });
    const receivable = Boolean(powered) && tunedToBroadcast(comMHz, service);

    const changed = next?.text !== state.broadcast?.text
      || receivable !== state.receivable
      || airport.icao !== state.icao;

    state.icao = airport.icao;
    state.broadcast = next;

    /*
      Tuning AWAY clears the memory of what was spoken, so tuning back in
      plays it again. That matches the radio: you did not hear it while you
      were off frequency, so the next time you arrive it is new to you.
    */
    if (!receivable && state.receivable) state.spokenText = null;
    state.receivable = receivable;

    if (changed) emit();

    /*
      Speak when there is something new to say and the radio can hear it.
      Unchanged text is not repeated — see the note on looping above.
    */
    if (receivable && state.enabled && next && next.text !== state.spokenText) {
      /*
        Latch BEFORE speaking, not inside `speak()`.

        The first version recorded it only on a successful utterance — but
        `speak()` returns early when the browser has no synthesiser, so the
        latch never set and the runtime re-attempted speech on every single
        tick. Harmless audibly, and completely wrong: "have I already said
        this" is a fact about the broadcast, not about whether anyone could
        hear it.
      */
      state.spokenText = next.text;
      this.speak(next.text);
    }
    return next;
  },

  /**
   * Say something, if this browser can.
   *
   * Slowed and slightly lowered: real aviation broadcasts are deliberately
   * measured, and the default web voice rattles through a METAR far faster
   * than anyone could copy it down.
   */
  speak(text) {
    const s = synth();
    if (!s || !text || !this.canSpeak) return false;
    try {
      s.cancel();
      const u = new globalThis.SpeechSynthesisUtterance(text);
      u.rate = 0.92;
      u.pitch = 0.9;
      u.volume = 1;
      u.onstart = () => { state.speaking = true; emit(); };
      u.onend = () => { state.speaking = false; emit(); };
      u.onerror = () => { state.speaking = false; emit(); };
      s.speak(u);
      return true;
    } catch {
      /*
        Speech can fail for reasons entirely outside this code — no voices
        installed, autoplay policy, a user who disabled it. None of them are
        errors worth surfacing, because the text is already on screen.
      */
      state.speaking = false;
      return false;
    }
  },

  /** Say it again, on demand. */
  replay() {
    if (state.broadcast?.text) return this.speak(state.broadcast.text);
    return false;
  },

  stop() {
    const s = synth();
    if (s) { try { s.cancel(); } catch { /* ignore */ } }
    state.speaking = false;
  },

  /** For tests and scenario setup. */
  reset() {
    this.stop();
    state.icao = null;
    state.broadcast = null;
    state.spokenText = null;
    state.receivable = false;
    state.enabled = true;
  },
};
