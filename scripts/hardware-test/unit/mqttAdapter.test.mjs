/**
 * UNIT TESTS — the hardware link's TRANSPORT half.
 *
 * `hardwareMapper.test.mjs` covers every decision the link makes. This file
 * covers the thing the mapper cannot see: the socket. Specifically, the states
 * the adapter reports and the cleanup it performs when a broker behaves badly
 * — refuses the connection, accepts it and then says nothing, rejects the
 * subscription, or vanishes mid-flight.
 *
 * All of it runs against a STUB client injected through `connectImpl`, so
 * there is no broker, no network, and no timing flakiness. The stub implements
 * only the four events and two methods the adapter actually uses; if the
 * adapter ever starts relying on more of the mqtt.js surface, these tests fail
 * loudly rather than passing against a mock that quietly invented behaviour.
 *
 *   node --test "scripts/hardware-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { createMqttAdapter, LINK_STATUS } from '../../../src/controls/mqttAdapter.js';
import { WATCHDOG_MS } from '../../../src/controls/hardwareMapper.js';
import { axisOwners, releaseAxis } from '../../../src/controls/axisOwnership.js';

/**
 * A stand-in for an mqtt.js client.
 *
 * Deliberately inert: it fires NOTHING on its own. Every test drives it
 * explicitly, so "the adapter connected" is always something a test caused
 * rather than something that happened to race into place.
 */
function stubClient() {
  const handlers = new Map();
  const c = {
    subscribed: null,
    subscribeError: null,
    ended: false,
    on(evt, fn) { handlers.set(evt, fn); return c; },
    subscribe(topic, _opts, cb) {
      c.subscribed = topic;
      cb(c.subscribeError);
    },
    end() { c.ended = true; },
    // ── test-side triggers ──
    fire(evt, ...args) { handlers.get(evt)?.(...args); },
    has(evt) { return handlers.has(evt); },
  };
  return c;
}

/**
 * An adapter wired to a stub, with a fake clock and recorded control writes.
 *
 * `autoConnect` fires the broker's `connect` event synchronously from inside
 * `connectImpl`, which is what a real already-running broker effectively does
 * from the adapter's point of view.
 */
function harness({ autoConnect = true, subscribeError = null } = {}) {
  const writes = [];
  let clock = 1_000_000;
  let client = null;

  const adapter = createMqttAdapter({
    setControlsImpl: (patch) => writes.push({ ...patch }),
    cycleFlapsImpl: () => {},
    cycleMagnetosImpl: () => {},
    cycleFuelSelectorImpl: () => {},
    adjustHeadingBugImpl: () => {},
    syncHeadingBugImpl: () => {},
    now: () => clock,
    connectImpl: (url, opts) => {
      client = stubClient();
      client.url = url;
      client.opts = opts;
      client.subscribeError = subscribeError;
      // The adapter registers its handlers immediately after this returns, so
      // `connect` cannot be fired from here — defer it by a microtask.
      if (autoConnect) queueMicrotask(() => client.fire('connect'));
      return client;
    },
  });

  return {
    adapter, writes,
    get client() { return client; },
    advance: (ms) => { clock += ms; },
  };
}

const CFG = {
  url: 'ws://127.0.0.1:9001',
  topic: 'flight-simulator/controls/state',
  username: 'flight_simulator_browser',
  password: 'secret',
};

const payload = (o = {}) => JSON.stringify({ roll: 0, pitch: 0, throttle: 0, brake: 0, ...o });

test.afterEach(() => {
  for (const a of ['elevator', 'aileron', 'rudder']) releaseAxis(a, axisOwners()[a]);
});

// ── connecting ───────────────────────────────────────────────────────────────

test('a successful connect subscribes to the configured topic and reports CONNECTED', async (t) => {
  const h = harness();
  const snap = await h.adapter.connect(CFG);
  t.after(() => h.adapter.disconnect());

  assert.equal(snap.state, LINK_STATUS.CONNECTED);
  assert.equal(h.client.subscribed, CFG.topic, 'subscribed to the configured topic');
  assert.equal(h.client.url, CFG.url);
});

test('credentials are passed to the client but never retried in a loop', async (t) => {
  const h = harness();
  await h.adapter.connect(CFG);
  t.after(() => h.adapter.disconnect());

  assert.equal(h.client.opts.username, CFG.username);
  assert.equal(h.client.opts.password, CFG.password);
  /*
    THE important assertion in this file.

    `reconnectPeriod: 0` is what stops a stopped Mosquitto from producing an
    endless background reconnect storm — one failed attempt, one error, stop.
    It is a one-character change to break and produces no visible symptom
    until someone notices the console or the CPU.
  */
  assert.equal(h.client.opts.reconnectPeriod, 0, 'exactly one connection attempt');
});

test('blank credentials are sent as undefined, not as empty strings', async (t) => {
  const h = harness();
  await h.adapter.connect({ ...CFG, username: '', password: '' });
  t.after(() => h.adapter.disconnect());

  /*
    An anonymous broker rejects a client that offers a zero-length username —
    it is not the same as offering none. This is the difference between
    "works on a default Mosquitto" and "Connection refused: Not authorized".
  */
  assert.equal(h.client.opts.username, undefined);
  assert.equal(h.client.opts.password, undefined);
});

test('connect() resolves rather than throwing when the client constructor fails', async () => {
  const writes = [];
  const adapter = createMqttAdapter({
    setControlsImpl: (p) => writes.push(p),
    connectImpl: () => { throw new Error('ws:// is blocked'); },
  });

  // A UI click handler awaits this; it must never need a try/catch.
  const snap = await adapter.connect(CFG);
  assert.equal(snap.state, LINK_STATUS.ERROR);
  assert.match(snap.error, /blocked/);
});

test('a broker error surfaces as ERROR with the broker\'s own message', async () => {
  const h = harness({ autoConnect: false });
  const pending = h.adapter.connect(CFG);
  h.client.fire('error', new Error('Connection refused: Not authorized'));

  const snap = await pending;
  assert.equal(snap.state, LINK_STATUS.ERROR);
  assert.match(snap.error, /Not authorized/);
});

test('a rejected subscription is an ERROR, not a silent CONNECTED', async (t) => {
  const h = harness({ subscribeError: new Error('not authorised on that topic') });
  const snap = await h.adapter.connect(CFG);
  t.after(() => h.adapter.disconnect());

  /*
    The nastiest failure this link can have: the socket is genuinely open, so
    everything looks healthy, but a topic ACL means no sample will ever
    arrive. Reporting CONNECTED here would send the pilot hunting for a wiring
    fault that does not exist.
  */
  assert.equal(snap.state, LINK_STATUS.ERROR);
  assert.match(snap.error, /subscribe failed/);
});

test('connecting twice does not open a second socket', async (t) => {
  const h = harness();
  await h.adapter.connect(CFG);
  const first = h.client;
  await h.adapter.connect(CFG);
  t.after(() => h.adapter.disconnect());

  assert.equal(h.client, first, 'the existing client is reused');
});

// ── messages ─────────────────────────────────────────────────────────────────

test('a published sample reaches the aircraft controls', async (t) => {
  const h = harness();
  await h.adapter.connect(CFG);
  t.after(() => h.adapter.disconnect());

  h.client.fire('message', CFG.topic, Buffer.from(payload()));          // arm
  h.client.fire('message', CFG.topic, Buffer.from(payload({ roll: 0.8 })));

  assert.ok(h.writes.some((w) => w.aileron === 0.8), 'roll reached the controls');
  assert.equal(h.adapter.snapshot().messageCount, 2);
});

test('malformed payloads are counted, not applied', async (t) => {
  const h = harness();
  await h.adapter.connect(CFG);
  t.after(() => h.adapter.disconnect());

  h.client.fire('message', CFG.topic, Buffer.from('{"roll":'));   // truncated JSON
  h.client.fire('message', CFG.topic, Buffer.from('not json at all'));

  const snap = h.adapter.snapshot();
  assert.equal(snap.malformedCount, 2, 'both counted as malformed');
  assert.equal(snap.sampleCount, 0, 'neither reached the mapper');
  assert.equal(h.writes.length, 0, 'nothing was commanded');
  /*
    A garbled stream must NOT look like a dead one. The sketch is running and
    publishing; the payload format is wrong. Those need different fixes, so
    the state stays CONNECTED and the malformed count is what tells the story.
  */
  assert.equal(snap.state, LINK_STATUS.CONNECTED);
});

test('a message arriving after a STALE period restores CONNECTED', async (t) => {
  const h = harness();
  await h.adapter.connect(CFG);
  t.after(() => h.adapter.disconnect());

  h.client.fire('message', CFG.topic, Buffer.from(payload()));
  h.advance(WATCHDOG_MS + 500);
  assert.equal(h.adapter.mapper.tick(), true, 'the watchdog fired');

  h.client.fire('message', CFG.topic, Buffer.from(payload({ roll: 0.5 })));
  assert.equal(h.adapter.snapshot().state, LINK_STATUS.CONNECTED,
    'the link recovers by itself when the panel starts publishing again');
});

// ── losing the link ──────────────────────────────────────────────────────────

test('a dropped socket releases every axis the hardware was holding', async () => {
  const h = harness();
  await h.adapter.connect(CFG);

  h.client.fire('message', CFG.topic, Buffer.from(payload()));
  h.client.fire('message', CFG.topic, Buffer.from(payload({ roll: 0.8, pitch: -0.6 })));
  assert.equal(axisOwners().aileron, 'velxio-mqtt', 'hardware is holding the axes');

  h.client.fire('close');

  assert.equal(h.adapter.snapshot().state, LINK_STATUS.DISCONNECTED);
  assert.notEqual(axisOwners().aileron, 'velxio-mqtt', 'aileron handed back');
  assert.notEqual(axisOwners().elevator, 'velxio-mqtt', 'elevator handed back');
});

test('a socket dropped mid-crank stops the starter', async () => {
  const h = harness();
  await h.adapter.connect(CFG);

  h.client.fire('message', CFG.topic, Buffer.from(payload({ starterButton: 0 })));
  h.client.fire('message', CFG.topic, Buffer.from(payload({ starterButton: 1 })));
  assert.ok(h.writes.some((w) => w.starter === 1), 'the starter was engaged');

  h.client.fire('close');

  /*
    The starter is a LEVEL — it cranks for as long as it is held — so a link
    that dies mid-start leaves nothing to send the release. Without this the
    motor stays engaged indefinitely.
  */
  const last = h.writes.filter((w) => 'starter' in w).pop();
  assert.equal(last.starter, 0, 'the starter was released when the link died');
});

test('a close after an ERROR does not overwrite the reason it failed', async () => {
  const h = harness({ autoConnect: false });
  const pending = h.adapter.connect(CFG);
  h.client.fire('error', new Error('Connection refused: Not authorized'));
  await pending;

  // mqtt.js emits `close` straight after `error`; the useful message is the
  // first one, and a bare DISCONNECTED would throw away the only clue.
  h.client.fire('close');

  const snap = h.adapter.snapshot();
  assert.equal(snap.state, LINK_STATUS.ERROR);
  assert.match(snap.error, /Not authorized/);
});

test('disconnect() ends the client and hands back the axes', async () => {
  const h = harness();
  await h.adapter.connect(CFG);
  h.client.fire('message', CFG.topic, Buffer.from(payload()));
  h.client.fire('message', CFG.topic, Buffer.from(payload({ roll: 0.8 })));

  const c = h.client;
  h.adapter.disconnect();

  assert.equal(c.ended, true, 'the socket was closed');
  assert.equal(h.adapter.snapshot().state, LINK_STATUS.DISCONNECTED);
  assert.notEqual(axisOwners().aileron, 'velxio-mqtt');
});

test('reconnecting resets the arming state', async (t) => {
  const h = harness();
  await h.adapter.connect(CFG);
  h.client.fire('message', CFG.topic, Buffer.from(payload()));
  assert.equal(h.adapter.snapshot().armed, true);

  h.adapter.disconnect();
  await h.adapter.connect(CFG);
  t.after(() => h.adapter.disconnect());

  /*
    A fresh link must re-prove the sticks are centred. Carrying `armed` across
    a reconnect would mean a panel that was unplugged at full deflection, and
    plugged back in still at full deflection, would command it instantly.
  */
  assert.equal(h.adapter.snapshot().armed, false, 'arming is not inherited');
  assert.equal(h.adapter.snapshot().messageCount, 0, 'counters restart');
});

// ── subscribers ──────────────────────────────────────────────────────────────

test('subscribers are notified immediately and on every change', async (t) => {
  const h = harness();
  const seen = [];
  const off = h.adapter.subscribe((s) => seen.push(s.state));

  assert.deepEqual(seen, [LINK_STATUS.DISCONNECTED], 'called once with the current state');

  await h.adapter.connect(CFG);
  t.after(() => h.adapter.disconnect());
  assert.ok(seen.includes(LINK_STATUS.CONNECTED));

  off();
  const count = seen.length;
  h.client.fire('message', CFG.topic, Buffer.from(payload()));
  assert.equal(seen.length, count, 'unsubscribed listeners stop being called');
});

test('one broken subscriber cannot kill the link', async (t) => {
  const h = harness();
  const good = [];
  h.adapter.subscribe(() => { throw new Error('a React render blew up'); });
  h.adapter.subscribe((s) => good.push(s.state));

  await h.adapter.connect(CFG);
  t.after(() => h.adapter.disconnect());
  h.client.fire('message', CFG.topic, Buffer.from(payload()));          // arm
  h.client.fire('message', CFG.topic, Buffer.from(payload({ roll: 0.8 })));

  assert.ok(good.includes(LINK_STATUS.CONNECTED),
    'the healthy subscriber still receives updates');
  assert.ok(h.writes.length > 0, 'and controls are still being written');
});
