/**
 * KeyboardPilotAdapter
 *
 * Drives the Cessna 172S simulation strictly through user-facing keyboard
 * actions (matching `src/controls/InputManager.js` + `src/controls/keyBindings.js`)
 * and smooth closed-loop guidance tuned for `c172s` physics.
 *
 * Design principles for smooth non-shaky keyboard flight:
 * - Spring axes (`W/S`, `A/D`, `Q/E`) snap back at 2.4/s when released. Rapidly
 *   toggling them to hold a steady deflection causes visible yoke/airframe chatter.
 * - Steady pitch trim therefore lives in `elevatorTrim` (`KeyR` / `KeyF`), which
 *   holds its position with zero spring-back. During climb, cruise, and approach,
 *   the pilot trims toward neutral yoke (`elevator ~ 0`) and only touches `W/S`
 *   for dynamic corrections (takeoff rotation, flare, or >1.0 deg pitch error).
 * - Bank and rudder commands use hysteresis deadbands so keys remain cleanly
 *   released during stabilized flight.
 */

import { PidController, clamp } from './PidController.js';
import {
  bearingDeg,
  distanceMeters,
  headingDiffDeg,
  projectPoint,
  runwayRelativePosition,
} from './GeoNav.js';
import { KHAF } from '../../../src/environment/airports.js';
import {
  ACTION_KEYS,
  AXIS_KEYS,
  AUTHORITY,
  EXPO,
  FLAP_DETENTS,
  HOLD_KEYS,
  RATES,
} from '../../../src/controls/keyBindings.js';

const DEG2RAD = Math.PI / 180;
const M_TO_FT = 3.280839895;

/**
 * Invert `InputManager` expo shaping:
 *   output = (0.65 * a^3 + 0.35 * a) * authority
 */
export function normToRawAxis(targetNorm, name) {
  const auth = AUTHORITY[name] ?? 1;
  const u = clamp(targetNorm / auth, -1, 1);
  // Solve 0.65*a^3 + 0.35*a = u via 4 Newton steps.
  let a = u;
  for (let i = 0; i < 4; i++) {
    const f = EXPO * a * a * a + (1 - EXPO) * a - u;
    const df = 3 * EXPO * a * a + (1 - EXPO);
    a = clamp(a - f / df, -1, 1);
  }
  return a;
}

/**
 * Raw axis [-1,1] -> JSBSim surface norm via `InputManager` curve.
 */
export function rawAxisToNorm(a, name) {
  const auth = AUTHORITY[name] ?? 1;
  return (EXPO * a * a * a + (1 - EXPO) * a) * auth;
}

/**
 * Manages actual held keys against an asynchronous or synchronous key backend:
 *   backend = { down(code), up(code), tap(code) }
 */
export class KeyboardActuator {
  constructor(backend, onEvent = null) {
    this.backend = backend;
    this.onEvent = onEvent;
    this.held = new Set();
    this.lastControlValues = {};
  }

  async setKey(code, wantHeld, meta = {}) {
    const isHeld = this.held.has(code);
    if (wantHeld === isHeld) return;
    if (wantHeld) {
      this.held.add(code);
      await this.backend.down(code);
      this.onEvent?.({
        control: meta.control ?? code,
        inputMethod: 'keyboard',
        action: `keydown:${code}`,
        key: code,
        ...meta,
      });
    } else {
      this.held.delete(code);
      await this.backend.up(code);
      this.onEvent?.({
        control: meta.control ?? code,
        inputMethod: 'keyboard',
        action: `keyup:${code}`,
        key: code,
        ...meta,
      });
    }
  }

  async tapKey(code, meta = {}) {
    // Ensure conflicting modifiers aren't held accidentally.
    if (this.held.has('ShiftLeft')) {
      await this.setKey('ShiftLeft', false, { control: 'mixture' });
    }
    this.onEvent?.({
      control: meta.control ?? code,
      inputMethod: 'keyboard',
      action: `keypress:${code}`,
      key: code,
      ...meta,
    });
    await this.backend.tap(code);
  }

  async releaseAll() {
    for (const code of [...this.held]) {
      await this.setKey(code, false, { control: code, reason: 'releaseAll' });
    }
  }

  /**
   * Drive a spring-centered axis (`elevator`, `aileron`, `rudder`) smoothly
   * toward `targetAxisRaw` in [-1, 1] using InputManager's live `currentAxisRaw`.
   */
  async driveSpringAxis(name, targetAxisRaw, currentAxisRaw) {
    const bind = AXIS_KEYS[name];
    const target = clamp(targetAxisRaw, -1, 1);

    // Near zero -> let InputManager's natural return-to-center smoothly zero it.
    if (Math.abs(target) < 0.045) {
      await this.setKey(bind.positive, false, { control: name });
      await this.setKey(bind.negative, false, { control: name });
      return;
    }

    const err = target - currentAxisRaw;
    const posHeld = this.held.has(bind.positive);
    const negHeld = this.held.has(bind.negative);

    // Hysteresis around target so key doesn't chatter every tick.
    const posEnter = 0.085;
    const posExit = 0.02;

    if (target > 0) {
      await this.setKey(bind.negative, false, { control: name });
      if (posHeld) {
        if (err < posExit) await this.setKey(bind.positive, false, { control: name });
      } else {
        if (err > posEnter) await this.setKey(bind.positive, true, { control: name });
      }
    } else {
      await this.setKey(bind.positive, false, { control: name });
      if (negHeld) {
        if (err > -posExit) await this.setKey(bind.negative, false, { control: name });
      } else {
        if (err < -posEnter) await this.setKey(bind.negative, true, { control: name });
      }
    }
  }

  /**
   * Drive a position-holding lever (`throttle`, `elevatorTrim`).
   * Does not engage `ShiftLeft` (throttle/trim never share Shift).
   */
  async driveLever(name, targetVal, currentVal, { enterTol = 0.025, exitTol = 0.01 } = {}) {
    const bind = AXIS_KEYS[name];
    if (this.held.has('ShiftLeft')) {
      await this.setKey('ShiftLeft', false, { control: 'mixture' });
    }
    const err = targetVal - currentVal;
    const posHeld = this.held.has(bind.positive);
    const negHeld = this.held.has(bind.negative);

    if (posHeld) {
      if (err < exitTol) await this.setKey(bind.positive, false, { control: name });
    } else if (negHeld) {
      if (err > -exitTol) await this.setKey(bind.negative, false, { control: name });
    } else {
      if (err > enterTol) await this.setKey(bind.positive, true, { control: name });
      else if (err < -enterTol) await this.setKey(bind.negative, true, { control: name });
    }
  }

  /**
   * Drive mixture cleanly using ShiftLeft + ArrowUp/ArrowDown.
   * Ensures throttle arrows are released while Shift is held.
   */
  async setMixtureTarget(targetVal, getMixture, waitTickMs = 50, maxMs = 4500) {
    // Release ArrowUp/Down first so throttle won't glitch.
    await this.setKey('ArrowUp', false, { control: 'throttle' });
    await this.setKey('ArrowDown', false, { control: 'throttle' });
    await this.setKey('ShiftLeft', true, { control: 'mixture' });
    const start = Date.now();
    const wantUp = targetVal > getMixture();
    const key = wantUp ? 'ArrowUp' : 'ArrowDown';
    await this.setKey(key, true, { control: 'mixture', target: targetVal });
    while (Date.now() - start < maxMs) {
      const m = getMixture();
      if ((wantUp && m >= targetVal - 0.02) || (!wantUp && m <= targetVal + 0.02)) break;
      await new Promise((r) => setTimeout(r, waitTickMs));
    }
    await this.setKey(key, false, { control: 'mixture' });
    await this.setKey('ShiftLeft', false, { control: 'mixture' });
  }
}

/**
 * Build the ~11-12 km coastal right-hand pattern at KHAF (~4.5 km NW downwind,
 * over coastal waters and Half Moon Bay shoreline, returning smoothly to RWY 12).
 */
export function buildCockpitPatternRoute(airport = KHAF) {
  const th = airport.runway.ends.le; // RWY 12 threshold: 137 deg True
  const rwyHdg = airport.runway.headingDeg;
  const crossDir = (rwyHdg + 90) % 360; // 227 deg True (SW toward Half Moon Bay coast/ocean)
  const pt = (alongM, crossM) => {
    const onCl = projectPoint(th, alongM >= 0 ? rwyHdg : (rwyHdg + 180) % 360, Math.abs(alongM));
    if (crossM === 0) return onCl;
    return projectPoint(onCl, crossM >= 0 ? crossDir : (crossDir + 180) % 360, Math.abs(crossM));
  };

  const waypoints = [
    {
      id: 'WP1-UPWIND',
      name: 'Half Moon Bay Coast Climb (Upwind RWY 12)',
      ...pt(2600, 0),
      targetAltFt: 850,
      targetSpeedKt: 76,
      captureRadiusM: 420,
    },
    {
      id: 'WP2-CROSSWIND',
      name: 'Coastal Turn Over Half Moon Bay',
      ...pt(2600, 1600),
      targetAltFt: 900,
      targetSpeedKt: 88,
      captureRadiusM: 450,
    },
    {
      id: 'WP3-OUTBOUND-NW',
      name: 'Pacific Coastline & Pillar Point Leg',
      ...pt(-3000, 1500),
      targetAltFt: 900,
      targetSpeedKt: 90,
      captureRadiusM: 420,
    },
    {
      id: 'WP4-FINAL-FIX',
      name: 'RWY 12 Base-to-Final Turn Point',
      ...pt(-3100, 320),
      targetAltFt: 720,
      targetSpeedKt: 72,
      captureRadiusM: 350,
    },
  ];

  let totalDistanceM = 0;
  let prev = th;
  for (const wp of waypoints) {
    totalDistanceM += distanceMeters(prev, wp);
    prev = wp;
  }
  totalDistanceM += distanceMeters(prev, th);

  return {
    name: 'KHAF Cockpit Coastal & Runway 12 Circuit',
    airport,
    threshold: th,
    farEnd: airport.runway.ends.he,
    runwayHeadingDeg: rwyHdg,
    waypoints,
    totalDistanceM,
    totalDistanceKm: +(totalDistanceM / 1000).toFixed(2),
  };
}

export const FLIGHT_PHASE = {
  TAXI: 'TAXI',
  TAKEOFF: 'TAKEOFF',
  CLIMB: 'CLIMB',
  CRUISE: 'CRUISE',
  APPROACH: 'APPROACH',
  FLARE: 'FLARE',
  ROLLOUT: 'ROLLOUT',
  STOPPED: 'STOPPED',
  ABORTED: 'ABORTED',
};

/**
 * Smooth closed-loop pilot issuing continuous target states & keyboard actuation
 * commands for the `c172s` flight from taxi through rollout stop.
 */
export class CockpitFlightPilot {
  constructor(route, actuator) {
    this.route = route;
    this.actuator = actuator;
    this.phase = FLIGHT_PHASE.TAXI;
    this.wpIndex = 0;

    this.phaseEnterSimTime = null;
    this.taxiStartPos = null;
    this.taxiBrakeTested = false;
    this.taxiBrakeUntil = -1;
    this.takeoffStartPos = null;
    this.lastFlapTapTime = -10;
    this.rolloutStartTime = -1;
    this.desiredFlaps = 1 / 3; // Pre-takeoff sets 10 deg flaps

    // PID controllers tuned for C172S smooth response
    this.pitchPid = new PidController({
      kp: 0.045,
      ki: 0.0, // Steady trim lives in `elevatorTrim` (`R/F`)!
      kd: 0.022,
      min: -0.35,
      max: 0.45,
    });
    this.rollPid = new PidController({
      kp: 0.022,
      ki: 0.002,
      kd: 0.012,
      min: -0.28,
      max: 0.28,
      integralMin: -0.08,
      integralMax: 0.08,
    });
    this.speedPid = new PidController({
      kp: 0.018,
      ki: 0.004,
      kd: 0.003,
      min: 0.15,
      max: 1.0,
      integralMin: 0.2,
      integralMax: 0.9,
    });

    this.metrics = {
      taxiDistanceM: 0,
      taxiMaxSpeedKt: 0,
      taxiBrakeVerified: false,
      groundRollM: 0,
      takeoffSpeedKt: null,
      liftoffAltFt: null,
      maxAltFt: 0,
      maxIasKt: 0,
      maxBankDeg: 0,
      maxAbsVsFpm: 0,
      totalTrackDistanceM: 0,
      waypointsReached: [],
      approachSpeedKt: null,
      touchdownSpeedKt: null,
      touchdownVsFpm: null,
      touchdownBankDeg: null,
      touchdownCrossErrM: null,
      rolloutDistanceM: 0,
      abortReason: null,
      stallEvents: 0,
      goArounds: 0,
    };
    this.prevPos = null;
    this.touchdownPos = null;
    this.phaseTransitions = [];
  }

  _setPhase(next, t, reason) {
    if (this.phase === next) return;
    this.phaseTransitions.push({
      from: this.phase,
      to: next,
      simTime: +t.simTime.toFixed(2),
      altMslFt: +t.altMslFt.toFixed(1),
      iasKt: +t.iasKt.toFixed(1),
      reason,
    });
    this.phase = next;
    this.phaseEnterSimTime = t.simTime;
  }

  /**
   * Step the closed-loop guidance and apply keyboard inputs via `actuator`.
   * @param {object} snap - Telemetry + control snapshot (`simTime`, `latDeg`, etc.)
   * @param {object} inputAxis - Live `InputManager` spring axes `{ elevator, aileron, rudder }`
   * @param {number} dt - Wall/sim loop dt in seconds
   */
  async step(snap, inputAxis, dt) {
    const t = snap.telemetry;
    const c = snap.controls;
    if (this.phaseEnterSimTime === null) this.phaseEnterSimTime = t.simTime;

    // Accumulate real flown track & extremes
    const pos = { latDeg: t.latDeg, lonDeg: t.lonDeg };
    if (this.prevPos) {
      const stepM = distanceMeters(this.prevPos, pos);
      if (stepM < 200) this.metrics.totalTrackDistanceM += stepM;
    }
    this.prevPos = pos;
    if (t.altMslFt > this.metrics.maxAltFt) this.metrics.maxAltFt = t.altMslFt;
    if (t.iasKt > this.metrics.maxIasKt) this.metrics.maxIasKt = t.iasKt;
    if (Math.abs(t.bankDeg) > this.metrics.maxBankDeg) this.metrics.maxBankDeg = Math.abs(t.bankDeg);
    if (Math.abs(t.vsFpm) > this.metrics.maxAbsVsFpm) this.metrics.maxAbsVsFpm = Math.abs(t.vsFpm);
    if (t.stallWarn && !t.onGround) this.metrics.stallEvents++;

    // Desired actuator commands computed by active phase
    let wantThrottle = c.throttle;
    let wantTrim = c.elevatorTrim ?? 0;
    let wantElevRaw = 0; // direct spring deflection only for dynamic maneuvers
    let wantAilRaw = 0;
    let wantRudRaw = 0;
    let wantBrake = false;
    let wantFlapTarget = this.desiredFlaps;

    const rwyHdg = this.route.runwayHeadingDeg;
    const wp = this.route.waypoints[this.wpIndex] ?? this.route.threshold;

    // ---- Safety envelope guard in air ----
    if (!t.onGround && (this.phase === FLIGHT_PHASE.CLIMB || this.phase === FLIGHT_PHASE.CRUISE || this.phase === FLIGHT_PHASE.APPROACH)) {
      if (Math.abs(t.bankDeg) > 42 || t.altMslFt < 10 || t.pitchDeg < -28 || t.pitchDeg > 32) {
        this.metrics.abortReason = `Envelope exceeded: bank=${t.bankDeg.toFixed(1)}, pitch=${t.pitchDeg.toFixed(1)}, alt=${t.altMslFt.toFixed(0)}`;
        this._setPhase(FLIGHT_PHASE.ABORTED, t, this.metrics.abortReason);
        await this.actuator.releaseAll();
        return;
      }
    }

    switch (this.phase) {
      case FLIGHT_PHASE.TAXI: {
        if (!this.taxiStartPos) this.taxiStartPos = pos;
        const dist = distanceMeters(this.taxiStartPos, pos);
        this.metrics.taxiDistanceM = Math.max(this.metrics.taxiDistanceM, dist);
        this.metrics.taxiMaxSpeedKt = Math.max(this.metrics.taxiMaxSpeedKt, t.gsKt);

        // Maintain runway centerline heading cleanly
        const hdgErr = headingDiffDeg(rwyHdg, t.headingDeg);
        wantRudRaw = clamp(hdgErr * 0.045, -0.45, 0.45);

        if (!this.taxiBrakeTested) {
          wantThrottle = t.gsKt < 8 ? 0.36 : 0.14;
          if (dist >= 40 && t.gsKt >= 4.5) {
            this.taxiBrakeTested = true;
            this.taxiBrakeUntil = t.simTime + 2.5;
          }
        } else {
          wantThrottle = 0.05;
          wantBrake = true;
          if (t.gsKt <= 2.2 || t.simTime >= this.taxiBrakeUntil + 1.5) {
            this.metrics.taxiBrakeVerified = t.gsKt < 4.5;
            wantBrake = false;
            this.takeoffStartPos = pos;
            this._setPhase(FLIGHT_PHASE.TAKEOFF, t, `Taxi & brake verified (${dist.toFixed(0)}m)`);
          }
        }
        break;
      }

      case FLIGHT_PHASE.TAKEOFF: {
        wantBrake = false;
        wantThrottle = 1.0;
        wantFlapTarget = 1 / 3; // 10 deg takeoff flaps
        wantTrim = 0.12; // Gentle nose-up trim preset for smooth rotation

        // Directional control on runway (rudder/nosewheel steering + slight crosswind wing level)
        const rel = runwayRelativePosition(pos, this.route.threshold, rwyHdg);
        const hdgTarget = rwyHdg - clamp(rel.crossM * 0.5, -6, 6);
        const hdgErr = headingDiffDeg(hdgTarget, t.headingDeg);
        wantRudRaw = clamp(hdgErr * 0.055, -0.55, 0.55);
        wantAilRaw = normToRawAxis(this.rollPid.update(0, t.bankDeg, dt, t.rollRateDeg), 'aileron');

        // Rotate smoothly at 58 kt IAS
        if (t.iasKt >= 58) {
          const targetPitch = t.onGround ? 8.5 : 8.0;
          const elevNorm = this.pitchPid.update(targetPitch, t.pitchDeg, dt, t.pitchRateDeg);
          wantElevRaw = normToRawAxis(elevNorm, 'elevator');
        }

        if (!t.onGround && t.altAglFt >= 25) {
          this.metrics.groundRollM = Math.round(distanceMeters(this.takeoffStartPos, pos));
          this.metrics.takeoffSpeedKt = +t.iasKt.toFixed(1);
          this.metrics.liftoffAltFt = +t.altMslFt.toFixed(1);
          this._setPhase(FLIGHT_PHASE.CLIMB, t, `Airborne at ${t.iasKt.toFixed(1)} kt`);
        }
        break;
      }

      case FLIGHT_PHASE.CLIMB: {
        wantThrottle = 1.0;
        // Retract flaps once clear of ground & accelerating past 67 kt
        if (t.altAglFt > 160 && t.iasKt >= 67) {
          wantFlapTarget = 0;
        }
        // Track current route waypoint smoothly
        const nav = this._trackWaypoint(t, wp, 13);
        wantAilRaw = nav.wantAilRaw;
        wantRudRaw = nav.wantRudRaw;

        // Advance WP1 during climb once captured
        if (nav.distM < (wp.captureRadiusM ?? 420) && this.wpIndex < this.route.waypoints.length - 1) {
          this.metrics.waypointsReached.push({
            id: wp.id,
            simTime: +t.simTime.toFixed(1),
            altMslFt: +t.altMslFt.toFixed(0),
            iasKt: +t.iasKt.toFixed(1),
          });
          this.wpIndex++;
        }

        // Smooth airspeed-protecting climb pitch (`7.0°` with pitch-rate damping)
        const targetPitch = clamp(7.2 + (t.iasKt - 74) * 0.22, 4.5, 9.0);
        const pitchErr = (targetPitch - t.pitchDeg) - 0.18 * t.pitchRateDeg;
        // Slowly integrate elevatorTrim toward neutral yoke
        wantTrim = clamp((c.elevatorTrim ?? 0) + pitchErr * 0.008 * (dt / 0.06), -0.45, 0.50);
        if (Math.abs(pitchErr) > 0.9) {
          wantElevRaw = normToRawAxis(this.pitchPid.update(targetPitch, t.pitchDeg, dt, t.pitchRateDeg), 'elevator');
        } else {
          wantElevRaw = 0;
        }

        if (t.altMslFt >= 840 && this.wpIndex >= 1) {
          this.speedPid.reset();
          this._setPhase(FLIGHT_PHASE.CRUISE, t, `Reached ${t.altMslFt.toFixed(0)} ft MSL`);
        }
        break;
      }

      case FLIGHT_PHASE.CRUISE: {
        wantFlapTarget = 0;
        const nav = this._trackWaypoint(t, wp, 13);
        wantAilRaw = nav.wantAilRaw;
        wantRudRaw = nav.wantRudRaw;

        if (nav.distM < (wp.captureRadiusM ?? 420)) {
          this.metrics.waypointsReached.push({
            id: wp.id,
            simTime: +t.simTime.toFixed(1),
            altMslFt: +t.altMslFt.toFixed(0),
            iasKt: +t.iasKt.toFixed(1),
          });
          if (this.wpIndex < this.route.waypoints.length - 1) {
            this.wpIndex++;
          } else {
            this.metrics.approachSpeedKt = +t.iasKt.toFixed(1);
            this.speedPid.reset();
            this._setPhase(FLIGHT_PHASE.APPROACH, t, 'Established on final intercept');
            break;
          }
        }

        // Phugoid-damped altitude hold: outer VS -> inner pitch -> gentle trim integrator
        const targetAlt = wp.targetAltFt ?? 900;
        const altErr = targetAlt - t.altMslFt;
        const targetVs = clamp(altErr * 2.2, -320, 320);
        const vsErr = targetVs - t.vsFpm;
        const targetPitch = clamp(1.0 + vsErr * 0.0065, -3.0, 5.0);
        const pitchErr = (targetPitch - t.pitchDeg) - 0.25 * t.pitchRateDeg;

        // Very gentle trim follow eliminates steady stick force without triggering trim hunting
        wantTrim = clamp((c.elevatorTrim ?? 0) + clamp(pitchErr, -2, 2) * 0.0035 * (dt / 0.06), -0.35, 0.35);
        if (Math.abs(pitchErr) > 0.75) {
          wantElevRaw = normToRawAxis(this.pitchPid.update(targetPitch, t.pitchDeg, dt, t.pitchRateDeg), 'elevator');
        } else {
          wantElevRaw = 0;
        }

        // Feed-forward 0.85 cruise throttle for ~90 kt level flight + speed hold
        const targetSpd = wp.targetSpeedKt ?? 90;
        const spdAdj = this.speedPid.update(targetSpd, t.iasKt, dt) - 0.5;
        wantThrottle = clamp(0.84 + (targetSpd - t.iasKt) * 0.018 + spdAdj * 0.25, 0.48, 0.96);
        break;
      }

      case FLIGHT_PHASE.APPROACH: {
        // Guidance along RWY 12 extended centerline -> touchdown zone (+550 m past le, on paved runway)
        const rel = runwayRelativePosition(pos, this.route.threshold, rwyHdg);
        const tdAlongM = 550;
        const distToTouchdown = Math.max(0, tdAlongM - rel.alongM);

        // Progressive flap deployment (10 -> 20 -> 30 deg)
        if (distToTouchdown > 2300) wantFlapTarget = 1 / 3;
        else if (distToTouchdown > 1300) wantFlapTarget = 2 / 3;
        else wantFlapTarget = 1.0;

        // Lateral intercept aim point sliding smoothly toward centerline
        const aimAhead = clamp(distToTouchdown * 0.35, 260, 800);
        const interceptAngle = clamp(Math.atan2(rel.crossM, aimAhead) / DEG2RAD, -26, 26);
        const desiredTrack = rwyHdg - interceptAngle;
        const hdgErr = headingDiffDeg(desiredTrack, t.headingDeg);
        const maxBank = distToTouchdown < 700 ? 10 : 14;
        const targetBank = clamp(hdgErr * 0.72, -maxBank, maxBank);
        const bankErr = targetBank - t.bankDeg;
        if (Math.abs(bankErr) > 1.0 || Math.abs(t.rollRateDeg) > 2.8) {
          wantAilRaw = normToRawAxis(this.rollPid.update(targetBank, t.bankDeg, dt, t.rollRateDeg), 'aileron');
        }
        wantRudRaw = clamp(-t.betaDeg * 0.05 + targetBank * 0.008, -0.35, 0.35);

        // True 2.95 deg glideslope with groundspeed-matched nominal sink rate
        const fieldElevFt = this.route.airport.fieldElevationFt ?? 66;
        const targetAlt = fieldElevFt + clamp(distToTouchdown * Math.tan(2.95 * DEG2RAD) * M_TO_FT, 14, 720);
        const altErr = targetAlt - t.altMslFt;
        const gsMs = Math.max(24, t.gsKt * 0.514444);
        const nominalGsFpm = -gsMs * Math.tan(2.95 * DEG2RAD) * 196.85;
        const targetVs = clamp(nominalGsFpm + altErr * 3.8, -600, 180);
        const vsErr = targetVs - t.vsFpm;
        const targetPitch = clamp(-1.0 + vsErr * 0.008, -6.5, 5.0);
        const pitchErr = (targetPitch - t.pitchDeg) - 0.22 * t.pitchRateDeg;

        wantTrim = clamp((c.elevatorTrim ?? 0) + clamp(pitchErr, -2, 2) * 0.007 * (dt / 0.06), -0.35, 0.55);
        if (Math.abs(pitchErr) > 0.75) {
          wantElevRaw = normToRawAxis(this.pitchPid.update(targetPitch, t.pitchDeg, dt, t.pitchRateDeg), 'elevator');
        }

        // Approach airspeed: 70 kt -> 65 kt -> 63 kt + slight glideslope altitude energy hold
        const targetSpd = distToTouchdown > 1700 ? 70 : distToTouchdown > 900 ? 66 : 63;
        wantThrottle = clamp(0.49 + (targetSpd - t.iasKt) * 0.025 + clamp(altErr, -40, 60) * 0.003, 0.12, 0.84);

        // Transition to FLARE at 22 ft AGL once past/over RWY 12 threshold
        if (t.altAglFt <= 22 && rel.alongM >= -50) {
          this._setPhase(FLIGHT_PHASE.FLARE, t, `Flare at ${t.altAglFt.toFixed(1)} ft AGL, along=${rel.alongM.toFixed(0)}m`);
        }
        break;
      }

      case FLIGHT_PHASE.FLARE: {
        wantThrottle = 0.0;
        wantBrake = false;
        // Wings level & runway heading
        const rel = runwayRelativePosition(pos, this.route.threshold, rwyHdg);
        const bankErr = 0 - t.bankDeg;
        if (Math.abs(bankErr) > 1.0) {
          wantAilRaw = normToRawAxis(this.rollPid.update(0, t.bankDeg, dt, t.rollRateDeg), 'aileron');
        }
        const hdgErr = headingDiffDeg(rwyHdg, t.headingDeg);
        wantRudRaw = clamp(hdgErr * 0.04, -0.35, 0.35);

        // Smooth flare holding sink rate gently around -120 to -180 fpm
        const vsWant = clamp(-140 - t.altAglFt * 8, -280, -80);
        const targetPitch = clamp(3.2 + (vsWant - t.vsFpm) * 0.006, 1.0, 6.5);
        const elevNorm = this.pitchPid.update(targetPitch, t.pitchDeg, dt, t.pitchRateDeg);
        wantElevRaw = normToRawAxis(elevNorm, 'elevator');

        if (t.onGround && t.altAglFt < 6) {
          this.touchdownPos = pos;
          this.rolloutStartTime = t.simTime;
          this.metrics.touchdownSpeedKt = +t.iasKt.toFixed(1);
          this.metrics.touchdownVsFpm = +t.vsFpm.toFixed(0);
          this.metrics.touchdownBankDeg = +t.bankDeg.toFixed(2);
          this.metrics.touchdownCrossErrM = +rel.crossM.toFixed(1);
          this._setPhase(FLIGHT_PHASE.ROLLOUT, t, `Touchdown VS=${t.vsFpm.toFixed(0)} fpm`);
        }
        break;
      }

      case FLIGHT_PHASE.ROLLOUT: {
        wantThrottle = 0.0;
        wantElevRaw = 0; // Let nosewheel settle smoothly
        wantAilRaw = 0;

        // Track runway heading with gentle rudder
        const rel = runwayRelativePosition(pos, this.route.threshold, rwyHdg);
        const hdgTarget = rwyHdg - clamp(rel.crossM * 0.4, -5, 5);
        const hdgErr = headingDiffDeg(hdgTarget, t.headingDeg);
        wantRudRaw = clamp(hdgErr * 0.05, -0.45, 0.45);

        // Apply toe brakes cleanly 0.8s after touchdown
        if (t.simTime >= this.rolloutStartTime + 0.8) {
          wantBrake = true;
        }
        if (this.touchdownPos) {
          this.metrics.rolloutDistanceM = Math.round(distanceMeters(this.touchdownPos, pos));
        }
        if (t.gsKt <= 1.2 && t.simTime >= this.rolloutStartTime + 1.5) {
          wantBrake = false;
          this._setPhase(FLIGHT_PHASE.STOPPED, t, `Stopped after ${this.metrics.rolloutDistanceM}m rollout`);
        }
        break;
      }

      case FLIGHT_PHASE.STOPPED:
      case FLIGHT_PHASE.ABORTED: {
        await this.actuator.releaseAll();
        return;
      }
    }

    // ---- Apply commands ONLY through real keyboard keys ----
    await this.actuator.setKey(HOLD_KEYS.brake.code, wantBrake, { control: 'brake' });

    // Flap detent cycling (`KeyG` steps 0 -> 1/3 -> 2/3 -> 1 -> 0)
    const curDetentIdx = this._nearestFlapIndex(c.flap ?? 0);
    const wantDetentIdx = this._nearestFlapIndex(wantFlapTarget);
    if (curDetentIdx !== wantDetentIdx && t.simTime - this.lastFlapTapTime > 0.6) {
      this.lastFlapTapTime = t.simTime;
      await this.actuator.tapKey(ACTION_KEYS.cycleFlaps.code, {
        control: 'flap',
        before: FLAP_DETENTS[curDetentIdx],
        target: FLAP_DETENTS[wantDetentIdx],
      });
    }

    await this.actuator.driveLever('throttle', wantThrottle, c.throttle ?? 0, { enterTol: 0.03, exitTol: 0.012 });
    await this.actuator.driveLever('elevatorTrim', wantTrim, c.elevatorTrim ?? 0, { enterTol: 0.008, exitTol: 0.003 });
    await this.actuator.driveSpringAxis('elevator', wantElevRaw, inputAxis.elevator ?? 0);
    await this.actuator.driveSpringAxis('aileron', wantAilRaw, inputAxis.aileron ?? 0);
    await this.actuator.driveSpringAxis('rudder', wantRudRaw, inputAxis.rudder ?? 0);
  }

  _nearestFlapIndex(v) {
    let best = 0;
    let bestD = Infinity;
    for (let i = 0; i < FLAP_DETENTS.length; i++) {
      const d = Math.abs(FLAP_DETENTS[i] - v);
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  _trackWaypoint(t, wp, maxBankDeg = 14) {
    const pos = { latDeg: t.latDeg, lonDeg: t.lonDeg };
    const distM = distanceMeters(pos, wp);
    const brgDeg = bearingDeg(pos, wp);
    const hdgErr = headingDiffDeg(brgDeg, t.headingDeg);
    const targetBank = clamp(hdgErr * 0.48, -maxBankDeg, maxBankDeg);
    const bankErr = targetBank - t.bankDeg;

    let wantAilRaw = 0;
    // Hysteresis deadband prevents tiny bank buzzing on straight legs
    if (Math.abs(bankErr) > 1.5 || Math.abs(t.rollRateDeg) > 3.5) {
      wantAilRaw = normToRawAxis(this.rollPid.update(targetBank, t.bankDeg, 0.06, t.rollRateDeg), 'aileron');
    }
    const wantRudRaw = Math.abs(t.betaDeg) > 1.6 ? clamp(-t.betaDeg * 0.045, -0.25, 0.25) : 0;
    return { distM, brgDeg, hdgErr, targetBank, wantAilRaw, wantRudRaw };
  }
}
