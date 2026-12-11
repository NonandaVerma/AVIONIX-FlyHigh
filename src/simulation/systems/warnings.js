/**
 * Aircraft warnings, cautions and advisories.
 *
 * ── The rule this file follows ──
 * Every condition below is evaluated from LIVE telemetry. There is no "demo"
 * mode, nothing illuminates on a timer, and nothing illuminates to show that
 * the annunciator panel exists. If a condition cannot be evaluated from real
 * data it is not in this file — see §"Not implemented" at the bottom.
 *
 * ── Hysteresis ──
 * Every threshold has a separate SET and CLEAR value. Without that, a quantity
 * hovering on the limit flickers the annunciator many times a second, which is
 * both useless and distracting. The clear value is always on the safe side of
 * the set value, so a warning latches on decisively and releases only once the
 * condition has genuinely improved.
 *
 * ── Severity ──
 *   WARNING   red     — needs action now
 *   CAUTION   amber   — needs attention
 *   ADVISORY  white   — information
 *
 * ── Threshold provenance ──
 * Where a Cessna 172S figure is published and verified it is used and cited.
 * Where it is not, the value is an APPROXIMATION and says so in its `basis`
 * field, which the documentation reproduces. Nothing here is a guess
 * presented as a specification.
 */
import { T } from '../telemetry.js';

export const SEVERITY = { WARNING: 'WARNING', CAUTION: 'CAUTION', ADVISORY: 'ADVISORY' };

const PA_TO_PSI = 1 / 6894.757;
const KG_TO_GAL = 1 / 2.72; // avgas ~6 lb/US gal

/**
 * Condition definitions.
 *
 * `set(t)` and `clear(t)` take the telemetry array. Both are required, and
 * `clear` must be strictly easier to satisfy than `set` — that gap IS the
 * hysteresis.
 *
 * `requiresPower` marks annunciators that are themselves electrically driven:
 * with the master off, a real annunciator panel is dark, so ours is too.
 */
export const CONDITIONS = [
  {
    id: 'STALL',
    label: 'STALL',
    severity: SEVERITY.WARNING,
    requiresPower: false, // the 172's stall warner is a pneumatic reed horn
    source: 'T.STALL_WARN (derived from T.ALPHA in the worker)',
    basis: 'Existing verified stall model — alpha > 0.227 rad and airborne. Unchanged by Phase G.',
    set: (t) => t[T.STALL_WARN] > 0.5,
    clear: (t) => t[T.STALL_WARN] < 0.5,
    audio: 'stallHorn',
  },
  {
    id: 'OIL_PRESSURE_LOW',
    label: 'OIL PRESSURE',
    severity: SEVERITY.WARNING,
    requiresPower: true,
    source: 'T.OIL_PRESSURE',
    basis: 'Lycoming IO-360 minimum oil pressure 20 psi. Suppressed below 100 RPM, '
      + 'because a stopped engine has no oil pressure and that is not a fault.',
    set: (t) => t[T.RPM] > 100 && t[T.OIL_PRESSURE] * PA_TO_PSI < 20,
    clear: (t) => t[T.RPM] <= 100 || t[T.OIL_PRESSURE] * PA_TO_PSI > 25,
  },
  {
    id: 'VOLTS_LOW',
    label: 'LOW VOLTS',
    severity: SEVERITY.WARNING,
    requiresPower: true,
    source: 'T.BUS_VOLTS',
    basis: 'APPROXIMATION. A 28 V system annunciates low volts in the mid-20s; '
      + '24.5 V set / 25.5 V clear is used here. Not taken from a published 172S figure.',
    set: (t) => t[T.MASTER_ON] > 0.5 && t[T.BUS_VOLTS] < 24.5,
    clear: (t) => t[T.MASTER_ON] < 0.5 || t[T.BUS_VOLTS] > 25.5,
  },
  {
    id: 'ALTERNATOR_FAIL',
    label: 'ALTERNATOR',
    severity: SEVERITY.CAUTION,
    requiresPower: true,
    source: 'T.ALTERNATOR_ON, T.BUS_AMPS, T.RPM',
    basis: 'The alternator should be carrying the load above its cut-in speed. '
      + 'Flagged when the engine is turning fast enough but the battery is still '
      + 'discharging — either the switch is off or the alternator is not online. '
      + 'Cut-in 1000 RPM matches the electrical model.',
    set: (t) => t[T.MASTER_ON] > 0.5 && t[T.RPM] > 1100 && t[T.BUS_AMPS] > 1,
    clear: (t) => t[T.MASTER_ON] < 0.5 || t[T.RPM] < 900 || t[T.BUS_AMPS] < -0.5,
  },
  {
    id: 'BATTERY_LOW',
    label: 'BATTERY',
    severity: SEVERITY.CAUTION,
    requiresPower: true,
    source: 'T.BATTERY_PCT',
    basis: 'APPROXIMATION. Our own electrical model exposes state of charge, which a '
      + 'real 172S does not display; 20% set / 30% clear gives useful warning before '
      + 'the starter interlock (18 V) bites.',
    set: (t) => t[T.MASTER_ON] > 0.5 && t[T.BATTERY_PCT] < 0.20,
    clear: (t) => t[T.MASTER_ON] < 0.5 || t[T.BATTERY_PCT] > 0.30,
  },
  {
    id: 'FUEL_LOW_L',
    label: 'LOW FUEL L',
    severity: SEVERITY.CAUTION,
    requiresPower: true,
    source: 'T.FUEL_L',
    basis: 'C172S low-fuel annunciation at approximately 5 US gal remaining per tank. '
      + 'Set 5 gal, clear 6 gal.',
    set: (t) => t[T.FUEL_L] * KG_TO_GAL < 5,
    clear: (t) => t[T.FUEL_L] * KG_TO_GAL > 6,
  },
  {
    id: 'FUEL_LOW_R',
    label: 'LOW FUEL R',
    severity: SEVERITY.CAUTION,
    requiresPower: true,
    source: 'T.FUEL_R',
    basis: 'As LOW FUEL L.',
    set: (t) => t[T.FUEL_R] * KG_TO_GAL < 5,
    clear: (t) => t[T.FUEL_R] * KG_TO_GAL > 6,
  },
  {
    id: 'FUEL_OFF',
    label: 'FUEL OFF',
    severity: SEVERITY.WARNING,
    requiresPower: true,
    source: 'T.FUEL_SELECTOR',
    basis: 'The fuel valve is closed. Our electrical/fuel model starves the engine in '
      + 'this position, so the condition is real rather than cosmetic.',
    set: (t) => t[T.FUEL_SELECTOR] < 0.5,
    clear: (t) => t[T.FUEL_SELECTOR] > 0.5,
  },
  {
    id: 'CHT_HIGH',
    label: 'CHT',
    severity: SEVERITY.CAUTION,
    requiresPower: true,
    source: 'T.CHT',
    basis: 'Lycoming IO-360 maximum cylinder head temperature 500 degF (260 degC). '
      + 'Set 260 C, clear 245 C.',
    set: (t) => t[T.CHT] - 273.15 > 260,
    clear: (t) => t[T.CHT] - 273.15 < 245,
  },
];

/**
 * Evaluate every condition against one telemetry frame.
 *
 * State is held here, between calls, because hysteresis needs memory: whether
 * a warning is active depends on whether it WAS active.
 */
export function createWarningSystem() {
  const active = new Map(CONDITIONS.map((c) => [c.id, false]));

  return {
    /** @returns {Array} the currently active conditions, most severe first. */
    update(t) {
      if (!t) return [];
      const powered = t[T.MASTER_ON] > 0.5;
      const out = [];
      for (const c of CONDITIONS) {
        let on = active.get(c.id);
        // A warning that needs the bus goes dark with the bus, as the real
        // annunciator panel does — it is not "cleared", it is unpowered.
        if (c.requiresPower && !powered) on = false;
        else if (on) { if (c.clear(t)) on = false; }
        else if (c.set(t)) on = true;
        active.set(c.id, on);
        if (on) out.push(c);
      }
      const rank = { WARNING: 0, CAUTION: 1, ADVISORY: 2 };
      return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
    },
    isActive: (id) => active.get(id) === true,
    reset() { for (const c of CONDITIONS) active.set(c.id, false); },
  };
}

/**
 * NOT IMPLEMENTED, and why — so the absence is a decision, not an oversight.
 *
 *   OIL TEMPERATURE    JSBSim's c172 reports a constant 0. There is no
 *                      temperature to be high.
 *   EGT limit          The IO-360 has no published EGT red line; EGT is used
 *                      for leaning, not as a limit. A threshold would be
 *                      invented.
 *   VACUUM / GYRO      No vacuum system is modelled.
 *   PITOT / STATIC     No icing or blockage model (Phase F).
 *   DOOR, BRAKE, TRIM  No sensors for them in the simulation.
 */
