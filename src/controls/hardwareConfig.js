/**
 * Where the hardware link points, and who it logs in as.
 *
 * ── NOTHING SENSITIVE IS COMMITTED ──
 * No broker address, username or password is hardcoded here. Values come from
 * `localStorage` first (set through the HUD panel) and fall back to Vite env
 * vars for a developer who would rather keep them in `.env.local`.
 *
 * `.env.local` is already gitignored (`*.local`).
 *
 * ── AND BE CLEAR ABOUT WHAT THE BROWSER CANNOT HIDE ──
 * Whatever credentials this file loads are sent from the browser and are
 * therefore visible in devtools, in the WebSocket frames, and in localStorage.
 * This is not a flaw to be fixed in JavaScript — it is a property of running a
 * client in a browser. Two things make it acceptable here:
 *
 *   1. The broker's WebSocket listener is bound to 127.0.0.1, so only this
 *      workstation can reach it at all.
 *   2. The account used (`flight_simulator_browser`) is READ-ONLY on
 *      `flight-simulator/controls/#` by ACL. Leaking it grants the ability to
 *      watch a potentiometer, and nothing else.
 *
 * Do not reuse that password anywhere that matters, and do not widen the
 * account's ACL to make something else convenient.
 */

const STORAGE_KEY = 'flightsim.hardware.mqtt';

/** Shipped defaults. Address and topic only — never credentials. */
export const DEFAULT_CONFIG = {
  url: 'ws://127.0.0.1:9001',
  topic: 'flight-simulator/controls/state',
  username: '',
  password: '',
  /** Opt-in by design: nothing connects until the pilot asks it to. */
  autoConnect: false,
};

function fromEnv() {
  const env = import.meta.env ?? {};
  const pick = (k) => (typeof env[k] === 'string' && env[k] ? env[k] : undefined);
  return {
    url: pick('VITE_MQTT_URL'),
    topic: pick('VITE_MQTT_TOPIC'),
    username: pick('VITE_MQTT_USERNAME'),
    password: pick('VITE_MQTT_PASSWORD'),
  };
}

function fromStorage() {
  if (typeof localStorage === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    // Corrupt entry should not prevent the simulator from starting.
    return {};
  }
}

/** Effective config: defaults < env < localStorage. */
export function loadHardwareConfig() {
  const env = fromEnv();
  const stored = fromStorage();
  const merged = { ...DEFAULT_CONFIG };
  for (const src of [env, stored]) {
    for (const [k, v] of Object.entries(src)) {
      if (v !== undefined && v !== null && v !== '') merged[k] = v;
    }
  }
  // `autoConnect` is boolean and must survive an explicit `false`, which the
  // loop above would have skipped.
  if (typeof stored.autoConnect === 'boolean') merged.autoConnect = stored.autoConnect;
  return merged;
}

export function saveHardwareConfig(patch) {
  if (typeof localStorage === 'undefined') return loadHardwareConfig();
  const next = { ...loadHardwareConfig(), ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Private browsing or a full quota. The session still works; it just will
    // not be remembered.
  }
  return next;
}

export function clearHardwareConfig() {
  if (typeof localStorage !== 'undefined') localStorage.removeItem(STORAGE_KEY);
}

/** For the panel: never render a password back to the screen. */
export function redactConfig(cfg) {
  return { ...cfg, password: cfg.password ? '••••••••' : '' };
}
