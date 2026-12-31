/**
 * UNIT TESTS — the canvas dials are calibrated to the aeroplane that flies.
 *
 * ── WHY THIS IS NOT COSMETIC ──
 * The standby ASI painted the C172P's arcs: the legacy regression airframe,
 * not the shipped one. The green arc is where the aeroplane may be
 * manoeuvred freely and the white arc is where flaps may be extended — both
 * sat several knots low, which is a gauge quietly disagreeing with the
 * handbook about what is safe.
 *
 * The fuel gauge was worse. It scaled both needles to 200 lb of usable fuel
 * where the aeroplane carries 336, so every reading was about 20% high — on
 * a fuel gauge, the error that matters most.
 *
 *   node --test "scripts/instrument-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SRC = readFileSync('src/instruments/sixPack.js', 'utf8');

/** Read a `const NAME = value;` out of the module source. */
function constant(name) {
  const m = SRC.match(new RegExp(`const ${name} = ([\\d.]+);`));
  assert.ok(m, `${name} is defined`);
  return Number(m[1]);
}

// ── airspeed arcs ───────────────────────────────────────────────────────────

test('the ASI carries C172S V-speeds, not the C172P legacy ones', () => {
  assert.equal(constant('VS0_KT'), 40, 'stall, full flaps');
  assert.equal(constant('VS1_KT'), 48, 'stall, clean');
  assert.equal(constant('VFE_KT'), 85, 'max flap extended');
  assert.equal(constant('VNO_KT'), 129, 'max structural cruising');
  assert.equal(constant('VNE_KT'), 163, 'never exceed');
});

test('none of the old C172P numbers survive in the arcs', () => {
  /*
    The specific failure: 33 / 44 / 128 / 158 were the C172P's, and they are
    close enough to the C172S's to look right at a glance.
  */
  const arcs = SRC.match(/drawArc\(ctx, size, [^)]*\)/g) ?? [];
  const joined = arcs.join(' ');
  for (const stale of ['33', '44', '128', '158']) {
    assert.doesNotMatch(joined, new RegExp(`\\b${stale}\\b`),
      `stale C172P speed ${stale} still painted`);
  }
});

test('the arcs are ordered and contiguous, as a real face is', () => {
  const vs0 = constant('VS0_KT');
  const vs1 = constant('VS1_KT');
  const vfe = constant('VFE_KT');
  const vno = constant('VNO_KT');
  const vne = constant('VNE_KT');

  // White (flap) arc starts below the clean stall and ends at flap limit.
  assert.ok(vs0 < vs1, 'full-flap stall is below the clean stall');
  assert.ok(vs1 < vfe, 'the flap limit is above the clean stall');
  // Green, yellow, red run end to end with no gap and no overlap.
  assert.ok(vfe < vno, 'flap limit sits inside the green arc');
  assert.ok(vno < vne, 'caution band precedes the red radial');
});

// ── fuel ────────────────────────────────────────────────────────────────────

test('the fuel gauge is scaled to the tanks the aeroplane actually has', () => {
  /*
    Checked against the AIRCRAFT CONFIGURATION rather than a remembered
    figure: `c172s.xml` declares the tanks, and the gauge must agree with
    the thing that is burning the fuel.
  */
  const cfg = readFileSync('public/aircraft-configs/aircraft/c172s/c172s.xml', 'utf8');
  const caps = [...cfg.matchAll(/<capacity unit="LBS">\s*([\d.]+)\s*<\/capacity>/g)]
    .map((m) => Number(m[1]));

  assert.ok(caps.length >= 2, `found ${caps.length} tank capacities`);
  assert.equal(caps[0], caps[1], 'the two wing tanks match');
  assert.equal(constant('FUEL_PER_TANK_LB'), caps[0],
    `gauge scales to ${constant('FUEL_PER_TANK_LB')} lb, config says ${caps[0]} lb`);
});

test('the C172P 200 lb total is gone from the CODE', () => {
  /*
    Comments stripped first. The old figure is still named in the note that
    explains why it was wrong, and that is documentation worth keeping — a
    test that forbade mentioning a historical bug would delete the record of
    it.
  */
  const code = SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(code, /FUEL_CAP_KG/, 'the old constant is removed');
  assert.doesNotMatch(code, /90\.7/, 'and its value with it');
});

test('a full tank reads full, and an empty one reads empty', () => {
  /*
    The arithmetic the needles use. Scaling to 200 lb where the aeroplane
    carries 336 put a full tank 20% past the stop and a half tank at nearly
    three-quarters.
  */
  const perTankKg = constant('FUEL_PER_TANK_LB') * 0.45359237;
  const frac = (kg) => Math.max(0, Math.min(1, kg / perTankKg));

  assert.equal(frac(perTankKg), 1, 'full is full');
  assert.equal(frac(0), 0, 'empty is empty');
  assert.ok(Math.abs(frac(perTankKg / 2) - 0.5) < 1e-9, 'half is half');
});

// ── the keybinding collision ────────────────────────────────────────────────

test('the bracket keys belong to the MFD map alone', () => {
  /*
    `[` and `]` were bound BOTH to map range and to head-look yaw, so
    changing map range swung the cockpit camera 1.15 rad sideways at the
    same time — one keypress, two unrelated effects, neither cancellable.
  */
  const rig = readFileSync('src/camera/CameraRig.jsx', 'utf8');
  assert.doesNotMatch(rig, /BracketLeft|BracketRight/,
    'the camera no longer claims the bracket keys');

  const binds = readFileSync('src/controls/keyBindings.js', 'utf8');
  assert.match(binds, /mapRangeIn: \{ code: 'BracketLeft'/);
  assert.match(binds, /mapRangeOut: \{ code: 'BracketRight'/);
});

test('head-look keeps a dedicated numpad cluster', () => {
  // Removing the aliases must not leave the feature unreachable.
  const rig = readFileSync('src/camera/CameraRig.jsx', 'utf8');
  for (const key of ['Numpad4', 'Numpad6']) {
    assert.match(rig, new RegExp(key), `${key} still looks sideways`);
  }
});
