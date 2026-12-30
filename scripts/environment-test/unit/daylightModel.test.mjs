/**
 * UNIT TESTS — the daylight model.
 *
 * Lighting is usually tested by looking at it, which does not scale and does
 * not catch regressions. These assert the properties that make a day/night
 * cycle correct rather than merely present:
 *
 *   MONOTONIC   brightness only ever increases as the sun rises
 *   CONTINUOUS  no step the eye could catch as the sky visibly jumps
 *   BOUNDED     never fully black, never brighter than day
 *   COMPOSED    night is darker than day in EVERY weather
 *
 *   node --test "scripts/environment-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { daylight, composeLighting, mixHex, NIGHT_FLOOR } from '../../../src/environment/daylightModel.js';

/** Stand-ins for the weather model's output. */
const CLEAR = { sunIntensity: 2.9, hemiIntensity: 1.35, fillIntensity: 0.45,
  sunColor: '#fff6ea', fogColor: '#aac4d8' };
const OVERCAST = { sunIntensity: 0.35, hemiIntensity: 0.95, fillIntensity: 0.30,
  sunColor: '#dfe4ea', fogColor: '#c3cad1' };

test('midday is full brightness and midnight is the floor', () => {
  assert.ok(daylight(60).lightFactor > 0.99, 'noon is undimmed');
  assert.ok(Math.abs(daylight(-40).lightFactor - NIGHT_FLOOR) < 1e-6, 'deep night is the floor');
});

test('night is dark but never BLACK', () => {
  /*
    A renderer that reaches absolute black stops being a simulator and becomes
    a blank screen — no panel, no runway, no aeroplane. Real night flying is
    dark, not blind.
  */
  const n = daylight(-40);
  assert.ok(n.lightFactor > 0.01, `some light remains (${n.lightFactor.toFixed(3)})`);
  assert.ok(n.hemiScale > n.lightFactor,
    'ambient falls less far than the sun — otherwise night is unreadably contrasty');
});

test('brightness increases MONOTONICALLY as the sun rises', () => {
  // The one property a day/night cycle cannot get wrong without being
  // obviously broken: it must never get darker as the sun comes up.
  let prev = -Infinity;
  for (let el = -90; el <= 90; el += 0.5) {
    const f = daylight(el).lightFactor;
    assert.ok(f >= prev - 1e-9, `at ${el} deg: ${f.toFixed(4)} after ${prev.toFixed(4)}`);
    prev = f;
  }
});

test('nothing STEPS — the sky never visibly jumps', () => {
  /*
    Any discontinuity reads as the sky snapping, and the eye catches it
    instantly. Checked across the twilight band, where every interesting
    change happens and where a naive implementation would switch on a
    threshold.
  */
  let prev = daylight(-25).lightFactor;
  for (let el = -25; el <= 25; el += 0.25) {
    const f = daylight(el).lightFactor;
    assert.ok(Math.abs(f - prev) < 0.05,
      `jump of ${(f - prev).toFixed(3)} at ${el} deg`);
    prev = f;
  }
});

test('the light goes golden near the horizon and not at noon', () => {
  assert.ok(daylight(2).golden > 0.9, 'strongest just above the horizon');
  assert.ok(daylight(45).golden < 0.05, 'gone at midday');
  assert.ok(daylight(-30).golden < 0.05, 'and gone again in the deep dark');
});

test('nightness is the inverse ramp, for things that fade IN after dark', () => {
  assert.equal(daylight(10).nightness, 0, 'nothing lights up in daylight');
  assert.ok(daylight(-10).nightness > 0.99, 'fully night below civil twilight');
  assert.ok(daylight(-3).nightness > 0 && daylight(-3).nightness < 1, 'and ramps between');
});

// ── composition with weather ────────────────────────────────────────────────

test('THE INVARIANT: night is darker than day in every weather', () => {
  /*
    The reason daylight MULTIPLIES the weather instead of replacing it. A
    replacing implementation writes daytime constants over the night for the
    overcast path, making an overcast midnight brighter than a clear one.
  */
  for (const w of [CLEAR, OVERCAST]) {
    const day = composeLighting(w, 45);
    const night = composeLighting(w, -30);
    assert.ok(night.sunIntensity < day.sunIntensity, 'sun dimmer at night');
    assert.ok(night.hemiIntensity < day.hemiIntensity, 'ambient dimmer at night');
    assert.ok(night.fillIntensity < day.fillIntensity, 'fill dimmer at night');
  }
});

test('and overcast is still darker than clear, at the same hour', () => {
  // The weather model must keep its own meaning after composition.
  for (const el of [45, 5, -3, -30]) {
    const clear = composeLighting(CLEAR, el);
    const overcast = composeLighting(OVERCAST, el);
    assert.ok(overcast.sunIntensity <= clear.sunIntensity,
      `at ${el} deg: overcast ${overcast.sunIntensity.toFixed(3)} vs clear ${clear.sunIntensity.toFixed(3)}`);
  }
});

test('a clear midnight is darker than an overcast noon', () => {
  // The composition stated as the thing a pilot would notice.
  assert.ok(composeLighting(CLEAR, -30).sunIntensity
    < composeLighting(OVERCAST, 45).sunIntensity);
});

test('composition never produces a negative or non-finite intensity', () => {
  for (const w of [CLEAR, OVERCAST]) {
    for (let el = -90; el <= 90; el += 3) {
      const c = composeLighting(w, el);
      for (const k of ['sunIntensity', 'hemiIntensity', 'fillIntensity']) {
        assert.ok(Number.isFinite(c[k]) && c[k] >= 0, `${k} at ${el} deg: ${c[k]}`);
      }
      assert.match(c.sunColor, /^#[0-9a-f]{6}$/, `sunColor at ${el}`);
      assert.match(c.fogColor, /^#[0-9a-f]{6}$/, `fogColor at ${el}`);
    }
  }
});

test('the weather model fields it does not own survive untouched', () => {
  const w = { ...CLEAR, cloudLayers: 3, cloudBaseMslM: 900, visibilityM: 9000 };
  const c = composeLighting(w, 20);
  assert.equal(c.cloudLayers, 3);
  assert.equal(c.cloudBaseMslM, 900);
  assert.equal(c.visibilityM, 9000);
});

// ── the colour helper ───────────────────────────────────────────────────────

test('mixHex blends, clamps and always returns a valid colour', () => {
  assert.equal(mixHex('#000000', '#ffffff', 0), '#000000');
  assert.equal(mixHex('#000000', '#ffffff', 1), '#ffffff');
  assert.equal(mixHex('#000000', '#ffffff', 0.5), '#808080');
  assert.match(mixHex('#123456', '#abcdef', 0.37), /^#[0-9a-f]{6}$/);
});

// ── night clouds ────────────────────────────────────────────────────────────
/*
  REGRESSION. Clouds were mixed toward near-black at night, which produced
  exactly what it sounds like: small grey blobs silhouetted against a dark
  sky, with a hard edge no real cloud has. A cloud is only visible because it
  SCATTERS light, so at night it tends toward whatever the sky is doing rather
  than becoming a dark object in front of it.
*/

test('night clouds tint toward the SKY, not toward black', () => {
  const night = daylight(-30).cloudColor;
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(night.slice(i, i + 2), 16));
  assert.ok(b > r, `cooler than it is warm (${night}) — it is taking the sky's colour`);
  assert.ok(r + g + b > 20, `not crushed to black (${night})`);
});

test('and they fade as well as darken', () => {
  /*
    An overcast layer at midnight is barely perceptible — you fly into it
    rather than seeing it coming. Holding daytime opacity leaves distinct
    shapes hanging where there should be a vague absence of stars.
  */
  assert.equal(daylight(45).cloudOpacityScale, 1, 'full opacity in daylight');
  assert.ok(daylight(-30).cloudOpacityScale < 0.6, 'much thinner at night');
});

test('composition applies the fade to the weather opacity', () => {
  const w = { ...CLEAR, cloudOpacity: 0.8 };
  assert.ok(Math.abs(composeLighting(w, 45).cloudOpacity - 0.8) < 1e-9, 'untouched by day');
  assert.ok(composeLighting(w, -30).cloudOpacity < 0.5, 'thinned at night');
});

test('clouds still reflect the sunset before they fade', () => {
  // The warm underside of a cloud at sunset is one of the few things a VFR
  // pilot navigates by at dusk; losing it to the night fade would be wrong.
  const golden = daylight(2).cloudColor;
  const [r, , b] = [1, 3, 5].map((i) => parseInt(golden.slice(i, i + 2), 16));
  assert.ok(r > b, `warm at low sun (${golden})`);
});
