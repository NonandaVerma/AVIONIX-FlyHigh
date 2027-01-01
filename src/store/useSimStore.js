/**
 * Zustand store — APPLICATION state and DISCRETE simulation events only.
 *
 * Deliberately contains no continuous telemetry. Altitude, airspeed and attitude
 * change 120 times a second; routing them through here would re-render the React
 * tree at that rate. Renderers read SimulationClient.current inside useFrame.
 * See docs/architecture/simulation-data-flow.md §2.
 */
import { create } from 'zustand';
import { getAirport } from '../environment/airportCatalogue.js';
import { DEFAULT_AIRPORT } from '../environment/airports.js';
import { CONTROL_DEFAULTS } from '../simulation/telemetry.js';

export const CAMERA_MODES = ['cockpit', 'chase', 'orbit', 'free'];

const INITIAL_CONTROLS = {
  throttle: CONTROL_DEFAULTS.throttle,
  mixture: CONTROL_DEFAULTS.mixture,
  flap: CONTROL_DEFAULTS.flap,
  parkingBrake: CONTROL_DEFAULTS.parkingBrake,
  magnetos: CONTROL_DEFAULTS.magnetos,
  starter: CONTROL_DEFAULTS.starter,
  elevatorTrim: CONTROL_DEFAULTS.elevatorTrim,
};

/**
 * Development-only bypass (`?direct=1`) so existing KHAF regression scripts and
 * direct cockpit debugging can enter the simulator without manual card clicks.
 * Compiled out in production builds (`import.meta.env.DEV === false`).
 */
export function isDevDirectBoot() {
  if (!import.meta.env?.DEV || typeof window === 'undefined') return false;
  return new URLSearchParams(window.location.search).get('direct') === '1';
}

/**
 * Which airport a direct boot lands at: `?direct=1&airport=OMDB`.
 *
 * Added so verification scripts can shoot a field other than the default
 * without driving the selection screen. It falls back to the default rather
 * than failing on an unknown ident — a typo in a test URL should produce the
 * usual airport, not a blank simulator that looks like a different bug.
 */
function directBootIcao() {
  if (typeof window === 'undefined') return DEFAULT_AIRPORT.icao;
  const want = new URLSearchParams(window.location.search).get('airport');
  if (!want) return DEFAULT_AIRPORT.icao;
  const icao = want.toUpperCase();
  return getAirport(icao) ? icao : DEFAULT_AIRPORT.icao;
}

const initialDirect = isDevDirectBoot();
const initialIcao = initialDirect ? directBootIcao() : null;

const LANDING_SUBPAGES = new Set(['features', 'aircraft', 'world', 'hardware']);

export function parseLandingPageFromHash() {
  if (typeof window === 'undefined') return 'home';
  const slug = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
  return LANDING_SUBPAGES.has(slug) ? slug : 'home';
}

export const useSimStore = create((set, get) => ({
  // Pre-flight & mid-session airport lifecycle (Phase C / Phase G switching)
  // Stores only the stable ICAO identifier; full record is always resolved via
  // `getAirport()` so no duplicate airport object lives in React state.
  selectedAirportIcao: initialIcao,
  confirmedAirportIcao: initialIcao,
  selectedAircraftId: 'c172s',
  hardwareCardVisible: false,
  landingOpen: !initialDirect,
  landingPage: initialDirect ? 'home' : parseLandingPageFromHash(),
  hasEnteredSimulator: initialDirect,
  selectionOpen: !initialDirect,
  loadGeneration: initialDirect ? 1 : 0,
  airportLoadState: initialDirect
    ? { loadId: 1, stage: 'relocating', detail: null, imageryMode: null }
    : null,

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
  controls: { ...INITIAL_CONTROLS },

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
  enterAirportSelection: () => set({ landingOpen: false }),
  openLanding: () => {
    if (typeof window !== 'undefined' && window.location.hash) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    set({ landingOpen: true, landingPage: 'home' });
  },
  syncLandingPageFromHash: () => {
    const landingPage = parseLandingPageFromHash();
    set((s) => (s.hasEnteredSimulator ? { landingPage } : { landingPage, landingOpen: true }));
  },
  selectAircraft: (selectedAircraftId) => set({ selectedAircraftId: selectedAircraftId || null }),
  setHardwareCardVisible: (v) => set({ hardwareCardVisible: Boolean(v) }),
  selectAirport: (icao) => {
    const resolved = typeof icao === 'string' ? getAirport(icao) : null;
    set({ selectedAirportIcao: resolved ? resolved.icao : null });
  },
  confirmAirport: () => {
    const { selectedAirportIcao, loadGeneration } = get();
    const resolved = selectedAirportIcao ? getAirport(selectedAirportIcao) : null;
    if (!resolved) return null;
    const nextGen = loadGeneration + 1;
    set({
      confirmedAirportIcao: resolved.icao,
      landingOpen: false,
      hasEnteredSimulator: true,
      selectionOpen: false,
      loadGeneration: nextGen,
      status: 'loading',
      error: null,
      paused: false,
      onGround: true,
      engineRunning: false,
      stallWarning: false,
      controls: { ...INITIAL_CONTROLS },
      airportLoadState: { loadId: nextGen, stage: 'relocating', detail: null, imageryMode: null },
    });
    return resolved;
  },
  /** Leave active airport cleanly and return to selection without destroying shared session assets. */
  requestAirportSwitch: () => {
    const { confirmedAirportIcao, selectedAirportIcao, loadGeneration } = get();
    set({
      selectedAirportIcao: confirmedAirportIcao ?? selectedAirportIcao,
      confirmedAirportIcao: null,
      selectionOpen: true,
      loadGeneration: loadGeneration + 1,
      status: 'ready',
      error: null,
      airportLoadState: null,
    });
  },
  /** Atomic select + confirm for programmatic switching / race-safety verification. */
  beginAirportLoad: (icao) => {
    const resolved = typeof icao === 'string' ? getAirport(icao) : null;
    if (!resolved) return null;
    set({ selectedAirportIcao: resolved.icao });
    const airport = get().confirmAirport();
    return airport ? { airport, loadId: get().loadGeneration } : null;
  },
  /** Commit loading progress ONLY if `loadId` still matches the active generation. */
  setAirportLoadStage: (loadId, patch) => {
    const cur = get();
    if (loadId !== cur.loadGeneration) return false;
    set({
      airportLoadState: {
        ...(cur.airportLoadState ?? { loadId }),
        ...patch,
        loadId,
      },
    });
    return true;
  },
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
