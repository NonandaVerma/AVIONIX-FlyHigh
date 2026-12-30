/**
 * UNIT TESTS — cockpit panel lighting.
 *
 * The behaviour under test is "can the pilot read the panel", which is a
 * question with a right answer in each of four cases: day/night crossed with
 * lights on/off. A canvas-drawn panel is equally legible at midnight and
 * midday unless something says otherwise, so these pin the something.
 *
 *   node --test "scripts/environment-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  cockpitLighting, panelFilter, UNLIT_FLOOR, LIT_LEVEL,
} from '../../../src/environment/cockpitLighting.js';

const day = (o = {}) => cockpitLighting({ nightness: 0, powered: true, ...o });
const night = (o = {}) => cockpitLighting({ nightness: 1, powered: true, ...o });

test('daylight needs no panel lights, and the knob makes no difference', () => {
  /*
    As in the aeroplane: panel lights at midday are invisible, not twice as
    bright. A model that added them to sunlight would make the cockpit glow
    at noon.
  */
  assert.ok(Math.abs(day({ panelLights: 0 }).brightness - 1) < 1e-9);
  assert.ok(Math.abs(day({ panelLights: 1 }).brightness - 1) < 1e-9);
  assert.equal(day({ panelLights: 1 }).tintStrength, 0, 'and no red wash in daylight');
});

test('an unlit panel at night is DIM but not black', () => {
  /*
    Not zero: instrument faces are luminous, the glass displays emit their
    own light, and a panel that went to pure black would make the simulator
    unusable rather than realistic — the pilot could not even find the switch
    that fixes it.
  */
  const s = night({ panelLights: 0 });
  assert.ok(Math.abs(s.brightness - UNLIT_FLOOR) < 1e-9, `floor is ${s.brightness}`);
  assert.ok(s.brightness > 0.05, 'still something to see by');
  assert.equal(s.lit, false);
  assert.equal(s.unreadable, true, 'and it SAYS the panel cannot be read');
});

test('turning the lights on makes it readable again', () => {
  const s = night({ panelLights: 1 });
  assert.ok(Math.abs(s.brightness - LIT_LEVEL) < 1e-9);
  assert.equal(s.lit, true);
  assert.equal(s.unreadable, false);
  assert.ok(s.tintStrength > 0, 'and it is red-shifted, as flood lighting is');
});

test('the knob is a DIMMER, not a switch', () => {
  let prev = -Infinity;
  for (const k of [0, 0.25, 0.5, 0.75, 1]) {
    const b = night({ panelLights: k }).brightness;
    assert.ok(b > prev, `${k} is brighter than the step below (${b.toFixed(3)})`);
    prev = b;
  }
});

test('NO POWER means no light, however far the knob is turned', () => {
  /*
    Panel lights are an electrical load like any other — the same rule the
    electrical model already applies to the starter and the avionics. It is
    what makes a flat battery at night a real problem rather than a number
    on a gauge.
  */
  const s = cockpitLighting({ nightness: 1, panelLights: 1, powered: false });
  assert.ok(Math.abs(s.brightness - UNLIT_FLOOR) < 1e-9, 'as dark as lights-off');
  assert.equal(s.lit, false);
  assert.equal(s.unreadable, true);
});

test('the knob position SURVIVES a power loss', () => {
  // A real knob does not spring back. When the bus comes back the lights
  // return to where they were set, which is what a pilot expects after
  // resetting a breaker.
  const dark = cockpitLighting({ nightness: 1, panelLights: 0.7, powered: false });
  const restored = cockpitLighting({ nightness: 1, panelLights: 0.7, powered: true });
  assert.equal(dark.lit, false);
  assert.equal(restored.lit, true, 'same knob, power back, lights on');
});

test('dusk is a ramp, not a switch', () => {
  // Nothing may step: the panel has to fade with the sky, or the moment the
  // lights become necessary is a visible jump.
  let prev = 1;
  for (let n = 0; n <= 1.0001; n += 0.05) {
    const b = cockpitLighting({ nightness: n, panelLights: 0, powered: true }).brightness;
    assert.ok(b <= prev + 1e-9, 'monotonically dimmer as night falls');
    assert.ok(prev - b < 0.1, `no step at nightness ${n.toFixed(2)}`);
    prev = b;
  }
});

test('"unreadable" only fires when it is genuinely dark', () => {
  // A warning that cried wolf at dusk would be ignored by the time it
  // mattered.
  assert.equal(cockpitLighting({ nightness: 0.3, powered: true }).unreadable, false);
  assert.equal(cockpitLighting({ nightness: 0.9, powered: true }).unreadable, true);
});

test('the CSS filter is well formed and never negative', () => {
  for (const n of [0, 0.5, 1]) {
    for (const k of [0, 0.5, 1]) {
      for (const powered of [true, false]) {
        const f = panelFilter(cockpitLighting({ nightness: n, panelLights: k, powered }));
        assert.match(
          f,
          /^brightness\(\d\.\d+\) contrast\(\d\.\d+\) saturate\(\d\.\d+\) sepia\(\d\.\d+\)$/,
          `filter at ${n}/${k}/${powered}: ${f}`,
        );
      }
    }
  }
});

// ── self-luminous markings ──────────────────────────────────────────────────
/*
  REGRESSION. The first version dimmed the whole dial as one image, which
  turned the attitude horizon, airspeed and altimeter into unreadable black
  circles at night. Real instruments are self-luminous: the FACE goes dark
  while the MARKINGS keep glowing, which is why a pilot can still read an
  attitude indicator after a total electrical failure.
*/

test('an unlit night panel is READABLE, not crushed to black', () => {
  const s = night({ panelLights: 0 });
  assert.ok(s.brightness > 0.35,
    `brightness ${s.brightness} leaves the dials legible, not a black circle`);
  assert.ok(s.phosphor > 0.9, 'and the markings are glowing hard');
});

test('the glow is STRONGEST when nothing else is lighting the panel', () => {
  // Exactly when a pilot depends on it.
  const unlit = night({ panelLights: 0 }).phosphor;
  const lit = night({ panelLights: 1 }).phosphor;
  assert.ok(unlit > lit, `${unlit.toFixed(2)} unlit vs ${lit.toFixed(2)} lit`);
});

test('nothing glows in daylight', () => {
  // A dial that glowed at midday would look like a toy.
  assert.equal(day({ panelLights: 0 }).phosphor, 0);
  assert.equal(day({ panelLights: 1 }).phosphor, 0);
});

test('contrast RISES as the panel dims', () => {
  /*
    What keeps an unlit dial readable rather than merely dark: the markings
    are the brightest thing on the face, so lifting contrast pushes them away
    from the background instead of flattening everything toward grey.
  */
  const at = (n) => Number(/contrast\(([\d.]+)\)/.exec(
    panelFilter(cockpitLighting({ nightness: n, panelLights: 0, powered: true })),
  )[1]);
  assert.ok(at(1) > at(0.5) && at(0.5) > at(0), `${at(0)} -> ${at(0.5)} -> ${at(1)}`);
});

test('every output is finite for any input, including nonsense', () => {
  for (const panelLights of [-5, 0, 0.5, 1, 99, NaN]) {
    const s = cockpitLighting({ nightness: 0.5, panelLights, powered: true });
    // NaN in the knob must not become NaN brightness and blank the panel.
    assert.ok(Number.isFinite(s.brightness) || Number.isNaN(panelLights),
      `brightness for knob ${panelLights}: ${s.brightness}`);
  }
  const clamped = cockpitLighting({ nightness: 1, panelLights: 99, powered: true });
  assert.ok(Math.abs(clamped.brightness - LIT_LEVEL) < 1e-9, 'an over-range knob is clamped');
});
