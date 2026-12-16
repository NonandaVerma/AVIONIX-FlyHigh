/**
 * Dev-only autonomous flight test bridge.
 *
 * Exposes `window.__flightTestBridge` ONLY in development (`import.meta.env.DEV`),
 * so automated Playwright flight tests can:
 *   1. Acquire and release axis ownership via `axisOwnership.js` without
 *      fighting manual keyboard, HUD slider, or 3D yoke inputs.
 *   2. Command controls strictly through the real application pathway
 *      (`simulation.setControls` + `useSimStore` + `runStartSequence`/`shutdownEngine`).
 *   3. Read a single consolidated snapshot of JSBSim telemetry, store state,
 *      control positions, render stats, and terrain tile stats per tick.
 *   4. Abort immediately and restore normal manual control on failure or user takeover.
 *
 * NEVER imported or active in production builds.
 */
import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { useSimStore } from '../store/useSimStore.js';
import { claimAxis, releaseAxis, ownsAxis, axisOwners } from '../controls/axisOwnership.js';
import { runStartSequence, shutdownEngine } from '../cockpit/controlBindings.js';
import { msToKt, mToFt, msToFpm, radToDeg, wrap360, geodeticToEnu } from '../utils/units.js';
import { DEFAULT_AIRPORT, originFor } from '../environment/airports.js';

const AXES = ['elevator', 'aileron', 'rudder'];
const STORE_CONTROL_KEYS = new Set([
  'throttle',
  'mixture',
  'flap',
  'parkingBrake',
  'magnetos',
  'starter',
  'elevatorTrim',
  'gear',
]);

export function FlightTestBridge({ origin: originProp = null }) {
  const { scene } = useThree();

  useEffect(() => {
    if (!import.meta.env.DEV) return;

    const origin = originProp || originFor(DEFAULT_AIRPORT);
    const state = {
      active: false,
      owner: 'autonomous-pilot',
      aborted: false,
      abortReason: null,
      manualOverride: false,
    };

    /**
     * Give up the axes, and optionally neutralise them.
     *
     * BUG THIS GUARDS AGAINST: this used to neutralise unconditionally, and it
     * is also called from the effect's cleanup. React re-runs that cleanup
     * whenever `scene` changes identity (and twice at mount under StrictMode),
     * so merely re-rendering wrote elevator/aileron/rudder/brake = 0 — stomping
     * whatever the pilot, the keyboard or a verification script had commanded.
     *
     * Observed as an aircraft that pitched up, then abruptly pitched over and
     * descended, with `simulation.controls.elevator` reading 0 immediately
     * after being set to 0.30. Found by instrumenting `setControls` and
     * printing the stack of whoever wrote the zero.
     *
     * Neutralising is correct when the bridge was actually flying: handing back
     * a deflected control would be worse. It is wrong when the bridge never
     * took control, because then the zero belongs to somebody else.
     */
    const releaseOwnedAxes = ({ neutralise = true } = {}) => {
      const wasFlying = state.active;
      for (const axis of AXES) {
        releaseAxis(axis, state.owner);
      }
      if (!neutralise || !wasFlying) return;
      simulation.setControls({ elevator: 0, aileron: 0, rudder: 0, brake: 0 });
    };

    const bridge = {
      /** Acquire autonomous control ownership for flight axes. */
      acquire(owner = 'autonomous-pilot') {
        state.owner = owner;
        state.active = true;
        state.aborted = false;
        state.abortReason = null;
        state.manualOverride = false;
        for (const axis of AXES) {
          claimAxis(axis, owner);
        }
        return { ok: true, owner, axisOwners: axisOwners() };
      },

      /** Cleanly release autonomous control and restore manual control. */
      release() {
        const wasActive = state.active;
        state.active = false;
        // Neutralise only if we were actually flying — see releaseOwnedAxes.
        releaseOwnedAxes({ neutralise: wasActive });
        return { ok: true, axisOwners: axisOwners() };
      },

      /** Emergency abort: neutralizes controls, releases ownership, marks aborted. */
      abort(reason = 'emergency-abort') {
        state.active = false;
        state.aborted = true;
        state.abortReason = reason;
        // An abort always neutralises: that is the entire point of an abort.
        state.active = true;
        releaseOwnedAxes();
        state.active = false;
        return { ok: true, aborted: true, reason };
      },

      /**
       * Apply control commands through the real application control pathway.
       * Refuses to fight a manual pilot if another input device claimed an axis.
       */
      setControls(partial = {}) {
        if (state.aborted) {
          return { ok: false, reason: state.abortReason || 'aborted' };
        }
        const patch = {};
        const blockedAxes = [];
        const store = useSimStore.getState();

        for (const [k, v] of Object.entries(partial)) {
          if (AXES.includes(k)) {
            if (state.active && !ownsAxis(k, state.owner)) {
              state.manualOverride = true;
              blockedAxes.push(k);
              continue;
            }
            if (state.active) claimAxis(k, state.owner);
            patch[k] = v;
          } else {
            patch[k] = v;
            if (STORE_CONTROL_KEYS.has(k)) {
              store.setControl(k, v);
            }
          }
        }

        if (Object.keys(patch).length > 0) {
          simulation.setControls(patch);
          simulation.flushControls();
        }

        return {
          ok: blockedAxes.length === 0,
          manualOverride: state.manualOverride,
          blockedAxes,
          axisOwners: axisOwners(),
        };
      },

      async startEngine() {
        await runStartSequence();
        return { engineRunning: useSimStore.getState().engineRunning };
      },

      stopEngine() {
        shutdownEngine();
        return { engineRunning: useSimStore.getState().engineRunning };
      },

      setCamera(mode) {
        useSimStore.getState().setCameraMode(mode);
        return { cameraMode: useSimStore.getState().cameraMode };
      },

      setHud({ panels, instruments, debug } = {}) {
        const cur = useSimStore.getState();
        if (typeof panels === 'boolean' && cur.showPanels !== panels) cur.togglePanels();
        if (typeof instruments === 'boolean' && cur.showInstruments !== instruments) cur.toggleInstruments();
        if (typeof debug === 'boolean' && cur.showDebug !== debug) cur.toggleDebug();
        const next = useSimStore.getState();
        return {
          showPanels: next.showPanels,
          showInstruments: next.showInstruments,
          showDebug: next.showDebug,
        };
      },

      /** Consolidated snapshot: telemetry + controls + store + render + terrain stats. */
      getSnapshot() {
        const t = simulation.current;
        const store = useSimStore.getState();
        const latDeg = radToDeg(t[T.LAT]);
        const lonDeg = radToDeg(t[T.LON]);
        const enu = geodeticToEnu(t[T.LAT], t[T.LON], t[T.ALT_MSL], origin);

        return {
          ready: simulation.ready,
          workerError: simulation.error,
          bridge: {
            active: state.active,
            aborted: state.aborted,
            abortReason: state.abortReason,
            manualOverride: state.manualOverride,
            axisOwners: axisOwners(),
          },
          telemetry: {
            simTime: t[T.SIM_TIME],
            latRad: t[T.LAT],
            lonRad: t[T.LON],
            latDeg,
            lonDeg,
            altMslM: t[T.ALT_MSL],
            altMslFt: mToFt(t[T.ALT_MSL]),
            altAglM: t[T.ALT_AGL],
            altAglFt: mToFt(t[T.ALT_AGL]),
            enu,
            pitchRad: t[T.PITCH],
            pitchDeg: radToDeg(t[T.PITCH]),
            bankRad: t[T.BANK],
            bankDeg: radToDeg(t[T.BANK]),
            headingRad: t[T.HEADING],
            headingDeg: wrap360(radToDeg(t[T.HEADING])),
            iasMs: t[T.IAS],
            iasKt: msToKt(t[T.IAS]),
            tasMs: t[T.TAS],
            tasKt: msToKt(t[T.TAS]),
            gsMs: t[T.GROUND_SPEED],
            gsKt: msToKt(t[T.GROUND_SPEED]),
            vsMs: t[T.VERTICAL_SPEED],
            vsFpm: msToFpm(t[T.VERTICAL_SPEED]),
            rollRateDeg: radToDeg(t[T.ROLL_RATE]),
            pitchRateDeg: radToDeg(t[T.PITCH_RATE]),
            yawRateDeg: radToDeg(t[T.YAW_RATE]),
            alphaDeg: radToDeg(t[T.ALPHA]),
            betaDeg: radToDeg(t[T.BETA]),
            loadFactor: t[T.LOAD_FACTOR],
            rpm: t[T.RPM],
            thrustN: t[T.THRUST],
            fuelFlowKgS: t[T.FUEL_FLOW],
            fuelTotalKg: t[T.FUEL_TOTAL],
            oilPressurePsi: t[T.OIL_PRESSURE] / 6894.757,
            egtC: t[T.EGT] - 273.15,
            chtC: t[T.CHT] - 273.15,
            elevatorPos: t[T.ELEVATOR_POS],
            aileronPos: t[T.AILERON_POS],
            rudderPos: t[T.RUDDER_POS],
            flapPos: t[T.FLAP_POS],
            gearPos: t[T.GEAR_POS],
            throttlePos: t[T.THROTTLE_POS],
            onGround: t[T.ON_GROUND] === 1,
            engineRunning: t[T.ENGINE_RUNNING] === 1,
            stallWarn: t[T.STALL_WARN] === 1,
          },
          controls: { ...simulation.controls },
          store: {
            status: store.status,
            paused: store.paused,
            cameraMode: store.cameraMode,
            useRealTerrain: store.useRealTerrain,
            onGround: store.onGround,
            engineRunning: store.engineRunning,
            stallWarning: store.stallWarning,
            controls: { ...store.controls },
          },
          simPerformance: {
            stepCount: simulation.stepCount,
            worstStepMs: simulation.worstStepMs,
            telemetryRate: simulation.telemetryRate,
          },
          renderStats: window.__renderStats?.() ?? null,
          terrainStats: window.__terrainStats?.() ?? null,
        };
      },

      /**
       * Raycast vertically onto visible terrain tile meshes around the aircraft
       * (or at explicit ENU [dx, dz] offsets) to verify live terrain coverage
       * and absence of missing terrain gaps directly beneath the route.
       */
      probeTerrainAroundAircraft(offsets = [[0, 0], [500, 0], [-500, 0], [0, 500], [0, -500]]) {
        const t = simulation.current;
        const enu = geodeticToEnu(t[T.LAT], t[T.LON], t[T.ALT_MSL], origin);
        const terrainMeshes = [];
        scene.traverse((o) => {
          if (!o.isMesh || !o.visible) return;
          if (o.geometry?.type === 'BufferGeometry' && o.geometry.attributes?.position?.count > 200) {
            terrainMeshes.push(o);
          }
        });

        const ray = new THREE.Raycaster();
        const down = new THREE.Vector3(0, -1, 0);
        const samples = offsets.map(([dx, dz]) => {
          const x = enu.x + dx;
          const z = enu.z + dz;
          ray.set(new THREE.Vector3(x, 6000, z), down);
          const hits = ray.intersectObjects(terrainMeshes, true);
          return {
            dx,
            dz,
            x: +x.toFixed(1),
            z: +z.toFixed(1),
            hit: hits.length > 0,
            yM: hits.length ? +hits[0].point.y.toFixed(2) : null,
          };
        });

        return {
          aircraftEnu: { x: +enu.x.toFixed(1), y: +enu.y.toFixed(1), z: +enu.z.toFixed(1) },
          terrainMeshCount: terrainMeshes.length,
          hits: samples.filter((s) => s.hit).length,
          samples,
        };
      },
    };

    window.__flightTestBridge = bridge;
    return () => {
      // Unmount/re-render must NOT write control values. Release ownership
      // only; whoever is flying keeps their commands.
      releaseOwnedAxes({ neutralise: false });
      delete window.__flightTestBridge;
    };
  }, [scene, originProp]);

  return null;
}
