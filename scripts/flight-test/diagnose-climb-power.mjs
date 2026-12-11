/**
 * PHASE 1c — where does the climb shortfall actually come from?
 *
 * Phase 1b measured the candidate's best rate of climb at 498 fpm against a
 * POH figure of 730 fpm, and suspected excess drag in the inherited
 * aerodynamic tables. This settles that by measuring the energy balance
 * directly at a steady climb point, rather than inferring it:
 *
 *     shaft power -> propeller -> thrust power
 *     thrust power - drag power = excess power = climb rate x weight / 33000
 *
 * With four of those five terms observable, the fifth is not a matter of
 * opinion. If drag power is plausible for a 172 and shaft power is far below
 * the engine's rating, the deficiency is the engine operating point, not the
 * aerodynamics — and changing the drag tables would be the wrong fix.
 *
 * Method is inherited from measure-performance.mjs and deliberately unchanged:
 * pitch set by trim only, wings levelled on the lateral axes only, one fresh
 * JSBSim instance per run.
 *
 *   node scripts/flight-test/diagnose-climb-power.mjs [aircraft] [altFt] [iasKt] [trim]
 */
import { JSBSimSdk } from '@0x62/jsbsim-wasm';
import { readFileSync } from 'node:fs';

const AC = process.argv[2] || 'c172s';
const ALT = Number(process.argv[3] || 2000);
const IAS0 = Number(process.argv[4] || 75);
const TRIM = Number(process.argv[5] ?? 0.02);
const FUEL = AC === 'c172s' ? 168 : 100;

const ENGINE = AC === 'c172s'
  ? ['engine/engIO360C.xml', 'engine/prop_Clark_Y7570.xml']
  : ['engine/eng_io320.xml', 'engine/prop_75in2f.xml'];
const FILES = [`aircraft/${AC}/${AC}.xml`, `aircraft/${AC}/reset00.xml`,
  `aircraft/${AC}/reset01.xml`, ...ENGINE];

const sdk = await JSBSimSdk.create({
  moduleUrl: new URL('../../node_modules/@0x62/jsbsim-wasm/dist/wasm/jsbsim_wasm.mjs', import.meta.url).href,
  wasmUrl: new URL('../../node_modules/@0x62/jsbsim-wasm/dist/wasm/jsbsim_wasm.wasm', import.meta.url).href,
});
sdk.mkdir(`aircraft/${AC}`);
sdk.mkdir('engine');
sdk.mkdir('systems');
for (const f of FILES) sdk.writeDataFile(f, new Uint8Array(readFileSync('public/aircraft-configs/' + f)));
sdk.configurePaths({ aircraftPath: 'aircraft', enginePath: 'engine', systemsPath: 'systems' });
if (!sdk.loadModelWithOptions(AC)) throw new Error(`could not load ${AC}`);
sdk.setDt(1 / 120);

const P = (k) => sdk.getPropertyValue(k);
const S = (k, v) => sdk.setPropertyValue(k, v);

S('propulsion/tank[0]/contents-lbs', FUEL);
S('propulsion/tank[1]/contents-lbs', FUEL);
S('ic/h-sl-ft', ALT);
S('ic/vc-kts', IAS0);
S('ic/gamma-deg', 0);
S('ic/theta-deg', 5);
S('ic/psi-true-deg', 0);
S('ic/phi-deg', 0);
sdk.runIc();
S('fcs/mixture-cmd-norm', 1);
S('fcs/throttle-cmd-norm', 1);
S('propulsion/magneto_cmd', 3);
S('propulsion/set-running', -1);
S('fcs/elevator-cmd-norm', 0);
S('fcs/pitch-trim-cmd-norm', TRIM);

for (let i = 0; i < 420 * 120; i++) {
  if (i % 10 === 0) {
    S('fcs/aileron-cmd-norm', Math.max(-0.5, Math.min(0.5,
      -1.6 * P('attitude/phi-rad') - 0.9 * P('velocities/p-rad_sec'))));
    S('fcs/rudder-cmd-norm', Math.max(-0.5, Math.min(0.5,
      -2.0 * P('aero/beta-rad') - 0.5 * P('velocities/r-rad_sec'))));
  }
  sdk.run();
}

const W = P('inertia/weight-lbs');
const vs = P('velocities/h-dot-fps') * 60;
const vtrue = P('velocities/vtrue-fps');
const hp = P('propulsion/engine[0]/power-hp');
const thrust = P('propulsion/engine[0]/thrust-lbs');
// `forces/fwx-aero-lbs` is the aerodynamic force along the wind X axis, which
// is already signed opposite to the flight path. Take the magnitude.
const drag = Math.abs(P('forces/fwx-aero-lbs'));
const thrustHp = (thrust * vtrue) / 550;
const dragHp = (drag * vtrue) / 550;
const excessHp = (vs * W) / 33000;

console.log(`\n=== ${AC} @ ${ALT} ft, trim ${TRIM} ===`);
console.log(`  weight                ${W.toFixed(0)} lb`);
console.log(`  IAS / climb           ${P('velocities/vc-kts').toFixed(1)} kt / ${vs.toFixed(0)} fpm`);
console.log(`  alpha                 ${(P('aero/alpha-rad') * 57.3).toFixed(1)} deg`);
console.log('  --- engine ---');
console.log(`  RPM                   ${P('propulsion/engine[0]/engine-rpm').toFixed(0)}  (rated 2700)`);
console.log(`  manifold pressure     ${P('propulsion/engine[0]/map-inhg').toFixed(1)} inHg`);
console.log(`  SHAFT POWER           ${hp.toFixed(1)} hp   (rated ${AC === 'c172s' ? 180 : 160})`);
console.log('  --- propeller ---');
console.log(`  thrust                ${thrust.toFixed(0)} lbf`);
console.log(`  thrust power          ${thrustHp.toFixed(1)} hp`);
console.log(`  efficiency            ${(thrustHp / hp).toFixed(3)}`);
console.log('  --- airframe ---');
console.log(`  drag                  ${drag.toFixed(0)} lbf`);
console.log(`  drag power            ${dragHp.toFixed(1)} hp`);
console.log(`  LIFT/DRAG RATIO       ${(W / drag).toFixed(1)}   (a real 172 is about 10-11 at Vy)`);
console.log('  --- balance ---');
console.log(`  excess power          ${excessHp.toFixed(1)} hp   (climb x W / 33000)`);
console.log(`  thrust - drag power   ${(thrustHp - dragHp).toFixed(1)} hp   (should match)`);
console.log(`\n  IF the engine delivered its full rating at this efficiency:`);
const ratedThrustHp = (AC === 'c172s' ? 180 : 160) * (thrustHp / hp);
console.log(`    climb would be      ${(((ratedThrustHp - dragHp) * 33000) / W).toFixed(0)} fpm`);
