/**
 * Closed-loop autonomous flight test controller for the Cessna 172P.
 *
 * Reads live JSBSim telemetry snapshots and computes bounded feedback control
 * commands (PID + cascaded guidance). Never modifies aircraft state, velocity,
 * or position directly — only returns control commands for the real control
 * adapter (`simulation.setControls`).
 */
import { PidController, clamp } from './PidController.js';
import {
  bearingDeg,
  distanceMeters,
  headingDiffDeg,
  runwayRelativePosition,
  wrap360,
} from './GeoNav.js';
import { SAFETY_LIMITS, SafetyMonitor } from './SafetyMonitor.js';

const M_TO_FT = 3.28084;

export const PHASE = {
  INIT: 'INIT',
  ENGINE_START: 'ENGINE_START',
  TAXI_OUT: 'TAXI_OUT',
  TAKEOFF_ROLL: 'TAKEOFF_ROLL',
  CLIMB: 'CLIMB',
  CRUISE_WAYPOINTS: 'CRUISE_WAYPOINTS',
  APPROACH_INTERCEPT: 'APPROACH_INTERCEPT',
  FINAL_APPROACH: 'FINAL_APPROACH',
  FLARE: 'FLARE',
  ROLLOUT: 'ROLLOUT',
  SHUTDOWN: 'SHUTDOWN',
  GO_AROUND: 'GO_AROUND',
  COMPLETED: 'COMPLETED',
  ABORTED: 'ABORTED',
};

export class FlightController {
  constructor(route, { skipTaxi = false } = {}) {
    this.route = route;
    this.skipTaxi = skipTaxi;
    this.safety = new SafetyMonitor();

    this.phase = PHASE.INIT;
    this.phaseStartTime = 0;
    this.waypointIndex = 0;

    // Cascaded flight control PIDs (tuned for >180 ms worker/render transport lag)
    this.rollPid = new PidController({
      kp: 0.022,
      ki: 0.002,
      kd: 0.026,
      min: -0.45,
      max: 0.45,
      integralMin: -10,
      integralMax: 10,
    });
    this.pitchPid = new PidController({
      kp: 0.020,
      ki: 0.006,
      kd: 0.012,
      min: -0.45,
      max: 0.45,
      integralMin: -65,
      integralMax: 65,
    });
    this.vsToPitchPid = new PidController({
      kp: 0.005,
      ki: 0.0018,
      kd: 0.0005,
      min: -6.5,
      max: 8.5,
      integralMin: -2500,
      integralMax: 2500,
    });
    this.iasToThrottlePid = new PidController({
      kp: 0.028,
      ki: 0.012,
      kd: 0.015,
      min: 0.0,
      max: 1.0,
      integralMin: -10,
      integralMax: 100,
    });
    this.localizerPid = new PidController({
      kp: 0.08,
      ki: 0.008,
      kd: 1.6,
      min: -25,
      max: 25,
      integralMin: -250,
      integralMax: 250,
    });

    // Structured measurements captured during the flight
    this.measurements = {
      engineStartedAtSimTime: null,
      taxi: {
        maxGsKt: 0,
        stoppedWithBrakes: false,
        parkingBrakeTested: false,
        distanceM: 0,
        startPos: null,
      },
      takeoff: {
        startPos: null,
        groundRollM: null,
        rotationIasKt: null,
        liftoffPos: null,
        liftoffAltMslFt: null,
        liftoffAltAglFt: null,
        liftoffSimTime: null,
        maxHeadingDevDeg: 0,
        climbRateFpm: null,
      },
      waypoints: route.waypoints.map((wp) => ({
        id: wp.id,
        name: wp.name,
        reached: false,
        simTime: null,
        minDistanceM: Infinity,
        altMslFt: null,
        iasKt: null,
      })),
      approach: {
        establishedAtSimTime: null,
        finalSpeedKt: null,
        finalDescentFpm: null,
        maxCenterlineDevM: 0,
      },
      landing: {
        touchdownSimTime: null,
        touchdownPos: null,
        touchdownVsFpm: null,
        touchdownBankDeg: null,
        touchdownIasKt: null,
        touchdownGsKt: null,
        centerlineDevM: null,
        rolloutDistanceM: null,
        finalPos: null,
      },
      shutdown: {
        engineOffSimTime: null,
        finalRpm: null,
      },
    };

    this._taxiStage = 'accelerate';
    this._taxiTimer = 0;
    this._wasAirborne = false;
    this._touchdownStartPos = null;
    this._goAroundUsed = false;
    this._smoothPitchRate = 0;
    this._smoothRollRate = 0;
    this._smoothTargetBank = 0;
    this._smoothTargetPitch = 0;
    this._lastControls = {
      elevator: 0,
      aileron: 0,
      rudder: 0,
      throttle: 0,
      mixture: 1,
      flap: 0,
      gear: 1,
      brake: 0,
      parkingBrake: 1,
    };
  }

  /** Slew-limit a value smoothly toward target at max rate (units/s). */
  _slew(prev, target, maxRatePerSec, dt) {
    const maxStep = maxRatePerSec * Math.max(0.01, Math.min(dt, 0.25));
    return prev + clamp(target - prev, -maxStep, maxStep);
  }

  setPhase(next, simTime, note = '') {
    if (this.phase === next) return;
    this.safety.recordEvent('PHASE', next, simTime, `${this.phase} -> ${next}${note ? ' (' + note + ')' : ''}`);
    this.phase = next;
    this.phaseStartTime = simTime;
  }

  getActiveWaypoint() {
    return this.route.waypoints[this.waypointIndex] ?? null;
  }

  /**
   * Compute one closed-loop guidance & control step.
   * Returns { phase, controls, actions, waypoint, nav, safety }.
   */
  step(snapshot, dt) {
    const t = snapshot.telemetry;
    const pos = { latDeg: t.latDeg, lonDeg: t.lonDeg };
    const rwyHeading = this.route.airport.runway.headingDeg;
    const fixes = this.route.fixes;
    const wp = this.getActiveWaypoint();

    // Update waypoint distance telemetry if in route
    let wpDistanceM = null;
    let wpBearingDeg = null;
    if (wp) {
      wpDistanceM = distanceMeters(pos, wp);
      wpBearingDeg = bearingDeg(pos, wp);
      const wm = this.measurements.waypoints[this.waypointIndex];
      if (wm && wpDistanceM < wm.minDistanceM) wm.minDistanceM = wpDistanceM;
    }

    const rwyRel = runwayRelativePosition(pos, fixes.threshold, rwyHeading);
    const aimRel = runwayRelativePosition(pos, fixes.aimpoint, rwyHeading);

    let targetAltFt = wp ? wp.targetAltFt : this.route.cruiseAltFt;
    if (this.phase === PHASE.CLIMB) targetAltFt = this.route.cruiseAltFt;

    // Low-pass filter noisy angular rates so D-term never jitters the stick
    const alphaRate = clamp(dt / (dt + 0.14), 0.1, 0.5);
    this._smoothPitchRate += (t.pitchRateDeg - this._smoothPitchRate) * alphaRate;
    this._smoothRollRate += (t.rollRateDeg - this._smoothRollRate) * alphaRate;

    // Safety check
    const safetyRes = this.safety.check(snapshot, this._lastControls, this.phase, targetAltFt, dt);
    if (safetyRes.abort) {
      this.setPhase(PHASE.ABORTED, t.simTime, safetyRes.reason);
      return {
        phase: this.phase,
        controls: { elevator: 0, aileron: 0, rudder: 0, throttle: 0, brake: 1 },
        actions: ['abort'],
        nav: { wpDistanceM, wpBearingDeg, rwyRel, aimRel },
        safety: safetyRes,
      };
    }

    const elapsedInPhase = t.simTime - this.phaseStartTime;
    const actions = [];
    const cmd = {
      elevator: 0,
      aileron: 0,
      rudder: 0,
      throttle: this._lastControls.throttle,
      mixture: 1,
      flap: this._lastControls.flap,
      gear: 1,
      brake: 0,
      parkingBrake: 0,
    };

    // Stall recovery overrides normal pitch/bank demands
    if (safetyRes.stallRecovery) {
      cmd.throttle = 1.0;
      cmd.aileron = this.rollPid.update(0, t.bankDeg, dt, this._smoothRollRate);
      cmd.elevator = this.pitchPid.update(-4, t.pitchDeg, dt, this._smoothPitchRate);
      cmd.rudder = clamp(-0.015 * t.betaDeg, -0.25, 0.25);
      // Smoothly slew-limit flight surface commands so elevator/aileron never shake or twitch
    if (this.phase !== PHASE.INIT && this.phase !== PHASE.ENGINE_START) {
      const highAuth = this.phase === PHASE.TAKEOFF_ROLL || this.phase === PHASE.FLARE || this.phase === PHASE.ROLLOUT;
      cmd.elevator = this._slew(this._lastControls.elevator, cmd.elevator, highAuth ? 0.75 : 0.38, dt);
      cmd.aileron = this._slew(this._lastControls.aileron, cmd.aileron, highAuth ? 0.75 : 0.42, dt);
      cmd.rudder = this._slew(this._lastControls.rudder, cmd.rudder, highAuth ? 1.2 : 0.50, dt);
      cmd.throttle = this._slew(this._lastControls.throttle, cmd.throttle, 0.35, dt);
    }

    this._lastControls = cmd;
      return { phase: this.phase, controls: cmd, actions, nav: { wpDistanceM, wpBearingDeg, rwyRel, aimRel }, safety: safetyRes };
    }

    switch (this.phase) {
      case PHASE.INIT: {
        cmd.parkingBrake = 1;
        cmd.throttle = 0;
        cmd.flap = 0;
        this.setPhase(PHASE.ENGINE_START, t.simTime);
        actions.push('startEngine');
        break;
      }

      case PHASE.ENGINE_START: {
        cmd.parkingBrake = 1;
        cmd.throttle = 0.2;
        // Bridge runs runStartSequence; wait for combustion & stable idle
        if (t.engineRunning && t.rpm > 650) {
          this.measurements.engineStartedAtSimTime = t.simTime;
          if (this.skipTaxi) {
            this.measurements.takeoff.startPos = pos;
            this.setPhase(PHASE.TAKEOFF_ROLL, t.simTime, 'skipTaxi');
          } else {
            this.measurements.taxi.startPos = pos;
            this._taxiStage = 'accelerate';
            this._taxiTimer = 0;
            this.setPhase(PHASE.TAXI_OUT, t.simTime);
          }
        }
        break;
      }

      case PHASE.TAXI_OUT: {
        const hdgErr = headingDiffDeg(rwyHeading, t.headingDeg);
        cmd.rudder = clamp(0.025 * hdgErr, -0.5, 0.5);
        cmd.aileron = clamp(-0.04 * t.bankDeg, -0.25, 0.25);
        cmd.elevator = 0;
        this.measurements.taxi.maxGsKt = Math.max(this.measurements.taxi.maxGsKt, t.gsKt);
        this.measurements.taxi.distanceM = distanceMeters(this.measurements.taxi.startPos, pos);

        if (this._taxiStage === 'accelerate') {
          cmd.parkingBrake = 0;
          cmd.brake = 0;
          cmd.throttle = t.gsKt < 8 ? 0.40 : 0.20;
          if ((t.gsKt > 6.5 && elapsedInPhase > 3.5) || elapsedInPhase > 11.0) {
            this._taxiStage = 'brake';
            this._taxiTimer = t.simTime;
          }
        } else if (this._taxiStage === 'brake') {
          cmd.parkingBrake = 0;
          cmd.throttle = 0.05;
          cmd.brake = 1.0;
          if (t.gsKt < 1.0 || t.simTime - this._taxiTimer > 6.0) {
            this.measurements.taxi.stoppedWithBrakes = t.gsKt < 2.0;
            this._taxiStage = 'park_hold';
            this._taxiTimer = t.simTime;
          }
        } else if (this._taxiStage === 'park_hold') {
          cmd.parkingBrake = 1;
          cmd.brake = 0;
          cmd.throttle = 0.28; // verify parking brake holds under light power
          if (t.simTime - this._taxiTimer > 2.0) {
            this.measurements.taxi.parkingBrakeTested = t.gsKt < 1.5;
            cmd.throttle = 0.1;
            cmd.parkingBrake = 0;
            this.measurements.takeoff.startPos = pos;
            this.rollPid.reset(t.bankDeg);
            this.pitchPid.reset(t.pitchDeg);
            this.setPhase(PHASE.TAKEOFF_ROLL, t.simTime);
          }
        }
        break;
      }

      case PHASE.TAKEOFF_ROLL: {
        cmd.parkingBrake = 0;
        cmd.brake = 0;
        cmd.flap = 1 / 3; // 10° takeoff flap setting
        cmd.throttle = 1.0;

        const hdgErr = headingDiffDeg(rwyHeading, t.headingDeg);
        this.measurements.takeoff.maxHeadingDevDeg = Math.max(
          this.measurements.takeoff.maxHeadingDevDeg,
          Math.abs(hdgErr),
        );

        cmd.rudder = t.onGround
          ? clamp(0.08 * hdgErr - 0.018 * t.yawRateDeg, -0.75, 0.75)
          : clamp(-0.025 * t.betaDeg, -0.25, 0.25);
        const airborneTakeoffBank = !t.onGround && t.altAglFt > 20 ? clamp(0.6 * hdgErr, -10, 10) : 0;
        cmd.aileron = t.onGround
          ? clamp(-0.04 * t.bankDeg, -0.25, 0.25)
          : this.rollPid.update(airborneTakeoffBank, t.bankDeg, dt, this._smoothRollRate);

        if (t.iasKt < 53) {
          cmd.elevator = this.pitchPid.update(0.5, t.pitchDeg, dt, this._smoothPitchRate);
        } else {
          if (this.measurements.takeoff.rotationIasKt === null) {
            this.measurements.takeoff.rotationIasKt = t.iasKt;
          }
          cmd.elevator = this.pitchPid.update(8.5, t.pitchDeg, dt, this._smoothPitchRate);
        }

        if (!t.onGround) {
          this._wasAirborne = true;
          if (this.measurements.takeoff.liftoffPos === null && t.altAglFt > 10) {
            this.measurements.takeoff.liftoffPos = pos;
            this.measurements.takeoff.liftoffAltMslFt = t.altMslFt;
            this.measurements.takeoff.liftoffAltAglFt = t.altAglFt;
            this.measurements.takeoff.liftoffSimTime = t.simTime;
            this.measurements.takeoff.groundRollM = distanceMeters(
              this.measurements.takeoff.startPos,
              pos,
            );
          }
          if (t.altAglFt > 120) {
            this.vsToPitchPid.reset(t.vsFpm);
            this.iasToThrottlePid.reset(t.iasKt);
            this.setPhase(PHASE.CLIMB, t.simTime);
          }
        }
        break;
      }

      case PHASE.CLIMB: {
        cmd.throttle = 1.0;
        // Retract takeoff flaps safely once clear of obstacles and accelerating
        cmd.flap = (t.altAglFt > 400 && t.iasKt > 68) ? 0 : 1 / 3;

        // Track runway heading until 600 ft AGL, then turn progressively toward WP1
        const climbTrack = (t.altAglFt > 600 && wpBearingDeg !== null) ? wpBearingDeg : rwyHeading;
        const hdgErr = headingDiffDeg(climbTrack, t.headingDeg);
        const targetBank = clamp(0.7 * hdgErr, -18, 18);
        cmd.aileron = this.rollPid.update(targetBank, t.bankDeg, dt, this._smoothRollRate);
        cmd.rudder = clamp(-0.012 * t.betaDeg, -0.25, 0.25);

        // Airspeed-protected climb pitch: target ~76 kt IAS (Vy for C172 is ~74-78 kt)
        const iasErr = t.iasKt - 76;
        const targetPitch = clamp(7.5 + iasErr * 0.28, 3.5, 10.5);
        cmd.elevator = this.pitchPid.update(targetPitch, t.pitchDeg, dt, this._smoothPitchRate);

        if (
          this.measurements.takeoff.climbRateFpm === null &&
          t.altAglFt > 500 &&
          this.measurements.takeoff.liftoffSimTime !== null
        ) {
          const dtClimbMin = Math.max(0.05, (t.simTime - this.measurements.takeoff.liftoffSimTime) / 60);
          this.measurements.takeoff.climbRateFpm =
            (t.altAglFt - (this.measurements.takeoff.liftoffAltAglFt ?? 10)) / dtClimbMin;
        }

        if (t.altMslFt >= this.route.cruiseAltFt - 150) {
          this.setPhase(PHASE.CRUISE_WAYPOINTS, t.simTime);
        }
        break;
      }

      case PHASE.CRUISE_WAYPOINTS: {
        cmd.flap = 0;
        if (!wp) {
          this.setPhase(PHASE.APPROACH_INTERCEPT, t.simTime);
          break;
        }

        // Check waypoint arrival (or lead-turn into FAF on the final waypoint)
        const isLastWp = this.waypointIndex === this.route.waypoints.length - 1;
        const arrivalR = wp.arrivalRadiusM ?? 1200;
        if (wpDistanceM <= arrivalR) {
          const wm = this.measurements.waypoints[this.waypointIndex];
          if (wm && !wm.reached) {
            wm.reached = true;
            wm.simTime = t.simTime;
            wm.altMslFt = t.altMslFt;
            wm.iasKt = t.iasKt;
          }
          actions.push(`waypoint:${wp.id}`);
          if (isLastWp) {
            this.setPhase(PHASE.APPROACH_INTERCEPT, t.simTime, 'arrived FAF');
            break;
          }
          this.waypointIndex++;
          break;
        }

        // Also allow smooth intercept onto final if close to extended centerline on last WP
        if (isLastWp && rwyRel.alongM < -3500 && rwyRel.alongM > -9000 && Math.abs(rwyRel.crossM) < 550) {
          const wm = this.measurements.waypoints[this.waypointIndex];
          if (wm && !wm.reached) {
            wm.reached = true;
            wm.simTime = t.simTime;
            wm.altMslFt = t.altMslFt;
            wm.iasKt = t.iasKt;
          }
          this.measurements.approach.establishedAtSimTime = t.simTime;
          this.localizerPid.reset(aimRel.crossM);
          this.setPhase(PHASE.FINAL_APPROACH, t.simTime, 'captured RWY 12 centerline');
          break;
        }

        const hdgErr = headingDiffDeg(wpBearingDeg, t.headingDeg);
        const targetBank = clamp(0.75 * hdgErr, -SAFETY_LIMITS.maxCommandedBankDeg, SAFETY_LIMITS.maxCommandedBankDeg);
        cmd.aileron = this.rollPid.update(targetBank, t.bankDeg, dt, this._smoothRollRate);
        cmd.rudder = clamp(-0.012 * t.betaDeg, -0.25, 0.25);

        // Altitude -> Vertical Speed -> Pitch -> Elevator
        const altErrFt = wp.targetAltFt - t.altMslFt;
        const targetVs = clamp(altErrFt * 1.6, -650, 650);
        let targetPitch = 1.5 + this.vsToPitchPid.update(targetVs, t.vsFpm, dt);
        // Protect minimum airspeed when climbing
        if (t.iasKt < 68) targetPitch = Math.min(targetPitch, 4.5);
        targetPitch = clamp(targetPitch, -6, 10);
        cmd.elevator = this.pitchPid.update(targetPitch, t.pitchDeg, dt, this._smoothPitchRate);

        // Airspeed -> Throttle
        const targetIas = wp.targetIasKt ?? 105;
        cmd.throttle = clamp(this.iasToThrottlePid.update(targetIas, t.iasKt, dt), 0.35, 1.0);
        break;
      }

      case PHASE.APPROACH_INTERCEPT: {
        // Intercept RWY 12 extended centerline (137°T) at ~7.5 km NW
        const interceptTrack = wrap360(rwyHeading + clamp(-aimRel.crossM * 0.045, -35, 35));
        const hdgErr = headingDiffDeg(interceptTrack, t.headingDeg);
        const targetBank = clamp(0.75 * hdgErr, -18, 18);
        cmd.aileron = this.rollPid.update(targetBank, t.bankDeg, dt, this._smoothRollRate);
        cmd.rudder = clamp(-0.012 * t.betaDeg, -0.25, 0.25);

        const targetAlt = 1350;
        const targetVs = clamp((targetAlt - t.altMslFt) * 1.5, -600, 400);
        const targetPitch = clamp(1.0 + this.vsToPitchPid.update(targetVs, t.vsFpm, dt), -5, 7);
        cmd.elevator = this.pitchPid.update(targetPitch, t.pitchDeg, dt, this._smoothPitchRate);

        cmd.flap = t.iasKt < 88 ? 1 / 3 : 0;
        cmd.throttle = clamp(this.iasToThrottlePid.update(78, t.iasKt, dt), 0.25, 0.85);

        if (Math.abs(aimRel.crossM) < 450 && Math.abs(headingDiffDeg(rwyHeading, t.headingDeg)) < 25) {
          this.measurements.approach.establishedAtSimTime = t.simTime;
          this.localizerPid.reset(aimRel.crossM);
          this.setPhase(PHASE.FINAL_APPROACH, t.simTime);
        } else if (aimRel.alongM > -2200) {
          this.measurements.approach.establishedAtSimTime = t.simTime;
          this.localizerPid.reset(aimRel.crossM);
          this.setPhase(PHASE.FINAL_APPROACH, t.simTime, 'close-in final');
        }
        break;
      }

      case PHASE.FINAL_APPROACH: {
        const distToAimM = Math.max(0, -aimRel.alongM);
        this.measurements.approach.maxCenterlineDevM = Math.max(
          this.measurements.approach.maxCenterlineDevM,
          Math.abs(aimRel.crossM),
        );

        // Unstable approach check -> real Go-Around if needed
        if (
          !this._goAroundUsed &&
          distToAimM < 1200 &&
          distToAimM > 250 &&
          (Math.abs(aimRel.crossM) > 180 || t.altAglFt > 500 || t.iasKt > 95)
        ) {
          this._goAroundUsed = true;
          this.safety.metrics.goAroundCount++;
          this.safety.recordEvent('GO_AROUND', this.phase, t.simTime,
            `cross=${aimRel.crossM.toFixed(0)}m, AGL=${t.altAglFt.toFixed(0)}ft, IAS=${t.iasKt.toFixed(0)}kt`);
          this.setPhase(PHASE.GO_AROUND, t.simTime);
          break;
        }

        // Progressive flaps on final
        if (distToAimM < 3200 && t.iasKt < 82) cmd.flap = 1.0;
        else if (distToAimM < 6500 && t.iasKt < 90) cmd.flap = 2 / 3;
        else cmd.flap = 1 / 3;

        // Localizer tracking onto 137°T (PID on cross-track offset -> heading correction)
        if (Math.abs(aimRel.crossM) > 250) this.localizerPid.integral = 0;
        const locCorrection = this.localizerPid.update(0, aimRel.crossM, dt);
        const trackCmd = wrap360(rwyHeading + locCorrection);
        const hdgErr = headingDiffDeg(trackCmd, t.headingDeg);
        const targetBank = clamp(0.75 * hdgErr, -15, 15);
        cmd.aileron = this.rollPid.update(targetBank, t.bankDeg, dt, this._smoothRollRate);
        cmd.rudder = clamp(-0.025 * t.betaDeg, -0.25, 0.25);

        // 3.1° Glideslope to touchdown aimpoint
        const gsRad = (3.1 * Math.PI) / 180;
        const gsAltFt = clamp(fixes.aimpoint.elevFt + distToAimM * Math.tan(gsRad) * M_TO_FT, fixes.aimpoint.elevFt, 1450);
        const targetVs = clamp((gsAltFt - t.altMslFt) * 2.2 - 350, -700, 150);
        const targetPitch = clamp(-1.5 + this.vsToPitchPid.update(targetVs, t.vsFpm, dt), -6.5, 5.5);
        cmd.elevator = this.pitchPid.update(targetPitch, t.pitchDeg, dt, this._smoothPitchRate);

        const targetIas = cmd.flap > 0.8 ? 66 : 72;
        cmd.throttle = clamp(this.iasToThrottlePid.update(targetIas, t.iasKt, dt), 0.12, 0.75);

        this.measurements.approach.finalSpeedKt = t.iasKt;
        this.measurements.approach.finalDescentFpm = t.vsFpm;

        if (t.onGround) {
          this._recordTouchdown(t, pos, aimRel);
          this.setPhase(PHASE.ROLLOUT, t.simTime, 'early touchdown');
        } else if (t.altAglFt <= 26) {
          this.setPhase(PHASE.FLARE, t.simTime);
        }
        break;
      }

      case PHASE.GO_AROUND: {
        cmd.throttle = 1.0;
        cmd.flap = t.altAglFt > 350 ? 0 : 1 / 3;
        const hdgErr = headingDiffDeg(rwyHeading, t.headingDeg);
        const targetBank = clamp(0.6 * hdgErr, -15, 15);
        cmd.aileron = this.rollPid.update(targetBank, t.bankDeg, dt, this._smoothRollRate);
        cmd.rudder = clamp(-0.012 * t.betaDeg, -0.25, 0.25);
        cmd.elevator = this.pitchPid.update(8.0, t.pitchDeg, dt, this._smoothPitchRate);

        if (t.altMslFt > 1300) {
          // Re-sequence back to Pacifica Base / FAF
          this.waypointIndex = Math.max(0, this.route.waypoints.length - 2);
          this.setPhase(PHASE.CRUISE_WAYPOINTS, t.simTime, 're-sequencing approach');
        }
        break;
      }

      case PHASE.FLARE: {
        cmd.throttle = 0.0;
        cmd.flap = 1.0;
        const hdgErr = headingDiffDeg(rwyHeading, t.headingDeg);
        const flareBank = t.altAglFt > 10 ? clamp(-0.08 * aimRel.crossM, -3, 3) : 0;
        cmd.aileron = this.rollPid.update(flareBank, t.bankDeg, dt, this._smoothRollRate);
        cmd.rudder = clamp(0.02 * hdgErr, -0.35, 0.35);

        // Smooth flare pitch: gently raise nose as AGL shrinks from 26 ft to ground
        const flareFrac = clamp((26 - t.altAglFt) / 22, 0, 1);
        const targetPitch = 1.0 + flareFrac * 4.5;
        cmd.elevator = this.pitchPid.update(targetPitch, t.pitchDeg, dt, this._smoothPitchRate);

        if (t.onGround) {
          this._recordTouchdown(t, pos, aimRel);
          this.setPhase(PHASE.ROLLOUT, t.simTime);
        }
        break;
      }

      case PHASE.ROLLOUT: {
        cmd.throttle = 0.0;
        cmd.flap = 1.0;
        const hdgErr = headingDiffDeg(rwyHeading, t.headingDeg);
        cmd.rudder = clamp(0.028 * hdgErr, -0.5, 0.5);
        cmd.aileron = clamp(-0.04 * t.bankDeg, -0.25, 0.25);
        cmd.elevator = 0.12;
        cmd.brake = t.gsKt > 18 ? 0.65 : 1.0;
        cmd.parkingBrake = 0;

        if (this._touchdownStartPos) {
          this.measurements.landing.rolloutDistanceM = distanceMeters(this._touchdownStartPos, pos);
        }

        if (t.gsKt < 1.5 && elapsedInPhase > 1.5) {
          cmd.brake = 0;
          cmd.parkingBrake = 1;
          this.measurements.landing.finalPos = pos;
          this.setPhase(PHASE.SHUTDOWN, t.simTime);
          actions.push('stopEngine');
        }
        break;
      }

      case PHASE.SHUTDOWN: {
        cmd.throttle = 0.0;
        cmd.mixture = 0.0;
        cmd.parkingBrake = 1;
        cmd.brake = 0;
        cmd.flap = 0;
        if (t.rpm < 15 && !t.engineRunning && elapsedInPhase > 2.0) {
          this.measurements.shutdown.engineOffSimTime = t.simTime;
          this.measurements.shutdown.finalRpm = t.rpm;
          this.setPhase(PHASE.COMPLETED, t.simTime);
        }
        break;
      }

      case PHASE.COMPLETED:
      case PHASE.ABORTED:
        cmd.parkingBrake = 1;
        cmd.throttle = 0;
        break;
    }

    // Smoothly slew-limit flight surface commands so elevator/aileron never shake or twitch
    if (this.phase !== PHASE.INIT && this.phase !== PHASE.ENGINE_START) {
      const highAuth = this.phase === PHASE.TAKEOFF_ROLL || this.phase === PHASE.FLARE || this.phase === PHASE.ROLLOUT;
      cmd.elevator = this._slew(this._lastControls.elevator, cmd.elevator, highAuth ? 0.75 : 0.38, dt);
      cmd.aileron = this._slew(this._lastControls.aileron, cmd.aileron, highAuth ? 0.75 : 0.42, dt);
      cmd.rudder = this._slew(this._lastControls.rudder, cmd.rudder, highAuth ? 1.2 : 0.50, dt);
      cmd.throttle = this._slew(this._lastControls.throttle, cmd.throttle, 0.35, dt);
    }

    this._lastControls = cmd;
    return {
      phase: this.phase,
      controls: cmd,
      actions,
      waypoint: wp ? { id: wp.id, name: wp.name, index: this.waypointIndex, total: this.route.waypoints.length } : null,
      nav: { wpDistanceM, wpBearingDeg, rwyRel, aimRel },
      safety: safetyRes,
    };
  }

  _recordTouchdown(t, pos, aimRel) {
    if (this.measurements.landing.touchdownSimTime !== null) return;
    this._touchdownStartPos = pos;
    this.measurements.landing.touchdownSimTime = t.simTime;
    this.measurements.landing.touchdownPos = pos;
    this.measurements.landing.touchdownVsFpm = t.vsFpm;
    this.measurements.landing.touchdownBankDeg = t.bankDeg;
    this.measurements.landing.touchdownIasKt = t.iasKt;
    this.measurements.landing.touchdownGsKt = t.gsKt;
    this.measurements.landing.centerlineDevM = aimRel.crossM;
  }
}
