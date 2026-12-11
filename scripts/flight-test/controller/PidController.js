/**
 * Bounded PID controller with anti-windup and derivative-on-measurement.
 * Used exclusively by the test-only autonomous flight controller.
 */
export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

export class PidController {
  constructor({
    kp = 0,
    ki = 0,
    kd = 0,
    min = -1,
    max = 1,
    integralMin = -0.5,
    integralMax = 0.5,
    derivativeOnMeasurement = true,
  } = {}) {
    this.kp = kp;
    this.ki = ki;
    this.kd = kd;
    this.min = min;
    this.max = max;
    this.integralMin = integralMin;
    this.integralMax = integralMax;
    this.derivativeOnMeasurement = derivativeOnMeasurement;

    this.integral = 0;
    this.prevMeasurement = null;
    this.prevError = null;
  }

  reset(initialMeasurement = null) {
    this.integral = 0;
    this.prevMeasurement = initialMeasurement;
    this.prevError = null;
  }

  /**
   * Compute bounded control output.
   * @param {number} setpoint
   * @param {number} measurement
   * @param {number} dt seconds
   * @param {number|null} [externalRate] optional measured derivative of measurement (d/dt measurement)
   */
  update(setpoint, measurement, dt, externalRate = null) {
    const safeDt = Math.max(1e-3, Math.min(dt, 0.25));
    const error = setpoint - measurement;

    let dTerm = 0;
    if (externalRate !== null) {
      dTerm = -this.kd * externalRate;
    } else if (this.derivativeOnMeasurement) {
      if (this.prevMeasurement !== null) {
        dTerm = -this.kd * ((measurement - this.prevMeasurement) / safeDt);
      }
    } else if (this.prevError !== null) {
      dTerm = this.kd * ((error - this.prevError) / safeDt);
    }

    this.prevMeasurement = measurement;
    this.prevError = error;

    const pTerm = this.kp * error;
    const tentativeIntegral = clamp(
      this.integral + error * safeDt,
      this.integralMin,
      this.integralMax,
    );
    const raw = pTerm + this.ki * tentativeIntegral + dTerm;
    const clamped = clamp(raw, this.min, this.max);

    // Conditional integration (anti-windup): only commit integral when not saturating further.
    const saturatingHigh = raw > this.max && error > 0;
    const saturatingLow = raw < this.min && error < 0;
    if (!saturatingHigh && !saturatingLow) {
      this.integral = tentativeIntegral;
    }

    return clamped;
  }
}
