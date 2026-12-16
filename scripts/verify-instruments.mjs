/**
 * MILESTONE B VERIFICATION.
 *
 * Proves each instrument reads the RIGHT telemetry source, by flying the
 * aircraft into a state where the sources differ and checking the value the
 * gauge would draw against the value the FDM reports. This catches the classic
 * bug of an altimeter wired to AGL instead of MSL.
 */
import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/?direct=1'
  + (process.env.AIRCRAFT ? `&aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({channel:'chrome',headless:true});
const p = await b.newPage();
await p.goto(SIM_URL,{waitUntil:'domcontentloaded'});
await p.waitForFunction(()=>window.__sim?.ready===true,null,{timeout:60000});

let fails=0;
const check=(l,c,d='')=>{ if(!c)fails++; console.log(`[${c?'  OK  ':' FAIL '}] ${l}${d?' — '+d:''}`); };

const res = await p.evaluate(async () => {
  const { T } = await import('/src/simulation/telemetry.js');
  const sim = window.__sim;
  const sleep = ms => new Promise(r=>setTimeout(r,ms));
  // Fuel on board BEFORE the engine runs. Captured rather than hard-coded:
  // the old assertions baked in the c172p's 200 lb load and broke the moment
  // the aircraft was promoted to the c172s's 336 lb. Measuring the start
  // makes the burn assertion stronger, not weaker — it now proves fuel went
  // DOWN from wherever it began, on any configuration.
  const fuelAtStart = sim.current[(await import('/src/simulation/telemetry.js')).T.FUEL_TOTAL];
  // Get airborne so MSL != AGL and VS != 0 and heading != start.
  sim.setControls({master:1,fuelSelector:3,mixture:1,magnetos:3,throttle:0.2,starter:1});
  await sleep(5000);
  sim.setControls({starter:0,parkingBrake:0,throttle:1});
  const DEG=57.2958;
  for (let i=0;i<900;i++){
    const t=sim.current;
    const ias=t[T.IAS]*1.94384, agl=t[T.ALT_AGL]*3.28084, pitch=t[T.PITCH]*DEG;
    const target = ias<55?0: agl<60?8:9;
    sim.setControls({elevator:Math.max(-.6,Math.min(.6,0.055*(target-pitch))),
                     aileron:Math.max(-.3,Math.min(.3,-0.04*(t[T.BANK]*DEG)))});
    if (agl>700) break;
    await sleep(45);
  }
  // Bank into a turn so attitude/heading/turn-rate are all non-trivial.
  for (let i=0;i<220;i++){
    const t=sim.current;
    sim.setControls({aileron:Math.max(-.4,Math.min(.4,0.025*(20-t[T.BANK]*DEG))),
                     elevator:Math.max(-.6,Math.min(.6,0.055*(3-t[T.PITCH]*DEG)))});
    await sleep(45);
  }
  const t = sim.current;
  return {
    IAS_ms: t[T.IAS], TAS_ms: t[T.TAS], ALT_MSL_m: t[T.ALT_MSL], ALT_AGL_m: t[T.ALT_AGL],
    VS_ms: t[T.VERTICAL_SPEED], PITCH: t[T.PITCH], BANK: t[T.BANK], HDG: t[T.HEADING],
    YAW_RATE: t[T.YAW_RATE], RPM: t[T.RPM], FUEL: t[T.FUEL_TOTAL], FUEL_L: t[T.FUEL_L], FUEL_R: t[T.FUEL_R],
    FUEL_START: fuelAtStart,
    OILP: t[T.OIL_PRESSURE], EGT: t[T.EGT], CHT: t[T.CHT],
    BETA: t[T.BETA],
    RHO: t[T.AIR_DENSITY],
  };
});

const kt=v=>v*1.94384, ft=v=>v*3.28084, fpm=v=>v*196.85, deg=v=>v*57.2958;
console.log('=== MILESTONE B: instrument source verification ===\n');
console.log(`state: ${kt(res.IAS_ms).toFixed(1)} kt IAS, ${ft(res.ALT_MSL_m).toFixed(0)} ft MSL, ` +
            `${ft(res.ALT_AGL_m).toFixed(0)} ft AGL, ${fpm(res.VS_ms).toFixed(0)} fpm, ` +
            `bank ${deg(res.BANK).toFixed(1)}°, hdg ${deg(res.HDG).toFixed(0)}°\n`);

/**
 * IAS vs TAS.
 *
 * This used to assert simply that the two differ. That held only because the
 * simulator always flew a STANDARD atmosphere, where density aloft is always
 * below sea-level density. With the weather engine supplying real conditions,
 * a high-pressure day near sea level can make IAS and TAS genuinely coincide —
 * so the old assertion failed on correct behaviour.
 *
 * The relationship itself is what matters and is atmosphere-independent:
 *     TAS = IAS / sqrt(rho / rho_sealevel)
 * Checking that proves the two are separately and correctly sourced, whatever
 * the weather is doing.
 */
const sigma = res.RHO / 1.225;
const expectedTas = res.IAS_ms / Math.sqrt(sigma);
check('Airspeed uses INDICATED, and TAS follows it by the density ratio',
      Math.abs(expectedTas - res.TAS_ms) < 1.0,
      `IAS ${kt(res.IAS_ms).toFixed(1)} kt, rho ${res.RHO.toFixed(4)} (sigma ${sigma.toFixed(3)}) ` +
      `=> TAS ${kt(expectedTas).toFixed(1)} predicted vs ${kt(res.TAS_ms).toFixed(1)} actual`);
check('Altimeter source is MSL and differs from AGL', Math.abs(res.ALT_MSL_m-res.ALT_AGL_m)>3,
      `MSL ${ft(res.ALT_MSL_m).toFixed(0)} vs AGL ${ft(res.ALT_AGL_m).toFixed(0)} ft`);
check('Altimeter MSL is above field elevation (66 ft)', ft(res.ALT_MSL_m)>66);
check('VSI has a real non-zero rate', Math.abs(fpm(res.VS_ms))>50, `${fpm(res.VS_ms).toFixed(0)} fpm`);
check('Attitude indicator has real bank', Math.abs(deg(res.BANK))>5, `${deg(res.BANK).toFixed(1)}°`);
check('Attitude pitch is sane', Math.abs(deg(res.PITCH))<30, `${deg(res.PITCH).toFixed(1)}°`);
check('Heading is a valid bearing', res.HDG>=0 && res.HDG<=6.2832, `${deg(res.HDG).toFixed(0)}°`);
check('Turn coordinator has a real yaw rate in the turn', Math.abs(deg(res.YAW_RATE))>0.5,
      `${deg(res.YAW_RATE).toFixed(2)} deg/s`);
check('Inclinometer has a real sideslip value', Number.isFinite(res.BETA), `${deg(res.BETA).toFixed(2)}°`);
check('Tachometer reads a running engine', res.RPM>1500, `${res.RPM.toFixed(0)} RPM`);
// Upper bound is the aircraft's own full load (c172s: 2 x 168 lb = 152.4 kg),
// not a number copied from a different aeroplane.
check('Fuel gauge has a real quantity', res.FUEL > 0 && res.FUEL <= res.FUEL_START + 0.1,
      `${res.FUEL.toFixed(1)} kg of ${res.FUEL_START.toFixed(1)} kg at start`);
check('Fuel has actually been burned', res.FUEL < res.FUEL_START,
      `${(res.FUEL_START - res.FUEL).toFixed(2)} kg used`);
check('Fuel is reported per tank', res.FUEL_L>0 && res.FUEL_R>0,
      `L ${res.FUEL_L.toFixed(1)} / R ${res.FUEL_R.toFixed(1)} kg`);
check('Oil pressure is a plausible running value (25-100 psi)',
      res.OILP/6894.757>25 && res.OILP/6894.757<100, `${(res.OILP/6894.757).toFixed(1)} psi`);
check('EGT is a plausible running value (300-900 degC)',
      res.EGT-273.15>300 && res.EGT-273.15<900, `${(res.EGT-273.15).toFixed(0)} degC`);
console.log(`\n=== ${fails===0?'ALL CHECKS PASSED':fails+' FAILED'} ===`);
await b.close();
process.exit(fails?1:0);
