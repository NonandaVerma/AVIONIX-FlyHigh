/**
 * Zustand store — APPLICATION state and DISCRETE simulation events only.
 *
 * Deliberately contains no continuous telemetry. Altitude, airspeed and attitude
 * change 120 times a second; routing them through here would re-render the React
 * tree at that rate. Renderers read SimulationClient.current inside useFrame.
 * See docs/architecture/simulation-data-flow.md §2.
 */
import { create } from 'zustand';

export const CAMERA_MODES = ['cockpit', 'chase', 'orbit', 'free'];

export const useSimStore = create((set, get) => ({
  // Lifecycle
  status: 'loading', // loading | ready | error
  error: null,
  paused: false,

  // Discrete simulation state, pushed from the worker on edge only
  onGround: true,
  engineRunning: false,
  stallWarning: false,

  // Cockpit control positions that the UI needs to render (commanded values).
  // The authoritative effect of these lives in the worker; these exist so that
  // levers and switches can draw themselves.
  controls: {
    throttle: 0,
    mixture: 1,
    flap: 0,
    parkingBrake: 1,
    magnetos: 0,
    starter: 0,
    elevatorTrim: 0,
  },

  // Application
  cameraMode: 'chase',
  showDebug: true,
  showInstruments: true,
  showPanels: true,
  /**
   * Real tiled terrain + aerial imagery vs the procedural fallback.
   * On by default; `T` toggles it. The fallback stays available because the
   * real terrain depends on two external tile services.
   */
  useRealTerrain: true,

  /**
   * MFD map range in nautical miles — the radius from own-ship to the outer
   * ring. UI state, not aircraft state: it changes what is drawn, never what
   * the aeroplane does.
   */
  mapRangeNm: 2.5,

  setStatus: (status, error = null) => set({ status, error }),
  setPaused: (paused) => set({ paused }),
  setFlag: (key, value) => set({ [key]: value }),
  setControl: (key, value) =>
    set((s) => ({ controls: { ...s.controls, [key]: value } })),
  setCameraMode: (cameraMode) => set({ cameraMode }),
  cycleCamera: () =>
    set((s) => ({
      cameraMode: CAMERA_MODES[(CAMERA_MODES.indexOf(s.cameraMode) + 1) % CAMERA_MODES.length],
    })),
  toggleDebug: () => set((s) => ({ showDebug: !s.showDebug })),
  toggleInstruments: () => set((s) => ({ showInstruments: !s.showInstruments })),
  togglePanels: () => set((s) => ({ showPanels: !s.showPanels })),
  toggleRealTerrain: () => set((s) => ({ useRealTerrain: !s.useRealTerrain })),
  cycleMapRange: (dir) => set((s) => {
    const steps = [1, 2.5, 5, 10, 25, 50];
    const i = steps.indexOf(s.mapRangeNm);
    return { mapRangeNm: steps[Math.max(0, Math.min(steps.length - 1, i + dir))] };
  }),
}));
