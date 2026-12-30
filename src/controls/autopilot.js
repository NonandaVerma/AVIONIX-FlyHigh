/**
 * Two-axis autopilot — roll and pitch servos, as fitted to the C172S.
 *
 * Modelled on the KAP 140 the real aeroplane carries, which is deliberately
 * NOT a three-axis autopilot: it commands aileron and elevator and leaves the
 * rudder entirely to the pilot. Adding a yaw channel would fly better and be
 * wrong, and would also mean the autopilot claiming an axis the pilot expects
 * to keep during a crosswind approach.
 *
 *     heading bug / GPS track  ->  bank target  ->  aileron
 *     altitude bug / VS target ->  pitch target ->  elevator
 *
 * ── HOW IT GETS ALONG WITH EVERY OTHER INPUT ──
 * It is just another claimant in `axisOwnership.js`, with its own owner id. It
 * claims aileron and elevator ONCE, when engaged, and then on every update
 * checks it still HOLDS them. It never re-claims.
 *
 * That single decision gives pilot-override disconnect for free, and gives it
 * correctly for all four input paths at once. Ownership is last-claim-wins, so
 * the moment the pilot moves the keyboard, the HUD slider, the Velxio stick or
 * a USB yoke, that device claims the axis — the autopilot notices the claim is
 * gone on its next update and disengages, exactly as a real one does when you
 * push through the servos. No input device needed to be told the autopilot
 * exists.
 *
 * ── CASCADED, NOT DIRECT ──
 * Neither channel commands a control surface from the error directly. Heading
 * error sets a BANK TARGET; bank error (damped by roll rate) sets aileron.
 * Altitude error sets a VERTICAL SPEED target; that sets a PITCH target; pitch
 * error (damped by pitch rate) sets elevator.
 *
 * The outer limits are what make it safe rather than merely stable: a 25-degree
 * bank limit and a vertical-speed limit mean a 180-degree heading change or a
 * 3,000 ft altitude capture is flown as a normal manoeuvre instead of a
 * wing-over or a bunt. Driving a surface straight from the error has neither.
 */
import { claimAxis, releaseAxis, holdsAxis } from './axisOwnership.js';
import { setControls as defaultSetControls } from './aircraftControls.js';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { activeGuidance } from '../navigation/navigationState.js';
import { avionics } from '../instruments/avionicsState.js';

/** Identifies the autopilot servos to `axisOwnership.js`. */
export const AUTOPILOT_OWNER = 'autopilot';

/** Lateral (roll servo) modes. */
export const LATERAL = {
  /** Wings level. The default the servos fall back to. */
  ROL: 'ROL',
  /** Track the selected heading bug. */
  HDG: 'HDG',
  /** Track the active GPS leg, correcting for cross-track error. */
  NAV: 'NAV',
};

/** Vertical (pitch servo) modes. */
export const VERTICAL = {
  /** Hold whatever pitch attitude it was handed. */
  PIT: 'PIT',
  /** Hold the altitude captured on engagement, or the selected bug. */
  ALT: 'ALT',
  /** Hold a selected vertical speed. */
  VS: 'VS',
};

/**
 * Why the autopilot is no longer flying. Shown on the annunciator.
 *
 * A real autopilot distinguishes these, and so must this one: "you pushed
 * through the servos" and "it dropped out by itself" require completely
 * different reactions from the pilot.
 */
export const DISENGAGE = {
  PILOT: 'PILOT',          // the pilot moved a control — a normal override
  BUTTON: 'BUTTON',        // switched off deliberately
  GROUND: 'GROUND',        // on the ground; the servos will not engage
  ENVELOPE: 'ENVELOPE',    // attitude outside what the servos may recover
  /*
    Telemetry or guidance arrived non-finite. Distinct from ENVELOPE on
    purpose: ENVELOPE means the AEROPLANE is somewhere the servos will not
    fly it, DATA means the autopilot cannot trust what it is being told.
    One is a flying problem, the other is a software fault.
  */
  DATA: 'DATA',
};

/** Bank the roll servo may command. The KAP 140 limits to about this. */
export const MAX_BANK_DEG = 25;
/** Pitch the elevator servo may command. */
export const MAX_PITCH_DEG = 12;
export const MIN_PITCH_DEG = -10;
/** Vertical speed the altitude channel may ask for, feet per minute. */
export const MAX_VS_FPM = 700;
/** Steps the VS selector moves in, feet per minute. */
export const VS_STEP_FPM = 100;

/**
 * Attitude beyond which the servos give up.
 *
 * Not a safety feature for the aeroplane — JSBSim will fly whatever it is
 * given. It is a safety feature for the PILOT: an autopilot that keeps
 * commanding through an unusual attitude masks the problem and delays the
 * hand-over. Real units drop out and say so.
 */
export const ENVELOPE_BANK_DEG = 55;
export const ENVELOPE_PITCH_DEG = 30;

/** Below this height the servos refuse to engage. */
export const MIN_ENGAGE_AGL_FT = 50;

/**
 * Indicated airspeed below which the pitch channel stops asking for more.
 *
 * ── WHY THIS EXISTS: FOUND IN FLIGHT, NOT IN A TEST ──
 * Observed on 2026-12-28 in the initial climb out of KHAF. `ALT` had captured
 * 330 ft on engagement, the aeroplane was just below it, and the servos were
 * commanding **+6.6 deg nose-up at 61 kt while sinking 417 fpm** — with the
 * instructor simultaneously flagging "Airspeed Low in Climb".
 *
 * That is the region of reversed command: below the minimum-drag speed,
 * pitching up to hold altitude INCREASES the rate of descent, so an altitude
 * loop with no airspeed input chases its target by flying ever slower. The
 * pitch limits do not save it — `MAX_PITCH_DEG` bounds the ATTITUDE, which
 * says nothing about the speed that attitude produces.
 *
 * 65 kt sits above the flaps-up stall (~48 kt) and just above Vx (62 kt), so
 * the protection engages while there is still margin rather than as a last
 * resort.
 */
export const MIN_IAS_KT = 65;

/**
 * Speed at which the protection lets go again.
 *
 * Hysteresis, not a second threshold. Engaging and clearing at the same
 * number makes the protection chatter when the aeroplane sits exactly on it:
 * it lowers the nose, speed ticks to 65.1, it releases, speed falls to 64.9,
 * it engages — several times a second, with the amber annunciation flickering
 * and the pilot unable to read it. The gap must be crossed deliberately.
 */
export const MIN_IAS_CLEAR_KT = 67;

const DEG = Math.PI / 180;
const FT = 0.3048;
const KT = 0.514444;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Signed difference between two headings, in [-180, 180).
 *
 * Positive means turn right. Note the half-open range: an EXACT 180-degree
 * reversal returns -180, so it is always flown as a left turn, in both
 * directions. Either way round is equally correct and the choice is arbitrary
 * — but it must be consistent, because a controller that picks a different
 * direction on consecutive frames sits at the reversal point and shudders
 * instead of turning.
 */
export function headingError(targetDeg, actualDeg) {
  return ((((targetDeg - actualDeg) % 360) + 540) % 360) - 180;
}

/**
 * Build an autopilot.
 *
 * Every external dependency is injected so the whole thing can be flown in a
 * unit test against a synthetic aeroplane — no browser, no worker, no JSBSim.
 *
 * @param {object} deps
 * @param {(patch:object) => void} [deps.setControls]
 * @param {() => object|null} [deps.getState]    live aircraft state (see `update`)
 * @param {() => object|null} [deps.getGuidance] active GPS leg, or null
 * @param {() => number|null} [deps.getHeadingBug]
 * @param {() => number|null} [deps.getAltitudeBug]
 */
export function createAutopilot({
  setControls = defaultSetControls,
  getState = () => null,
  getGuidance = () => null,
  getHeadingBug = () => null,
  getAltitudeBug = () => null,
} = {}) {
  const state = {
    engaged: false,
    lateral: LATERAL.ROL,
    vertical: VERTICAL.PIT,
    /** Altitude the ALT channel is holding, feet. Captured on engagement. */
    targetAltFt: null,
    /** Vertical speed the VS channel is holding, fpm. */
    targetVsFpm: 0,
    /** Pitch attitude the PIT channel is holding, degrees. */
    targetPitchDeg: 0,
    /** Why it last stopped flying, for the annunciator. */
    lastDisengage: null,
    /** What the servos commanded on the last update, for display and tests. */
    command: { bankDeg: 0, pitchDeg: 0, aileron: 0, elevator: 0 },
    /** True while underspeed protection is overriding the vertical target. */
    speedProtected: false,
    /**
     * A LIVE message describing a protection that is active right now, or null.
     *
     * Deliberately separate from `notices`, because the two have opposite
     * lifetimes and conflating them produced a real bug: the underspeed
     * message was written into `notices`, which is only cleared on a mode
     * change, so it stayed on the panel reading "underspeed - 65 kt" while the
     * aeroplane was comfortably at 90 kt. A stale safety message is worse than
     * none; it trains the pilot to ignore the real one.
     *
     * `notices` are STICKY — a refused mode selection must stay readable.
     * This is LIVE — recomputed every update, null the moment the condition
     * clears. Clearing `notices` on every update instead would wipe a refusal
     * within one frame, long before anyone could read it.
     */
    protectionNotice: null,
    /** Non-fatal things the pilot should know. */
    notices: [],
  };

  /** Was the speed protection active on the previous update? See hysteresis. */
  let wasSpeedProtected = false;

  const listeners = new Set();
  const snapshot = () => ({
    ...state,
    command: { ...state.command },
    notices: [...state.notices],
  });

  function emit() {
    const s = snapshot();
    for (const fn of listeners) {
      try { fn(s); } catch { /* a broken listener must not stop the servos */ }
    }
  }

  /**
   * Let go of the axes.
   *
   * Centres each axis we still HOLD, and touches nothing we do not.
   *
   * Both halves matter. Centring emulates the servo clutch releasing and the
   * control wheel returning to neutral — without it a disengage mid-turn would
   * leave the aileron deflected with nothing to bring it back, because no
   * other input springs an axis it does not own, and the aeroplane would keep
   * rolling. But when the PILOT has taken the axis, writing anything would
   * stamp on the input they are actively making, which is the one thing an
   * override must never do.
   */
  function releaseServos() {
    const patch = {};
    for (const [axis, control] of [['aileron', 'aileron'], ['elevator', 'elevator']]) {
      if (holdsAxis(axis, AUTOPILOT_OWNER)) {
        patch[control] = 0;
        releaseAxis(axis, AUTOPILOT_OWNER);
      }
    }
    if (Object.keys(patch).length) setControls(patch);
  }

  function disengage(reason = DISENGAGE.BUTTON) {
    if (!state.engaged) return false;
    state.engaged = false;
    // A protection that is no longer running must not keep describing itself.
    state.speedProtected = false;
    wasSpeedProtected = false;
    state.protectionNotice = null;
    state.lastDisengage = reason;
    releaseServos();
    emit();
    return true;
  }

  /**
   * Engage the servos.
   *
   * Captures the CURRENT altitude and pitch rather than snapping to a bug. A
   * real autopilot engages into what the aeroplane is already doing; one that
   * pitched for a stale altitude selection the instant it was switched on
   * would be alarming and is a well-known way to lose 500 ft.
   */
  function engage(t = getState()) {
    if (state.engaged) return true;
    if (!t) return false;

    /*
      Check finiteness BEFORE the height test, because NaN defeats it silently:
      `NaN < 50` is false, so a corrupt telemetry frame would sail straight
      past a guard that reads as if it were strict.
    */
    if (!Number.isFinite(t.aglFt) || !Number.isFinite(t.pitchDeg) || !Number.isFinite(t.altFt)) {
      state.lastDisengage = DISENGAGE.DATA;
      state.notices = ['Autopilot cannot engage — aircraft data is not valid.'];
      emit();
      return false;
    }

    if (t.onGround || t.aglFt < MIN_ENGAGE_AGL_FT) {
      state.lastDisengage = DISENGAGE.GROUND;
      state.notices = [`Autopilot will not engage below ${MIN_ENGAGE_AGL_FT} ft AGL.`];
      emit();
      return false;
    }

    state.engaged = true;
    state.lastDisengage = null;
    state.notices = [];
    state.targetAltFt = Math.round(t.altFt / 10) * 10;
    state.targetPitchDeg = clamp(t.pitchDeg, MIN_PITCH_DEG, MAX_PITCH_DEG);
    state.targetVsFpm = 0;
    state.lateral = LATERAL.ROL;
    state.vertical = VERTICAL.ALT;

    claimAxis('aileron', AUTOPILOT_OWNER);
    claimAxis('elevator', AUTOPILOT_OWNER);
    emit();
    return true;
  }

  const toggle = () => (state.engaged ? (disengage(DISENGAGE.BUTTON), false) : engage());

  /**
   * Select a lateral mode.
   *
   * NAV is refused when there is no active GPS leg. Arming a mode that cannot
   * do anything is how an autopilot ends up quietly flying wings-level while
   * the pilot believes it is tracking a course.
   */
  function setLateral(mode) {
    if (mode === LATERAL.NAV && !getGuidance()) {
      state.notices = ['NAV needs an active GPS leg — set a Direct-To first.'];
      emit();
      return false;
    }
    if (mode === LATERAL.HDG && getHeadingBug() === null) {
      state.notices = ['HDG needs a heading bug — set one with the knob or , / . keys.'];
      emit();
      return false;
    }
    state.lateral = mode;
    state.notices = [];
    emit();
    return true;
  }

  /** Select a vertical mode, capturing the current state as its target. */
  function setVertical(mode, t = getState()) {
    state.vertical = mode;
    if (mode === VERTICAL.ALT) {
      // Prefer the selected altitude; fall back to holding where we are.
      state.targetAltFt = getAltitudeBug() ?? (t ? Math.round(t.altFt / 10) * 10 : state.targetAltFt);
    } else if (mode === VERTICAL.VS && t) {
      // Engage into the current vertical speed, rounded to a selector step.
      state.targetVsFpm = clamp(
        Math.round(t.vsFpm / VS_STEP_FPM) * VS_STEP_FPM, -MAX_VS_FPM, MAX_VS_FPM,
      );
    } else if (mode === VERTICAL.PIT && t) {
      state.targetPitchDeg = clamp(t.pitchDeg, MIN_PITCH_DEG, MAX_PITCH_DEG);
    }
    state.notices = [];
    emit();
    return true;
  }

  /** Wind the VS selector. `steps` may be negative. */
  function adjustVs(steps) {
    state.targetVsFpm = clamp(
      state.targetVsFpm + steps * VS_STEP_FPM, -MAX_VS_FPM, MAX_VS_FPM,
    );
    emit();
    return state.targetVsFpm;
  }

  // ── the control laws ───────────────────────────────────────────────────────

  /** Outer lateral loop: what bank angle do we want? */
  function bankTarget(t) {
    if (state.lateral === LATERAL.HDG) {
      const bug = getHeadingBug();
      if (bug === null) return 0;
      return clamp(headingError(bug, t.headingDeg) * 1.3, -MAX_BANK_DEG, MAX_BANK_DEG);
    }

    if (state.lateral === LATERAL.NAV) {
      const g = getGuidance();
      if (!g) return 0;
      /*
        Course tracking is a desired track PLUS an intercept angle driven by
        cross-track error — not a bearing chase. Steering straight at the
        waypoint looks identical when established and is quite different when
        displaced: it converges asymptotically and never actually regains the
        course line, so the aircraft flies a curve parallel to it.

        The intercept is limited to 30 degrees so a large displacement is flown
        as a normal intercept rather than a turn perpendicular to course.
      */
      const intercept = clamp(g.crossTrackNm * -30, -30, 30);
      const desired = g.desiredTrackDeg + intercept;
      return clamp(headingError(desired, t.headingDeg) * 1.3, -MAX_BANK_DEG, MAX_BANK_DEG);
    }

    return 0;                              // ROL — wings level
  }

  /** Outer vertical loop: what pitch attitude do we want? */
  function pitchTarget(t) {
    if (state.vertical === VERTICAL.PIT) return state.targetPitchDeg;

    let vsTarget;
    if (state.vertical === VERTICAL.VS) {
      vsTarget = state.targetVsFpm;
    } else {
      /*
        ALT: altitude error becomes a vertical-speed target, which then
        becomes a pitch target. Going straight from altitude error to pitch
        would overshoot every capture — pitch is an acceleration into the
        altitude, not a correction of it, so the aeroplane arrives at the
        target altitude still climbing.
      */
      const errFt = (state.targetAltFt ?? t.altFt) - t.altFt;
      vsTarget = clamp(errFt * 6, -MAX_VS_FPM, MAX_VS_FPM);
    }

    const vsErr = vsTarget - t.vsFpm;
    const demanded = t.pitchDeg + vsErr / 160;
    return clamp(protectSpeed(t, demanded), MIN_PITCH_DEG, MAX_PITCH_DEG);
  }

  /**
   * Underspeed protection — the pitch channel's one veto.
   *
   * Airspeed OVERRIDES the altitude and vertical-speed targets. That ordering
   * is the whole point: a target the aeroplane lacks the performance to reach
   * is not a target, it is a slow-motion stall, and the loop will pursue it
   * all the way down because nothing else in the cascade knows how fast it is
   * going.
   *
   * The nose comes down in PROPORTION to the deficit rather than snapping to
   * a fixed attitude, so a brief 2 kt dip is a nudge and a serious decay is a
   * firm push. It can only ever lower the nose, never raise it, so it cannot
   * make the speed worse.
   *
   * It deliberately does NOT disengage. Dropping the servos at low speed, low
   * altitude and high workload hands the pilot an aeroplane that is already
   * slow and now also unattended — the opposite of help. It protects, says
   * so, and keeps flying.
   */
  function protectSpeed(t, demandedPitchDeg) {
    // No airspeed, no protection — and no pretending otherwise.
    if (!Number.isFinite(t.iasKt)) return demandedPitchDeg;

    /*
      Engage below MIN_IAS_KT, release only above MIN_IAS_CLEAR_KT. While
      already protecting, the higher bar applies — so the aeroplane has to
      genuinely recover rather than merely touch the threshold.
    */
    const threshold = wasSpeedProtected ? MIN_IAS_CLEAR_KT : MIN_IAS_KT;
    if (t.iasKt >= threshold) return demandedPitchDeg;

    const deficitKt = MIN_IAS_KT - t.iasKt;
    /*
      Clamped to the servo's own nose-down limit. Without it a deep deficit
      asks for an attitude the servos may not command anyway, and the outer
      loop would be reasoning about a pitch target that cannot be flown.
    */
    const recoveryPitchDeg = Math.max(
      MIN_PITCH_DEG, t.pitchDeg - deficitKt * 0.5,
    );
    state.speedProtected = true;
    state.protectionNotice = `Autopilot underspeed — ${t.iasKt.toFixed(0)} kt, lowering the nose. `
      + `The vertical target is ignored until speed recovers past ${MIN_IAS_KT} kt.`;
    return Math.min(demandedPitchDeg, recoveryPitchDeg);
  }

  /**
   * One servo update.
   *
   * @param {number} dtSec
   * @param {object} t aircraft state:
   *   `{ headingDeg, bankDeg, pitchDeg, altFt, aglFt, vsFpm, rollRateDps,
   *      pitchRateDps, onGround }`
   * @returns {object|null} the command applied, or null if not flying
   */
  function update(dtSec, t = getState()) {
    if (!state.engaged || !t) return null;

    /*
      PILOT OVERRIDE.

      The autopilot claimed these axes on engagement and has not re-claimed
      since. If it no longer holds one, something else claimed it — and the
      only things that claim axes are inputs the pilot is physically moving.
      That is the override, and it works identically for the keyboard, the HUD
      sliders, the Velxio panel and a USB yoke without any of them knowing the
      autopilot exists.
    */
    if (!holdsAxis('aileron', AUTOPILOT_OWNER) || !holdsAxis('elevator', AUTOPILOT_OWNER)) {
      disengage(DISENGAGE.PILOT);
      return null;
    }

    if (Math.abs(t.bankDeg) > ENVELOPE_BANK_DEG
      || Math.abs(t.pitchDeg) > ENVELOPE_PITCH_DEG) {
      state.notices = ['Autopilot disengaged — attitude outside servo limits.'];
      disengage(DISENGAGE.ENVELOPE);
      return null;
    }

    if (t.onGround) {
      disengage(DISENGAGE.GROUND);
      return null;
    }

    // Last frame's protection state, for the release hysteresis below.
    wasSpeedProtected = state.speedProtected;
    state.speedProtected = false;
    state.protectionNotice = null;
    const bankCmd = bankTarget(t);
    const pitchCmd = pitchTarget(t);

    /*
      Inner loops: proportional on attitude error, derivative on the measured
      RATE. The rate term is what stops a servo chasing its own correction —
      without it both channels oscillate, mildly in roll and unpleasantly in
      pitch, because the aeroplane keeps rotating after the error reaches zero.
    */
    const aileron = clamp(
      (bankCmd - t.bankDeg) * 0.035 - t.rollRateDps * 0.030, -0.75, 0.75,
    );
    const elevator = clamp(
      (pitchCmd - t.pitchDeg) * 0.070 - t.pitchRateDps * 0.045, -0.70, 0.70,
    );

    /*
      ── NEVER WRITE A NON-FINITE NUMBER TO A CONTROL ──

      This is not defensive programming for its own sake; it is the lesson from
      the single worst failure this project has had. A unit-mismatch in the NAV
      guidance produced a NaN cross-track, which became a NaN bank target, a
      NaN aileron command, and then a NaN inside JSBSim — from which the flight
      model DOES NOT RECOVER. The aeroplane disappeared, every instrument read
      NaN, and no amount of releasing the autopilot brought it back, because
      the corruption was downstream in the integrator.

      The asymmetry is what justifies the check: a NaN reaching the FDM is
      unrecoverable and destroys the session, while refusing to write one costs
      a disengage. So the servos drop out and say so, rather than passing it on.

      Note that `clamp()` does NOT save us — every comparison against NaN is
      false, so `clamp(NaN, -1, 1)` returns NaN unchanged. Nothing upstream
      will catch this; it has to be caught here.
    */
    if (!Number.isFinite(aileron) || !Number.isFinite(elevator)) {
      state.notices = ['Autopilot disengaged — invalid guidance data.'];
      disengage(DISENGAGE.DATA);
      return null;
    }

    state.command = { bankDeg: bankCmd, pitchDeg: pitchCmd, aileron, elevator };
    setControls({ aileron, elevator });
    emit();
    return state.command;
  }

  function subscribe(fn) {
    listeners.add(fn);
    try { fn(snapshot()); } catch { /* see above */ }
    return () => listeners.delete(fn);
  }

  return {
    engage, disengage, toggle, setLateral, setVertical, adjustVs, update,
    subscribe, snapshot, state,
  };
}

/**
 * Read the live simulation into the shape `update()` wants.
 *
 * Kept here rather than inside the autopilot so the control laws stay free of
 * telemetry indices and unit conversions, and can be flown in a unit test
 * against a synthetic aeroplane.
 */
export function readAircraftState(current, T) {
  if (!current || !T) return null;
  /*
    A corrupt frame is reported as NO state rather than as a state full of
    NaN. `update()` already refuses to act without a state, so one check
    here disables the servos for the whole frame instead of letting NaN
    travel through every control law looking for somewhere to escape.
  */
  if (!Number.isFinite(current[T.HEADING]) || !Number.isFinite(current[T.BANK])
    || !Number.isFinite(current[T.ALT_MSL]) || !Number.isFinite(current[T.PITCH])) {
    return null;
  }
  return {
    headingDeg: ((current[T.HEADING] / DEG) % 360 + 360) % 360,
    bankDeg: current[T.BANK] / DEG,
    pitchDeg: current[T.PITCH] / DEG,
    altFt: current[T.ALT_MSL] / FT,
    aglFt: current[T.ALT_AGL] / FT,
    vsFpm: (current[T.VERTICAL_SPEED] / FT) * 60,
    // INDICATED, not true: the protection threshold is an airframe limit,
    // and the airframe stalls on indicated speed at any altitude.
    iasKt: current[T.IAS] / KT,
    rollRateDps: current[T.ROLL_RATE] / DEG,
    pitchRateDps: current[T.PITCH_RATE] / DEG,
    onGround: !!current[T.ON_GROUND],
    lat: current[T.LAT],
    lon: current[T.LON],
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   The application's single autopilot, wired to the live simulation.

   Kept below the factory so everything above stays free of imports from the
   simulation, navigation and avionics modules — that is what lets the control
   laws be flown in a unit test against a synthetic aeroplane with no browser,
   no worker and no JSBSim.
   ──────────────────────────────────────────────────────────────────────────── */

export const autopilot = createAutopilot({
  getState: () => readAircraftState(simulation.current, T),
  /*
    NAV follows the active Direct-To leg — the same one the moving map and the
    GPS annunciator draw, set with the `8` key. Passing the aircraft's own
    heading as the ground track is an approximation that ignores drift; the
    cross-track term corrects for it anyway, which is precisely why the law
    tracks a COURSE rather than chasing a bearing.
  */
  getGuidance: () => {
    const t = simulation.current;
    if (!t) return null;
    const headingDeg = ((t[T.HEADING] * 180) / Math.PI % 360 + 360) % 360;
    try {
      /*
        `{latDeg, lonDeg}`, in DEGREES.

        Both halves of that were wrong on the first attempt and the result was
        the worst failure this project has had: `geo.js` reads `a.latDeg`, so
        passing `{lat, lon}` gave it `undefined`, every distance and bearing
        came back NaN, and the NaN went out through the roll servo into JSBSim
        — which does not recover. The aeroplane vanished and every instrument
        read NaN.

        Telemetry carries RADIANS (`position/lat-gc-rad`); the navigation
        database is in degrees. Neither mistake is visible at the call site,
        which is exactly why `update()` now refuses to write a non-finite
        number no matter what it is handed.
      */
      return activeGuidance({
        latDeg: (t[T.LAT] * 180) / Math.PI,
        lonDeg: (t[T.LON] * 180) / Math.PI,
      }, headingDeg);
    } catch {
      return null;        // no active leg
    }
  },
  getHeadingBug: () => avionics.headingBug,
  getAltitudeBug: () => avionics.altitudeBug,
});

let apFrame = null;
let apLast = 0;

/**
 * Drive the servos.
 *
 * Runs on `requestAnimationFrame` rather than the 120 Hz simulation tick on
 * purpose. A real KAP 140 updates its servos a few times a second, and the
 * control laws are damped for that regime — running them at 120 Hz would make
 * the derivative terms twitchy without flying any better. Frame rate is close
 * enough, and `dt` is measured rather than assumed so a slow frame does not
 * turn into a control spike.
 */
export function startAutopilot() {
  if (apFrame !== null) return;
  apLast = performance.now();
  const loop = () => {
    const now = performance.now();
    // Clamp dt: a backgrounded tab produces one enormous frame, and feeding
    // that to a derivative term would command a surface hard over.
    const dt = Math.min(0.1, (now - apLast) / 1000);
    apLast = now;
    if (autopilot.state.engaged) autopilot.update(dt);
    apFrame = requestAnimationFrame(loop);
  };
  apFrame = requestAnimationFrame(loop);
}

export function stopAutopilot() {
  if (apFrame !== null) { cancelAnimationFrame(apFrame); apFrame = null; }
  autopilot.disengage(DISENGAGE.BUTTON);
}

if (typeof window !== 'undefined') window.__autopilot = autopilot;

