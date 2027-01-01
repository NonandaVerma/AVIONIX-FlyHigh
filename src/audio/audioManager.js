/**
 * Audio subsystem — one manager, Web Audio API, entirely procedural.
 *
 * ── Procedural, not recorded ──
 * Every sound here is SYNTHESISED from oscillators and filtered noise. There
 * are no audio files, which means no assets to licence and nothing to
 * attribute — and it means this is explicitly **an approximation, not an
 * authentic recording of a Cessna 172S**. A synthesised four-cylinder engine
 * sounds like a plausible piston engine, not like a specific aeroplane, and
 * this file does not claim otherwise.
 *
 * What it IS is honest about state: the engine note is computed from actual
 * RPM, the wind from actual airspeed, the stall horn from the same condition
 * that drives the annunciator. Silence means the engine is stopped.
 *
 * ── Node lifecycle ──
 * The expensive nodes — oscillators, the noise buffer source, filters — are
 * created ONCE at start and then only have their parameters changed. Telemetry
 * arrives many times a second; creating a node per update would leak
 * relentlessly and eventually stall the audio thread. Only the short
 * one-shots (switch clicks) allocate per event, and those are tiny and
 * self-stopping.
 *
 * ── Autoplay ──
 * Browsers refuse to start an AudioContext without a user gesture. The manager
 * is constructed eagerly but stays silent until `resume()` is called from a
 * real interaction, and it reports `running` so the UI can say so.
 *
 * ── Thread safety ──
 * Nothing here touches the JSBSim worker. It reads the telemetry snapshot the
 * render thread already holds, so the flight model is unaffected.
 */

/** Volume categories, each with its own gain node. */
export const CATEGORIES = ['engine', 'environment', 'warning', 'interaction', 'radio'];

const clamp01 = (v) => Math.max(0, Math.min(1, v));

export function createAudioManager() {
  let ctx = null;
  let master = null;
  const buses = {};
  let noiseBuffer = null;

  /** Live voices, created once at start. */
  let engine = null;
  let wind = null;
  let stall = null;
  let flapMotor = null;
  let radioBus = null;

  let started = false;
  let muted = false;
  let radioState = { powered: false, comSelected: true, navSelected: false, volume: 0.7 };
  /**
   * Test seam. While true, the telemetry loop stops driving the continuous
   * voices so a verification script can set them directly and read the real
   * node parameters back.
   *
   * It exists because the two were fighting: a test that set `stallActive`
   * had its value overwritten by the live loop 50 ms later, and the check
   * failed for a reason that had nothing to do with the audio. The seam is
   * read by useAircraftAudio and is never enabled by the application.
   */
  let externalDrive = false;
  const volumes = {
    master: 0.7, engine: 0.8, environment: 0.5, warning: 0.9, interaction: 0.6, radio: 0.7,
  };

  /* ── helpers ─────────────────────────────────────────────────────────── */

  /** One second of white noise, reused by every noise voice. */
  function makeNoiseBuffer() {
    const len = ctx.sampleRate;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  /**
   * Ramp a parameter rather than setting it.
   *
   * Setting an AudioParam directly produces a click, and over a telemetry
   * stream it produces a continuous crackle. A short ramp is the difference
   * between an engine and a buzzer.
   */
  const ramp = (param, value, seconds = 0.08) => {
    const now = ctx.currentTime;
    param.cancelScheduledValues(now);
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(value, now + seconds);
  };

  function buildGraph() {
    master = ctx.createGain();
    master.gain.value = volumes.master;
    master.connect(ctx.destination);
    for (const c of CATEGORIES) {
      const g = ctx.createGain();
      g.gain.value = volumes[c];
      g.connect(master);
      buses[c] = g;
    }
    noiseBuffer = makeNoiseBuffer();
  }

  /**
   * Engine voice.
   *
   * A four-stroke four-cylinder fires twice per revolution, so the firing
   * frequency is rpm/60 × 2. Two detuned sawtooths on that fundamental plus
   * one an octave up give a plausible engine; a low-passed noise layer adds
   * the induction roar. All three follow RPM.
   */
  function buildEngine() {
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(buses.engine);

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const osc3 = ctx.createOscillator();
    osc1.type = 'sawtooth';
    osc2.type = 'sawtooth';
    osc3.type = 'square';
    osc2.detune.value = 11;
    const oscGain = ctx.createGain();
    oscGain.gain.value = 0.35;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    osc1.connect(oscGain); osc2.connect(oscGain); osc3.connect(oscGain);
    oscGain.connect(lp); lp.connect(out);

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    noise.loop = true;
    const nf = ctx.createBiquadFilter();
    nf.type = 'bandpass';
    nf.frequency.value = 220;
    nf.Q.value = 0.8;
    const ng = ctx.createGain();
    ng.gain.value = 0.25;
    noise.connect(nf); nf.connect(ng); ng.connect(out);

    osc1.start(); osc2.start(); osc3.start(); noise.start();
    return { out, osc1, osc2, osc3, lp, nf };
  }

  /** Wind: band-passed noise whose level and brightness follow airspeed. */
  function buildWind() {
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(buses.environment);
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 500;
    f.Q.value = 0.5;
    src.connect(f); f.connect(out);
    src.start();
    return { out, filter: f };
  }

  /**
   * Stall horn: a 400 Hz reed tone, pulsed, which is roughly what the 172's
   * pneumatic warner sounds like. Gated by a gain node so it can be silenced
   * instantly without destroying the oscillator.
   */
  function buildStall() {
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(buses.warning);
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.value = 400;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 1400;
    f.Q.value = 2;
    osc.connect(f); f.connect(out);
    osc.start();
    return { out, osc };
  }

  /** Flap motor: a low whirr, audible only while the surface is moving. */
  function buildFlapMotor() {
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(buses.interaction);
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = true;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = 160;
    f.Q.value = 6;
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = 55;
    const og = ctx.createGain();
    og.gain.value = 0.15;
    src.connect(f); f.connect(out);
    osc.connect(og); og.connect(out);
    src.start(); osc.start();
    return { out };
  }

  /**
   * Radio audio panel routing bus (COM1 / NAV1 selection + panel volume).
   *
   * Connects the avionics audio panel controls straight to Web Audio gain
   * nodes feeding `buses.radio`. Deliberately contains no fake static or
   * invented morse ident — the bus stays silent until a real receiver feeds
   * it, while muting/volume/power states are physically enforced in the graph.
   */
  function buildRadioBus() {
    const panelVolume = ctx.createGain();
    panelVolume.gain.value = radioState.powered ? clamp01(radioState.volume) : 0;
    panelVolume.connect(buses.radio);

    const comGain = ctx.createGain();
    comGain.gain.value = (radioState.powered && radioState.comSelected) ? 1 : 0;
    comGain.connect(panelVolume);

    const navGain = ctx.createGain();
    navGain.gain.value = (radioState.powered && radioState.navSelected) ? 1 : 0;
    navGain.connect(panelVolume);

    return { panelVolume, comGain, navGain };
  }

  /* ── public interface ────────────────────────────────────────────────── */

  const api = {
    get running() { return Boolean(ctx) && ctx.state === 'running' && started; },
    get contextState() { return ctx ? ctx.state : 'none'; },
    get muted() { return muted; },
    get externalDrive() { return externalDrive; },
    setExternalDrive(v) { externalDrive = Boolean(v); return externalDrive; },
    get volumes() { return { ...volumes }; },
    get radio() { return { ...radioState }; },

    /**
     * Start, or resume after the browser suspended us. Must be called from a
     * user gesture the first time, which is a browser rule, not a choice.
     */
    async resume() {
      if (!ctx) {
        const Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor) return false;
        ctx = new Ctor();
        buildGraph();
        engine = buildEngine();
        wind = buildWind();
        stall = buildStall();
        flapMotor = buildFlapMotor();
        radioBus = buildRadioBus();
        started = true;
      }
      if (ctx.state === 'suspended') await ctx.resume();
      return api.running;
    },

    /**
     * Sync the avionics COM/NAV audio panel selection, power, and volume into
     * the Web Audio radio bus. Safe to call before AudioContext resumes.
     */
    setRadioAudio({ powered, comSelected, navSelected, volume }) {
      const next = {
        powered: Boolean(powered),
        comSelected: Boolean(comSelected),
        navSelected: Boolean(navSelected),
        volume: clamp01(Number.isFinite(volume) ? volume : radioState.volume),
      };
      radioState = next;
      if (radioBus) {
        ramp(radioBus.panelVolume.gain, next.powered ? next.volume : 0, 0.04);
        ramp(radioBus.comGain.gain, next.powered && next.comSelected ? 1 : 0, 0.04);
        ramp(radioBus.navGain.gain, next.powered && next.navSelected ? 1 : 0, 0.04);
      }
      return { ...radioState };
    },

    setMuted(v) {
      muted = Boolean(v);
      if (master) ramp(master.gain, muted ? 0 : volumes.master, 0.05);
      return muted;
    },
    toggleMute() { return api.setMuted(!muted); },

    setVolume(category, value) {
      const v = clamp01(value);
      volumes[category] = v;
      if (category === 'master') {
        if (master && !muted) ramp(master.gain, v, 0.05);
      } else if (buses[category]) {
        ramp(buses[category].gain, v, 0.05);
      }
      return v;
    },

    /**
     * Drive every continuous voice from one telemetry frame.
     *
     * Called from the render loop, not the worker. Everything here is a
     * parameter ramp on an existing node — no allocation.
     */
    update({ rpm, iasKt, stallActive, flapMoving }) {
      if (!api.running) return;

      /* Engine. Firing frequency of a four-stroke four: rpm/60 x 2. */
      const running = rpm > 100;
      if (running) {
        const fire = Math.max(8, (rpm / 60) * 2);
        ramp(engine.osc1.frequency, fire, 0.12);
        ramp(engine.osc2.frequency, fire, 0.12);
        ramp(engine.osc3.frequency, fire * 2, 0.12);
        ramp(engine.nf.frequency, 120 + (rpm / 2700) * 400, 0.2);
        // Brighter with power, which is most of what "sounds louder" means.
        ramp(engine.lp.frequency, 500 + (rpm / 2700) * 2600, 0.2);
        ramp(engine.out.gain, 0.12 + Math.min(1, rpm / 2700) * 0.55, 0.15);
      } else {
        // Shutdown: fall to silence rather than cutting, so the engine
        // audibly dies instead of being switched off.
        ramp(engine.out.gain, 0, 0.6);
      }

      /* Wind. Rises with airspeed; nothing below taxi speed. */
      const kt = Math.max(0, iasKt);
      const windLevel = kt < 15 ? 0 : Math.min(0.5, ((kt - 15) / 110) ** 1.5 * 0.5);
      ramp(wind.out.gain, windLevel, 0.25);
      ramp(wind.filter.frequency, 320 + kt * 6, 0.25);

      /* Stall horn. Pulsed while the condition holds, silent the instant it
         clears — a horn that outlives its condition is worse than none. */
      if (stallActive) {
        const pulse = Math.sin(ctx.currentTime * 2 * Math.PI * 4) > 0 ? 0.5 : 0.12;
        ramp(stall.out.gain, pulse, 0.03);
      } else {
        ramp(stall.out.gain, 0, 0.05);
      }

      /* Flap motor, only while the surface is actually travelling. */
      ramp(flapMotor.out.gain, flapMoving ? 0.22 : 0, 0.08);
    },

    /** Shared short one-shot tone on the interaction bus. */
    _playTone({ type = 'square', frequency = 1800, attack = 0.004, duration = 0.045, gain = 0.5 }) {
      if (!api.running) return;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.value = frequency;
      const now = ctx.currentTime;
      g.gain.setValueAtTime(0, now);
      g.gain.linearRampToValueAtTime(gain, now + attack);
      g.gain.exponentialRampToValueAtTime(0.0005, now + duration);
      osc.connect(g); g.connect(buses.interaction);
      osc.start(now);
      osc.stop(now + duration + 0.02);
      osc.onended = () => { try { osc.disconnect(); g.disconnect(); } catch { /* already gone */ } };
    },

    /**
     * One-shot click for a switch or selector. Short enough to allocate per
     * event; stops and disconnects itself.
     */
    click(opts = {}) {
      api._playTone({ type: 'square', frequency: 1800, attack: 0.004, duration: 0.045, gain: 0.5, ...opts });
    },

    /** Gentle sine chime used when the pilot hits an instructor milestone/target. */
    chime(opts = {}) {
      api._playTone({ type: 'sine', frequency: 880, attack: 0.01, duration: 0.12, gain: 0.22, ...opts });
    },

    /** Diagnostics for verification — the real node parameters, not a flag. */
    probe() {
      if (!api.running) return null;
      return {
        contextState: ctx.state,
        masterGain: master.gain.value,
        buses: Object.fromEntries(CATEGORIES.map((c) => [c, buses[c].gain.value])),
        engineGain: engine.out.gain.value,
        engineFreq: engine.osc1.frequency.value,
        windGain: wind.out.gain.value,
        stallGain: stall.out.gain.value,
        flapGain: flapMotor.out.gain.value,
        radio: {
          ...radioState,
          panelGain: radioBus ? radioBus.panelVolume.gain.value : 0,
          comGain: radioBus ? radioBus.comGain.gain.value : 0,
          navGain: radioBus ? radioBus.navGain.gain.value : 0,
          busGain: buses.radio ? buses.radio.gain.value : 0,
        },
      };
    },
  };

  return api;
}
