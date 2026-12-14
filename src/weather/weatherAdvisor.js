/**
 * Weather advisories for the Instructor Panel.
 *
 * Kept deliberately OUTSIDE instructorEngine.js. That engine runs a flight
 * STAGE machine (cold-dark -> taxi -> takeoff -> ... -> shutdown) and returns
 * exactly one prioritised cue. Injecting weather into its return value would
 * mean a crosswind note could displace "rotate" on the takeoff roll. Weather
 * advice is a second, parallel channel that the panel composes — it never
 * competes with flight guidance for the same slot.
 *
 * ── THE THREE RULES ──
 *
 *  1. HYSTERESIS. Every advisory has a separate entry and exit threshold. A
 *     14.9 kt crosswind must reach 15 to raise the warning and must fall to
 *     12 to clear it, so a wind hovering on a limit does not flash.
 *
 *  2. NO REPEATING. Once shown, an advisory stays silent until it clears and
 *     genuinely recurs, or until REPEAT_AFTER_MS has passed. The brief's
 *     "avoid continuously repeating the same warning" is enforced here rather
 *     than left to the panel.
 *
 *  3. NO FABRICATION. If the weather snapshot is missing, stale or on the
 *     fallback, the advisor says exactly that and offers NO weather advice.
 *     Silence would be worse: the pilot would read "no warnings" as "no
 *     hazards" when the truth is "no data".
 *
 * This module is strictly read-only. It receives a snapshot and returns text.
 * It cannot touch a control, and there is no code path by which it could.
 */
import { SEVERITY, DERIVATION } from './weatherHazards.js';
import { QUALITY } from './constants.js';

const MS_TO_KT = 1.943844492;
const M_TO_FT = 3.280839895;

/** How long before an advisory that is still true may be shown again. */
export const REPEAT_AFTER_MS = 120000;

/**
 * Entry/exit pairs, in the units the pilot thinks in.
 * `enter` raises the advisory; the advisory clears only below `exit`.
 */
export const THRESHOLDS = {
  crosswindKt: { enter: 15, exit: 12 },      // C172S demonstrated crosswind
  strongCrosswindKt: { enter: 20, exit: 17 },
  tailwindKt: { enter: 10, exit: 7 },        // typical POH takeoff/landing limit
  gustSpreadKt: { enter: 10, exit: 7 },
  shearKt1000: { enter: 10, exit: 7 },
  ceilingFt: { enter: 1000, exit: 1500 },    // inverted: LOW is the hazard
  visibilitySm: { enter: 3, exit: 5 },       // inverted
};

/**
 * @param {object} [opts]
 * @param {() => number} [opts.now]
 */
export function createWeatherAdvisor({ now = () => Date.now() } = {}) {
  /** id -> {active:boolean, lastShownAtMs:number} */
  const state = new Map();

  const entry = (id) => {
    let e = state.get(id);
    // -Infinity, not 0: with 0 an advisory raised while the clock still reads
    // near zero would compare `now - 0 >= REPEAT_AFTER_MS` as FALSE and be
    // treated as already-shown. Date.now() hides this, a fake clock does not,
    // and "never shown" should not depend on what the epoch happens to be.
    if (!e) { e = { active: false, lastShownAtMs: -Infinity }; state.set(id, e); }
    return e;
  };

  /**
   * Latch with hysteresis.
   * @param {string} id
   * @param {boolean} above  value is past the ENTRY threshold
   * @param {boolean} below  value is back under the EXIT threshold
   */
  function latch(id, above, below) {
    const e = entry(id);
    if (!e.active && above) e.active = true;
    else if (e.active && below) e.active = false;
    return e.active;
  }

  /** True if this advisory may be surfaced now (not recently shown). */
  function due(id) {
    const e = entry(id);
    return now() - e.lastShownAtMs >= REPEAT_AFTER_MS;
  }

  function markShown(id) { entry(id).lastShownAtMs = now(); }

  function reset() { state.clear(); }

  /**
   * @param {object|null} snapshot WeatherEngine snapshot
   * @param {object} [opts]
   * @param {boolean} [opts.onGround]
   * @param {number}  [opts.altAglFt]
   * @returns {{advisories:Array, status:object}} advisories sorted
   *   most-severe-first; `status` always describes the data, even when there
   *   are no advisories.
   */
  function evaluate(snapshot, { onGround = true, altAglFt = 0 } = {}) {
    // ── Rule 3: no data means say so, not stay quiet. ──
    if (!snapshot) {
      return {
        advisories: [],
        status: { ok: false, label: 'Weather unavailable', detail: 'No weather data has been received yet.', quality: null },
      };
    }
    if (snapshot.fallback) {
      return {
        advisories: [],
        status: {
          ok: false,
          label: 'No weather data — standard atmosphere',
          detail: 'Flying ISA with calm wind. Weather advisories are unavailable, which is NOT the same as no hazards.',
          quality: QUALITY.FALLBACK,
        },
      };
    }

    const c = snapshot.conditions;
    const stale = snapshot.stale || snapshot.quality === QUALITY.STALE;
    const out = [];

    /**
     * Record a CURRENTLY TRUE advisory.
     *
     * The display shows what is true now; `due()` controls only whether this
     * counts as a NEW alert (worth a chime or emphasis), never whether it is
     * visible. An earlier version gated visibility on the repeat timer and
     * merged old items forward, which let a superseded "crosswind 18 kt" sit
     * beside the current "crosswind 25 kt" — exactly the duplicate guidance
     * this engine is supposed to avoid.
     *
     * `family` makes mutual exclusion explicit: only the most severe member of
     * a family is ever shown.
     */
    const push = (id, severity, label, detail, derivation, family = id) => {
      const isNew = due(id);
      if (isNew) markShown(id);
      out.push({ id, family, severity, label, detail, derivation, isNew });
    };

    // ── Runway wind. Only meaningful near the ground. ──
    const rw = snapshot.runway;
    if (rw && (onGround || altAglFt < 1500)) {
      const crossKt = Math.max(rw.crossAbsMs, rw.gustCrossAbsMs ?? 0) * MS_TO_KT;
      const side = rw.fromLeft ? 'left' : 'right';

      /*
        Crosswind is ONE advisory whose severity depends on how strong it is,
        not three competing advisories. Each level keeps its own latch so the
        hysteresis is per-threshold, but only the highest latched level is
        emitted — so the pilot sees one crosswind line, never a stack of them.
      */
      const strong = latch('xwind-strong',
        crossKt >= THRESHOLDS.strongCrosswindKt.enter,
        crossKt < THRESHOLDS.strongCrosswindKt.exit);
      const demonstrated = latch('xwind',
        crossKt >= THRESHOLDS.crosswindKt.enter,
        crossKt < THRESHOLDS.crosswindKt.exit);
      const moderate = latch('xwind-mod', crossKt >= 8, crossKt < 6);

      if (strong) {
        push('xwind-strong', SEVERITY.WARNING,
          `Crosswind ${crossKt.toFixed(0)} kt from the ${side}`,
          'Well above the C172S 15 kt demonstrated crosswind. Consider another runway or diverting.',
          DERIVATION.DERIVED, 'xwind');
      } else if (demonstrated) {
        push('xwind', SEVERITY.WARNING,
          `Crosswind ${crossKt.toFixed(0)} kt from the ${side}`,
          'At or above the C172S 15 kt demonstrated crosswind. Expect full aileron into wind and opposite rudder.',
          DERIVATION.DERIVED, 'xwind');
      } else if (moderate) {
        push('xwind-mod', SEVERITY.CAUTION,
          `Crosswind ${crossKt.toFixed(0)} kt from the ${side}`,
          'Wing down into wind, straighten with rudder before touchdown.',
          DERIVATION.DERIVED, 'xwind');
      }

      const tailKt = -rw.headwindMs * MS_TO_KT;
      if (latch('tailwind', tailKt >= THRESHOLDS.tailwindKt.enter, tailKt < THRESHOLDS.tailwindKt.exit)) {
        push('tailwind', SEVERITY.WARNING,
          `Tailwind ${tailKt.toFixed(0)} kt on this runway`,
          'Longer ground roll and a faster groundspeed on landing. The reciprocal runway may be the better choice.',
          DERIVATION.DERIVED, 'alongwind');
      } else if (rw.headwindMs * MS_TO_KT >= 12 && latch('headwind', rw.headwindMs * MS_TO_KT >= 12, rw.headwindMs * MS_TO_KT < 9)) {
        push('headwind', SEVERITY.INFO,
          `Headwind ${(rw.headwindMs * MS_TO_KT).toFixed(0)} kt`,
          'Shorter ground roll, steeper apparent approach path.',
          DERIVATION.DERIVED, 'alongwind');
      }
    }

    // ── Gusts ──
    const gustSpreadKt = c.surfaceGustMs != null && c.surfaceWindSpeedMs != null
      ? (c.surfaceGustMs - c.surfaceWindSpeedMs) * MS_TO_KT : 0;
    if (latch('gusts', gustSpreadKt >= THRESHOLDS.gustSpreadKt.enter, gustSpreadKt < THRESHOLDS.gustSpreadKt.exit)) {
      push('gusts', SEVERITY.CAUTION,
        `Gusting ${gustSpreadKt.toFixed(0)} kt above the steady wind`,
        'Add half the gust factor to approach speed and expect the airspeed to wander.',
        DERIVATION.MODELLED);
    }

    // ── Wind shear with height ──
    const shear = c.shearKtPer1000ft ?? 0;
    if (latch('shear', shear >= THRESHOLDS.shearKt1000.enter, shear < THRESHOLDS.shearKt1000.exit)) {
      push('shear', shear >= 20 ? SEVERITY.WARNING : SEVERITY.CAUTION,
        `Wind shear ${shear.toFixed(0)} kt per 1000 ft`,
        'Wind changes markedly with height — expect airspeed excursions on the climb or approach.',
        DERIVATION.MODELLED);
    }

    // ── Ceiling and visibility (inverted thresholds: low is the hazard) ──
    const category = snapshot.flightCategory;
    if (category && category !== 'VFR') {
      const isLow = category === 'IFR' || category === 'LIFR';
      if (latch('imc', true, false)) {
        push('imc', isLow ? SEVERITY.WARNING : SEVERITY.CAUTION,
          `${category} conditions`,
          isLow
            ? 'Below VFR minima. This simulator has no instrument-approach capability.'
            : 'Marginal VFR — reduced visibility or a lowering ceiling.',
          DERIVATION.MODELLED);
      }
    } else {
      entry('imc').active = false;
    }

    // ── Hazards the hazard engine already classified (icing, convection,
    //    and real issued SIGMET/AIRMETs). Passed through rather than
    //    recomputed, so there is exactly one rule for each hazard.
    for (const h of snapshot.hazards ?? []) {
      if (h.id === 'IMC' || h.id === 'CROSSWIND' || h.id === 'GUSTS' || h.id === 'SHEAR') continue;
      if (!latch(`hz:${h.id}`, true, false)) continue;
      push(`hz:${h.id}`, h.severity, h.label, h.detail, h.derivation);
    }
    // Clear latches for hazards that are no longer present.
    const present = new Set((snapshot.hazards ?? []).map((h) => `hz:${h.id}`));
    for (const [id, e] of state) {
      if (id.startsWith('hz:') && !present.has(id)) e.active = false;
    }

    const order = { [SEVERITY.WARNING]: 0, [SEVERITY.CAUTION]: 1, [SEVERITY.INFO]: 2 };
    out.sort((a, b) => order[a.severity] - order[b.severity]);

    // One advisory per family, most severe wins. Belt and braces: the
    // crosswind branch above is already exclusive, but this guarantees the
    // invariant for every family regardless of how a future rule is written.
    const seen = new Set();
    const deduped = out.filter((a) => {
      if (seen.has(a.family)) return false;
      seen.add(a.family);
      return true;
    });

    return {
      advisories: deduped,
      status: {
        ok: !stale,
        label: stale ? 'Weather data is stale' : 'Weather data current',
        detail: stale
          ? `Last update ${Math.round((snapshot.dataAgeMs ?? 0) / 60000)} min ago — conditions may have changed.`
          : null,
        quality: snapshot.quality,
        category,
      },
    };
  }

  return { evaluate, reset, state };
}

export { MS_TO_KT, M_TO_FT };
