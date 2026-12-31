/**
 * UNIT TESTS — ATIS and AWOS.
 *
 * ── WHAT IS ACTUALLY UNDER TEST ──
 * The WORDS. A broadcast is heard once, through noise, and acted on: a pilot
 * sets an altimeter, picks a runway and decides whether they can get in at
 * all from these sentences. Phrasing is not presentation here, it is the
 * payload.
 *
 * Two distinctions carry most of the weight:
 *
 *   ATIS vs AWOS — a recorded human broadcast at a towered field, with an
 *   information letter and a runway in use, versus an automated sensor at a
 *   field with nobody in it. Giving Half Moon Bay an information letter would
 *   be small, plausible and entirely invented.
 *
 *   Spoken digits — "one two zero", never "one hundred twenty", and "niner"
 *   for nine. This is why the numbers survive a bad radio.
 *
 *   node --test "scripts/environment-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildBroadcast, broadcastService, informationLetter, speakDigits, speakZulu,
  tunedToBroadcast, BROADCAST, PHONETIC,
} from '../../../src/environment/atisBroadcast.js';
import { getAirport } from '../../../src/environment/airportCatalogue.js';
import { lightingFor } from '../../../src/environment/airportLighting.js';

const PA_PER_INHG = 3386.389;

/** A settled, unremarkable day. */
function snapshot(over = {}) {
  return {
    time: { validTimeMs: Date.UTC(2026, 11, 31, 21, 53) },
    conditions: {
      surfaceWindDirFromDeg: 280,
      surfaceWindSpeedMs: 4.1,
      surfaceGustMs: null,
      visibilityM: 16_000,
      cloud: { total: 0.4, baseMslM: 700 },
      groundElevationM: 20,
      surfaceTempK: 285.15,
      surfaceDewPointK: 281.15,
      pressureMslPa: 30.01 * PA_PER_INHG,
      ...over,
    },
  };
}

const build = (icao, extra = {}) => {
  const airport = getAirport(icao);
  return buildBroadcast({
    airport,
    snapshot: snapshot(extra.conditions),
    lighting: lightingFor(icao, airport.runways[0].designator),
    runwayInUse: extra.runwayInUse ?? null,
  });
};

// ── spoken digits ───────────────────────────────────────────────────────────

test('numbers are spoken digit by digit, never as quantities', () => {
  assert.equal(speakDigits(120), 'one two zero');
  assert.equal(speakDigits(8), 'eight');
  assert.equal(speakDigits(30, { pad: 3 }), 'zero three zero');
});

test('nine is NINER', () => {
  /*
    Not a flourish. "Nine" and "five" are the classic confusable pair over a
    radio, which is why the phonetic form exists.
  */
  assert.match(speakDigits(9), /niner/);
  assert.match(speakDigits(999), /niner niner niner/);
  assert.doesNotMatch(speakDigits(9), /\bnine\b(?!r)/);
});

test('Zulu time is four digits including the leading zero', () => {
  assert.equal(speakZulu(Date.UTC(2026, 0, 1, 7, 5)), 'zero seven zero five');
  assert.equal(speakZulu(Date.UTC(2026, 0, 1, 21, 53)), 'two one five three');
  assert.equal(speakZulu(NaN), null);
});

// ── ATIS versus AWOS ────────────────────────────────────────────────────────

test('towered fields broadcast ATIS; GA fields broadcast AWOS', () => {
  for (const icao of ['EGHI', 'LOWI', 'OMDB']) {
    assert.equal(broadcastService(icao).type, BROADCAST.ATIS, `${icao} is towered`);
  }
  for (const icao of ['KHAF', 'KSQL', 'KPAO']) {
    assert.equal(broadcastService(icao).type, BROADCAST.AWOS, `${icao} is not`);
  }
});

test('only an ATIS carries an information letter', () => {
  /*
    The letter exists because a HUMAN re-recorded the broadcast and the pilot
    must read back which version they heard. An automated sensor is never
    re-recorded, so it has no letter — and inventing one would be a small,
    plausible, entirely false piece of realism.
  */
  const atis = build('OMDB');
  assert.ok(atis.letter, 'ATIS has a letter');
  assert.match(atis.text, /information [A-Z][a-z]+/);
  assert.match(atis.text, /Advise on initial contact/);

  const awos = build('KHAF');
  assert.equal(awos.letter, null, 'AWOS has no letter');
  assert.doesNotMatch(awos.text, /information/i);
  assert.doesNotMatch(awos.text, /Advise on initial contact/i);
});

test('an AWOS calls itself an automated observation', () => {
  assert.match(build('KHAF').text, /automated weather observation/i);
});

test('only a towered field states the runway in use', () => {
  /*
    Nobody is assigning a runway at an unattended field, so a broadcast that
    named one would be inventing an authority that is not there.
  */
  assert.match(build('OMDB', { runwayInUse: '12' }).text, /runway one two/i);
  assert.doesNotMatch(build('KHAF', { runwayInUse: '12' }).text, /landing and departing/i);
});

test('the information letter is stable across a reload, and advances', () => {
  /*
    Derived from the clock, not from a counter. A letter that reset to Alpha
    on every page refresh would be the one part of the broadcast a pilot
    could prove was fake.
  */
  const t = Date.UTC(2026, 5, 1, 12, 0);
  assert.equal(informationLetter(t), informationLetter(t), 'stable');
  assert.notEqual(informationLetter(t), informationLetter(t + 3_600_000), 'advances hourly');
  assert.ok(PHONETIC.includes(informationLetter(t)));
});

test('the letter wraps round the alphabet rather than running off the end', () => {
  const base = Date.UTC(2026, 0, 1, 0, 0);
  for (let h = 0; h < 60; h++) {
    assert.ok(PHONETIC.includes(informationLetter(base + h * 3_600_000)), `hour ${h}`);
  }
});

// ── the weather itself ──────────────────────────────────────────────────────

test('wind is a direction and a speed, rounded to ten degrees', () => {
  const b = build('KHAF', { conditions: { surfaceWindDirFromDeg: 283, surfaceWindSpeedMs: 4.1 } });
  assert.match(b.text, /Wind two eight zero at eight/);
});

test('a calm wind is CALM, not a direction at zero', () => {
  /*
    Below three knots the direction is noise, and reporting one would have a
    pilot choosing a runway on it.
  */
  const b = build('KHAF', { conditions: { surfaceWindDirFromDeg: 137, surfaceWindSpeedMs: 0.6 } });
  assert.match(b.text, /Wind calm/);
  assert.doesNotMatch(b.text, /one four zero|at zero/);
});

test('due north is reported as three six zero, never zero zero zero', () => {
  const b = build('KHAF', { conditions: { surfaceWindDirFromDeg: 359, surfaceWindSpeedMs: 6 } });
  assert.match(b.text, /Wind three six zero/);
});

test('a gust is reported only when it is actually a gust', () => {
  const steady = build('KHAF', {
    conditions: { surfaceWindSpeedMs: 6, surfaceGustMs: 6.5 },
  });
  assert.doesNotMatch(steady.text, /gusting/, 'half a knot is not a gust');

  const gusty = build('KHAF', {
    conditions: { surfaceWindSpeedMs: 6, surfaceGustMs: 12 },
  });
  assert.match(gusty.text, /gusting/);
});

test('visibility tops out at one zero, as a real report does', () => {
  assert.match(build('KHAF', { conditions: { visibilityM: 40_000 } }).text,
    /Visibility one zero/);
  assert.match(build('KHAF', { conditions: { visibilityM: 800 } }).text,
    /Visibility less than one/);
});

test('sky cover uses the published words, and heights are above the FIELD', () => {
  const clear = build('KHAF', { conditions: { cloud: { total: 0.02 } } });
  assert.match(clear.text, /Sky clear/);

  // 700 m MSL over a 20 m field is 680 m ≈ 2,231 ft ≈ "two two hundred".
  const bkn = build('KHAF', {
    conditions: { cloud: { total: 0.8, baseMslM: 700 }, groundElevationM: 20 },
  });
  assert.match(bkn.text, /Broken at two two hundred/);
});

test('the altimeter is four digits with no decimal point spoken', () => {
  /*
    Scoped to the altimeter CLAUSE. A first version asserted against the whole
    broadcast and failed on "dew point" and on the full stops ending every
    sentence — the test was wrong, not the phraseology.
  */
  const b = build('KHAF', { conditions: { pressureMslPa: 29.92 * PA_PER_INHG } });
  const clause = b.lines.find((l) => l.startsWith('Altimeter'));
  assert.equal(clause, 'Altimeter two niner niner two.');
  assert.doesNotMatch(clause.replace(/\.$/, ''), /point|\.|decimal/);
});

test('a sub-30 inch setting keeps its leading digits', () => {
  const b = build('KHAF', { conditions: { pressureMslPa: 30.01 * PA_PER_INHG } });
  assert.match(b.text, /Altimeter three zero zero one/);
});

test('a below-zero temperature is spoken as MINUS', () => {
  const b = build('LOWI', { conditions: { surfaceTempK: 268.15, surfaceDewPointK: 265.15 } });
  assert.match(b.text, /Temperature minus five/);
});

// ── the lighting remark ─────────────────────────────────────────────────────

test('a pilot-controlled field says so, on the air', () => {
  /*
    The single most useful sentence in the whole broadcast at KHAF. It is the
    one piece of information that turns a black field into a usable one, and
    the broadcast is exactly where a real pilot would hear it.
  */
  const b = build('KHAF');
  assert.match(b.text, /pilot-controlled/i);
  assert.match(b.text, /one two two eight zero zero/, 'and gives the frequency');
});

test('a towered field makes no such remark', () => {
  assert.doesNotMatch(build('OMDB').text, /pilot-controlled/i);
});

// ── ordering, because it is heard once ──────────────────────────────────────

test('the broadcast follows the standard order', () => {
  /*
    Wind, visibility, sky, temperature, altimeter. Fixed, because it is heard
    once through noise and a pilot listens for the item they need in the
    place they expect it.
  */
  const t = build('OMDB', { runwayInUse: '12' }).text;
  const order = ['Wind', 'Visibility', 'Scattered', 'Temperature', 'Altimeter'];
  let at = -1;
  for (const token of order) {
    const i = t.indexOf(token);
    assert.ok(i > at, `${token} comes after what precedes it`);
    at = i;
  }
});

// ── missing data ────────────────────────────────────────────────────────────

test('missing data is omitted, never guessed', () => {
  const b = buildBroadcast({
    airport: getAirport('KHAF'),
    snapshot: { time: { validTimeMs: Date.UTC(2026, 0, 1, 12, 0) }, conditions: {} },
    lighting: lightingFor('KHAF', '12/30'),
  });
  assert.ok(b, 'still produces a broadcast');
  for (const word of ['Wind', 'Visibility', 'Temperature', 'Altimeter']) {
    assert.ok(!b.text.includes(word), `${word} omitted rather than invented`);
  }
  assert.match(b.text, /automated weather observation/, 'still identifies itself');
});

test('no snapshot at all does not throw', () => {
  assert.doesNotThrow(() => buildBroadcast({ airport: getAirport('KHAF') }));
});

test('an airport with no broadcast service returns nothing', () => {
  assert.equal(buildBroadcast({ airport: { icao: 'ZZZZ' }, snapshot: snapshot() }), null);
});

// ── tuning ──────────────────────────────────────────────────────────────────

test('you hear it only when tuned to it', () => {
  const svc = broadcastService('KHAF');
  assert.ok(tunedToBroadcast(122.800, svc));
  assert.ok(!tunedToBroadcast(122.825, svc), 'one channel off is off');
  assert.ok(!tunedToBroadcast(121.500, svc));
  assert.ok(!tunedToBroadcast(NaN, svc));
});

// ── every airport ───────────────────────────────────────────────────────────

test('every field with a service produces a usable broadcast', async () => {
  const { AIRPORT_CATALOGUE } = await import('../../../src/environment/airportCatalogue.js');
  for (const ap of AIRPORT_CATALOGUE) {
    const svc = broadcastService(ap.icao);
    if (svc.type === BROADCAST.NONE) continue;

    const b = build(ap.icao);
    assert.ok(b.text.length > 40, `${ap.icao} says something substantial`);
    assert.ok(Number.isFinite(b.frequencyMHz), `${ap.icao} has a frequency`);
    assert.ok(b.frequencyMHz >= 118 && b.frequencyMHz <= 137,
      `${ap.icao} frequency is in the COM band`);
    assert.ok(b.confidence, `${ap.icao} records where its frequency came from`);
  }
});

test('no broadcast issues a clearance', () => {
  /*
    ATIS is information. It is not a controller and never has been — the
    pilot still has to talk to one.
  */
  for (const icao of ['KHAF', 'KSQL', 'KPAO', 'EGHI', 'LOWI', 'OMDB']) {
    const b = build(icao, { runwayInUse: '12' });
    if (!b) continue;
    assert.doesNotMatch(b.text, /\bcleared\b|\bclearance\b/i, icao);
  }
});
