/**
 * STAGE 3 VERIFICATION — weather reaches the aircraft THROUGH JSBSim.
 *
 * Runs the real JSBSim WASM build with the real production c172s
 * configuration, in Node, with no browser and no React. It exercises exactly
 * the properties `fdm.worker.js#applyEnvironment` writes, so a pass here means
 * the worker's integration is sound and a failure localises to JSBSim rather
 * than to our plumbing.
 *
 * What each test actually proves is stated in its own assertion messages.
 * Nothing here asserts on the weather engine's own output — that would only
 * prove the weather engine ran. Every assertion reads a value back OUT of
 * JSBSim.
 *
 *   node --test scripts/weather-test/jsbsim-environment.test.mjs
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSBSimSdk } from '@0x62/jsbsim-wasm';

import { windFromToVector, windToJsbsimNED, vectorToWindFrom } from '../../src/weather/windField.js';
import { fitJsbsimBiases, isaTemperature } from '../../src/weather/atmosphere.js';
import { PA_TO_PSF } from '../../src/weather/constants.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const DT = 1 / 120;
const FILES = [
  'aircraft/c172s/c172s.xml',
  'aircraft/c172s/reset00.xml',
  'aircraft/c172s/reset01.xml',
  'engine/engIO360C.xml',
  'engine/prop_Clark_Y7570.xml',
];

const KT = 0.514444;
const FPS_TO_MS = 0.3048;

async function boot() {
  const sdk = await JSBSimSdk.create({
    moduleUrl: import.meta.resolve('@0x62/jsbsim-wasm/wasm/module'),
    wasmUrl: import.meta.resolve('@0x62/jsbsim-wasm/wasm/binary'),
  });
  sdk.mkdir('aircraft/c172s');
  sdk.mkdir('engine');
  sdk.mkdir('systems');
  for (const f of FILES) {
    sdk.writeDataFile(f, new Uint8Array(readFileSync(`${ROOT}/public/aircraft-configs/${f}`)));
  }
  sdk.configurePaths({ aircraftPath: 'aircraft', enginePath: 'engine', systemsPath: 'systems' });
  assert.ok(sdk.loadModelWithOptions('c172s'), 'c172s model loads');
  sdk.setDt(DT);
  return sdk;
}

/** Put the aircraft in level cruise at a chosen true heading and altitude. */
function airborne(sdk, { headingDeg = 90, altFt = 5000, kias = 100 } = {}) {
  const S = (k, v) => sdk.setPropertyValue(k, v);
  S('ic/lat-gc-deg', 37.5134);
  S('ic/long-gc-deg', -122.501);
  S('ic/terrain-elevation-ft', 66);
  S('ic/h-sl-ft', altFt);
  S('ic/psi-true-deg', headingDeg);
  S('ic/phi-deg', 0);
  S('ic/theta-deg', 0);
  S('ic/vc-kts', kias);
  S('ic/gamma-deg', 0);
  assert.ok(sdk.runIc(), 'runIc succeeds');
  S('propulsion/set-running', -1); // all engines running
  S('fcs/throttle-cmd-norm', 0.75);
  S('fcs/mixture-cmd-norm', 1);
}

const P = (sdk, k) => sdk.getPropertyValue(k);
const run = (sdk, n) => { for (let i = 0; i < n; i++) sdk.run(); };

/** The exact write sequence fdm.worker.js#applyEnvironment performs. */
function applyEnvironment(sdk, env) {
  const S = (k, v) => { if (v != null && Number.isFinite(v)) sdk.setPropertyValue(k, v); };
  S('atmosphere/wind-north-fps', env.windNorthFps);
  S('atmosphere/wind-east-fps', env.windEastFps);
  S('atmosphere/wind-down-fps', env.windDownFps);
  S('atmosphere/delta-T', env.deltaTRankine);
  S('atmosphere/P-sl-psf', env.pressureSlPsf);
  if (env.relativeHumidityPct != null) S('atmosphere/RH', env.relativeHumidityPct);
  S('atmosphere/turb-type', env.turbType);
  S('atmosphere/turbulence/milspec/severity', env.turbSeverityIndex);
  S('atmosphere/turbulence/milspec/windspeed_at_20ft_AGL-fps', env.windspeed20ftFps);
}

/** Build the environment the weather engine would, from a met wind. */
function envForWind(dirFromDeg, speedKt, extra = {}) {
  const ned = windToJsbsimNED(windFromToVector(dirFromDeg, speedKt * KT));
  return {
    windNorthFps: ned.northFps,
    windEastFps: ned.eastFps,
    windDownFps: ned.downFps,
    deltaTRankine: 0,
    pressureSlPsf: 101325 * PA_TO_PSF,
    relativeHumidityPct: null,
    turbType: 0,
    turbSeverityIndex: 0,
    windspeed20ftFps: speedKt * KT * 3.280839895,
    ...extra,
  };
}

// ───────────────────────────────────────────────────────────────────────────

test('1. every environmental property we write is accepted and reads back', async () => {
  const sdk = await boot();
  airborne(sdk);
  run(sdk, 10);

  const env = envForWind(270, 20, { deltaTRankine: 18, relativeHumidityPct: 65, turbType: 3, turbSeverityIndex: 2 });
  applyEnvironment(sdk, env);
  run(sdk, 2);

  // A property JSBSim did not bind would read back 0 regardless of the write.
  assert.ok(
    Math.abs(P(sdk, 'atmosphere/wind-east-fps') - env.windEastFps) < 1e-6,
    'atmosphere/wind-east-fps is a real writable property, not a silently ignored name',
  );
  assert.ok(Math.abs(P(sdk, 'atmosphere/delta-T') - 18) < 1e-6, 'atmosphere/delta-T accepted');
  assert.ok(Math.abs(P(sdk, 'atmosphere/P-sl-psf') - env.pressureSlPsf) < 0.5, 'atmosphere/P-sl-psf accepted');
  assert.equal(P(sdk, 'atmosphere/turb-type'), 3, 'turbulence type accepted');
  assert.equal(P(sdk, 'atmosphere/turbulence/milspec/severity'), 2, 'milspec severity accepted');
});

test('2. a 270/20 wind produces the NED components our convention predicts', async () => {
  const sdk = await boot();
  airborne(sdk);
  run(sdk, 10);
  applyEnvironment(sdk, envForWind(270, 20));
  run(sdk, 2);

  // Wind FROM the west = air moving TOWARDS the east = +east, ~0 north.
  const eastMs = P(sdk, 'atmosphere/total-wind-east-fps') * FPS_TO_MS;
  const northMs = P(sdk, 'atmosphere/total-wind-north-fps') * FPS_TO_MS;
  assert.ok(eastMs > 9 && eastMs < 11, `east component ~+10.3 m/s, got ${eastMs.toFixed(2)}`);
  assert.ok(Math.abs(northMs) < 0.01, `north component ~0, got ${northMs.toFixed(4)}`);

  // And the round trip back to a compass direction returns the original wind.
  const back = vectorToWindFrom(eastMs, northMs);
  assert.ok(Math.abs(back.dirFromDeg - 270) < 0.5, `round-trips to 270, got ${back.dirFromDeg.toFixed(1)}`);
});

/**
 * ── WHY THIS TEST IS SHAPED THIS WAY ──
 * The intuitive assertion — "a headwind reduces groundspeed" — is NOT what
 * JSBSim does at the instant wind is applied, and writing the test that way
 * was wrong the first time. JSBSim propagates the aircraft's INERTIAL
 * velocity as state. Introducing a wind changes `vAeroUVW = vUVW - Tl2b *
 * TotalWindNED`, i.e. it changes the AIRSPEED immediately while the
 * groundspeed, being the integrated state, is untouched at that instant.
 * Groundspeed only diverges later, once the aeroplane has flown for a while.
 *
 * So the instantaneous relation is asserted instead. It is exact, it is the
 * direct mechanism by which wind reaches the aerodynamics, and it is a
 * stronger proof than a settled groundspeed would be.
 */
test('3. headwind and tailwind change AIRSPEED instantly, leaving groundspeed to the dynamics', async () => {
  const sdk = await boot();
  airborne(sdk, { headingDeg: 90 }); // flying east
  run(sdk, 240);

  const tasCalm = P(sdk, 'velocities/vtrue-kts');
  const gsCalm = (P(sdk, 'velocities/vg-fps') * FPS_TO_MS) / KT;

  // Wind FROM 090 = a 20 kt headwind for an aircraft heading east. The air is
  // moving west; the aeroplane's speed THROUGH it rises by 20 kt.
  applyEnvironment(sdk, envForWind(90, 20));
  sdk.run();
  const tasHead = P(sdk, 'velocities/vtrue-kts');
  const gsHead = (P(sdk, 'velocities/vg-fps') * FPS_TO_MS) / KT;

  // Wind FROM 270 = a 20 kt tailwind on the same heading.
  applyEnvironment(sdk, envForWind(270, 20));
  sdk.run();
  const tasTail = P(sdk, 'velocities/vtrue-kts');

  assert.ok(
    tasHead - tasCalm > 18 && tasHead - tasCalm < 22,
    `a 20 kt headwind adds ~20 kt of airspeed: ${tasCalm.toFixed(1)} -> ${tasHead.toFixed(1)} kt`,
  );
  assert.ok(
    tasCalm - tasTail > 18 && tasCalm - tasTail < 22,
    `a 20 kt tailwind removes ~20 kt of airspeed: ${tasCalm.toFixed(1)} -> ${tasTail.toFixed(1)} kt`,
  );
  assert.ok(
    Math.abs(gsHead - gsCalm) < 1,
    `groundspeed is NOT touched at the instant wind is applied (${gsCalm.toFixed(2)} -> ${gsHead.toFixed(2)} kt): the wind acts on the aerodynamics, it is not added to the aircraft's position or velocity`,
  );
});

test('4. a crosswind drifts the ground track without yawing the aircraft', async () => {
  const sdk = await boot();
  airborne(sdk, { headingDeg: 90 });
  run(sdk, 240);
  const headingBefore = P(sdk, 'attitude/psi-deg');

  // Wind FROM 180 (the south) while heading east: drift to the north.
  applyEnvironment(sdk, envForWind(180, 25));
  run(sdk, 480);

  const trackDeg = P(sdk, 'flight-path/psi-gt-rad') * (180 / Math.PI);
  const headingAfter = P(sdk, 'attitude/psi-deg');
  const norm = ((trackDeg % 360) + 360) % 360;

  assert.ok(norm < 90 - 3 || norm > 350, `ground track swings left of 090 toward the north, got ${norm.toFixed(1)} deg`);
  assert.ok(
    Math.abs(headingAfter - headingBefore) < 12,
    `heading is essentially unchanged (${headingBefore.toFixed(1)} -> ${headingAfter.toFixed(1)}): a steady wind translates the aircraft, it does not yaw it`,
  );
});

test('5. wind is applied once — writing the same environment repeatedly does not compound it', async () => {
  const sdk = await boot();
  airborne(sdk);
  run(sdk, 60);

  const env = envForWind(270, 20);
  applyEnvironment(sdk, env);
  run(sdk, 2);
  const once = P(sdk, 'atmosphere/total-wind-east-fps');

  for (let i = 0; i < 50; i++) { applyEnvironment(sdk, env); run(sdk, 1); }
  const fifty = P(sdk, 'atmosphere/total-wind-east-fps');

  assert.ok(
    Math.abs(fifty - once) < 1e-6,
    `50 identical writes leave the total wind unchanged (${once.toFixed(4)} vs ${fifty.toFixed(4)} fps) — no feedback loop between total-wind and wind`,
  );
});

test('6. an environment update never moves the aircraft directly', async () => {
  const sdk = await boot();
  airborne(sdk);
  run(sdk, 120);

  const before = {
    lat: P(sdk, 'position/lat-gc-deg'),
    lon: P(sdk, 'position/long-gc-deg'),
    alt: P(sdk, 'position/h-sl-ft'),
    u: P(sdk, 'velocities/u-fps'),
    v: P(sdk, 'velocities/v-fps'),
    w: P(sdk, 'velocities/w-fps'),
  };

  // A violent environment change, applied with NO simulation step in between.
  applyEnvironment(sdk, envForWind(45, 60, { deltaTRankine: 40, pressureSlPsf: 95000 * PA_TO_PSF }));

  assert.equal(P(sdk, 'position/lat-gc-deg'), before.lat, 'latitude unchanged by an environment write');
  assert.equal(P(sdk, 'position/long-gc-deg'), before.lon, 'longitude unchanged by an environment write');
  assert.equal(P(sdk, 'position/h-sl-ft'), before.alt, 'altitude unchanged by an environment write');
  assert.equal(P(sdk, 'velocities/u-fps'), before.u, 'body u velocity unchanged by an environment write');
  assert.equal(P(sdk, 'velocities/v-fps'), before.v, 'body v velocity unchanged by an environment write');
  assert.equal(P(sdk, 'velocities/w-fps'), before.w, 'body w velocity unchanged by an environment write');
});

test('7. temperature bias produces the requested OAT at the aircraft', async () => {
  const sdk = await boot();
  airborne(sdk, { altFt: 5000 });
  run(sdk, 120);

  const altM = P(sdk, 'position/h-sl-meters');
  const targetK = isaTemperature(altM) + 12; // ISA +12
  const fit = fitJsbsimBiases(altM, targetK);

  applyEnvironment(sdk, envForWind(0, 0, { deltaTRankine: fit.deltaTRankine }));
  run(sdk, 2);

  const oatK = P(sdk, 'atmosphere/T-R') * (5 / 9);
  assert.ok(
    Math.abs(oatK - targetK) < 0.6,
    `OAT matches the requested temperature at this altitude: wanted ${targetK.toFixed(2)} K, JSBSim reports ${oatK.toFixed(2)} K`,
  );
  assert.ok(
    P(sdk, 'atmosphere/density-altitude') > P(sdk, 'atmosphere/pressure-altitude'),
    'a warmer-than-standard day raises density altitude above pressure altitude',
  );
});

test('8. sea-level pressure drives pressure altitude', async () => {
  const sdk = await boot();
  airborne(sdk, { altFt: 3000 });
  run(sdk, 120);

  applyEnvironment(sdk, envForWind(0, 0, { pressureSlPsf: 101325 * PA_TO_PSF }));
  run(sdk, 2);
  const paStd = P(sdk, 'atmosphere/pressure-altitude');

  // 29.21 inHg — a deep low, ~700 ft of indicated error against 29.92.
  applyEnvironment(sdk, envForWind(0, 0, { pressureSlPsf: 98930 * PA_TO_PSF }));
  run(sdk, 2);
  const paLow = P(sdk, 'atmosphere/pressure-altitude');

  assert.ok(
    paLow - paStd > 500 && paLow - paStd < 950,
    `a 24 hPa lower QNH raises pressure altitude by ~660 ft, got ${(paLow - paStd).toFixed(0)} ft`,
  );
});

test('9. milspec turbulence perturbs the aircraft, and severity 0 leaves it calm', async () => {
  const sdk = await boot();
  airborne(sdk);
  run(sdk, 240);

  applyEnvironment(sdk, envForWind(270, 20, { turbType: 0, turbSeverityIndex: 0 }));
  run(sdk, 240);
  let calmSpread = 0;
  let base = P(sdk, 'atmosphere/total-wind-east-fps');
  for (let i = 0; i < 240; i++) {
    sdk.run();
    calmSpread = Math.max(calmSpread, Math.abs(P(sdk, 'atmosphere/total-wind-east-fps') - base));
  }

  applyEnvironment(sdk, envForWind(270, 20, { turbType: 3, turbSeverityIndex: 4 }));
  run(sdk, 120);
  let turbSpread = 0;
  for (let i = 0; i < 480; i++) {
    sdk.run();
    turbSpread = Math.max(turbSpread, Math.abs(P(sdk, 'atmosphere/total-wind-east-fps') - base));
  }

  assert.ok(calmSpread < 1e-6, `severity 0 gives a perfectly steady wind (spread ${calmSpread.toFixed(6)} fps)`);
  assert.ok(turbSpread > 0.5, `milspec severity 4 makes the total wind fluctuate (spread ${turbSpread.toFixed(3)} fps)`);
});
