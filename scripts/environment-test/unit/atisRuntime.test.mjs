/**
 * UNIT TESTS — the ATIS/AWOS receiver.
 *
 * `atisBroadcast.test.mjs` proves the words. This proves the RADIO: that you
 * hear it only when tuned and powered, that it does not loop maddeningly,
 * and — the one that matters most for portability — that the whole feature
 * degrades to text when the browser cannot speak.
 *
 * Node has no `speechSynthesis` at all, so every test here runs the
 * no-speech path by default. That is deliberate: it is the same path a
 * headless browser, a muted user and a locked-down corporate build all take,
 * and it must never be the broken one.
 *
 *   node --test "scripts/environment-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { atisRuntime } from '../../../src/environment/atisRuntime.js';
import { broadcastService } from '../../../src/environment/atisBroadcast.js';
import { getAirport } from '../../../src/environment/airportCatalogue.js';

const PA_PER_INHG = 3386.389;

const snapshot = (over = {}) => ({
  time: { validTimeMs: Date.UTC(2026, 11, 31, 21, 53) },
  conditions: {
    surfaceWindDirFromDeg: 280,
    surfaceWindSpeedMs: 4.1,
    visibilityM: 16_000,
    cloud: { total: 0.4, baseMslM: 700 },
    groundElevationM: 20,
    surfaceTempK: 285.15,
    surfaceDewPointK: 281.15,
    pressureMslPa: 30.01 * PA_PER_INHG,
    ...over,
  },
});

function tune(icao, { comMHz, powered = true, over } = {}) {
  const airport = getAirport(icao);
  return atisRuntime.update({
    airport,
    snapshot: snapshot(over),
    comMHz: comMHz ?? broadcastService(icao).frequencyMHz,
    powered,
  });
}

// ── the no-speech path ──────────────────────────────────────────────────────

test('a browser without speech synthesis still delivers the broadcast', () => {
  /*
    The portability case, and the default here — node has no
    `speechSynthesis`. Headless browsers, muted users and locked-down
    corporate builds all take this path, and it must not be the broken one.
  */
  atisRuntime.reset();
  assert.equal(atisRuntime.canSpeak, false, 'node cannot speak');

  const b = tune('KHAF');
  assert.ok(b?.text?.length > 40, 'the words are there regardless');
  assert.equal(atisRuntime.receivable, true, 'and the radio reports it is receiving');
});

test('speaking without a synthesiser fails quietly rather than throwing', () => {
  atisRuntime.reset();
  tune('KHAF');
  assert.doesNotThrow(() => atisRuntime.replay());
  assert.equal(atisRuntime.replay(), false, 'reports that it could not, and moves on');
});

test('stop and reset are safe with no synthesiser', () => {
  assert.doesNotThrow(() => { atisRuntime.stop(); atisRuntime.reset(); });
});

// ── tuning ──────────────────────────────────────────────────────────────────

test('you receive it only when tuned to the frequency', () => {
  atisRuntime.reset();

  tune('KHAF');
  assert.equal(atisRuntime.receivable, true, 'on frequency');

  tune('KHAF', { comMHz: 122.825 });
  assert.equal(atisRuntime.receivable, false, 'one channel off is off');

  tune('KHAF', { comMHz: 121.500 });
  assert.equal(atisRuntime.receivable, false);
});

test('a dead avionics bus receives nothing', () => {
  atisRuntime.reset();
  tune('KHAF', { powered: false });
  assert.equal(atisRuntime.receivable, false);
});

test('the text exists even when it cannot be received', () => {
  /*
    The panel needs to show the frequency and explain the silence. Losing the
    broadcast object entirely would make "wrong frequency" and "no service
    here" indistinguishable.
  */
  atisRuntime.reset();
  const b = tune('KHAF', { comMHz: 118.000 });
  assert.ok(b?.text, 'built anyway');
  assert.equal(atisRuntime.receivable, false, 'just not audible');
});

test('a field with no service reports nothing at all', () => {
  atisRuntime.reset();
  const b = atisRuntime.update({
    airport: { icao: 'ZZZZ', runways: [] },
    snapshot: snapshot(),
    comMHz: 122.800,
    powered: true,
  });
  assert.equal(b, null);
  assert.equal(atisRuntime.broadcast, null);
});

// ── it does not loop ────────────────────────────────────────────────────────

test('an unchanged broadcast is not repeated', () => {
  /*
    A real ATIS loops forever. A simulator that reproduced that faithfully
    would be unbearable inside ninety seconds, so it speaks on arrival and
    then waits to be asked.
  */
  atisRuntime.reset();
  const spoken = [];
  const original = atisRuntime.speak.bind(atisRuntime);
  atisRuntime.speak = (t) => { spoken.push(t); return original(t); };

  try {
    for (let i = 0; i < 10; i++) tune('KHAF');
    assert.equal(spoken.length, 1, `spoke ${spoken.length} times for one unchanged broadcast`);
  } finally {
    atisRuntime.speak = original;
  }
});

test('tuning away and back plays it again', () => {
  /*
    You did not hear it while you were off frequency, so the next time you
    arrive it is new to you — which is what the radio does.
  */
  atisRuntime.reset();
  const spoken = [];
  const original = atisRuntime.speak.bind(atisRuntime);
  atisRuntime.speak = (t) => { spoken.push(t); return original(t); };

  try {
    tune('KHAF');
    assert.equal(spoken.length, 1);
    tune('KHAF', { comMHz: 121.500 });        // off frequency
    tune('KHAF');                              // back on
    assert.equal(spoken.length, 2, 'played again on re-tune');
  } finally {
    atisRuntime.speak = original;
  }
});

test('changed weather is spoken again', () => {
  atisRuntime.reset();
  const spoken = [];
  const original = atisRuntime.speak.bind(atisRuntime);
  atisRuntime.speak = (t) => { spoken.push(t); return original(t); };

  try {
    tune('KHAF');
    tune('KHAF', { over: { surfaceWindSpeedMs: 12 } });
    assert.equal(spoken.length, 2, 'a new observation is news');
  } finally {
    atisRuntime.speak = original;
  }
});

test('audio off stops the speaking but keeps the text', () => {
  atisRuntime.reset();
  const spoken = [];
  const original = atisRuntime.speak.bind(atisRuntime);
  atisRuntime.speak = (t) => { spoken.push(t); return original(t); };

  try {
    atisRuntime.setEnabled(false);
    const b = tune('KHAF');
    assert.equal(spoken.length, 0, 'said nothing');
    assert.ok(b.text.length > 40, 'but the broadcast is still there to read');
  } finally {
    atisRuntime.speak = original;
    atisRuntime.setEnabled(true);
  }
});

// ── subscribers ─────────────────────────────────────────────────────────────

test('a throwing subscriber does not take the radio down', () => {
  /*
    The same lesson the MQTT adapter and the lighting runtime both learned:
    these run from a timer inside a React tree, and one bad listener must not
    stop everything else.
  */
  atisRuntime.reset();
  const off = atisRuntime.subscribe(() => { throw new Error('bad listener'); });
  try {
    assert.doesNotThrow(() => tune('KHAF'));
    assert.ok(atisRuntime.broadcast, 'and the broadcast still arrived');
  } finally {
    off();
  }
});

test('unsubscribing actually stops the callbacks', () => {
  atisRuntime.reset();
  let calls = 0;
  const off = atisRuntime.subscribe(() => { calls += 1; });
  tune('KHAF');
  const after = calls;
  off();
  tune('KHAF', { over: { surfaceWindSpeedMs: 15 } });
  assert.equal(calls, after, 'no further callbacks');
});

// ── every airport ───────────────────────────────────────────────────────────

test('tuning each field in turn behaves', () => {
  atisRuntime.reset();
  for (const icao of ['KHAF', 'KSQL', 'KPAO', 'EGHI', 'LOWI', 'OMDB']) {
    const b = tune(icao);
    assert.ok(b, `${icao} broadcasts`);
    assert.equal(atisRuntime.receivable, true, `${icao} received on its own frequency`);
    assert.match(b.text, new RegExp(getAirport(icao).name.split(' ')[0], 'i'),
      `${icao} identifies itself`);
  }
});

test('switching airports replaces the broadcast rather than mixing them', () => {
  atisRuntime.reset();
  tune('KHAF');
  assert.match(atisRuntime.broadcast.text, /Half Moon/i);
  tune('OMDB');
  assert.match(atisRuntime.broadcast.text, /Dubai/i);
  assert.doesNotMatch(atisRuntime.broadcast.text, /Half Moon/i);
});
