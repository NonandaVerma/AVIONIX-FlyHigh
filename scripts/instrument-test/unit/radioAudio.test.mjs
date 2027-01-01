/**
 * UNIT TESTS — E2 (radio audio bus wiring) and W6 (QNH sync helper).
 *
 *   node --test "scripts/instrument-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createAudioManager, CATEGORIES } from '../../../src/audio/audioManager.js';
import {
  avionics,
  pressurePaToInHg,
  STANDARD_BARO_IN_HG,
  BARO_MIN,
  BARO_MAX,
} from '../../../src/instruments/avionicsState.js';

function makeFakeParam(initial = 0) {
  return {
    value: initial,
    cancelScheduledValues() {},
    setValueAtTime(v) { this.value = v; },
    linearRampToValueAtTime(v) { this.value = v; },
    exponentialRampToValueAtTime(v) { this.value = v; },
  };
}

function makeFakeAudioContext() {
  return class FakeAudioContext {
    constructor() {
      this.state = 'running';
      this.sampleRate = 48000;
      this.currentTime = 0;
      this.destination = {};
    }
    async resume() { this.state = 'running'; }
    createGain() { return { gain: makeFakeParam(1), connect() {}, disconnect() {} }; }
    createOscillator() {
      return {
        type: 'sine',
        frequency: makeFakeParam(440),
        detune: makeFakeParam(0),
        connect() {}, disconnect() {}, start() {}, stop() {},
      };
    }
    createBiquadFilter() {
      return {
        type: 'lowpass',
        frequency: makeFakeParam(500),
        Q: makeFakeParam(1),
        connect() {}, disconnect() {},
      };
    }
    createBuffer(_ch, len) {
      return { getChannelData: () => new Float32Array(len) };
    }
    createBufferSource() {
      return { buffer: null, loop: false, connect() {}, disconnect() {}, start() {} };
    }
  };
}

test('E2: audio manager exposes a radio category and stores radio state before resume', () => {
  assert.ok(CATEGORIES.includes('radio'), 'radio bus is a first-class mixer category');
  const audio = createAudioManager();
  const s = audio.setRadioAudio({ powered: true, comSelected: false, navSelected: true, volume: 1.4 });
  assert.deepEqual(s, { powered: true, comSelected: false, navSelected: true, volume: 1 });
  assert.equal(audio.radio.volume, 1);
  assert.equal(audio.volumes.radio, 0.7);
});

test('E2: radio selection, power, and volume drive real Web Audio gain nodes', async () => {
  const prevWindow = globalThis.window;
  globalThis.window = { AudioContext: makeFakeAudioContext() };
  try {
    const audio = createAudioManager();
    audio.setRadioAudio({ powered: false, comSelected: true, navSelected: true, volume: 0.65 });
    const started = await audio.resume();
    assert.equal(started, true);

    // Avionics off -> all radio gains physically zeroed.
    let p = audio.probe();
    assert.equal(p.radio.panelGain, 0);
    assert.equal(p.radio.comGain, 0);
    assert.equal(p.radio.navGain, 0);

    // Power on with COM active, NAV muted.
    audio.setRadioAudio({ powered: true, comSelected: true, navSelected: false, volume: 0.65 });
    p = audio.probe();
    assert.equal(p.radio.panelGain, 0.65);
    assert.equal(p.radio.comGain, 1);
    assert.equal(p.radio.navGain, 0);

    // Toggle NAV on and adjust mixer bus volume.
    audio.setRadioAudio({ powered: true, comSelected: false, navSelected: true, volume: 0.35 });
    audio.setVolume('radio', 0.4);
    p = audio.probe();
    assert.equal(p.radio.panelGain, 0.35);
    assert.equal(p.radio.comGain, 0);
    assert.equal(p.radio.navGain, 1);
    assert.equal(p.radio.busGain, 0.4);
    assert.equal(p.buses.radio, 0.4);
  } finally {
    if (prevWindow === undefined) delete globalThis.window;
    else globalThis.window = prevWindow;
  }
});

test('W6: pressurePaToInHg converts valid QNH and rejects invalid inputs', () => {
  assert.ok(Math.abs(pressurePaToInHg(101325) - 29.92) < 0.01);
  assert.equal(pressurePaToInHg(null), null);
  assert.equal(pressurePaToInHg(0), null);
  assert.equal(pressurePaToInHg(-100), null);
  assert.equal(pressurePaToInHg(Number.NaN), null);
});

test('W6: syncBaroFromPressurePa sets Kollsman, clamps bounds, and preserves manual adjustment', () => {
  avionics.setBaro(STANDARD_BARO_IN_HG);
  try {
    assert.equal(avionics.syncBaroFromPressurePa(102000), 30.12);
    assert.equal(avionics.baroInHg, 30.12);

    // Invalid value is a safe no-op.
    assert.equal(avionics.syncBaroFromPressurePa(null), null);
    assert.equal(avionics.baroInHg, 30.12);

    // Manual clicks still work on top of synced QNH.
    assert.equal(avionics.adjustBaro(3), 30.15);

    // Clamps to Kollsman window limits.
    assert.equal(avionics.syncBaroFromPressurePa(120000), BARO_MAX);
    assert.equal(avionics.syncBaroFromPressurePa(80000), BARO_MIN);
  } finally {
    avionics.setBaro(STANDARD_BARO_IN_HG);
  }
});
