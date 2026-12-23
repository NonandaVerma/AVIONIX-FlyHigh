/**
 * Velxio virtual hardware -> aircraft controls, over MQTT/WebSocket.
 *
 * The TRANSPORT half of the hardware link. All of the decision-making —
 * deadzones, arming, the throttle threshold, the watchdog — lives in
 * `hardwareMapper.js`, which has no idea MQTT exists and is tested without it.
 *
 *     Velxio ESP32  --MQTT/TCP-->  Mosquitto  --MQTT/WebSocket-->  this file
 *                                  :1883                           :9001
 *
 * ── WHY THE BROWSER USES WEBSOCKETS AND THE ESP32 DOES NOT ──
 * JavaScript in a page cannot open a raw TCP socket, so the simulator cannot
 * speak to port 1883 the way the microcontroller does. Mosquitto therefore
 * runs a second listener on 9001 with `protocol websockets`, bound to
 * 127.0.0.1 so it is reachable from this workstation and nowhere else.
 *
 * ── OPT-IN, ALWAYS ──
 * Nothing here runs until `connect()` is called from the HUD panel. There is
 * no auto-connect and no reconnect storm: if Mosquitto is not running, one
 * attempt fails, the status says so, and it stops. A simulator that silently
 * retries a dead socket forever costs CPU, floods the console, and tells the
 * pilot nothing.
 */
import mqtt from 'mqtt';
import { setControls, cycleFlaps, cycleMagnetos, getControl } from './aircraftControls.js';
import { FUEL_SELECTOR_LABELS, T } from '../simulation/telemetry.js';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { avionics } from '../instruments/avionicsState.js';
import { createHardwareMapper, parseControlSample, WATCHDOG_MS } from './hardwareMapper.js';
import { loadHardwareConfig } from './hardwareConfig.js';

export const LINK_STATUS = {
  DISCONNECTED: 'DISCONNECTED',
  CONNECTING: 'CONNECTING',
  CONNECTED: 'CONNECTED',
  /** Connected, but no sample has arrived within the watchdog window. */
  STALE: 'STALE',
  ERROR: 'ERROR',
};

/** Live aircraft heading in degrees, exactly as `InputManager.js` reads it. */
const currentHeadingDeg = () => ((simulation.current?.[T.HEADING] ?? 0) * 180) / Math.PI;

/** How often the watchdog is evaluated. Cheap; nowhere near a render path. */
const TICK_MS = 250;

export function createMqttAdapter({
  setControlsImpl = setControls,
  cycleFlapsImpl = cycleFlaps,
  cycleMagnetosImpl = cycleMagnetos,
  /*
    No `cycleFuelSelector` exists in aircraftControls — the keyboard binding
    does this inline — so it is defined here rather than inventing a new
    export that only this adapter would use.
  */
  /*
    The heading bug is relative to the CURRENT heading when it has never been
    set, so both of these need live telemetry — read the same way
    `InputManager.js` does, so the knob and the `,`/`.` keys cannot disagree.
  */
  adjustHeadingBugImpl = (deltaDeg) => avionics.adjustHeadingBug(deltaDeg, currentHeadingDeg()),
  syncHeadingBugImpl = () => avionics.syncHeadingBug(currentHeadingDeg()),
  cycleFuelSelectorImpl = () => {
    const current = Number(getControl('fuelSelector') ?? 3);
    setControls({ fuelSelector: (current + 1) % FUEL_SELECTOR_LABELS.length });
  },
  connectImpl = mqtt.connect,
  now = () => Date.now(),
} = {}) {
  const mapper = createHardwareMapper({
    setControls: setControlsImpl,
    cycleFlaps: cycleFlapsImpl,
    cycleMagnetos: cycleMagnetosImpl,
    cycleFuelSelector: cycleFuelSelectorImpl,
    adjustHeadingBug: adjustHeadingBugImpl,
    syncHeadingBug: syncHeadingBugImpl,
    now,
  });

  let client = null;
  let timer = null;
  const listeners = new Set();

  const status = {
    state: LINK_STATUS.DISCONNECTED,
    error: null,
    url: null,
    topic: null,
    connectedAtMs: null,
    lastMessageAtMs: null,
    messageCount: 0,
    /** Messages that arrived but could not be parsed — a sketch/format problem. */
    malformedCount: 0,
  };

  const snapshot = () => ({
    ...status,
    armed: mapper.state.armed,
    brakeArmed: mapper.state.brakeArmed,
    sampleCount: mapper.state.sampleCount,
    lastSample: mapper.state.lastSample,
    applied: mapper.state.applied,
    notices: mapper.state.notices,
    ageMs: status.lastMessageAtMs ? now() - status.lastMessageAtMs : null,
  });

  function emit() {
    const s = snapshot();
    for (const fn of listeners) {
      try { fn(s); } catch { /* a broken listener must not kill the link */ }
    }
  }

  function setState(next, error = null) {
    status.state = next;
    status.error = error;
    emit();
  }

  function startTimer() {
    stopTimer();
    timer = setInterval(() => {
      if (mapper.tick()) {
        // Watchdog fired: axes released, brake cleared. Say so rather than
        // leaving a CONNECTED badge above frozen numbers.
        setState(LINK_STATUS.STALE, `no data for over ${Math.round(WATCHDOG_MS / 1000)} s`);
      } else {
        emit();
      }
    }, TICK_MS);
  }

  function stopTimer() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  /**
   * Open the link. Resolves once connected or failed — it never throws, so a
   * UI click handler does not need a try/catch.
   */
  function connect(overrides = {}) {
    if (client) return Promise.resolve(snapshot());
    const cfg = { ...loadHardwareConfig(), ...overrides };

    status.url = cfg.url;
    status.topic = cfg.topic;
    status.messageCount = 0;
    status.malformedCount = 0;
    mapper.reset();
    setState(LINK_STATUS.CONNECTING);

    return new Promise((resolve) => {
      let settled = false;
      const finish = () => { if (!settled) { settled = true; resolve(snapshot()); } };

      try {
        client = connectImpl(cfg.url, {
          username: cfg.username || undefined,
          password: cfg.password || undefined,
          // ONE attempt. See the note at the top of this file: a silent
          // reconnect loop against a stopped broker is worse than an error.
          reconnectPeriod: 0,
          connectTimeout: 8000,
          clean: true,
          protocolVersion: 4,
        });
      } catch (err) {
        client = null;
        setState(LINK_STATUS.ERROR, err?.message ?? String(err));
        finish();
        return;
      }

      client.on('connect', () => {
        status.connectedAtMs = now();
        client.subscribe(cfg.topic, { qos: 0 }, (err) => {
          if (err) {
            setState(LINK_STATUS.ERROR, `subscribe failed: ${err.message}`);
          } else {
            setState(LINK_STATUS.CONNECTED);
            startTimer();
          }
          finish();
        });
      });

      client.on('message', (_topic, payload) => {
        status.messageCount++;
        status.lastMessageAtMs = now();
        const sample = parseControlSample(payload);
        if (!sample) {
          status.malformedCount++;
          emit();
          return;
        }
        mapper.apply(sample);
        if (status.state !== LINK_STATUS.CONNECTED) setState(LINK_STATUS.CONNECTED);
        else emit();
      });

      client.on('error', (err) => {
        /*
          Most common causes, in the order you will actually meet them:
            - Mosquitto service stopped            -> connection refused
            - wrong/missing credentials            -> "Connection refused: Not authorized"
            - ws:// blocked or 9001 not listening  -> WebSocket error
        */
        setState(LINK_STATUS.ERROR, err?.message ?? String(err));
        finish();
      });

      client.on('close', () => {
        if (status.state !== LINK_STATUS.ERROR) setState(LINK_STATUS.DISCONNECTED);
        mapper.stop();
        stopTimer();
        finish();
      });
    });
  }

  /** Close the link and hand every axis back to the keyboard. */
  function disconnect() {
    stopTimer();
    mapper.stop();
    if (client) {
      try { client.end(true); } catch { /* already gone */ }
      client = null;
    }
    setState(LINK_STATUS.DISCONNECTED);
  }

  function subscribe(fn) {
    listeners.add(fn);
    /*
      Guarded for the same reason `emit()` is, and a sharper one.

      This first call runs INSIDE the caller's `useEffect`, so a subscriber
      that throws here does not merely break itself — it propagates out of
      `subscribe`, fails the effect, and takes down the mounting component.
      `emit()` had this covered from the start; the registration call did not,
      which meant the one listener guaranteed to run on every mount was the
      only unprotected one.
    */
    try { fn(snapshot()); } catch { /* a broken listener must not kill the link */ }
    return () => listeners.delete(fn);
  }

  return {
    connect, disconnect, subscribe, snapshot, mapper,
    get connected() { return status.state === LINK_STATUS.CONNECTED; },
  };
}

/** The application's single adapter instance. */
export const hardwareLink = createMqttAdapter();

if (typeof window !== 'undefined') window.__hardwareLink = hardwareLink;
