/**
 * COCKPIT CONTROL BINDINGS — the contract that makes cockpit controls real.
 *
 * The brief's Rule 3 is the whole point of this file: a cockpit control must
 * not merely animate, it must change the simulation variable it represents.
 *
 * Each binding declares:
 *   - `get()`    where the control currently stands (the commanded value)
 *   - `set(v)`   write the command — to the store (so the mesh can draw itself)
 *                AND to the FDM control channel, in that order, always both
 *   - geometry   how the lever physically moves, so the mesh and the value
 *                cannot disagree
 *
 * The flow is strictly one-directional:
 *
 *   drag/click  →  set()  →  store + FDM          (authoritative, immediate)
 *                         →  GSAP tweens the mesh (cosmetic, lagging)
 *                         →  JSBSim decides what actually happens
 *                         →  telemetry reports the ACTUAL position
 *
 * Nothing ever reads a mesh transform back into the simulation. A tween is a
 * picture of a decision that has already been made.
 */
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { useSimStore } from '../store/useSimStore.js';
import { clamp } from '../utils/units.js';
import { setControls } from '../controls/aircraftControls.js';

/** Write a commanded value to both the UI store and the flight model. */
/**
 * Write a commanded value.
 *
 * Delegates to `controls/aircraftControls.js`, which is the single owner of
 * aircraft control state. This used to write to the store and the simulation
 * separately, which is how the two drifted apart; keeping the local name means
 * the bindings below did not have to change, but there is now one write path.
 */
function command(key, value) {
  setControls({ [key]: value });
}

/**
 * `axis` controls are dragged along one direction; `toggle` controls are
 * clicked; `detent` controls step through fixed positions.
 */
export const COCKPIT_CONTROLS = {
  throttle: {
    kind: 'axis',
    label: 'Throttle',
    // The C172 throttle is a push-pull knob: pushed IN is full power.
    travel: { axis: 'z', from: 0.12, to: -0.06 },
    dragAxis: 'y', // dragging up/down on screen moves it
    invertDrag: true,
    get: () => useSimStore.getState().controls.throttle,
    set: (v) => command('throttle', clamp(v, 0, 1)),
  },

  mixture: {
    kind: 'axis',
    label: 'Mixture',
    travel: { axis: 'z', from: 0.12, to: -0.06 },
    dragAxis: 'y',
    invertDrag: true,
    get: () => useSimStore.getState().controls.mixture,
    set: (v) => command('mixture', clamp(v, 0, 1)),
  },

  flap: {
    kind: 'detent',
    label: 'Flaps',
    // C172P flap settings: 0°, 10°, 20°, 30° — normalised.
    detents: [0, 1 / 3, 2 / 3, 1],
    detentLabels: ['UP', '10°', '20°', '30°'],
    travel: { axis: 'y', from: 0.0, to: -0.11 },
    dragAxis: 'y',
    invertDrag: true,
    get: () => useSimStore.getState().controls.flap,
    set: (v) => {
      // Snap to the nearest detent — a real flap lever has notches.
      const d = COCKPIT_CONTROLS.flap.detents;
      const nearest = d.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));
      command('flap', nearest);
    },
  },

  parkingBrake: {
    kind: 'toggle',
    label: 'Parking brake',
    travel: { axis: 'z', from: -0.05, to: 0.07 },
    get: () => useSimStore.getState().controls.parkingBrake,
    set: (v) => command('parkingBrake', v ? 1 : 0),
  },

  magnetos: {
    kind: 'rotary',
    label: 'Magnetos',
    // OFF → R → L → BOTH → (spring-loaded START, handled by the starter binding)
    positions: [0, 1, 2, 3],
    positionLabels: ['OFF', 'R', 'L', 'BOTH'],
    angles: [-0.9, -0.3, 0.3, 0.9],
    get: () => useSimStore.getState().controls.magnetos,
    set: (v) => command('magnetos', clamp(Math.round(v), 0, 3)),
  },

  starter: {
    kind: 'momentary',
    label: 'Starter',
    get: () => useSimStore.getState().controls.starter,
    set: (v) => command('starter', v ? 1 : 0),
  },

  elevatorTrim: {
    kind: 'wheel',
    label: 'Elevator trim',
    get: () => useSimStore.getState().controls.elevatorTrim,
    set: (v) => command('elevatorTrim', clamp(v, -1, 1)),
  },
};

/**
 * Yoke position is not a stored control — it is the live stick deflection that
 * the keyboard/mouse axis loop produces. The cockpit yoke reads it so the
 * visible yoke matches what the pilot is commanding.
 */
export function yokeState() {
  return {
    pitch: simulation.controls.elevator,
    roll: simulation.controls.aileron,
  };
}

/** The engine start sequence, as a sequence. Shared by the panel and the cockpit. */
/**
 * The Cessna 172S start sequence, run in order.
 *
 * This is a CONVENIENCE for the START button and the ignition key click — it
 * performs the same steps a pilot performs, through the same control state, in
 * the same order. It does not shortcut anything: it never writes RPM, never
 * sets `set-running`, and the engine only catches if JSBSim decides it does.
 *
 * Phase 2 added the first two steps. They are not decoration: with the master
 * off the electrical system refuses to turn the starter, and with the fuel
 * valve closed the engine is starved. Both are enforced in the worker, so
 * skipping either really does prevent a start.
 */
export async function runStartSequence() {
  const store = useSimStore.getState;
  if (store().engineRunning) return;

  // 1. Electrical power. Without this the starter will not turn.
  command('master', 1);
  // 2. Fuel valve open. Without this the engine is starved.
  command('fuelSelector', 3); // BOTH
  // 3. Mixture rich, magnetos BOTH, throttle cracked.
  command('mixture', 1);
  command('magnetos', 3);
  command('throttle', 0.2);
  await new Promise((r) => setTimeout(r, 400));

  // 4. Crank, and keep cranking until it fires or the attempt times out.
  //    A real starter is not held indefinitely either.
  command('starter', 1);
  const t0 = performance.now();
  await new Promise((resolve) => {
    const poll = () => {
      if (store().engineRunning || performance.now() - t0 > 15000) resolve();
      else requestAnimationFrame(poll);
    };
    poll();
  });
  // 5. Release the starter — the key springs back out of START.
  command('starter', 0);
  // 6. Avionics on once the engine is running, as the checklist has it:
  //    after the start, so the bus transient does not reach the radios.
  if (store().engineRunning) command('avionics', 1);
}

export function shutdownEngine() {
  command('mixture', 0);
  command('magnetos', 0);
  command('starter', 0);
}
