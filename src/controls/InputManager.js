/**
 * The input manager: every keyboard event in the simulator passes through here.
 *
 *     keyboard -> InputManager -> aircraftControls -> JSBSim worker
 *                                                  -> store mirror (rendering)
 *
 * Mouse clicks on 3D cockpit switches call the same `aircraftControls`
 * functions this module calls, so the two devices cannot disagree: there is
 * one state and one write path, not one per device.
 *
 * ── Design points, each of which fixes a bug this project actually had ──
 *
 *  AXIS OWNERSHIP. A device claims an axis while it is driving it and releases
 *  it at neutral. Without this, several idle spring-back loops each wrote 0 to
 *  every axis sixty times a second and fought the keyboard, the HUD sliders
 *  and the 3D yoke. See controls/axisOwnership.js.
 *
 *  FRAME-RATE INDEPENDENCE. Every rate is per SECOND and multiplied by the
 *  real elapsed time, so a control reaches the same place on a 30 fps machine
 *  as on a 144 fps one.
 *
 *  ONE-SHOTS FIRE ONCE. Actions key off the keydown EDGE, not the held state,
 *  because the browser repeats keydown while a key is held. Cycling the flaps
 *  through every detent twenty times a second was the obvious failure.
 *
 *  KEYS CANNOT STICK. Held keys are cleared on window blur and on visibility
 *  change. Alt-tabbing away mid-turn used to leave the aileron deflected with
 *  no key to release.
 *
 *  TYPING IS NOT FLYING. Events originating in an input, textarea or
 *  contentEditable are ignored, so a future text field cannot fly the
 *  aeroplane.
 */
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { clamp } from '../utils/units.js';
import { claimAxis, releaseAxis, ownsAxis, holdsAxis } from './axisOwnership.js';
import {
  AXIS_KEYS, HOLD_KEYS, ACTION_KEYS, RATES, AUTHORITY, EXPO, SPRING_BACK,
} from './keyBindings.js';
import {
  getControl, setControls, nudge, cycleFlaps, toggleParkingBrake,
  cycleMagnetos, engageStarter, releaseStarter,
} from './aircraftControls.js';
import { T } from '../simulation/telemetry.js';
import { fieldLighting } from '../environment/fieldLighting.js';
import { atcRuntime } from '../environment/atcRuntime.js';
import { groundAwareness, SURFACE, HOLD } from '../environment/groundAwareness.js';
import { avionics } from '../instruments/avionicsState.js';
import { radios } from '../navigation/radioState.js';
import { navigation, NAV_DB } from '../navigation/navigationState.js';
import { distanceMeters } from '../navigation/geo.js';
import { autopilot, LATERAL, VERTICAL } from './autopilot.js';

const OWNER = 'keyboard';

/** Live aircraft values, so a bug starts where the aeroplane already is. */
const currentHeadingDeg = () =>
  ((simulation.current?.[T.HEADING] ?? 0) * 180) / Math.PI;
const currentAltFt = () => (simulation.current?.[T.ALT_MSL] ?? 0) * 3.28084;
const aircraftPosition = () => {
  const c = simulation.current;
  if (!c) return null;
  return { latDeg: (c[T.LAT] * 180) / Math.PI, lonDeg: (c[T.LON] * 180) / Math.PI };
};

/** Expo: fine control near centre, full authority at the stops. */
const expo = (v) => EXPO * v * v * v + (1 - EXPO) * v;

const isTypingTarget = (el) =>
  el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

/**
 * @param actions handlers the simulator provides for things that are not
 *                aircraft controls (camera, pause, HUD, terrain, reset).
 */
export function createInputManager(actions = {}) {
  /** Physical keys currently held. */
  const held = new Set();
  /** Internal position of each spring-loaded axis, −1..1. */
  const axis = { elevator: 0, aileron: 0, rudder: 0 };
  let raf = 0;
  let last = performance.now();
  let brakeWasHeld = false;
  let starterWasHeld = false;

  /* ── one-shot actions, fired on the keydown edge ── */
  const ACTIONS = {
    /*
      A mic keying only reaches the field if the radio can actually transmit:
      the avionics bus has to be alive, and the COM has to be tuned to the
      frequency the lighting receiver listens on. A dead radio keys nothing,
      which is the correct and occasionally expensive answer.
    */
    keyMic: () => {
      /*
        The avionics bus, read from TELEMETRY rather than from
        `radios.powered`.

        `radios.powered` is maintained by a cockpit radio component, so it is
        only true while that component happens to be mounted. The first
        version gated on it and the result was a mic key that silently did
        nothing from any external view — the key worked, the radio was alive,
        and the guard threw the press away.

        The simulation's own avionics state is true wherever the aeroplane
        is, whichever camera is looking at it.
      */
      const powered = simulation.ready && simulation.current?.[T.AVIONICS_ON] > 0.5;
      if (!powered) return;
      fieldLighting.key(performance.now() / 1000, radios.com.active);
    },
    callAtc: () => {
      if (!simulation.ready) return;
      const t = simulation.current;
      const ground = groundAwareness({
        latDeg: (t[T.LAT] * 180) / Math.PI,
        lonDeg: (t[T.LON] * 180) / Math.PI,
        altAglFt: t[T.ALT_AGL] / 0.3048,
        headingDeg: (t[T.HEADING] * 180) / Math.PI,
        groundSpeedKt: t[T.GROUND_SPEED] * 1.943844,
      }, atcRuntime.airport, atcRuntime.taxiways);

      atcRuntime.callAtc({
        onGround: t[T.ON_GROUND] > 0.5,
        onRunway: ground.surface === SURFACE.RUNWAY,
        nearHoldShort: ground.hold.state !== HOLD.CLEAR,
        altAglFt: t[T.ALT_AGL] / 0.3048,
      });
    },
    cycleFlaps: () => cycleFlaps(),
    toggleParkingBrake: () => toggleParkingBrake(),
    togglePause: () => actions.togglePause?.(),
    toggleMaster: () => setControls({ master: getControl('master') ? 0 : 1 }),
    toggleAvionics: () => setControls({ avionics: getControl('avionics') ? 0 : 1 }),
    // Full or off. A dimmer exists in the model and on the HUD slider; the
    // key is the thing you reach for when you suddenly cannot read anything.
    togglePanelLights: () => setControls({ panelLights: getControl('panelLights') > 0.02 ? 0 : 1 }),
    toggleBeacon: () => setControls({ beacon: getControl('beacon') ? 0 : 1 }),
    toggleNavLights: () => setControls({ navLights: getControl('navLights') ? 0 : 1 }),
    toggleStrobe: () => setControls({ strobe: getControl('strobe') ? 0 : 1 }),
    toggleTaxiLight: () => setControls({ taxiLight: getControl('taxiLight') ? 0 : 1 }),
    toggleLandingLight: () => setControls({ landingLight: getControl('landingLight') ? 0 : 1 }),
    cycleFuelSelector: () => {
      // BOTH(3) -> LEFT(1) -> RIGHT(2) -> OFF(0) -> BOTH, the order a pilot
      // would actually move the selector through.
      const order = [3, 1, 2, 0];
      const i = order.indexOf(Math.round(getControl('fuelSelector')));
      setControls({ fuelSelector: order[(i + 1) % order.length] });
    },
    cycleMagnetos: () => cycleMagnetos(),
    cycleCamera: () => actions.cycleCamera?.(),
    resetFlight: () => actions.resetFlight?.(),
    toggleInstruments: () => actions.toggleInstruments?.(),
    togglePanels: () => actions.togglePanels?.(),
    toggleTerrain: () => actions.toggleTerrain?.(),
    mapRangeIn: () => actions.cycleMapRange?.(-1),
    mapRangeOut: () => actions.cycleMapRange?.(1),

    // Avionics selections. These read live telemetry so that a bug set for
    // the first time starts at the aircraft's current heading or altitude,
    // which is what a pilot would expect from the knob.
    baroDown: () => avionics.adjustBaro(-1),
    baroUp: () => avionics.adjustBaro(1),
    headingBugLeft: () => avionics.adjustHeadingBug(-5, currentHeadingDeg()),
    headingBugRight: () => avionics.adjustHeadingBug(5, currentHeadingDeg()),
    altBugDown: () => avionics.adjustAltitudeBug(-100, currentAltFt()),
    altBugUp: () => avionics.adjustAltitudeBug(100, currentAltFt()),
    toggleFlightDirector: () => avionics.toggleFlightDirector(),

    /*
      ── Autopilot ──
      Mode selection CYCLES rather than binding a key per mode: five modes
      across two channels would need five more keys, and a pilot who has to
      remember which of five keys is "vertical speed" will not use any of
      them. Cycling also lets a refused mode (NAV with no active leg) simply
      be skipped over.

      Note what is NOT here: nothing tells the autopilot that the keyboard is
      about to move an axis. It does not need telling — `axisOwnership.js`
      already carries that, so pressing W, S, A or D disengages the servos as
      a side effect of claiming the axis.
    */
    toggleAutopilot: () => autopilot.toggle(),
    apLateralMode: () => {
      const order = [LATERAL.ROL, LATERAL.HDG, LATERAL.NAV];
      const from = order.indexOf(autopilot.state.lateral);
      // Try each next mode in turn; a refused one (no bug, no leg) is skipped
      // rather than leaving the selector stuck on it.
      for (let i = 1; i <= order.length; i++) {
        if (autopilot.setLateral(order[(from + i) % order.length])) return;
      }
    },
    apVerticalMode: () => {
      const order = [VERTICAL.ALT, VERTICAL.VS, VERTICAL.PIT];
      const from = order.indexOf(autopilot.state.vertical);
      autopilot.setVertical(order[(from + 1) % order.length]);
    },
    apVsDown: () => autopilot.adjustVs(-1),
    apVsUp: () => autopilot.adjustVs(1),

    comTuneDown: () => radios.tuneCom(-1),
    comTuneUp: () => radios.tuneCom(1),
    comTransfer: () => radios.transferCom(),
    navTuneDown: () => radios.tuneNav(-1),
    navTuneUp: () => radios.tuneNav(1),
    navTransfer: () => radios.transferNav(),
    xpdrMode: () => radios.cycleXpdrMode(1),
    /**
     * Direct-To the nearest airport in the database. A full search dialogue is
     * MFD work; this gives the function a real, usable entry point now, and
     * `navigation.activateDirectTo` takes any ident or waypoint.
     */
    directToNearest: () => {
      const pos = aircraftPosition();
      if (!pos) return;
      let best = null;
      let bestD = Infinity;
      for (const a of NAV_DB.airports) {
        const d = distanceMeters(pos, a);
        if (d < bestD) { bestD = d; best = a; }
      }
      if (best) navigation.activateDirectTo(best, pos);
    },
    cancelDirectTo: () => navigation.cancelDirectTo(),
  };

  function onKeyDown(e) {
    if (isTypingTarget(e.target) || e.metaKey || e.ctrlKey) return;

    // One-shots first, and only on the real press — `e.repeat` is the browser
    // auto-repeating, which must not re-trigger a discrete action.
    if (!e.repeat) {
      for (const [name, bind] of Object.entries(ACTION_KEYS)) {
        if (bind.code !== e.code) continue;
        if (Boolean(bind.shift) !== e.shiftKey) continue;
        ACTIONS[name]?.();
        e.preventDefault();
        return;
      }
    }

    held.add(e.code);
    // Space and the arrows scroll the page if left alone.
    if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  }

  function onKeyUp(e) {
    held.delete(e.code);
  }

  /** Alt-tab, minimise, or a lost focus must not leave a control deflected. */
  function clearHeld() {
    held.clear();
  }

  /* ── the per-frame loop ── */
  function tick() {
    const now = performance.now();
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    raf = requestAnimationFrame(tick);
    if (!simulation.ready) return;

    const shift = held.has('ShiftLeft') || held.has('ShiftRight');
    const patch = {};

    /* ── spring-loaded flight axes ── */
    for (const name of ['elevator', 'aileron', 'rudder']) {
      const bind = AXIS_KEYS[name];
      const neg = held.has(bind.negative);
      const pos = held.has(bind.positive);

      if (neg === pos) {
        // Neither, or both: ease back to centre.
        const step = RATES.axisReturn * dt;
        axis[name] = Math.abs(axis[name]) <= step ? 0 : axis[name] - Math.sign(axis[name]) * step;
      } else {
        claimAxis(name, OWNER);
        axis[name] = clamp(axis[name] + (pos ? 1 : -1) * RATES.axis * dt, -1, 1);
      }

      const active = neg !== pos || axis[name] !== 0;
      if (active && ownsAxis(name, OWNER)) {
        patch[name] = expo(axis[name]) * AUTHORITY[name];
        if (axis[name] === 0) releaseAxis(name, OWNER);
      } else if (!active && holdsAxis(name, OWNER)) {
        releaseAxis(name, OWNER);
      }
    }

    /* ── levers: they hold their position, so only write while moving ── */
    const lever = (name, rate, min, max, useShift) => {
      const bind = AXIS_KEYS[name];
      if (Boolean(bind.shift) !== useShift) return;
      const up = held.has(bind.positive);
      const down = held.has(bind.negative);
      if (up === down) return;
      nudge(name, (up ? 1 : -1) * rate * dt, min, max);
    };
    // Shift decides whether the arrows drive the throttle or the mixture.
    lever('throttle', RATES.throttle, 0, 1, shift);
    lever('mixture', RATES.mixture, 0, 1, shift);
    lever('elevatorTrim', RATES.elevatorTrim, -1, 1, false);

    /* ── momentary: written while held, and once more on release ── */
    const braking = held.has(HOLD_KEYS.brake.code);
    if (braking || brakeWasHeld) {
      patch.brake = braking ? 1 : 0;
      brakeWasHeld = braking;
    }

    // The starter is a spring-loaded key position: it cranks while held and
    // springs back when released. Nothing here decides whether the engine
    // catches — JSBSim does, from fuel, mixture, magnetos and cranking speed.
    const cranking = held.has(HOLD_KEYS.starter.code);
    if (cranking !== starterWasHeld) {
      starterWasHeld = cranking;
      if (cranking) engageStarter(); else releaseStarter();
    }

    if (Object.keys(patch).length) setControls(patch);
  }

  return {
    start() {
      window.addEventListener('keydown', onKeyDown);
      window.addEventListener('keyup', onKeyUp);
      window.addEventListener('blur', clearHeld);
      document.addEventListener('visibilitychange', clearHeld);
      last = performance.now();
      raf = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clearHeld);
      document.removeEventListener('visibilitychange', clearHeld);
      clearHeld();
      for (const name of ['elevator', 'aileron', 'rudder']) releaseAxis(name, OWNER);
    },
    /** Diagnostics for the verification scripts. Never used by the simulator. */
    debug: () => ({ held: [...held], axis: { ...axis } }),
  };
}
