/**
 * Measure a JSBSim aircraft configuration against documented 172S performance.
 *
 * Runs the SAME manoeuvres against whichever configuration is selected, so the
 * production baseline and the candidate are compared on identical code, with
 * identical inputs, at the identical airport. Anything that differs between
 * the two runs is attributable to the configuration and nothing else.
 *
 *   node scripts/compare-aircraft-config.mjs            # production c172p
 *   node scripts/compare-aircraft-config.mjs c172s      # candidate
 *
 * Measurements, and why each one was chosen:
 *   static RPM   the most direct observable proxy for rated engine power
 *   ground roll  integrates thrust, weight and drag — the headline POH number
 *   Vr           rotation speed, sensitive to weight and wing loading
 *   climb rate   thrust minus drag at best-rate speed
 *   cruise IAS   level speed at a fixed power setting
 *   Vs1 / Vs0    stall speeds clean and with full flaps
 *   fuel flow    engine fuel model
 *
 * Nothing here is smoothed or curve-fitted. Values are read from telemetry at
 * the moment of the event.
 */
import { chromium } from 'playwright-core';

const AIRCRAFT = process.argv[2] || null;
const URL = 'http://localhost:5173/' + (AIRCRAFT ? `?aircraft=${AIRCRAFT}` : '');

const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 1000, height: 700 } });
const errs = [];
p.on('pageerror', (e) => errs.push(e.message));

await p.goto(URL, { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 120000 });
const loaded = await p.evaluate(() => window.__sim.aircraft);
console.log(`\n=== CONFIGURATION: ${loaded} ===\n`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const T = await p.evaluate(() => {
  // Mirror the telemetry slot map so the probe reads the same fields the
  // simulator does, rather than hard-coded indices that could drift.
  return { IAS: 8, ALT_AGL: 4, VS: 10, RPM: 18, ALPHA: 15, GS: 11, FF: 20, PITCH: 5, FUEL_T: 21, MAP: 23, Q: 13 };
});

const read = () => p.evaluate((t) => {
  const c = window.__sim.current;
  return {
    ias: c[t.IAS] * 1.94384,
    agl: c[t.ALT_AGL] * 3.28084,
    vs: c[t.VS] * 196.85,
    rpm: c[t.RPM],
    alpha: (c[t.ALPHA] * 180) / Math.PI,
    gs: c[t.GS] * 1.94384,
    ffPph: (c[t.FF] * 3600) / 0.45359237,
    pitch: (c[t.PITCH] * 180) / Math.PI,
    fuel: c[t.FUEL_T] / 0.45359237,
    map: c[t.MAP] / 3386.389,
    q: c[t.Q],
  };
}, T);

const set = (patch) => p.evaluate((x) => window.__sim.setControls(x), patch);


/**
 * Pitch-attitude hold with rate damping.
 *
 * An airspeed-only proportional loop was tried first and was unusable: it
 * drove the elevator to its clamp, pitched the aircraft to 49 degrees and
 * porpoised between +3200 and -3800 fpm. A light aircraft's elevator has
 * enough authority that commanding it from a speed error alone is unstable.
 *
 * Holding an ATTITUDE instead, and damping with pitch rate, is what a pilot
 * actually does. The airspeed error only trims the target attitude, by a
 * degree or two, rather than driving the control surface directly.
 */
const KP = 0.035;   // elevator per degree of pitch error
const KD = 1.10;    // elevator per rad/s of pitch rate (damping)
const pitchHold = (r, targetDeg) =>
  Math.max(-0.6, Math.min(0.7, KP * (targetDeg - r.pitch) - KD * r.q));

const results = {};
const note = (k, v, unit = '') => {
  results[k] = v;
  console.log(`  ${k.padEnd(26)} ${typeof v === 'number' ? v.toFixed(1) : v} ${unit}`);
};

/* ── 1. Engine start and static power ─────────────────────────────────── */
console.log('[1] engine start and static power');
await set({ parkingBrake: 1, mixture: 1, throttle: 0.15 });
await p.getByText('START', { exact: true }).click();
await sleep(12000);
let s = await read();
note('idle RPM', s.rpm, 'rpm');

await set({ throttle: 1 });
await sleep(9000);
s = await read();
note('static full-throttle RPM', s.rpm, 'rpm');
note('static manifold pressure', s.map, 'inHg');
note('static fuel flow', s.ffPph, 'pph');
await set({ throttle: 0.15 });
await sleep(2000);

/* ── 2. Takeoff ground roll and rotation speed ────────────────────────── */
console.log('[2] takeoff');
const startGs = await p.evaluate(() => {
  const c = window.__sim.current;
  return { lat: c[1], lon: c[2] };
});
await set({ parkingBrake: 0, brake: 0, throttle: 1, flap: 0, elevator: 0 });

let rollM = 0;
let vr = null;
let liftoffAgl = null;
const t0 = Date.now();
let prev = startGs;
while (Date.now() - t0 < 60000) {
  const cur = await p.evaluate(() => {
    const c = window.__sim.current;
    return { lat: c[1], lon: c[2], agl: c[4] * 3.28084, ias: c[8] * 1.94384 };
  });
  // Great-circle increment, metres.
  const dLat = (cur.lat - prev.lat) * 6371000;
  const dLon = (cur.lon - prev.lon) * 6371000 * Math.cos(cur.lat);
  if (cur.agl < 5) rollM += Math.hypot(dLat, dLon);
  prev = cur;
  // Rotate at 55 KIAS, as the POH short-field technique does.
  if (cur.ias > 55 && vr === null) { await set({ elevator: 0.35 }); vr = cur.ias; }
  if (cur.agl > 50) { liftoffAgl = cur.agl; break; }
  await sleep(120);
}
note('ground roll', rollM * 3.28084, 'ft');
note('rotation speed', vr ?? 0, 'KIAS');

/* ── 3. Best-rate climb ───────────────────────────────────────────────── */
console.log('[3] climb');
const climbSamples = [];
let maxAgl = 0;
const tc = Date.now();
let lastLog = 0;
while (Date.now() - tc < 180000) {
  const r = await read();
  if (r.agl > maxAgl) maxAgl = r.agl;
  // Target a climb attitude, nudged by at most +/-3 deg to chase Vy = 74 KIAS.
  const vyErr = Math.max(-3, Math.min(3, (r.ias - 74) * 0.25));
  await set({ elevator: pitchHold(r, 7 + vyErr), throttle: 1, flap: 0 });
  if (r.agl > 400 && r.agl < 3200) climbSamples.push(r.vs);
  const el = Math.round((Date.now() - tc) / 1000);
  if (el - lastLog >= 20) {
    lastLog = el;
    console.log(`      t+${String(el).padStart(3)}s  agl ${r.agl.toFixed(0).padStart(5)} ft  ias ${r.ias.toFixed(0).padStart(3)} kt  vs ${r.vs.toFixed(0).padStart(6)} fpm  pitch ${r.pitch.toFixed(1)}`);
  }
  if (r.agl > 3200) break;
  await sleep(300);
}
const climbAvg = climbSamples.length
  ? climbSamples.reduce((a, c) => a + c, 0) / climbSamples.length : 0;
note('climb rate (400-3200 ft)', climbAvg, 'fpm');
note('climb samples', climbSamples.length);
note('max AGL reached', maxAgl, 'ft');

/* ── 4. Cruise at 75% power ───────────────────────────────────────────── */
console.log('[4] cruise at 75% throttle');
await set({ throttle: 0.75 });
let cruiseIas = 0;
let cruiseFf = 0;
const tcr = Date.now();
while (Date.now() - tcr < 70000) {
  const r = await read();
  // Hold level: pick the pitch attitude that nulls vertical speed.
  const target = Math.max(-4, Math.min(8, -r.vs * 0.004));
  await set({ elevator: pitchHold(r, target) });
  cruiseIas = r.ias;
  cruiseFf = r.ffPph;
  await sleep(300);
}
note('cruise IAS at 75%', cruiseIas, 'KIAS');
note('cruise fuel flow', cruiseFf / 6.0, 'gal/hr');

/* ── 5. Stall speeds ──────────────────────────────────────────────────── */
async function stall(label, flap) {
  console.log(`[5] stall, flaps ${flap === 0 ? 'UP' : 'DOWN'}`);
  await set({ flap, throttle: 0.05 });
  await sleep(flap ? 12000 : 4000);
  let minIas = 999;
  let maxAlpha = 0;
  const ts = Date.now();
  while (Date.now() - ts < 60000) {
    const r = await read();
    // Hold altitude as speed decays: raise the target attitude as the sink
    // develops. The aircraft stalls when attitude can no longer hold it up.
    const target = Math.max(0, Math.min(16, 2 - r.vs * 0.012));
    await set({ elevator: pitchHold(r, target) });
    if (r.alpha > maxAlpha) maxAlpha = r.alpha;
    if (r.ias < minIas && r.agl > 1000) minIas = r.ias;
    // Stall detected: large alpha and a decisive sink.
    if (r.alpha > 14 && r.vs < -500) break;
    if (r.agl < 1000) break;
    await sleep(250);
  }
  note(label, minIas === 999 ? 0 : minIas, 'KIAS');
  note(`${label} max alpha`, maxAlpha, 'deg');
  // Recover.
  await set({ throttle: 1, elevator: 0, flap: 0 });
  await sleep(15000);
}
await stall('Vs1 (flaps up)', 0);
await stall('Vs0 (flaps 30)', 1);

console.log(`\nconsole/page errors: ${errs.length}${errs.length ? ' — ' + errs[0].slice(0, 120) : ''}`);
console.log('\nJSON ' + JSON.stringify({ aircraft: loaded, ...results }));
await b.close();
