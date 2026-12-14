/**
 * UNIT TESTS — wind vectors and the atmosphere.
 *
 * These two modules are where a sign error or a unit slip would be invisible
 * at runtime and wrong everywhere. Every test here states the physical fact it
 * is pinning down, not just the arithmetic.
 *
 *   node --test scripts/weather-test/unit/
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  windFromToVector, vectorToWindFrom, windComponents, windShear,
  windToJsbsimNED, blendWinds, interpolateWind, surfaceWindAt,
  logWindProfileFactor,
} from '../../../src/weather/windField.js';
import {
  isaTemperature, isaPressure, isaAltitudeForPressure, pressureAltitude,
  densityAltitude, airDensity, dewPointK, relativeHumidity, fitJsbsimBiases,
  geopotentialToGeometric, geometricToGeopotential, indicatedAltitude,
  altimeterOffset, saturationVapourPressure,
} from '../../../src/weather/atmosphere.js';
import { ISA_P0_PA, ISA_T0_K } from '../../../src/weather/constants.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol,
  `${msg ?? ''} expected ${b}, got ${a} (tol ${tol})`);

// ── Wind direction convention ──────────────────────────────────────────────

test('wind FROM a compass bearing becomes a vector moving the opposite way', () => {
  // A westerly (270) blows TOWARD the east: +u, zero v.
  const w = windFromToVector(270, 10);
  near(w.u, 10, 1e-9, 'westerly moves air east');
  near(w.v, 0, 1e-9, 'westerly has no north component');

  // A northerly (000) blows TOWARD the south: -v.
  const n = windFromToVector(0, 10);
  near(n.u, 0, 1e-9);
  near(n.v, -10, 1e-9, 'northerly moves air south');

  // A southerly (180) blows TOWARD the north: +v.
  near(windFromToVector(180, 10).v, 10, 1e-9, 'southerly moves air north');
  // An easterly (090) blows TOWARD the west: -u.
  near(windFromToVector(90, 10).u, -10, 1e-9, 'easterly moves air west');
});

test('vector -> direction round-trips for every 15 degrees', () => {
  for (let dir = 0; dir < 360; dir += 15) {
    const v = windFromToVector(dir, 7.5);
    const back = vectorToWindFrom(v.u, v.v);
    near(back.speedMs, 7.5, 1e-9, `speed at ${dir}`);
    // Shortest signed difference, so 359.9999 vs 0 counts as ~0 and not ~360.
    const diff = ((back.dirFromDeg - dir + 540) % 360) - 180;
    near(diff, 0, 1e-6, `direction at ${dir} (got ${back.dirFromDeg})`);
  }
});

test('a calm wind reports direction 0 rather than a NaN bearing', () => {
  const calm = vectorToWindFrom(0, 0);
  assert.equal(calm.speedMs, 0);
  assert.ok(Number.isFinite(calm.dirFromDeg), 'direction is a finite number when calm');
});

test('interpolating wind in u/v crosses the 360/0 seam correctly', () => {
  // THE bug this project must never have: averaging 350 and 010 as NUMBERS
  // gives 180 — the exact opposite direction. In u/v it gives 000.
  const a = windFromToVector(350, 10);
  const b = windFromToVector(10, 10);
  const mid = interpolateWind(a, b, 0.5);
  const dir = vectorToWindFrom(mid.u, mid.v).dirFromDeg;
  assert.ok(dir > 359 || dir < 1, `midpoint of 350 and 010 is ~000, got ${dir.toFixed(2)}`);

  const naiveAverage = (350 + 10) / 2;
  assert.equal(naiveAverage, 180, 'the naive average really is 180 — which is why we do not use it');
});

test('blending opposing winds of equal weight gives calm, not a wrong direction', () => {
  const blended = blendWinds([
    { wind: windFromToVector(270, 10), weight: 1 },
    { wind: windFromToVector(90, 10), weight: 1 },
  ]);
  near(Math.hypot(blended.u, blended.v), 0, 1e-9, 'equal opposing winds cancel');
});

test('blendWinds ignores null winds and zero weights, and returns null when nothing is usable', () => {
  assert.equal(blendWinds([{ wind: null, weight: 1 }]), null);
  assert.equal(blendWinds([{ wind: { u: 1, v: 1 }, weight: 0 }]), null);
  const only = blendWinds([
    { wind: { u: 4, v: 0 }, weight: 2 },
    { wind: null, weight: 5 },
  ]);
  near(only.u, 4, 1e-9, 'a single usable sample survives whatever its weight');
});

// ── Wind components ────────────────────────────────────────────────────────

test('headwind, tailwind and crosswind resolve against a runway', () => {
  // Runway 12 at KHAF is 137 true.
  const rwy = 137;

  // Straight down the runway.
  const head = windComponents(137, 10, rwy);
  near(head.headwind, 10, 1e-9, 'wind from the runway heading is pure headwind');
  near(head.crossAbs, 0, 1e-9);

  // Straight from behind.
  const tail = windComponents(317, 10, rwy);
  near(tail.headwind, -10, 1e-9, 'wind from the reciprocal is pure tailwind');
  near(tail.tailwind, 10, 1e-9);

  // 90 degrees off, from the left of a 137 heading => from 047.
  const left = windComponents(47, 10, rwy);
  near(left.headwind, 0, 1e-9, '90 degrees off gives no headwind');
  near(left.crossAbs, 10, 1e-9);
  assert.equal(left.fromLeft, true, 'wind from 047 is on the left of a 137 heading');

  // ...and from the right => from 227.
  const right = windComponents(227, 10, rwy);
  near(right.crossAbs, 10, 1e-9);
  assert.equal(right.fromLeft, false);
});

test('a 45-degree wind splits into equal head and cross components', () => {
  const c = windComponents(180, 10, 135);
  near(c.headwind, 10 * Math.cos(Math.PI / 4), 1e-9);
  near(c.crossAbs, 10 * Math.sin(Math.PI / 4), 1e-9);
});

test('wind shear measures the VECTOR difference, so a direction reversal is severe', () => {
  const lower = windFromToVector(270, 10);
  const upperSameSpeed = windFromToVector(90, 10); // reversed, identical speed
  const shear = windShear(lower, upperSameSpeed, 304.8);

  // Scalar speed difference is zero; the vector difference is 20 m/s.
  near(shear, 20 * 1.943844492, 1e-6,
    'a 180-degree reversal at constant speed is ~39 kt/1000 ft of shear, not zero');

  assert.equal(windShear(lower, upperSameSpeed, 0), 0, 'zero height difference yields no shear');
  assert.equal(windShear(null, upperSameSpeed, 300), 0, 'a missing level yields no shear, not NaN');
});

// ── JSBSim frame ───────────────────────────────────────────────────────────

test('the JSBSim NED triple negates the vertical component', () => {
  // Our `w` is positive UP (an updraught); JSBSim's third component is DOWN.
  const ned = windToJsbsimNED({ u: 3, v: 4, w: 5 });
  near(ned.eastFps, 3 * 3.280839895, 1e-6, 'u becomes east');
  near(ned.northFps, 4 * 3.280839895, 1e-6, 'v becomes north');
  near(ned.downFps, -5 * 3.280839895, 1e-6, 'an updraught is NEGATIVE down');
});

// ── Boundary layer ─────────────────────────────────────────────────────────

test('the log wind profile is 1.0 at the 10 m reference and weaker below it', () => {
  near(logWindProfileFactor(10), 1, 1e-9, 'the reference height is unscaled by definition');
  assert.ok(logWindProfileFactor(2) < 1, 'wind is slower near the ground');
  assert.ok(logWindProfileFactor(100) > 1, 'wind is faster above the reference');
  assert.ok(Number.isFinite(logWindProfileFactor(0)), 'ground level does not produce -Infinity');
});

test('surface wind backs anticlockwise in the north and clockwise in the south', () => {
  const ref = windFromToVector(270, 10);
  const north = vectorToWindFrom(...Object.values(surfaceWindAt(600, ref, 37)).slice(0, 2));
  const south = vectorToWindFrom(...Object.values(surfaceWindAt(600, ref, -37)).slice(0, 2));
  // Northern hemisphere veers the gradient wind clockwise with height.
  assert.ok(north.dirFromDeg > 270 && north.dirFromDeg < 290,
    `northern hemisphere veers with height, got ${north.dirFromDeg.toFixed(1)}`);
  assert.ok(south.dirFromDeg < 270 && south.dirFromDeg > 250,
    `southern hemisphere backs with height, got ${south.dirFromDeg.toFixed(1)}`);
});

// ── ISA ────────────────────────────────────────────────────────────────────

/**
 * The published 1976 standard-atmosphere table is tabulated against
 * GEOPOTENTIAL height, while every function in atmosphere.js takes GEOMETRIC
 * altitude — that is the convention the whole weather engine runs on. So the
 * reference heights are converted before comparison.
 *
 * Getting this wrong is not a rounding matter: at 11 km the two differ by 19 m
 * and 68 Pa, which is larger than the tolerance a careless test would use. An
 * earlier draft of this test compared geometric input against geopotential
 * references and "found a bug" that did not exist.
 */
test('the standard atmosphere reproduces its published reference values', () => {
  const atGeopot = (hGeopot) => geopotentialToGeometric(hGeopot);

  near(isaTemperature(0), ISA_T0_K, 1e-9, 'sea-level temperature is 288.15 K');
  near(isaPressure(0), ISA_P0_PA, 1e-6, 'sea-level pressure is 101325 Pa');

  near(isaTemperature(atGeopot(5000)), 255.65, 0.01, '5000 m geopotential is -17.5 C');
  near(isaPressure(atGeopot(5000)), 54019.9, 2, '5000 m geopotential is 540.2 hPa');
  near(isaPressure(atGeopot(11000)), 22632.1, 2, 'the tropopause is 226.3 hPa');
  near(isaTemperature(atGeopot(11000)), 216.65, 0.01, 'the tropopause is -56.5 C');
  near(isaTemperature(atGeopot(15000)), 216.65, 0.01, 'the lower stratosphere is isothermal');
  near(isaPressure(atGeopot(15000)), 12044.6, 5, '15 km geopotential is 120.4 hPa');

  // The familiar aviation figures, at geometric altitude as a pilot means it.
  near(isaPressure(3048), 69681, 20, '10,000 ft is ~696.8 hPa');
  near(isaTemperature(3048) - 273.15, -4.8, 0.1, '10,000 ft is about -5 C');
  near(isaPressure(1828.8), 81200, 60, '6,000 ft is ~812 hPa');
});

test('pressure and altitude invert each other', () => {
  for (const alt of [0, 500, 1500, 3000, 6000, 10000, 14000]) {
    near(isaAltitudeForPressure(isaPressure(alt)), alt, 0.5, `round trip at ${alt} m`);
  }
});

test('geopotential and geometric height convert both ways', () => {
  for (const h of [0, 1000, 5000, 11000, 20000]) {
    near(geopotentialToGeometric(geometricToGeopotential(h)), h, 1e-6, `round trip at ${h} m`);
  }
  assert.ok(geopotentialToGeometric(10000) > 10000,
    'geometric altitude exceeds geopotential height (gravity weakens with height)');
  near(geopotentialToGeometric(10000) - 10000, 15.8, 1.0,
    'the correction at 10 km is ~16 m — small, but applied rather than ignored');
});

test('pressure altitude equals true altitude only on a standard-pressure day', () => {
  near(pressureAltitude(isaPressure(1000)), 1000, 0.5);
  // A low-pressure day: the aircraft is lower than its pressure altitude says.
  const lowDayPressureAt1000m = isaPressure(1000, 98000);
  assert.ok(pressureAltitude(lowDayPressureAt1000m) > 1000,
    'under low pressure, pressure altitude reads HIGHER than true altitude');
});

test('density altitude rises on a hot day and falls on a cold one', () => {
  const p = isaPressure(1000);
  const standard = densityAltitude(p, isaTemperature(1000));
  near(standard, 1000, 15, 'on a standard day density altitude equals true altitude');

  const hot = densityAltitude(p, isaTemperature(1000) + 20);
  const cold = densityAltitude(p, isaTemperature(1000) - 20);
  assert.ok(hot > standard + 500, `+20 C raises density altitude (${hot.toFixed(0)} m)`);
  assert.ok(cold < standard - 500, `-20 C lowers density altitude (${cold.toFixed(0)} m)`);
});

test('humid air is LESS dense than dry air at the same temperature and pressure', () => {
  // Counter-intuitive but correct, and aviation-relevant on a hot humid day:
  // water vapour (18 g/mol) is lighter than the air it displaces (29 g/mol).
  const dry = airDensity(101325, 303.15, 0);
  const humid = airDensity(101325, 303.15, 100);
  assert.ok(humid < dry, `humid ${humid.toFixed(4)} < dry ${dry.toFixed(4)} kg/m3`);
  near(dry, 1.165, 0.01, 'dry air at 30 C and 1013 hPa is ~1.165 kg/m3');
});

test('dew point and relative humidity are inverses, and dew point never exceeds temperature', () => {
  for (const rh of [10, 35, 60, 85, 100]) {
    const td = dewPointK(293.15, rh);
    near(relativeHumidity(293.15, td), rh, 0.5, `RH round trip at ${rh}%`);
    assert.ok(td <= 293.15 + 1e-6, 'dew point cannot exceed the temperature');
  }
  near(dewPointK(293.15, 100), 293.15, 0.1, 'at 100% RH the dew point IS the temperature');
});

test('saturation vapour pressure follows the published values', () => {
  near(saturationVapourPressure(273.15), 611, 3, '0 C is ~611 Pa');
  near(saturationVapourPressure(293.15), 2339, 20, '20 C is ~2.34 kPa');
});

// ── Altimetry ──────────────────────────────────────────────────────────────

test('an altimeter set to the local QNH reads the true altitude', () => {
  const qnh = 99000;
  const trueAlt = 800;
  const ambient = isaPressure(trueAlt, qnh);
  near(indicatedAltitude(ambient, qnh), trueAlt, 1.0,
    'with the correct setting the needle tells the truth');
});

test('leaving 29.92 set on a low-pressure day makes the altimeter over-read', () => {
  const qnh = 98930;            // 29.21 inHg
  const standard = ISA_P0_PA;   // 29.92 inHg
  const ambient = isaPressure(600, qnh);
  const offset = altimeterOffset(ambient, standard, qnh);
  assert.ok(offset > 0, 'the altimeter reads HIGH when the setting is above the true QNH');
  // The rule of thumb: ~1000 ft per inch of mercury. 0.71 inHg => ~700 ft.
  near(offset * 3.280839895, 700, 90,
    `a 24 hPa error is ~700 ft of altimeter error, got ${(offset * 3.280839895).toFixed(0)} ft`);
});

// ── The JSBSim bias fit ────────────────────────────────────────────────────

test('the JSBSim temperature fit is exact AT the aircraft altitude', () => {
  const altM = 1500;
  const target = isaTemperature(altM) + 9; // ISA +9
  const fit = fitJsbsimBiases(altM, target);
  near(fit.isaDevK, 9, 1e-9, 'the ISA deviation is reported in kelvin');
  near(fit.deltaTRankine, 9 * 1.8, 1e-9, 'and converted to Rankine for JSBSim');
  assert.equal(fit.gradedDeltaRankine, 0,
    'the graded delta stays zero — it is nearly collinear with the uniform bias in our envelope');
});

test('the fit REPORTS a non-standard lapse rate rather than pretending to match it', () => {
  const altM = 1000;
  const t = isaTemperature(altM) + 5;
  // An inversion: warmer 1000 m higher, when ISA says it should be 6.5 K cooler.
  const fit = fitJsbsimBiases(altM, t, t + 2, 1000);
  assert.ok(fit.residualLapseKPerKm < 0,
    `an inversion reports a negative residual lapse rate, got ${fit.residualLapseKPerKm.toFixed(2)} K/km`);
  near(fit.residualLapseKPerKm, -2 - 6.5, 1e-6,
    'the residual is the forecast lapse rate minus the ISA 6.5 K/km');

  // A standard profile leaves no residual.
  const std = fitJsbsimBiases(altM, t, t - 6.5, 1000);
  near(std.residualLapseKPerKm, 0, 1e-9, 'a standard lapse rate has zero residual');
});
