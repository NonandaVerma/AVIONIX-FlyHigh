/**
 * Closed-loop Live Flight Instructor (CFI) HUD guidance engine.
 *
 * Strictly READ-ONLY on telemetry and controls: it observes the real aircraft
 * state via `T` and `simulation.controls`, tracks flight progression along the
 * active airport's visual pattern, and produces instant prioritized HUD key
 * cues telling the pilot what control input is needed next. It never actuates
 * controls itself.
 *
 * Threshold provenance:
 *   - Rotation (56–60 kt), initial climb (73–75 kt), flap retraction airspeeds
 *     (60+ kt clean, < 85 kt 20–30° flaps), and final approach speed (68 kt) are
 *     from Cessna 172S Nav III POH / verified JSBSim c172s FDM flight performance.
 *   - Stall warning & master bus thresholds read directly from JSBSim telemetry
 *     (`T.STALL_WARN`, `T.BUS_VOLTS >= 22`, `T.ENGINE_RUNNING`, `T.ON_GROUND`).
 *   - Pattern leg target altitude (+800 ft AGL relative to field elevation), 3.2°
 *     visual glidepath slope, and ±18°/±25° bank/pitch coaching guardrails are
 *     flight-training heuristics derived from the verified Playwright pattern.
 */
import { T } from '../simulation/telemetry.js';
import {
  bearingDeg,
  distanceMeters,
  headingDiffDeg,
  runwayRelativePosition,
  toDeg,
  wrap360,
} from '../navigation/geo.js';
import { navigation } from '../navigation/navigationState.js';
import { DEFAULT_AIRPORT } from '../environment/airports.js';
import { buildPatternRoute } from './patternRoute.js';
import { lightingFor } from '../environment/airportLighting.js';
import { fieldLighting } from '../environment/fieldLighting.js';
import { groundAwareness, SURFACE, HOLD } from '../environment/groundAwareness.js';
import { atcRuntime } from '../environment/atcRuntime.js';
import { getOsmAirportScenery } from '../environment/osmScenery.js';
import { PCL_STATE } from '../environment/pclController.js';
import { weather } from '../weather/weatherRuntime.js';
import { nightnessNow, LIGHTING_MATTERS_NIGHTNESS } from '../environment/nightness.js';
import {
  papiIndication, PAPI_GLIDEPATH_DEG, PAPI_UNIT_SPACING_DEG,
  PAPI_FROM_THRESHOLD_M, PAPI_TYPE,
} from '../environment/runwayLighting.js';

/** Feet to metres, for comparing an altitude against a slope in metres. */
const FT_TO_M = 0.3048;

/**
 * What the PAPI is showing this pilot, right now.
 *
 * ── WHY THE INSTRUCTOR MUST NOT CARRY ITS OWN GLIDEPATH ──
 * This used to coach a hardcoded 3.2 degree slope while the PAPI beside the
 * runway was built to 3.0. Those are not interchangeable. A pilot flying the
 * instructor's advice exactly would have seen three white and one red on a
 * P4 — "slightly high" — and on KHAF's two-box system, TWO WHITE, which is
 * simply HIGH. Two authorities in the cockpit, disagreeing, and the student
 * caught between them.
 *
 * So the lights win. They are what the pilot is looking at through the
 * windscreen, they are what the published approach is built to, and a visual
 * approach is flown on them. The instructor now reads the same indication the
 * pilot sees rather than computing a private opinion about it.
 *
 * Reconstructed in a local 2-D frame — horizontal range to the PAPI site and
 * height above it — which is all `papiColour` ever uses. That avoids dragging
 * the scene's ENU origin into the instructor for a number that is, in the
 * end, one angle.
 *
 * @param {object} route       from `buildPatternRoute`
 * @param {number} distToThM   horizontal distance to the threshold, metres
 * @param {number} heightFt    height above field elevation, feet
 * @returns {{verdict:string, whites:number, reds:number, type:string}|null}
 */
/**
 * Where the aeroplane is on the airport, from the live position.
 *
 * Thin wrapper so the engine does not have to carry the taxiway lookup
 * around. The real work is in `groundAwareness`, which is pure geometry and
 * unit-tested on its own.
 */
function groundNow(s, airport) {
  if (!airport) return null;
  const taxiways = getOsmAirportScenery(airport.icao)?.taxiways ?? [];
  return groundAwareness({
    latDeg: s.latDeg,
    lonDeg: s.lonDeg,
    altAglFt: s.altAglFt,
    headingDeg: s.headingDeg,
    groundSpeedKt: s.gsKt,
  }, airport, taxiways);
}

/**
 * Holding-position awareness, while taxiing.
 *
 * ── THE ONE GROUND EVENT WORTH INTERRUPTING FOR ──
 * Runway incursions kill more people on the ground at airports than anything
 * else, and the entire apparatus of red signs, surface markings and
 * alternating wig-wag lights exists to prevent exactly this. Those lights
 * are already drawn at the holding position; this is what makes the
 * simulator notice the aeroplane has reached them.
 *
 * ── IT STATES POSITION, NOT PERMISSION ──
 * "Approaching the holding position" is a fact about where the aeroplane is.
 * "Check clearance" is a prompt to think. Neither is a clearance, because
 * nothing in this simulator issues one, and inventing an authority that does
 * not exist is worse than saying nothing.
 */
function holdShortAdvisory(ground) {
  if (!ground) return null;

  /*
    AT A TOWERED FIELD, A CLEARANCE IS THE POINT.

    "Approaching the holding position" is geometry. "You have no clearance
    to be on that runway" is the thing that matters, and it only exists
    where somebody is issuing clearances — at Half Moon Bay there is nobody
    to have been cleared by, so the advisory stays geometric.

    This is the instructor OBSERVING the controller, not becoming one. It
    reports what the pilot does and does not hold; it never grants
    anything.
  */
  const towered = atcRuntime.towered;
  const cleared = atcRuntime.atc?.mayEnterRunway ?? false;

  if (towered && ground.hold.state === HOLD.INSIDE && !cleared) {
    return {
      calloutId: 'GND_NO_CLEARANCE',
      headline: `NO CLEARANCE — RWY ${ground.hold.designator}`,
      keyBadge: 'HOLD B',
      targetInfo: 'Past the hold line without a clearance — stop',
      priority: 'urgent',
      chime: true,
    };
  }

  if (towered && ground.hold.state === HOLD.APPROACHING && !cleared) {
    return {
      calloutId: 'GND_HOLD_SHORT',
      headline: `Hold Short — RWY ${ground.hold.designator}`,
      keyBadge: 'SHIFT+ENTER',
      targetInfo: `${Math.round(ground.hold.distanceM)} m — no clearance held, call ATC`,
      priority: 'cue',
    };
  }

  if (ground.hold.state === HOLD.INSIDE) {
    return {
      calloutId: 'GND_INCURSION',
      headline: `PAST THE HOLD LINE — RWY ${ground.hold.designator}`,
      keyBadge: 'HOLD B',
      targetInfo: 'Inside the holding position — stop and check',
      priority: 'urgent',
      chime: true,
    };
  }

  if (ground.hold.state === HOLD.APPROACHING) {
    return {
      calloutId: 'GND_HOLD_SHORT',
      headline: `Approaching Hold Short — RWY ${ground.hold.designator}`,
      keyBadge: 'HOLD B',
      targetInfo: `${Math.round(ground.hold.distanceM)} m to the hold line · check clearance`,
      priority: 'cue',
    };
  }

  return null;
}




/** Inside this range a dark runway stops being a reminder and becomes urgent. */
const DARK_RUNWAY_URGENT_M = 3704;        // 2 nm

/** Warn when this little of the fifteen minutes is left. */
const PCL_LOW_TIME_SEC = 150;

/**
 * Coaching about the FIELD's lighting, on approach.
 *
 * ── WHY THIS IS NOT OPTIONAL COACHING ──
 * At a pilot-controlled field the runway lights do not exist until somebody
 * keys them on. A student descending toward Half Moon Bay at night with the
 * lights unkeyed is descending toward a black hole, and the thing they most
 * need to be told is not their airspeed.
 *
 * The second case is subtler and catches experienced pilots: the lights time
 * out after fifteen minutes. A pilot who keyed at ten miles and then flew a
 * full circuit can lose the runway in the flare, which is the worst possible
 * moment for it to happen.
 *
 * ── STILL NOT A CLEARANCE ──
 * Everything here is a statement about lamps and a radio. None of it says
 * whether the pilot may land.
 */
function lightingAdvisory(distToThM) {
  if (nightnessNow() < LIGHTING_MATTERS_NIGHTNESS) return null;
  if (!fieldLighting.isPilotControlled) return null;

  const status = fieldLighting.status;
  const freq = fieldLighting.frequencyMHz;
  const freqText = Number.isFinite(freq) ? freq.toFixed(3) : 'the CTAF';

  if (status.state !== PCL_STATE.ON) {
    const urgent = distToThM < DARK_RUNWAY_URGENT_M;
    return {
      calloutId: 'APP_RWY_DARK',
      headline: urgent ? 'RUNWAY IS DARK — Key the Mic' : 'Runway Unlit — Key the Mic',
      keyBadge: 'ENTER ×7',
      targetInfo: `COM ${freqText} · 3 low / 5 med / 7 high`,
      priority: urgent ? 'urgent' : 'cue',
      chime: urgent,
    };
  }

  if (status.secondsRemaining > 0 && status.secondsRemaining < PCL_LOW_TIME_SEC) {
    return {
      calloutId: 'APP_RWY_TIMEOUT',
      headline: `Runway Lights Expire in ${Math.ceil(status.secondsRemaining / 60)} min`,
      keyBadge: 'ENTER ×7',
      targetInfo: `Re-key COM ${freqText} to reset the timer`,
      priority: 'cue',
    };
  }

  return null;
}

function papiView(route, distToThM, heightFt) {
  const icao = route.airport?.icao;
  const designator = route.runwayDesignator;
  if (!icao || !designator) return null;

  const spec = lightingFor(icao, designator);
  const end = route.approachEnd === 'he' ? 'papiHe' : 'papiLe';
  const type = (end in spec) ? spec[end] : (spec.papi ?? PAPI_TYPE.P4);
  if (!type) return null;                       // this end has no PAPI

  const count = type === PAPI_TYPE.P2 ? 2 : 4;

  /*
    The PAPI sits about 1,000 ft DOWN the runway from the threshold, so an
    aeroplane on approach is further from it than from the threshold — and
    that extra distance flattens the angle slightly. Ignoring it would bias
    every reading high.
  */
  const groundM = Math.max(1, distToThM + PAPI_FROM_THRESHOLD_M);
  const eye = { x: -groundM, y: heightFt * FT_TO_M, z: 0 };

  const units = [];
  for (let i = 0; i < count; i++) {
    units.push({
      x: 0,
      y: 0,
      z: 0,
      angleDeg: PAPI_GLIDEPATH_DEG + ((count - 1) / 2 - i) * PAPI_UNIT_SPACING_DEG,
    });
  }

  return { ...papiIndication(units, eye), type };
}

const M_TO_FT = 3.280839895;
const MS_TO_KT = 1.943844492;
const MS_TO_FPM = 196.850394;

export const INSTRUCTOR_STAGE = {
  COLD_DARK: 'COLD_DARK',
  TAXI: 'TAXI',
  TAKEOFF: 'TAKEOFF',
  CLIMB: 'CLIMB',
  PATTERN: 'PATTERN',
  APPROACH: 'APPROACH',
  FLARE: 'FLARE',
  ROLLOUT: 'ROLLOUT',
  SHUTDOWN: 'SHUTDOWN',
  COMPLETE: 'COMPLETE',
};

const STAGE_LABELS = {
  COLD_DARK: 'Startup & Pre-Taxi',
  TAXI: 'Taxi & Brake Check',
  TAKEOFF: 'Takeoff Roll',
  CLIMB: 'Initial Climb',
  PATTERN: 'KHAF Traffic Pattern',
  APPROACH: 'Final Approach RWY 12',
  FLARE: 'Landing Flare',
  ROLLOUT: 'Landing Rollout',
  SHUTDOWN: 'Securing Aircraft',
  COMPLETE: 'Flight Complete',
};

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function snapTelemetry(t) {
  return {
    latDeg: toDeg(t[T.LAT]),
    lonDeg: toDeg(t[T.LON]),
    altMslFt: t[T.ALT_MSL] * M_TO_FT,
    altAglFt: t[T.ALT_AGL] * M_TO_FT,
    pitchDeg: toDeg(t[T.PITCH]),
    bankDeg: toDeg(t[T.BANK]),
    headingDeg: wrap360(toDeg(t[T.HEADING])),
    iasKt: t[T.IAS] * MS_TO_KT,
    gsKt: t[T.GROUND_SPEED] * MS_TO_KT,
    vsFpm: t[T.VERTICAL_SPEED] * MS_TO_FPM,
    rpm: t[T.RPM],
    flapPos: t[T.FLAP_POS],
    onGround: t[T.ON_GROUND] > 0.5,
    engineRunning: t[T.ENGINE_RUNNING] > 0.5,
    stallWarn: t[T.STALL_WARN] > 0.5,
    masterOn: t[T.MASTER_ON] > 0.5,
    avionicsOn: t[T.AVIONICS_ON] > 0.5,
    busVolts: t[T.BUS_VOLTS],
  };
}

export function createInstructorEngine(airport = DEFAULT_AIRPORT) {
  const route = buildPatternRoute(airport);
  const icao = route.airport?.icao ?? 'AIRPORT';
  const rwyIdent = route.runwayIdent ?? 'RWY';
  const rwyHdgLabel = Number.isFinite(route.runwayHeadingDeg)
    ? `${Math.round(route.runwayHeadingDeg).toString().padStart(3, '0')}°`
    : '---°';
  const patternAltMslFt = route.patternAltMslFt ?? 850;
  const stageLabels = {
    ...STAGE_LABELS,
    PATTERN: `${icao} Traffic Pattern`,
    APPROACH: `Final Approach RWY ${rwyIdent}`,
  };
  let stage = INSTRUCTOR_STAGE.COLD_DARK;
  let wpIndex = 0;
  let taxiStartPos = null;
  let taxiBrakePhase = false;
  let hasAirborne = false;
  let reachedShutdown = false;

  function setStage(next) {
    if (stage !== next) {
      stage = next;
      return true;
    }
    return false;
  }

  function reset() {
    stage = INSTRUCTOR_STAGE.COLD_DARK;
    wpIndex = 0;
    taxiStartPos = null;
    taxiBrakePhase = false;
    hasAirborne = false;
    reachedShutdown = false;
  }

  /**
   * Align stage automatically if Instructor is switched ON mid-flight so the
   * pilot is not asked to repeat steps already completed.
   */
  function syncFromState(t, c) {
    if (!t || !c) return;
    const s = snapTelemetry(t);
    taxiStartPos = null;
    taxiBrakePhase = false;
    reachedShutdown = false;
    if (!s.onGround) {
      hasAirborne = true;
      wpIndex = s.altAglFt >= 730 ? 1 : 0;
      stage = s.altAglFt >= 730 ? INSTRUCTOR_STAGE.PATTERN : INSTRUCTOR_STAGE.CLIMB;
    } else if (!s.engineRunning) {
      hasAirborne = false;
      wpIndex = 0;
      stage = INSTRUCTOR_STAGE.COLD_DARK;
    } else if (c.parkingBrake > 0.5) {
      hasAirborne = false;
      wpIndex = 0;
      stage = INSTRUCTOR_STAGE.COLD_DARK;
    } else if (s.gsKt > 18) {
      hasAirborne = false;
      wpIndex = 0;
      stage = INSTRUCTOR_STAGE.TAKEOFF;
    } else {
      hasAirborne = false;
      wpIndex = 0;
      stage = INSTRUCTOR_STAGE.TAXI;
    }
  }

  function evaluateColdDark(s, c) {
    if (!s.masterOn) {
      return {
        calloutId: 'CD_MASTER',
        headline: 'Switch Battery Master ON',
        keyBadge: 'PRESS M',
        targetInfo: 'Bus 24V+',
        priority: 'milestone',
      };
    }
    if (Math.round(c.fuelSelector) !== 3) {
      return {
        calloutId: 'CD_FUEL',
        headline: 'Set Fuel Selector to BOTH',
        keyBadge: 'PRESS N',
        targetInfo: 'Fuel: BOTH',
        priority: 'milestone',
      };
    }
    if (c.mixture <= 0.9) {
      return {
        calloutId: 'CD_MIXTURE',
        headline: 'Set Mixture Full Rich',
        keyBadge: 'SHIFT + ↑',
        targetInfo: 'Mixture 100%',
        priority: 'milestone',
      };
    }
    if (!s.engineRunning && c.throttle < 0.12) {
      return {
        calloutId: 'CD_THROTTLE',
        headline: 'Crack Throttle ~20%',
        keyBadge: 'TAP ↑ (~20%)',
        targetInfo: `Throttle ${Math.round(c.throttle * 100)}% / 20%`,
        priority: 'milestone',
      };
    }
    if (!s.engineRunning && Math.round(c.magnetos) !== 3) {
      const magNames = ['OFF', 'R', 'L', 'BOTH'];
      const curMag = Math.round(c.magnetos);
      return {
        calloutId: 'CD_MAGS',
        headline: 'Set Magnetos to BOTH',
        keyBadge: 'PRESS O (BOTH)',
        targetInfo: `Magnetos: ${magNames[curMag] ?? '?'} → BOTH`,
        priority: 'milestone',
      };
    }
    if (!s.engineRunning || s.rpm < 500) {
      return {
        calloutId: 'CD_START',
        headline: 'Crank Starter to Start Engine',
        keyBadge: 'HOLD I',
        targetInfo: `RPM ${Math.round(s.rpm)} / 650+`,
        priority: 'milestone',
      };
    }
    if (!s.avionicsOn) {
      return {
        calloutId: 'CD_AVIONICS',
        headline: 'Turn Avionics Switch ON',
        keyBadge: 'PRESS V',
        targetInfo: 'G1000 Avionics ON',
        priority: 'milestone',
      };
    }
    if (Math.abs(c.flap - 1 / 3) > 0.08 && s.flapPos < 0.2) {
      return {
        calloutId: 'CD_FLAPS',
        headline: 'Set Takeoff Flaps 10°',
        keyBadge: 'PRESS G (10°)',
        targetInfo: `Flaps ${Math.round(s.flapPos * 30)}° / 10°`,
        priority: 'milestone',
      };
    }
    if (c.parkingBrake > 0.5) {
      return {
        calloutId: 'CD_BRAKE_REL',
        headline: 'Release Parking Brake',
        keyBadge: 'PRESS P',
        targetInfo: 'Parking Brake OFF',
        priority: 'milestone',
      };
    }
    return null;
  }

  function evaluateShutdown(s, c) {
    if (c.parkingBrake <= 0.5) {
      return {
        calloutId: 'SD_PARK',
        headline: 'Set Parking Brake',
        keyBadge: 'PRESS P',
        targetInfo: 'PARK SET',
        priority: 'milestone',
      };
    }
    if (s.flapPos > 0.05 || c.flap > 0.05) {
      return {
        calloutId: 'SD_FLAPS',
        headline: 'Retract Flaps to 0°',
        keyBadge: 'PRESS G (0°)',
        targetInfo: `Flaps ${Math.round(s.flapPos * 30)}°`,
        priority: 'milestone',
      };
    }
    if (s.avionicsOn) {
      return {
        calloutId: 'SD_AVIONICS',
        headline: 'Switch Avionics OFF',
        keyBadge: 'PRESS V',
        targetInfo: 'Avionics OFF',
        priority: 'milestone',
      };
    }
    if (c.mixture > 0.04) {
      return {
        calloutId: 'SD_MIXTURE',
        headline: 'Pull Mixture to Idle Cutoff',
        keyBadge: 'SHIFT + ↓',
        targetInfo: `Mixture ${Math.round(c.mixture * 100)}%`,
        priority: 'milestone',
      };
    }
    if (s.rpm >= 50) {
      return {
        calloutId: 'SD_WAIT_RPM',
        headline: 'Wait for Propeller Stop',
        keyBadge: 'WAIT',
        targetInfo: `RPM ${Math.round(s.rpm)}`,
        priority: 'cue',
      };
    }
    if (Math.round(c.magnetos) !== 0) {
      return {
        calloutId: 'SD_MAGS_OFF',
        headline: 'Switch Magnetos OFF',
        keyBadge: 'PRESS O (OFF)',
        targetInfo: `Magnetos: ${['OFF', 'R', 'L', 'BOTH'][Math.round(c.magnetos)] ?? '?'} → OFF`,
        priority: 'milestone',
      };
    }
    if (s.masterOn) {
      return {
        calloutId: 'SD_MASTER',
        headline: 'Switch Battery Master OFF',
        keyBadge: 'PRESS M',
        targetInfo: 'Master OFF',
        priority: 'milestone',
      };
    }
    return null;
  }

  function evaluateAirborneSafety(s) {
    if (s.stallWarn) {
      return {
        calloutId: 'URGENT_STALL',
        headline: 'STALL WARNING — Push Nose Down',
        keyBadge: 'HOLD W + ↑',
        targetInfo: 'Recover >65 kt',
        priority: 'urgent',
      };
    }
    if (Math.abs(s.bankDeg) > 28) {
      const key = s.bankDeg > 0 ? 'TAP A' : 'TAP D';
      const dir = s.bankDeg > 0 ? 'left with A' : 'right with D';
      return {
        calloutId: 'URGENT_BANK',
        headline: `Steep Bank (${Math.round(s.bankDeg)}°)`,
        keyBadge: key,
        targetInfo: 'Max Bank ±15°',
        priority: 'urgent',
      };
    }
    if (s.pitchDeg > 17) {
      return {
        calloutId: 'URGENT_PITCH_HI',
        headline: `Nose Too High (${s.pitchDeg.toFixed(0)}°)`,
        keyBadge: 'TAP W',
        targetInfo: 'Pitch < 10°',
        priority: 'urgent',
      };
    }
    if (s.pitchDeg < -16) {
      return {
        calloutId: 'URGENT_PITCH_LO',
        headline: `Nose Too Low (${s.pitchDeg.toFixed(0)}°)`,
        keyBadge: 'TAP S',
        targetInfo: 'Level Pitch',
        priority: 'urgent',
      };
    }
    return null;
  }

  function evaluateGuidance(s, c, stageChanged) {
    const pos = { latDeg: s.latDeg, lonDeg: s.lonDeg };
    const rwyHdg = route.runwayHeadingDeg;
    const wp = route.waypoints[wpIndex] ?? route.threshold;
    navigation.sequence(pos);

    if (!s.onGround && stage !== INSTRUCTOR_STAGE.CLIMB && stage !== INSTRUCTOR_STAGE.PATTERN && stage !== INSTRUCTOR_STAGE.APPROACH && stage !== INSTRUCTOR_STAGE.FLARE) {
      hasAirborne = true;
      setStage(INSTRUCTOR_STAGE.CLIMB);
    }

    if (stage === INSTRUCTOR_STAGE.COLD_DARK) {
      const step = evaluateColdDark(s, c);
      if (step) return { ...step, chime: stageChanged };
      setStage(INSTRUCTOR_STAGE.TAXI);
      taxiStartPos = pos;
      taxiBrakePhase = false;
      return {
        calloutId: 'TAXI_BEGIN',
        headline: `Taxi Forward on RWY ${rwyIdent}`,
        keyBadge: 'TAP ↑ (~25%)',
        targetInfo: 'Taxi 4–8 kt',
        priority: 'milestone',
        chime: true,
      };
    }

    if (stage === INSTRUCTOR_STAGE.TAXI) {
      if (c.parkingBrake > 0.5) {
        return {
          calloutId: 'TAXI_PB_BACK',
          headline: 'Release Parking Brake',
          keyBadge: 'PRESS P',
          targetInfo: 'Brake OFF',
          priority: 'milestone',
        };
      }
      if (!taxiStartPos) taxiStartPos = pos;

      /*
        Before any taxi-technique coaching. Rudder pedal work and taxi speed
        matter; being about to cross onto a runway matters more, and this is
        the one ground event worth interrupting everything else for.
      */
      {
        const advisory = holdShortAdvisory(groundNow(s, route.airport));
        if (advisory) return advisory;
      }

      const dist = distanceMeters(taxiStartPos, pos);
      const hdgErr = headingDiffDeg(rwyHdg, s.headingDeg);

      if (!taxiBrakePhase && dist >= 30 && s.gsKt >= 4.0) {
        taxiBrakePhase = true;
      }
      if (taxiBrakePhase) {
        if (s.gsKt <= 2.4) {
          setStage(INSTRUCTOR_STAGE.TAKEOFF);
          return {
            calloutId: 'TO_CLEARED',
            headline: 'Brakes Good — Full Power for Takeoff',
            keyBadge: 'HOLD ↑ (100%)',
            targetInfo: 'Rotate 58 kt',
            priority: 'milestone',
            chime: true,
          };
        }
        return {
          calloutId: 'TAXI_TEST_BRAKE',
          headline: 'Check Toe Brakes',
          keyBadge: '↓ + HOLD B',
          targetInfo: `GS ${s.gsKt.toFixed(1)} kt`,
          priority: 'milestone',
        };
      }
      if (Math.abs(hdgErr) > 4.5 && s.gsKt > 1.5) {
        return {
          calloutId: hdgErr < 0 ? 'TAXI_RUD_L' : 'TAXI_RUD_R',
          headline: 'Keep Centerline',
          keyBadge: hdgErr < 0 ? 'TAP Q' : 'TAP E',
          targetInfo: `HDG ${Math.round(s.headingDeg)}° / ${rwyHdgLabel}`,
          priority: 'cue',
        };
      }
      if (s.gsKt > 11) {
        return {
          calloutId: 'TAXI_SLOW',
          headline: 'Taxi Speed High',
          keyBadge: 'TAP ↓ / B',
          targetInfo: `GS ${s.gsKt.toFixed(1)} kt`,
          priority: 'cue',
        };
      }
      if (s.gsKt < 3.5 && c.throttle < 0.2) {
        return {
          calloutId: 'TAXI_ROLL',
          headline: 'Add Light Power to Taxi',
          keyBadge: 'TAP ↑',
          targetInfo: `${Math.round(dist)}/30 m`,
          priority: 'cue',
        };
      }
      return {
        calloutId: 'TAXI_STEADY',
        headline: 'Rolling for Brake Check',
        keyBadge: 'Q / E',
        targetInfo: `${Math.round(dist)}/30 m · ${s.gsKt.toFixed(1)} kt`,
        priority: 'cue',
      };
    }

    if (stage === INSTRUCTOR_STAGE.TAKEOFF) {
      if (!s.onGround && s.altAglFt >= 25) {
        hasAirborne = true;
        setStage(INSTRUCTOR_STAGE.CLIMB);
        return {
          calloutId: 'CLIMB_AIRBORNE',
          headline: 'Airborne — Climb Straight Ahead',
          keyBadge: 'TRIM R / F',
          targetInfo: `Climb ${patternAltMslFt} ft MSL`,
          priority: 'milestone',
          chime: true,
        };
      }
      if (c.throttle < 0.92) {
        return {
          calloutId: 'TO_THROTTLE',
          headline: 'Set Full Takeoff Throttle',
          keyBadge: 'HOLD ↑ (100%)',
          targetInfo: `Throttle ${Math.round(c.throttle * 100)}%`,
          priority: 'milestone',
        };
      }
      if (s.iasKt >= 56) {
        return {
          calloutId: 'TO_ROTATE',
          headline: `Rotate (${Math.round(s.iasKt)} kt)`,
          keyBadge: 'TAP S (ROTATE)',
          targetInfo: `Pitch ${s.pitchDeg.toFixed(1)}° / +8°`,
          priority: 'urgent',
          chime: s.iasKt < 58,
        };
      }
      const hdgErr = headingDiffDeg(rwyHdg, s.headingDeg);
      if (Math.abs(hdgErr) > 3.5) {
        return {
          calloutId: hdgErr < 0 ? 'TO_RUD_L' : 'TO_RUD_R',
          headline: 'Correct Takeoff Track',
          keyBadge: hdgErr < 0 ? 'TAP Q' : 'TAP E',
          targetInfo: `HDG ${Math.round(s.headingDeg)}° / ${rwyHdgLabel}`,
          priority: 'cue',
        };
      }
      return {
        calloutId: 'TO_ACCEL',
        headline: 'Takeoff Roll — Accelerating',
        keyBadge: 'KEEP STRAIGHT',
        targetInfo: `${Math.round(s.iasKt)} / 56 kt`,
        priority: 'cue',
      };
    }

    if (stage === INSTRUCTOR_STAGE.CLIMB) {
      const safety = evaluateAirborneSafety(s);
      if (safety) return safety;

      const distWp = distanceMeters(pos, wp);
      if (distWp < (wp.captureRadiusM ?? 450) && wpIndex < route.waypoints.length - 1) {
        wpIndex++;
      }

      if (s.altAglFt > 160 && s.iasKt >= 67 && s.flapPos > 0.1) {
        return {
          calloutId: 'CLIMB_FLAPS_UP',
          headline: 'Retract Flaps to 0°',
          keyBadge: 'PRESS G → 0°',
          targetInfo: `Flaps ${Math.round(s.flapPos * 30)}° → 0°`,
          priority: 'milestone',
        };
      }

      if (s.altAglFt >= 750 && wpIndex >= 1) {
        setStage(INSTRUCTOR_STAGE.PATTERN);
        return {
          calloutId: 'PATTERN_LEVEL',
          headline: 'Level Off at Pattern Altitude',
          keyBadge: 'TAP F + ↓ 75%',
          targetInfo: `Cruise ${patternAltMslFt} ft MSL (${route.patternAltAglFt} ft AGL)`,
          priority: 'milestone',
          chime: true,
        };
      }

      if (s.iasKt < 67) {
        return {
          calloutId: 'CLIMB_SLOW',
          headline: 'Airspeed Low in Climb',
          keyBadge: 'TAP W',
          targetInfo: `${Math.round(s.iasKt)} / 75 kt`,
          priority: 'cue',
        };
      }

      const brg = bearingDeg(pos, wp);
      const hdgErr = headingDiffDeg(brg, s.headingDeg);
      const targetBank = clamp(hdgErr * 0.45, -13, 13);
      const bankErr = targetBank - s.bankDeg;
      if (Math.abs(bankErr) > 4.5) {
        const right = bankErr > 0;
        return {
          calloutId: right ? 'CLIMB_BANK_R' : 'CLIMB_BANK_L',
          headline: `Steer Toward ${wp.ident} (${Math.round(brg)}°)`,
          keyBadge: right ? 'TAP D' : 'TAP A',
          targetInfo: `HDG ${Math.round(s.headingDeg)}° → ${Math.round(brg)}°`,
          priority: 'cue',
        };
      }
      return {
        calloutId: 'CLIMB_HOLD',
        headline: `Climbing to ${patternAltMslFt} ft (${Math.round(s.altMslFt)} ft)`,
        keyBadge: 'TRIM R / F',
        targetInfo: `${Math.round(s.altMslFt)} / ${patternAltMslFt} ft · ${Math.round(s.iasKt)} kt`,
        priority: 'cue',
      };
    }

    if (stage === INSTRUCTOR_STAGE.PATTERN) {
      const safety = evaluateAirborneSafety(s);
      if (safety) return safety;

      const distWp = distanceMeters(pos, wp);
      if (distWp < (wp.captureRadiusM ?? 450)) {
        if (wpIndex < route.waypoints.length - 1) {
          wpIndex++;
          const nextWp = route.waypoints[wpIndex];
          const nextBrg = bearingDeg(pos, nextWp);
          return {
            calloutId: `WP_${nextWp.ident}`,
            headline: `Waypoint Reached — Next: ${nextWp.ident}`,
            keyBadge: headingDiffDeg(nextBrg, s.headingDeg) >= 0 ? 'TAP D' : 'TAP A',
            targetInfo: `${nextWp.ident} · ${Math.round(nextBrg)}°`,
            priority: 'milestone',
            chime: true,
          };
        }
        setStage(INSTRUCTOR_STAGE.APPROACH);
        return {
          calloutId: 'APP_ENTRY',
          headline: `Starting Final Approach RWY ${rwyIdent}`,
          keyBadge: '↓ (40%) + G',
          targetInfo: `65–74 kt · RWY ${rwyHdgLabel}`,
          priority: 'milestone',
          chime: true,
        };
      }

      /*
        THE FIELD'S LIGHTING, WHILE THERE IS STILL TIME TO DO SOMETHING.

        Placed in the pattern as well as on final, and AFTER the waypoint
        milestones so it cannot swallow them. A pilot who first learns the
        runway is dark on short final has left it very late; a real one would
        have read the field's lighting arrangement during planning and keyed
        the mic on the downwind.

        This is the simulator's substitute for that briefing — and without it
        the only way to discover the convention is to be told by a developer,
        which is not a thing a flight simulator may require.
      */
      {
        const advisory = lightingAdvisory(distanceMeters(pos, route.threshold));
        if (advisory) return advisory;
      }

      const brg = bearingDeg(pos, wp);
      const hdgErr = headingDiffDeg(brg, s.headingDeg);
      const targetBank = clamp(hdgErr * 0.45, -14, 14);
      const bankErr = targetBank - s.bankDeg;

      if (Math.abs(bankErr) > 4.5) {
        const right = bankErr > 0;
        return {
          calloutId: right ? 'PAT_BANK_R' : 'PAT_BANK_L',
          headline: `Track ${wp.ident} (${(distWp / 1000).toFixed(1)} km)`,
          keyBadge: right ? 'TAP D' : 'TAP A',
          targetInfo: `Bank ${s.bankDeg.toFixed(0)}° → ${targetBank.toFixed(0)}°`,
          priority: 'cue',
        };
      }

      const targetAlt = wp.targetAltFt ?? patternAltMslFt;
      const altErr = targetAlt - s.altMslFt;
      if (altErr > 85) {
        return {
          calloutId: 'PAT_CLIMB',
          headline: `Below Pattern Altitude (${Math.round(s.altMslFt)} ft)`,
          keyBadge: 'TAP R / ↑',
          targetInfo: `${Math.round(s.altMslFt)} / ${targetAlt} ft`,
          priority: 'cue',
        };
      }
      if (altErr < -85) {
        return {
          calloutId: 'PAT_DESC',
          headline: `Above Pattern Altitude (${Math.round(s.altMslFt)} ft)`,
          keyBadge: 'TAP F / ↓',
          targetInfo: `${Math.round(s.altMslFt)} / ${targetAlt} ft`,
          priority: 'cue',
        };
      }
      if (s.iasKt > 98 && c.throttle > 0.78) {
        return {
          calloutId: 'PAT_PWR_DOWN',
          headline: 'Set Cruise Power ~75%',
          keyBadge: 'TAP ↓ (75%)',
          targetInfo: `${Math.round(s.iasKt)} kt · ${Math.round(c.throttle * 100)}%`,
          priority: 'cue',
        };
      }
      return {
        calloutId: 'PAT_STEADY',
        headline: `Cruising to ${wp.ident} (${(distWp / 1000).toFixed(1)} km)`,
        keyBadge: 'STEADY',
        targetInfo: `${Math.round(s.altMslFt)} ft · ${Math.round(s.iasKt)} kt`,
        priority: 'cue',
      };
    }

    if (stage === INSTRUCTOR_STAGE.APPROACH) {
      const safety = evaluateAirborneSafety(s);
      if (safety) return safety;

      if (s.onGround && hasAirborne) {
        setStage(INSTRUCTOR_STAGE.ROLLOUT);
        return {
          calloutId: 'ROLL_TD',
          headline: 'Touchdown — Hold Brakes',
          keyBadge: 'HOLD B + Q/E',
          targetInfo: `GS ${s.gsKt.toFixed(1)} kt`,
          priority: 'urgent',
          chime: true,
        };
      }

      if (s.altAglFt <= 24) {
        setStage(INSTRUCTOR_STAGE.FLARE);
        return {
          calloutId: 'FLARE_NOW',
          headline: '20 Feet — Idle & Flare',
          keyBadge: '↓ (0%) + TAP S',
          targetInfo: `${Math.round(s.altAglFt)} ft AGL`,
          priority: 'urgent',
          chime: true,
        };
      }

      const rel = runwayRelativePosition(pos, route.threshold, rwyHdg);

      /*
        THE LIGHTS, BEFORE THE AIRSPEED.

        Placed after the touchdown and flare transitions and before the speed
        and glidepath cues. A pilot descending toward an unlit runway at
        night has a bigger problem than being three knots fast — but once
        they are in the flare the runway is underneath them, the lighting
        advice is far too late to act on, and the flare callout must win.

        It must also come AFTER `rel` is declared, which the first version of
        this did not: `const` is hoisted but not initialised, so reading
        `rel.alongM` above its declaration threw a ReferenceError and took
        the whole APPROACH stage down with it. The instructor went silent for
        the entire approach — the stage where it has the most to say.
      */
      {
        const advisory = lightingAdvisory(Math.max(0, -rel.alongM));
        if (advisory) return advisory;
      }

      if (c.throttle > 0.52) {
        return {
          calloutId: 'APP_THR_CUT',
          headline: 'Reduce Power for Approach',
          keyBadge: 'TAP ↓ (~40%)',
          targetInfo: `Throttle ${Math.round(c.throttle * 100)}%`,
          priority: 'cue',
        };
      }
      if (s.iasKt < 85 && s.flapPos < 0.6) {
        return {
          calloutId: 'APP_FLAPS',
          headline: 'Lower Approach Flaps (20°–30°)',
          keyBadge: 'PRESS G (20°/30°)',
          targetInfo: `Flaps ${Math.round(s.flapPos * 30)}°`,
          priority: 'milestone',
        };
      }

      const hdgTarget = wrap360(rwyHdg - clamp(rel.crossM * 0.45, -20, 20));
      const hdgErr = headingDiffDeg(hdgTarget, s.headingDeg);
      const targetBank = clamp(hdgErr * 0.42, -12, 12);
      const bankErr = targetBank - s.bankDeg;
      if (Math.abs(bankErr) > 4.2) {
        const right = bankErr > 0;
        return {
          calloutId: right ? 'APP_BANK_R' : 'APP_BANK_L',
          headline: `Align Runway ${rwyIdent} (${Math.round(hdgTarget)}°)`,
          keyBadge: right ? 'TAP D' : 'TAP A',
          targetInfo: `XTE ${Math.round(rel.crossM)} m`,
          priority: 'cue',
        };
      }

      if (s.iasKt < 63) {
        return {
          calloutId: 'APP_SLOW',
          headline: `Slow on Final (${Math.round(s.iasKt)} kt)`,
          keyBadge: 'TAP W / ↑',
          targetInfo: `${Math.round(s.iasKt)} / 68 kt`,
          priority: 'cue',
        };
      }
      if (s.iasKt > 78) {
        return {
          calloutId: 'APP_FAST',
          headline: `Fast on Final (${Math.round(s.iasKt)} kt)`,
          keyBadge: 'TAP ↓',
          targetInfo: `${Math.round(s.iasKt)} / 68 kt`,
          priority: 'cue',
        };
      }

      const distToTh = Math.max(0, -rel.alongM);
      const fieldElevFt = route.fieldElevFt ?? ((route.airport.elevationM ?? 0) * M_TO_FT);
      const heightFt = s.altMslFt - fieldElevFt;

      /*
        THE LIGHTS ARE THE AUTHORITY.

        Where this runway has a PAPI, the instructor reports what the PAPI is
        actually showing rather than its own idea of a glidepath. Anything
        else puts two disagreeing voices in the cockpit.
      */
      const papi = papiView(route, distToTh, heightFt);
      if (papi) {
        const lights = `${papi.whites}W / ${papi.reds}R`;
        const info = `${lights} · ${Math.round(s.altAglFt)} ft AGL`;

        if (papi.verdict === 'HIGH' || papi.verdict === 'SLIGHTLY HIGH') {
          return {
            calloutId: 'APP_HIGH',
            headline: papi.verdict === 'HIGH'
              ? `High — PAPI all white (${lights})`
              : `Slightly High on PAPI (${lights})`,
            keyBadge: 'TAP ↓',
            targetInfo: info,
            priority: 'cue',
          };
        }
        /*
          The 100 ft AGL floor is kept from the geometric version. Below it
          the aeroplane is in the flare, the PAPI is no longer the reference,
          and telling a pilot to climb at fifty feet would be actively wrong.
        */
        if ((papi.verdict === 'LOW' || papi.verdict === 'SLIGHTLY LOW') && s.altAglFt > 100) {
          return {
            calloutId: 'APP_LOW',
            headline: papi.verdict === 'LOW'
              ? `LOW — PAPI all red (${lights})`
              : `Slightly Low on PAPI (${lights})`,
            keyBadge: 'TAP ↑',
            targetInfo: info,
            priority: 'cue',
          };
        }
        return {
          calloutId: 'APP_ON_GLIDE',
          headline: `On PAPI — RWY ${rwyIdent} (${lights})`,
          keyBadge: '65–72 KT',
          targetInfo: `${Math.round(s.altAglFt)} ft AGL · ${(distToTh / 1000).toFixed(1)} km`,
          priority: 'cue',
        };
      }

      /*
        No PAPI at this end — fall back to geometry, at the SAME 3.0 degrees
        the lights would have used. The old 3.2 figure is gone entirely: a
        runway without a PAPI is still flown to a standard visual slope, and
        having two different numbers in one file is how the disagreement
        started.
      */
      const targetAltMsl = fieldElevFt
        + distToTh * Math.tan((PAPI_GLIDEPATH_DEG * Math.PI) / 180);
      const altErr = s.altMslFt - targetAltMsl;
      if (altErr > 90) {
        return {
          calloutId: 'APP_HIGH',
          headline: `High on Glidepath (+${Math.round(altErr)} ft)`,
          keyBadge: 'TAP ↓',
          targetInfo: `${Math.round(s.altAglFt)} ft AGL · ${Math.round(s.iasKt)} kt`,
          priority: 'cue',
        };
      }
      if (altErr < -90 && s.altAglFt > 100) {
        return {
          calloutId: 'APP_LOW',
          headline: `Low on Glidepath (${Math.round(altErr)} ft)`,
          keyBadge: 'TAP ↑',
          targetInfo: `${Math.round(s.altAglFt)} ft AGL · ${Math.round(s.iasKt)} kt`,
          priority: 'cue',
        };
      }
      return {
        calloutId: 'APP_ON_GLIDE',
        headline: `On Glidepath — RWY ${rwyIdent}`,
        keyBadge: '65–72 KT',
        targetInfo: `${Math.round(s.altAglFt)} ft AGL · ${(distToTh / 1000).toFixed(1)} km`,
        priority: 'cue',
      };
    }

    if (stage === INSTRUCTOR_STAGE.FLARE) {
      if (s.onGround) {
        setStage(INSTRUCTOR_STAGE.ROLLOUT);
        return {
          calloutId: 'ROLL_TD',
          headline: 'Touchdown — Apply Brakes',
          keyBadge: 'HOLD B',
          targetInfo: `GS ${s.gsKt.toFixed(1)} kt`,
          priority: 'urgent',
          chime: true,
        };
      }
      return {
        calloutId: 'FLARE_HOLD',
        headline: 'Flare — Hold Nose Slightly Up',
        keyBadge: '↓ (0%) + TAP S',
        targetInfo: `${Math.round(s.altAglFt)} ft AGL`,
        priority: 'cue',
      };
    }

    if (stage === INSTRUCTOR_STAGE.ROLLOUT) {
      if (s.gsKt <= 2.2) {
        setStage(INSTRUCTOR_STAGE.SHUTDOWN);
        return {
          calloutId: 'SD_START',
          headline: 'Stopped — Begin Shutdown',
          keyBadge: 'PRESS P',
          targetInfo: 'Shutdown Flow',
          priority: 'milestone',
          chime: true,
        };
      }
      /*
        RUNWAY REMAINING, while it can still be acted on.

        Counted toward the end actually being rolled toward, which is what
        the distance-remaining signs do and why they carry a number for each
        direction. Below 400 m with real speed on, the question stops being
        "am I tracking the centreline" and becomes "will I stop in time".
      */
      {
        const ground = groundNow(s, route.airport);
        if (ground?.surface === SURFACE.RUNWAY && s.gsKt > 25) {
          const left = ground.runway.distanceRemainingM;
          if (left < 400) {
            return {
              calloutId: 'ROLL_REMAINING',
              headline: `${Math.round(left)} m Runway Remaining`,
              keyBadge: 'HOLD B',
              targetInfo: `RWY ${ground.runway.designator} · GS ${Math.round(s.gsKt)} kt`,
              priority: left < 200 ? 'urgent' : 'cue',
              chime: left < 200,
            };
          }
        }
      }

      const hdgErr = headingDiffDeg(rwyHdg, s.headingDeg);
      if (Math.abs(hdgErr) > 4.5) {
        return {
          calloutId: hdgErr < 0 ? 'ROLL_Q' : 'ROLL_E',
          headline: 'Rollout Steering + Brakes',
          keyBadge: hdgErr < 0 ? 'B + TAP Q' : 'B + TAP E',
          targetInfo: `GS ${s.gsKt.toFixed(1)} kt`,
          priority: 'cue',
        };
      }
      return {
        calloutId: 'ROLL_BRAKE',
        headline: 'Braking to Stop',
        keyBadge: 'HOLD B',
        targetInfo: `GS ${s.gsKt.toFixed(1)} kt`,
        priority: 'cue',
      };
    }

    if (stage === INSTRUCTOR_STAGE.SHUTDOWN) {
      const step = evaluateShutdown(s, c);
      if (step) return step;
      if (!reachedShutdown) {
        reachedShutdown = true;
        setStage(INSTRUCTOR_STAGE.COMPLETE);
      }
      return {
        calloutId: 'DONE',
        headline: 'Shutdown Complete — Flight Finished',
        keyBadge: 'COMPLETE',
        targetInfo: 'All systems OFF',
        priority: 'milestone',
        chime: true,
      };
    }

    return {
      calloutId: 'DONE',
      headline: 'Shutdown Complete — Flight Finished',
      keyBadge: 'COMPLETE',
      targetInfo: 'All systems OFF',
      priority: 'cue',
    };
  }

  return {
    route,
    get stage() { return stage; },
    get wpIndex() { return wpIndex; },
    reset,
    syncFromState,
    evaluate(t, c) {
      if (!t || !c) return null;
      if (!route.supported) {
        return {
          calloutId: 'PATTERN_UNSUPPORTED',
          headline: route.reason,
          keyBadge: 'GUIDANCE OFF',
          targetInfo: 'No usable runway circuit',
          priority: 'cue',
          chime: false,
          stage: 'UNSUPPORTED',
          stageChanged: false,
          stageLabel: `${icao} Pattern Unavailable`,
          wpIndex: 0,
          totalWaypoints: 0,
          activeWaypoint: '—',
        };
      }
      const s = snapTelemetry(t);
      const prevStage = stage;
      const out = evaluateGuidance(s, c, false);
      const stageLabel = stageLabels[stage] ?? stage;
      return {
        ...out,
        stage,
        stageChanged: stage !== prevStage,
        stageLabel,
        wpIndex,
        totalWaypoints: route.waypoints.length,
        activeWaypoint: route.waypoints[wpIndex]?.ident ?? `RWY${rwyIdent}`,
      };
    },
  };
}
