/**
 * PHASE 1b — steady-state performance measurement, headless.
 *
 * Measures the three figures Phase 1 could not: best rate of climb and the
 * speed that produces it, cruise speed and fuel flow, and stall speeds clean
 * and with flaps.
 *
 * ── Why a separate harness ──
 * `verify-controller-physics.mjs` flies a ROUTE. A route autopilot climbs at
 * whatever speed its schedule picks, so a climb figure read off it measures the
 * schedule as much as the aeroplane. That ambiguity is exactly what Phase 1
 * could not resolve. `controller/FlightController.js` is neither used nor
 * modified by this file.
 *
 * ── Method, and the four failures that shaped it ──
 *
 *  1. PITCH IS LEFT TO TRIM. There is no pitch controller at all. The aircraft
 *     is trimmed and allowed to settle into its own speed and climb angle,
 *     which is what a trim wheel physically does. A pitch controller was tried
 *     twice and both attempts measured the controller: a speed-to-elevator
 *     loop pitched to 49 degrees and porpoised +/-3500 fpm; a pitch-attitude
 *     loop answered the untrimmed initial condition with a 65 degree
 *     excursion, stalled, and hit the ground.
 *
 *  2. WINGS ARE LEVELLED, lateral axes only. Without it every sweep diverged
 *     into a spiral: full power, hands off, a 172 rolls off and settles at
 *     110+ kt descending 2000 fpm. That measures the spiral, not the climb.
 *     Levelling the wings never touches pitch, so the climb figure stays
 *     controller-free.
 *
 *  3. ONE SDK INSTANCE PER DATA POINT. Once JSBSim produces a NaN it never
 *     recovers — not even across `runIc()`. A single early divergence silently
 *     poisoned every later measurement in the same instance, which is why an
 *     earlier version reported UNVERIFIED across the board for reasons that
 *     had nothing to do with the aircraft.
 *
 *  4. LOW ALTITUDE FOR SEA-LEVEL FIGURES. At 12,000 ft with the mixture full
 *     rich the aircraft DESCENDED at full throttle. Full rich is the wrong
 *     configuration at altitude, and the POH climb figure is a sea-level one,
 *     so the measurement is taken low.
 *
 * ── Honesty rules ──
 *  - Steadiness is TESTED, not assumed. A window that is not flat within the
 *    stated tolerance is reported UNVERIFIED, never replaced by the last
 *    sample, a mean of a transient, or an extrapolation.
 *  - No aircraft parameter is adjusted to move a result toward the POH.
 *
 * Usage:
 *   node scripts/flight-test/measure-performance.mjs --aircraft=c172s --fuel=168
 */
import { JSBSimSdk } from '@0x62/jsbsim-wasm';
import { readFileSync } from 'node:fs';

const CONFIGS = {
  c172p: ['aircraft/c172p/c172p.xml', 'aircraft/c172p/reset00.xml',
    'aircraft/c172p/reset01.xml', 'engine/eng_io320.xml', 'engine/prop_75in2f.xml'],
  c172s: ['aircraft/c172s/c172s.xml', 'aircraft/c172s/reset00.xml',
    'aircraft/c172s/reset01.xml', 'engine/engIO360C.xml', 'engine/prop_Clark_Y7570.xml'],
};

const arg = (n, d) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split('=')[1] ?? d;
const AIRCRAFT = arg('aircraft', 'c172s'); // production default (Phase 1d)
const FUEL = Number(arg('fuel', '100'));
if (!CONFIGS[AIRCRAFT]) throw new Error(`unknown aircraft ${AIRCRAFT}`);

/** A fresh simulator. See failure 3 in the header for why this is per-point. */
async function fresh() {
  const sdk = await JSBSimSdk.create({
    moduleUrl: new URL('../../node_modules/@0x62/jsbsim-wasm/dist/wasm/jsbsim_wasm.mjs', import.meta.url).href,
    wasmUrl: new URL('../../node_modules/@0x62/jsbsim-wasm/dist/wasm/jsbsim_wasm.wasm', import.meta.url).href,
  });
  sdk.mkdir(`aircraft/${AIRCRAFT}`);
  sdk.mkdir('engine');
  sdk.mkdir('systems');
  for (const f of CONFIGS[AIRCRAFT]) {
    sdk.writeDataFile(f, new Uint8Array(readFileSync('public/aircraft-configs/' + f)));
  }
  sdk.configurePaths({ aircraftPath: 'aircraft', enginePath: 'engine', systemsPath: 'systems' });
  if (!sdk.loadModelWithOptions(AIRCRAFT)) throw new Error(`could not load ${AIRCRAFT}`);
  sdk.setDt(1 / 120);
  return sdk;
}

/**
 * Fly one steady-state point. `trim` sets the pitch attitude indirectly,
 * exactly as a trim wheel does. Returns means over the final third of the run,
 * plus whether that window was actually flat.
 */
async function point({ altFt, trim, throttle, flap = 0, seconds = 180, startIas = 75 }) {
  const sdk = await fresh();
  const P = (k) => sdk.getPropertyValue(k);
  const S = (k, v) => sdk.setPropertyValue(k, v);

  S('propulsion/tank[0]/contents-lbs', FUEL);
  S('propulsion/tank[1]/contents-lbs', FUEL);
  S('ic/h-sl-ft', altFt);
  S('ic/vc-kts', startIas);
  S('ic/gamma-deg', 0);
  S('ic/theta-deg', 5);
  S('ic/psi-true-deg', 0);
  S('ic/phi-deg', 0);
  sdk.runIc();

  S('fcs/mixture-cmd-norm', 1);
  S('fcs/throttle-cmd-norm', throttle);
  S('fcs/flap-cmd-norm', flap);
  S('propulsion/magneto_cmd', 3);
  S('propulsion/set-running', -1);
  S('fcs/elevator-cmd-norm', 0);
  S('fcs/pitch-trim-cmd-norm', trim);

  const ias = []; const vs = []; const ff = []; const alpha = []; const rpm = [];
  const sampleFrom = Math.floor(seconds * 120 * 0.66);
  for (let i = 0; i < seconds * 120; i++) {
    if (i % 10 === 0) {
      // Wings-leveller — lateral axes only. See failure 2.
      const phi = P('attitude/phi-rad');
      const p = P('velocities/p-rad_sec');
      const beta = P('aero/beta-rad');
      const r = P('velocities/r-rad_sec');
      S('fcs/aileron-cmd-norm', Math.max(-0.5, Math.min(0.5, -1.6 * phi - 0.9 * p)));
      S('fcs/rudder-cmd-norm', Math.max(-0.5, Math.min(0.5, -2.0 * beta - 0.5 * r)));
    }
    sdk.run();
    if (i > sampleFrom && i % 120 === 0) {
      ias.push(P('velocities/vc-kts'));
      vs.push(P('velocities/h-dot-fps') * 60);
      ff.push(P('propulsion/engine[0]/fuel-flow-rate-pps') * 3600);
      alpha.push((P('aero/alpha-rad') * 180) / Math.PI);
      rpm.push(P('propulsion/engine[0]/engine-rpm'));
    }
  }
  const weight = P('inertia/weight-lbs');
  sdk.destroy?.();

  const mean = (a) => a.reduce((x, c) => x + c, 0) / a.length;
  const spread = (a) => Math.max(...a) - Math.min(...a);
  const finite = ias.every(Number.isFinite) && vs.every(Number.isFinite);
  return {
    ias: mean(ias), vs: mean(vs), ff: mean(ff), alpha: mean(alpha), rpm: mean(rpm), weight,
    steady: finite && spread(ias) < 3 && spread(vs) < 200,
    spreadIas: finite ? spread(ias) : NaN,
    spreadVs: finite ? spread(vs) : NaN,
  };
}

const out = { aircraft: AIRCRAFT, fuelPerTank: FUEL };
const say = (k, v, unit = '') => {
  out[k] = v;
  console.log(`  ${k.padEnd(36)} ${String(v === null ? 'UNVERIFIED' : v.toFixed(1)).padStart(10)} ${unit}`);
};

console.log(`\n=== ${AIRCRAFT}  fuel ${FUEL} lb/tank ===`);

/* ── 1. Climb: sweep trim, find the best rate and the speed it occurs at ── */
console.log('\n[1] climb, full throttle, 2000 ft, pitch set by TRIM only');
const climb = [];
// The sweep must extend past the best-rate point or the maximum cannot be
// identified; and 180 s was not long enough for the phugoid to settle, so the
// runs are longer. The STEADINESS TOLERANCE IS UNCHANGED — the fix is more
// settling time, not a looser test.
// Trim authority differs between configurations (different CG and weight), so
// the useful sweep range is not the same for both. Chosen per aircraft rather
// than forcing one range and reporting the other as unmeasurable.
const CLIMB_TRIMS = AIRCRAFT === 'c172p'
  ? [-0.60, -0.50, -0.42, -0.34, -0.26, -0.20]
  : [-0.16, -0.10, -0.04, 0.02, 0.08, 0.14];
for (const trim of CLIMB_TRIMS) {
  const r = await point({ altFt: 2000, trim, throttle: 1, seconds: 420 });
  console.log(`      trim ${trim.toFixed(2).padStart(5)}  ${r.ias.toFixed(1).padStart(5)} kt`
    + `  ${r.vs.toFixed(0).padStart(5)} fpm   [${r.steady ? 'steady' : 'NOT steady'}]`);
  if (r.steady) climb.push(r);
}
if (climb.length) {
  const best = climb.reduce((a, c) => (c.vs > a.vs ? c : a));
  say('weight at measurement', best.weight, 'lb');
  say('best rate of climb', best.vs, 'fpm');
  say('speed at best climb (measured Vy)', best.ias, 'KIAS');
} else {
  say('best rate of climb', null);
  say('speed at best climb (measured Vy)', null);
}

/* ── 2. Cruise: 75% throttle, trimmed for level flight ── */
console.log('\n[2] cruise, 75% throttle, 2000 ft');
let cruise = null;
const CRUISE_TRIMS = AIRCRAFT === 'c172p'
  ? [-0.34, -0.26, -0.20, -0.14]
  : [0.02, 0.08, 0.14, 0.20];
for (const trim of CRUISE_TRIMS) {
  const r = await point({ altFt: 2000, trim, throttle: 0.75, seconds: 420, startIas: 105 });
  console.log(`      trim ${trim.toFixed(2).padStart(5)}  ${r.ias.toFixed(1).padStart(5)} kt`
    + `  ${r.vs.toFixed(0).padStart(5)} fpm  ${r.rpm.toFixed(0)} rpm   [${r.steady ? 'steady' : 'NOT steady'}]`);
  if (r.steady && Math.abs(r.vs) < 120 && (!cruise || Math.abs(r.vs) < Math.abs(cruise.vs))) cruise = r;
}
say('cruise IAS at 75% throttle', cruise ? cruise.ias : null, 'KIAS');
say('cruise RPM', cruise ? cruise.rpm : null, 'rpm');
say('cruise fuel flow', cruise ? cruise.ff / 6.0 : null, 'gal/hr');

/* ── 3. Stalls ──
   The stall speed is the lowest airspeed at which a STEADY trimmed state still
   exists; past it the aircraft cannot hold one, which is what a stall is. Trim
   points that fail the steadiness test are therefore evidence, not noise. */
async function stall(label, flap) {
  console.log(`\n[3] stall, flaps ${flap ? '30' : 'UP'}, idle power, 6000 ft`);
  let slowest = null;
  for (const trim of [-0.30, -0.45, -0.60, -0.75, -0.90, -1.0]) {
    const r = await point({ altFt: 6000, trim, throttle: 0, flap, seconds: 150, startIas: 70 });
    console.log(`      trim ${trim.toFixed(2).padStart(5)}  ${r.ias.toFixed(1).padStart(5)} kt`
      + `  ${r.vs.toFixed(0).padStart(5)} fpm  alpha ${r.alpha.toFixed(1)}deg`
      + `   [${r.steady ? 'steady' : 'NOT steady — at or past the stall'}]`);
    if (r.steady && (!slowest || r.ias < slowest.ias)) slowest = r;
  }
  say(label, slowest ? slowest.ias : null, 'KIAS (slowest steady)');
  say(`${label} alpha`, slowest ? slowest.alpha : null, 'deg');
}
await stall('Vs1 (flaps up)', 0);
await stall('Vs0 (flaps 30)', 1);

console.log('\nJSON ' + JSON.stringify(out));
