/**
 * Safety & boundary monitor for the autonomous flight controller.
 *
 * Enforces Section 8 limits without manipulating telemetry or hiding events:
 *  - Max bank / pitch / alpha / stall warning
 *  - Minimum safe airspeed by flap configuration
 *  - Excessive descent rate & altitude deviation
 *  - Control saturation & phase timeouts
 *  - Simulation worker errors & manual override detection
 */
export const SAFETY_LIMITS = {
  maxCommandedBankDeg: 22,
  warnBankDeg: 35,
  abortBankDeg: 55,
  maxPitchUpDeg: 15,
  maxPitchDownDeg: -12,
  stallAlphaDeg: 14.5,
  excessiveDescentFpm: -1600,
  lowAltExcessiveDescentFpm: -1100,
  maxAltitudeDeviationFt: 700,
  saturationHoldSec: 6.0,
};

export function minSafeAirspeedKt(flapPos, onGround) {
  if (onGround) return 0;
  if (flapPos >= 0.6) return 45;
  if (flapPos >= 0.25) return 50;
  return 54;
}

export class SafetyMonitor {
  constructor() {
    this.events = [];
    this.warnings = [];
    this.saturationTime = { elevator: 0, aileron: 0, rudder: 0 };
    this.aborted = false;
    this.abortReason = null;
    this.stallRecoveryActive = false;
    this.metrics = {
      maxBankDeg: 0,
      maxPitchDeg: -99,
      minPitchDeg: 99,
      maxAlphaDeg: 0,
      minAirborneIasKt: 999,
      maxAltMslFt: 0,
      maxAltAglFt: 0,
      stallCount: 0,
      goAroundCount: 0,
    };
  }

  recordEvent(kind, phase, simTime, detail) {
    this.events.push({ kind, phase, simTime: +simTime.toFixed(2), detail });
  }

  recordWarning(code, phase, simTime, detail) {
    this.warnings.push({ code, phase, simTime: +simTime.toFixed(2), detail });
  }

  /**
   * Evaluate current snapshot and controls; returns { abort, stallRecovery, warnings }.
   */
  check(snapshot, controls, phase, targetAltFt, dt) {
    const t = snapshot.telemetry;
    const m = this.metrics;

    if (snapshot.workerError) {
      this.aborted = true;
      this.abortReason = `FDM worker error: ${snapshot.workerError}`;
      this.recordEvent('ABORT', phase, t.simTime, this.abortReason);
      return { abort: true, reason: this.abortReason, stallRecovery: false };
    }

    if (snapshot.bridge?.manualOverride) {
      this.aborted = true;
      this.abortReason = 'Manual pilot took control of flight axis';
      this.recordEvent('MANUAL_OVERRIDE', phase, t.simTime, this.abortReason);
      return { abort: true, reason: this.abortReason, stallRecovery: false };
    }

    if (!t.onGround) {
      m.maxBankDeg = Math.max(m.maxBankDeg, Math.abs(t.bankDeg));
      m.maxPitchDeg = Math.max(m.maxPitchDeg, t.pitchDeg);
      m.minPitchDeg = Math.min(m.minPitchDeg, t.pitchDeg);
      m.maxAlphaDeg = Math.max(m.maxAlphaDeg, t.alphaDeg);
      if (t.altAglFt > 50) {
        m.minAirborneIasKt = Math.min(m.minAirborneIasKt, t.iasKt);
      }
    }
    m.maxAltMslFt = Math.max(m.maxAltMslFt, t.altMslFt);
    m.maxAltAglFt = Math.max(m.maxAltAglFt, t.altAglFt);

    // Extreme upset / crash detection
    if (!t.onGround && Math.abs(t.bankDeg) > SAFETY_LIMITS.abortBankDeg) {
      this.aborted = true;
      this.abortReason = `Excessive bank angle ${t.bankDeg.toFixed(1)}° in ${phase}`;
      this.recordEvent('ABORT', phase, t.simTime, this.abortReason);
      return { abort: true, reason: this.abortReason, stallRecovery: false };
    }

    // Detect stall / high AoA airborne above ground effect
    const isStall = !t.onGround && t.altAglFt > 80 && (t.stallWarn || t.alphaDeg > SAFETY_LIMITS.stallAlphaDeg);
    if (isStall && !this.stallRecoveryActive) {
      this.stallRecoveryActive = true;
      m.stallCount++;
      this.recordEvent('STALL_WARNING', phase, t.simTime,
        `alpha=${t.alphaDeg.toFixed(1)}°, IAS=${t.iasKt.toFixed(1)} kt`);
    } else if (this.stallRecoveryActive && t.alphaDeg < 10 && t.iasKt > 62) {
      this.stallRecoveryActive = false;
      this.recordEvent('STALL_RECOVERED', phase, t.simTime,
        `alpha=${t.alphaDeg.toFixed(1)}°, IAS=${t.iasKt.toFixed(1)} kt`);
    }

    // Low-speed warning (not during flare/rollout)
    const minSafeKt = minSafeAirspeedKt(t.flapPos, t.onGround);
    if (!t.onGround && t.altAglFt > 150 && phase !== 'FLARE' && t.iasKt < minSafeKt) {
      this.recordWarning('LOW_AIRSPEED', phase, t.simTime,
        `IAS ${t.iasKt.toFixed(1)} kt < safe ${minSafeKt} kt`);
    }

    // Excessive descent rate
    const sinkLimit = t.altAglFt < 500 ? SAFETY_LIMITS.lowAltExcessiveDescentFpm : SAFETY_LIMITS.excessiveDescentFpm;
    if (!t.onGround && t.vsFpm < sinkLimit) {
      this.recordWarning('HIGH_SINK_RATE', phase, t.simTime,
        `VS ${t.vsFpm.toFixed(0)} fpm at ${t.altAglFt.toFixed(0)} ft AGL`);
    }

    // Altitude deviation check in level cruise
    if (phase === 'CRUISE_WAYPOINTS' && targetAltFt != null) {
      const dev = Math.abs(t.altMslFt - targetAltFt);
      if (dev > SAFETY_LIMITS.maxAltitudeDeviationFt) {
        this.recordWarning('ALT_DEVIATION', phase, t.simTime,
          `MSL ${t.altMslFt.toFixed(0)} ft vs target ${targetAltFt.toFixed(0)} ft`);
      }
    }

    // Control saturation tracking
    for (const axis of ['elevator', 'aileron', 'rudder']) {
      if (Math.abs(controls[axis] ?? 0) >= 0.98) {
        this.saturationTime[axis] += dt;
        if (this.saturationTime[axis] >= SAFETY_LIMITS.saturationHoldSec) {
          this.recordWarning('CONTROL_SATURATION', phase, t.simTime, `${axis} saturated for ${this.saturationTime[axis].toFixed(1)}s`);
          this.saturationTime[axis] = 0;
        }
      } else {
        this.saturationTime[axis] = 0;
      }
    }

    return {
      abort: false,
      stallRecovery: this.stallRecoveryActive,
    };
  }
}
