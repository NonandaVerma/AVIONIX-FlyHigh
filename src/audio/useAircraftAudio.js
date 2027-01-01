/**
 * Drives the audio manager from live telemetry, and fires one-shot sounds on
 * real control transitions.
 *
 * ── Transitions, not clicks ──
 * A switch click plays when the SYSTEM STATE changes, not when the mouse goes
 * down. That matters: clicking the master switch with a flat battery, or
 * tuning a radio with the avionics bus off, changes nothing — and so makes no
 * sound. The sound reports what happened, like everything else in this
 * cockpit.
 *
 * ── Rate ──
 * Continuous voices update on a timer at AUDIO_HZ rather than every frame.
 * Audio parameters are ramped over ~0.1–0.25 s, so updating faster than that
 * only schedules ramps that are immediately cancelled.
 */
import { useEffect, useRef } from 'react';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { createAudioManager } from './audioManager.js';
import { createWarningSystem } from '../simulation/systems/warnings.js';
import { radios } from '../navigation/radioState.js';

/** Continuous-voice update rate. */
const AUDIO_HZ = 20;
/** Flap travel below this per second counts as stopped. */
const FLAP_MOVING_EPS = 0.004;

export function useAircraftAudio(resetKey = 0) {
  const ref = useRef(null);
  const prevRef = useRef({
    master: null, alternator: null, avionics: null,
    magnetos: null, fuelSelector: null, flap: null, engineRunning: null,
  });

  useEffect(() => {
    const p = prevRef.current;
    p.master = null;
    p.alternator = null;
    p.avionics = null;
    p.magnetos = null;
    p.fuelSelector = null;
    p.flap = null;
    p.engineRunning = null;
    ref.current?.warnings?.reset?.();
  }, [resetKey]);

  useEffect(() => {
    const audio = createAudioManager();
    const warnings = createWarningSystem();
    ref.current = { audio, warnings };

    // Browsers refuse an AudioContext without a gesture. Any interaction will
    // do; it only has to happen once.
    const unlock = () => { audio.resume(); };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);

    const prev = prevRef.current;

    const tick = setInterval(() => {
      if (!simulation.ready) return;
      const t = simulation.current;

      const flapNow = t[T.FLAP_POS];
      const flapMoving = prev.flap !== null
        && Math.abs(flapNow - prev.flap) > FLAP_MOVING_EPS;

      const active = warnings.update(t);
      const stallActive = active.some((c) => c.id === 'STALL');

      // Sync avionics COM/NAV audio panel selection & volume to the radio bus.
      const rAudio = radios.audio;
      audio.setRadioAudio({
        powered: t[T.AVIONICS_ON] > 0.5,
        comSelected: rAudio.comSelected,
        navSelected: rAudio.navSelected,
        volume: rAudio.volume,
      });

      // Skip while a verification script is driving the voices directly —
      // otherwise the two fight and the test measures the contention.
      if (!audio.externalDrive) audio.update({
        rpm: t[T.RPM],
        iasKt: t[T.IAS] * 1.94384,
        stallActive,
        flapMoving,
      });

      /* One-shots, on genuine state transitions only. */
      const fire = (key, value, opts) => {
        if (prev[key] !== null && prev[key] !== value) audio.click(opts);
        prev[key] = value;
      };
      fire('master', t[T.MASTER_ON] > 0.5, { frequency: 1500 });
      fire('alternator', t[T.ALTERNATOR_ON] > 0.5, { frequency: 1500 });
      fire('avionics', t[T.AVIONICS_ON] > 0.5, { frequency: 1700 });
      // Selectors are detented and sound heavier than a rocker.
      fire('magnetos', Math.round(t[T.MAGNETOS_POS]), { frequency: 900, duration: 0.06 });
      fire('fuelSelector', Math.round(t[T.FUEL_SELECTOR]), { frequency: 700, duration: 0.07 });

      prev.flap = flapNow;
      prev.engineRunning = t[T.ENGINE_RUNNING] > 0.5;

      // Published for the annunciator panel and for verification.
      if (import.meta.env.DEV) {
        window.__audio = audio;
        window.__warnings = warnings;
      }
      window.__activeWarnings = active;
    }, 1000 / AUDIO_HZ);

    return () => {
      clearInterval(tick);
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      audio.setMuted(true);
      if (import.meta.env.DEV) { delete window.__audio; delete window.__warnings; }
    };
  }, []);

  return ref;
}
