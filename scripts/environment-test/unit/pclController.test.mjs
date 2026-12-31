/**
 * UNIT TESTS — pilot-controlled lighting.
 *
 * ── WHY THIS DESERVES REAL TESTS ──
 * At a non-towered field at night the runway lights DO NOT EXIST until the
 * pilot keys them on. This is not a convenience feature whose edge cases are
 * cosmetic — it is the difference between a lit runway and a black hole where
 * the airport should be.
 *
 * The tests below assert the PUBLISHED behaviour (3/5/7 clicks inside five
 * seconds, fifteen-minute timeout) rather than the implementation, so they
 * fail if the field stops behaving like a real one.
 *
 *   node --test "scripts/environment-test/unit/*.test.mjs"
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createPcl, describePcl, PCL_STATE, PCL_EVENT,
} from '../../../src/environment/pclController.js';
import {
  PCL_TYPE, PCL_DURATION_SEC, PCL_WINDOW_SEC, INTENSITY_CLASS,
} from '../../../src/environment/runwayLighting.js';

const CTAF = 122.800;

/** A Half Moon Bay-style field: MIRL, three steps, pilot-controlled. */
const khaf = () => createPcl({
  pcl: PCL_TYPE.THREE_STEP,
  pclFrequencyMHz: CTAF,
  intensity: INTENSITY_CLASS.MIRL,
});

/** Key the mic `n` times, a quarter second apart, starting at `t0`. */
function keyTimes(pcl, n, t0 = 0, freq = CTAF, spacing = 0.25) {
  let last = null;
  for (let i = 0; i < n; i++) last = pcl.key(t0 + i * spacing, freq);
  return last;
}

// ── the field starts dark ───────────────────────────────────────────────────

test('a pilot-controlled field is DARK until somebody keys it', () => {
  /*
    The single most important behaviour here. A sim that lights the runway
    before the pilot asks has removed the airmanship the field demands.
  */
  const s = khaf().update(0);
  assert.equal(s.state, PCL_STATE.OFF);
  assert.equal(s.step, 0);
  assert.equal(s.fraction, 0, 'no light at all');
});

test('a field WITHOUT pilot control is fully lit, not dark', () => {
  /*
    The opposite error, and just as bad: "no pilot control" means a tower or a
    timer switches the lights, not that there are none. Conflating the two
    would black out every towered airport in the catalogue.
  */
  const s = createPcl({ pcl: PCL_TYPE.NONE }).update(0);
  assert.equal(s.state, PCL_STATE.ABSENT);
  assert.equal(s.fraction, 1);
});

// ── the keying itself ───────────────────────────────────────────────────────

test('seven clicks inside the window selects HIGH', () => {
  const p = khaf();
  assert.equal(keyTimes(p, 7), PCL_EVENT.KEYED_HIGH);
  const s = p.update(1);
  assert.equal(s.state, PCL_STATE.ON);
  assert.equal(s.step, p.stepCount, 'top step of this system');
  assert.equal(s.fraction, 1);
});

test('five clicks selects MEDIUM, three selects LOW', () => {
  const five = khaf();
  keyTimes(five, 5);
  const mid = five.update(1);
  assert.equal(mid.step, 2);

  const three = khaf();
  keyTimes(three, 3);
  const low = three.update(1);
  assert.equal(low.step, 1);

  assert.ok(low.fraction < mid.fraction, 'low really is dimmer than medium');
});

test('intensity steps rise in a way the EYE reads as even', () => {
  /*
    Real step ratios are roughly logarithmic, because the eye is. A linear
    33/66/100 split reads as "dim, bright, barely different" — the top two
    steps become indistinguishable, which defeats the point of having them.
  */
  const fr = [];
  for (const clicks of [3, 5, 7]) {
    const p = khaf();
    keyTimes(p, clicks);
    fr.push(p.update(1).fraction);
  }
  assert.ok(fr[0] < fr[1] && fr[1] < fr[2], 'monotonic');
  assert.ok(fr[1] / fr[0] > 1.8, 'low -> medium is a real jump');
  assert.ok(fr[2] / fr[1] > 1.8, 'medium -> high is too');
});

test('the system steps UP through low and medium on the way to high', () => {
  /*
    A real field comes alive at three clicks and brightens twice more as the
    pilot continues to seven. Passing through 5 must not spoil a 7-click
    keying by latching medium.
  */
  const p = khaf();
  p.key(0, CTAF); p.key(0.2, CTAF); p.key(0.4, CTAF);
  assert.equal(p.update(0.5).step, 1, 'alive at three');
  p.key(0.6, CTAF); p.key(0.8, CTAF);
  assert.equal(p.update(0.9).step, 2, 'brighter at five');
  p.key(1.0, CTAF); p.key(1.2, CTAF);
  assert.equal(p.update(1.3).step, 3, 'full at seven');
});

test('too few clicks does nothing at all', () => {
  const p = khaf();
  assert.equal(keyTimes(p, 2), PCL_EVENT.INCOMPLETE);
  assert.equal(p.update(1).state, PCL_STATE.OFF, 'still dark');
});

test('clicks spread beyond the five-second window do not accumulate', () => {
  /*
    Six clicks at THREE-second intervals is not a 5-click keying — the window
    has moved on between each one, so no two ever coexist in it. Without
    pruning, a pilot making unrelated transmissions over several minutes
    would eventually light the field by accident.

    Three-second spacing, not two: at two seconds the clicks at t=0, 2 and 4
    genuinely do all fall inside a five-second window, and that is a real
    3-click keying rather than a bug.
  */
  const p = khaf();
  for (let i = 0; i < 6; i++) p.key(i * 3.0, CTAF);
  assert.equal(p.update(20).state, PCL_STATE.OFF);
});

test('clicks right at the window edge still count', () => {
  const p = khaf();
  for (let i = 0; i < 3; i++) p.key(i * (PCL_WINDOW_SEC / 2.5), CTAF);
  assert.equal(p.update(PCL_WINDOW_SEC).step, 1);
});

// ── the wrong frequency ─────────────────────────────────────────────────────

test('keying the WRONG frequency does nothing, and says so', () => {
  /*
    One of the commonest reasons a pilot reports "the lights are out" at an
    airport whose lights are perfectly serviceable. It is a distinct,
    reportable outcome rather than a silent no-op, so the instructor can
    explain it.
  */
  const p = khaf();
  assert.equal(keyTimes(p, 7, 0, 123.000), PCL_EVENT.WRONG_FREQUENCY);
  assert.equal(p.update(1).state, PCL_STATE.OFF, 'the field stayed dark');
});

test('a near-miss frequency is still the wrong frequency', () => {
  const p = khaf();
  keyTimes(p, 7, 0, 122.825);        // one 25 kHz channel off
  assert.equal(p.update(1).state, PCL_STATE.OFF);
});

// ── the fifteen minutes ─────────────────────────────────────────────────────

test('the lights run for fifteen minutes FROM THE LAST KEYING', () => {
  /*
    From the last click, not the first. It matters: the pilot's fifteen
    minutes begin when they stop transmitting, so a drawn-out keying does not
    quietly eat into the time they have to get on the ground.
  */
  const p = khaf();
  const lastKeyAt = 6 * 0.25;          // seven clicks, a quarter second apart
  keyTimes(p, 7);

  assert.equal(p.update(lastKeyAt + PCL_DURATION_SEC - 1).state, PCL_STATE.ON,
    'still lit a second before time');
  const after = p.update(lastKeyAt + PCL_DURATION_SEC + 1);
  assert.equal(after.state, PCL_STATE.OFF, 'dark a second after');
  assert.equal(after.lastEvent, PCL_EVENT.TIMED_OUT, 'and reports why');
});

test('re-keying re-arms the full fifteen minutes', () => {
  /*
    This is why the convention is to key seven again on short final rather
    than hope: the timer restarts from whatever it had left, so a pilot who
    keyed at ten miles does not lose the runway in the flare.
  */
  const p = khaf();
  keyTimes(p, 7, 0);
  p.update(PCL_DURATION_SEC - 60);
  keyTimes(p, 7, PCL_DURATION_SEC - 60);
  const s = p.update(PCL_DURATION_SEC - 59);
  assert.ok(s.secondsRemaining > PCL_DURATION_SEC - 120,
    `re-armed, ${s.secondsRemaining.toFixed(0)} s left`);
});

test('the countdown is reported so it can be shown and coached', () => {
  const p = khaf();
  const lastKeyAt = 6 * 0.25;
  keyTimes(p, 7);

  const s = p.update(lastKeyAt + 300);
  assert.ok(Math.abs(s.secondsRemaining - (PCL_DURATION_SEC - 300)) < 1e-6,
    `${s.secondsRemaining.toFixed(1)} s left after five minutes`);
});

test('after a timeout the field can be keyed back on', () => {
  const p = khaf();
  keyTimes(p, 7, 0);
  p.update(PCL_DURATION_SEC + 1);
  keyTimes(p, 7, PCL_DURATION_SEC + 2);
  assert.equal(p.update(PCL_DURATION_SEC + 3).state, PCL_STATE.ON);
});

// ── systems with fewer steps ────────────────────────────────────────────────

test('a single-step field cannot be asked for "medium"', () => {
  /*
    A LIRL field has one intensity installed. Reporting a medium step would
    invent equipment that is not there.
  */
  const p = createPcl({
    pcl: PCL_TYPE.ONE_STEP, pclFrequencyMHz: CTAF, intensity: INTENSITY_CLASS.LIRL,
  });
  assert.equal(keyTimes(p, 5), PCL_EVENT.KEYED_ON, 'not KEYED_MEDIUM');
  const s = p.update(1);
  assert.equal(s.step, 1);
  assert.equal(s.fraction, 1);
});

test('a five-step HIRL field maps seven clicks to its own top step', () => {
  const p = createPcl({
    pcl: PCL_TYPE.THREE_STEP, pclFrequencyMHz: CTAF, intensity: INTENSITY_CLASS.HIRL,
  });
  keyTimes(p, 7);
  assert.equal(p.update(1).step, 5, 'top of a five-step system');
  assert.equal(p.update(1).fraction, 1);
});

test('every system reaches exactly 1.0 at its top step and never exceeds it', () => {
  for (const intensity of Object.values(INTENSITY_CLASS)) {
    const p = createPcl({ pcl: PCL_TYPE.THREE_STEP, pclFrequencyMHz: CTAF, intensity });
    keyTimes(p, 7);
    const s = p.update(1);
    assert.equal(s.fraction, 1, `${intensity} tops out at 1.0`);
    assert.ok(s.step <= p.stepCount, `${intensity} cannot exceed its step count`);
  }
});

// ── reporting ───────────────────────────────────────────────────────────────

test('the field describes what IT did, never what the pilot must do', () => {
  /*
    Guidance is never clearance. This system reports the behaviour of lights;
    it is not in the business of issuing instructions.
  */
  const p = khaf();
  keyTimes(p, 7);
  const msg = describePcl(p.update(1), CTAF);
  assert.match(msg, /high intensity/i);
  assert.doesNotMatch(msg, /cleared|you (must|should)|land/i);
});

test('a wrong-frequency keying names the frequency that would work', () => {
  const p = khaf();
  keyTimes(p, 7, 0, 121.500);
  assert.match(describePcl(p.update(1), CTAF), /122\.800/);
});

test('an incomplete keying says nothing — silence is the real behaviour', () => {
  const p = khaf();
  keyTimes(p, 2);
  assert.equal(describePcl(p.update(1), CTAF), null);
});

// ── integration with the real catalogue ─────────────────────────────────────

test('the GA fields are pilot-controlled and the towered ones are not', async () => {
  const { AIRPORT_CATALOGUE } = await import('../../../src/environment/airportCatalogue.js');
  const { lightingFor } = await import('../../../src/environment/airportLighting.js');

  const byIcao = {};
  for (const ap of AIRPORT_CATALOGUE) {
    byIcao[ap.icao] = lightingFor(ap.icao, ap.runways[0].designator);
  }

  // Non-towered GA fields: the pilot is the only one who can switch them on.
  for (const icao of ['KHAF', 'KSQL', 'KPAO']) {
    assert.equal(byIcao[icao].pcl, PCL_TYPE.THREE_STEP, `${icao} is pilot-controlled`);
    assert.ok(Number.isFinite(byIcao[icao].pclFrequencyMHz), `${icao} publishes a frequency`);
  }

  // Towered fields: somebody is already there to do it.
  for (const icao of ['EGHI', 'LOWI', 'OMDB']) {
    assert.equal(byIcao[icao].pcl, PCL_TYPE.NONE, `${icao} is towered`);
  }
});

test('every catalogue runway produces a usable PCL system', async () => {
  const { AIRPORT_CATALOGUE } = await import('../../../src/environment/airportCatalogue.js');
  const { lightingFor } = await import('../../../src/environment/airportLighting.js');

  for (const ap of AIRPORT_CATALOGUE) {
    for (const rwy of ap.runways) {
      const p = createPcl(lightingFor(ap.icao, rwy.designator));
      const s = p.update(0);
      const where = `${ap.icao}/${rwy.designator}`;
      assert.ok(Number.isFinite(s.fraction), `${where} finite brightness`);
      assert.ok(s.fraction >= 0 && s.fraction <= 1, `${where} brightness in range`);
    }
  }
});
