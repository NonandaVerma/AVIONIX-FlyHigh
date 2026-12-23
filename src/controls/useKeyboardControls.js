/**
 * Mounts the input manager and wires its non-aircraft actions to the store.
 *
 * All the keyboard logic lives in InputManager.js; this is only the React
 * seam. The name is unchanged because App.jsx already calls it, and a rename
 * would have been churn for its own sake.
 *
 * ── What moved, and why ──
 * This file used to BE the keyboard system: a `switch` on key codes that wrote
 * to `useSimStore` and to `simulation` separately, in that order, for each
 * control. That is how the two states drifted apart. Every aircraft control
 * now goes through `aircraftControls.js`, which owns the state and mirrors it
 * to the store in one place.
 *
 * The non-aircraft actions — camera, pause, HUD, terrain, reset — stay here,
 * because they genuinely are UI state and belong to the store.
 */
import { useEffect } from 'react';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { useSimStore } from '../store/useSimStore.js';
import { createInputManager } from './InputManager.js';
import { gamepadLink } from './gamepadAdapter.js';
import { startAutopilot, stopAutopilot } from './autopilot.js';

export { KEY_BINDINGS_HELP } from './keyBindings.js';

export function useKeyboardControls() {
  useEffect(() => {
    const store = useSimStore.getState;

    const manager = createInputManager({
      togglePause: () => {
        if (store().paused) { simulation.resume(); store().setPaused(false); }
        else { simulation.pause(); store().setPaused(true); }
      },
      cycleCamera: () => store().cycleCamera(),
      resetFlight: () => simulation.reset(),
      toggleInstruments: () => store().toggleInstruments(),
      togglePanels: () => store().togglePanels(),
      toggleTerrain: () => store().toggleRealTerrain(),
      cycleMapRange: (dir) => store().cycleMapRange(dir),
    });

    manager.start();

    /*
      USB flight controls start alongside the keyboard, NOT behind a connect
      button like the MQTT link.

      The two are opt-in for opposite reasons. Opening a WebSocket to a broker
      that is usually not running is a real cost — a failed socket, an error
      badge, a retry decision — so that one waits to be asked. Polling
      `getGamepads()` costs nothing when nothing is plugged in: it returns an
      array of nulls, `poll()` takes the ABSENT branch, and no control is ever
      written. Making the pilot press a button to enable a device they have
      physically plugged in would be ceremony for its own sake.

      Safety does not depend on it being opt-in either: the same arming rule
      applies, so a yoke resting against its stop commands nothing until it
      has been centred once.
    */
    gamepadLink.start();

    /*
      The autopilot servo loop. Starting it does NOT engage anything — the
      loop only does work while the autopilot is actually engaged, and the
      pilot engages it with Z.
    */
    startAutopilot();
    // Dev handle so the verification scripts can read which keys the manager
    // believes are held — the difference between "the test pressed a key" and
    // "the simulator received it".
    if (import.meta.env.DEV) window.__input = manager;
    return () => {
      manager.stop();
      gamepadLink.stop();
      stopAutopilot();
      if (import.meta.env.DEV) delete window.__input;
    };
  }, []);
}
