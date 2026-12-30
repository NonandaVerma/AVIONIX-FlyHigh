/**
 * Application shell.
 *
 * Owns: the simulation lifecycle, the R3F canvas, the HUD overlay.
 * Does NOT own: any aircraft state. That lives in the worker.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Stats } from '@react-three/drei';
import * as THREE from 'three';

import { simulation } from '../simulation/runtime/SimulationClient.js';
import { T } from '../simulation/telemetry.js';
import { useSimStore } from '../store/useSimStore.js';
import { DEFAULT_AIRPORT, originFor, startPositionFor } from '../environment/airports.js';
import { getAirport } from '../environment/airportCatalogue.js';
import { AirportSelectionScreen } from './AirportSelectionScreen.jsx';
import { Airport } from '../environment/Airport.jsx';
import { Aircraft } from '../aircraft/Aircraft.jsx';
import { CameraRig } from '../camera/CameraRig.jsx';
import { TelemetryPanel } from '../instruments/TelemetryPanel.jsx';
import { InstrumentPanel } from '../instruments/InstrumentPanel.jsx';
import { Cockpit } from '../cockpit/Cockpit.jsx';
import { useKeyboardControls } from '../controls/useKeyboardControls.js';
import { runStartSequence, shutdownEngine } from '../cockpit/controlBindings.js';
import { ControlStrip } from './ControlStrip.jsx';
import { RenderStats } from '../devtools/RenderStats.jsx';
import { ShadowPolicy } from '../devtools/ShadowPolicy.jsx';
import { FlightTestBridge } from '../devtools/FlightTestBridge.jsx';
import { AnnunciatorPanel } from './AnnunciatorPanel.jsx';
import { ChecklistPanel } from './ChecklistPanel.jsx';
import { KeyboardPanel } from './KeyboardPanel.jsx';
import { InstructorBanner, InstructorPanel } from './InstructorPanel.jsx';
import { useAircraftAudio } from '../audio/useAircraftAudio.js';
import { startWeather, relocateWeather, stopWeather } from '../weather/weatherRuntime.js';
import { WeatherPanel } from '../weather/WeatherPanel.jsx';
import { HardwarePanel } from './HardwarePanel.jsx';
import { AutopilotPanel } from './AutopilotPanel.jsx';
import { FailuresPanel } from './FailuresPanel.jsx';
import { TimeBar } from './TimeBar.jsx';
import { navigation } from '../navigation/navigationState.js';

// Phase D: Selected airport record drives origin, terrain frame, endpoint-anchored
// runway geometry, and runway-aligned JSBSim spawn. Falls back to DEFAULT_AIRPORT (KHAF)
// only when no explicit selection exists (e.g., dev-only `?direct=1` workflow).

/**
 * Drives the simulation's per-frame work from inside the R3F loop:
 * interpolate the telemetry, then flush queued control changes. Runs before
 * other components' useFrame callbacks by virtue of render priority.
 */
function SimulationDriver({ r3fRef }) {
  const { camera, gl, scene } = useThree();
  useEffect(() => {
    r3fRef.current = { camera, gl, scene };
    // Dev-only handles so automated tests can project cockpit controls to
    // screen coordinates and drag the real mesh rather than guessed pixels.
    if (import.meta.env.DEV) {
      window.__r3fCamera = camera;
      window.__THREE = THREE;
      // Expose the APP's store instance. A test doing its own dynamic import
      // can get a second module instance (Vite HMR query-suffixes URLs), and
      // would then read a different, empty store.
      window.__store = useSimStore;
      window.__r3fRenderer = gl;
      window.__r3fScene = scene;
      window.__T = T;
    }
    return () => {
      if (r3fRef.current?.gl === gl) r3fRef.current = { camera: null, gl: null, scene: null };
    };
  }, [camera, gl, scene, r3fRef]);
  useFrame(() => {
    if (!simulation.ready) return;
    simulation.update();
    simulation.flushControls();
  }, -100);
  return null;
}

/**
 * Carries the cockpit interior with the airframe.
 *
 * Mounted only in cockpit view — the interior is dense geometry with seven
 * live canvas textures, and there is no reason to pay for it while looking at
 * the aircraft from outside. It copies the same pose the aircraft uses, so the
 * cockpit cannot drift away from the airframe it belongs to.
 */
function CockpitRig({ poseRef }) {
  const group = useRef();
  const mode = useSimStore((s) => s.cameraMode);

  useFrame(() => {
    if (!group.current || !poseRef.current) return;
    group.current.position.copy(poseRef.current.position);
    group.current.quaternion.copy(poseRef.current.quaternion);
  });

  if (mode !== 'cockpit') return null;
  return (
    <group ref={group}>
      <Cockpit />
    </group>
  );
}

/**
 * Discoverability. The cockpit interactions were all implemented and none of
 * them were findable — the user had no way to know the view could be dragged
 * or the levers grabbed. Fades out once you have used it.
 */
function CockpitHints() {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const dismiss = () => setSeen(true);
    window.addEventListener('pointerdown', dismiss, { once: true });
    return () => window.removeEventListener('pointerdown', dismiss);
  }, []);
  if (seen) return null;
  return (
    <div className="hints">
      <strong>Cockpit</strong>
      <span>Drag anywhere — look around</span>
      <span><b>W/S A/D Q/E</b> — pitch, roll, rudder</span>
      <span><b>↑/↓</b> throttle · <b>Shift+↑/↓</b> mixture</span>
      <span><b>R/F</b> trim · <b>G</b> flaps · <b>B</b> brakes · <b>P</b> park</span>
      <span><b>M</b> master · <b>I</b> (hold) start · <b>V</b> avionics · <b>N</b> fuel</span>
      <span>Click switches on the panel — single click</span>
      <span>Numpad 2/4/6/8 glance · 5 centre</span>
    </div>
  );
}

function SimulatorSession({ selectedAirport, loadGeneration, selectionOpen }) {
  const activeAirport = selectedAirport ?? null;
  const lastAirportRef = useRef(activeAirport ?? DEFAULT_AIRPORT);
  if (activeAirport) lastAirportRef.current = activeAirport;
  const sceneAirport = activeAirport ?? lastAirportRef.current;

  const origin = useMemo(() => originFor(sceneAirport), [sceneAirport]);
  const spawnPosition = useMemo(
    () => (activeAirport ? startPositionFor(activeAirport) : null),
    [activeAirport],
  );

  const status = useSimStore((s) => s.status);
  const error = useSimStore((s) => s.error);
  const airportLoadState = useSimStore((s) => s.airportLoadState);
  const setStatus = useSimStore((s) => s.setStatus);
  const setFlag = useSimStore((s) => s.setFlag);
  const setAirportLoadStage = useSimStore((s) => s.setAirportLoadStage);
  const requestAirportSwitch = useSimStore((s) => s.requestAirportSwitch);
  const cameraMode = useSimStore((s) => s.cameraMode);
  const showInstruments = useSimStore((s) => s.showInstruments);
  const showPanels = useSimStore((s) => s.showPanels);
  const showDebug = useSimStore((s) => s.showDebug);
  const useRealTerrain = useSimStore((s) => s.useRealTerrain);

  const poseRef = useRef({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion() });
  const r3fRef = useRef({ camera: null, gl: null, scene: null });
  const lastStartedGenRef = useRef(null);
  const [instructorGuidance, setInstructorGuidance] = useState(null);

  useKeyboardControls();
  useAircraftAudio(loadGeneration);

  // Session-lifetime worker & audio/event bindings. Runs once on simulator
  // entry and tears down ONLY when the app itself unmounts — never during
  // airport switches, so JSBSim WASM, aircraft GLB and cockpit GLB stay loaded.
  useEffect(() => {
    const off = simulation.onEvent((event, value) => {
      switch (event) {
        case 'ready':
          setStatus('ready');
          setAirportLoadStage(simulation._currentLoadId, { stage: 'ready' });
          break;
        case 'error':
          setStatus('error', value);
          setAirportLoadStage(simulation._currentLoadId, {
            stage: 'error',
            detail: String(value ?? 'Simulation error'),
          });
          break;
        case 'onGround':
          setFlag('onGround', value);
          break;
        case 'engineRunning':
          setFlag('engineRunning', value);
          break;
        case 'stallWarn':
          setFlag('stallWarning', value);
          break;
        default:
          break;
      }
    });

    if (import.meta.env.DEV) {
      window.__sim = simulation;
      window.__store = useSimStore;
      window.__airportLifecycle = {
        requestSwitch: () => useSimStore.getState().requestAirportSwitch(),
        beginLoad: (icao) => useSimStore.getState().beginAirportLoad(icao),
        getLoadState: () => {
          const s = useSimStore.getState();
          return {
            loadGeneration: s.loadGeneration,
            confirmedAirportIcao: s.confirmedAirportIcao,
            selectionOpen: s.selectionOpen,
            status: s.status,
            airportLoadState: s.airportLoadState,
          };
        },
        getSceneCounts: () => {
          const scene = r3fRef.current?.scene;
          if (!scene) return { runwayGroups: 0, structureGroups: 0, tilesGroups: 0 };
          let runwayGroups = 0;
          let structureGroups = 0;
          let tilesGroups = 0;
          scene.traverse((o) => {
            if (o.name === 'airport-runway-group') runwayGroups++;
            if (o.name === 'airport-structures') structureGroups++;
            if (o.isGroup && o.constructor?.name === 'TilesGroup') tilesGroups++;
          });
          return { runwayGroups, structureGroups, tilesGroups };
        },
        getMemoryInfo: () => {
          const gl = r3fRef.current?.gl;
          if (!gl) return { memory: { geometries: 0, textures: 0 }, render: { calls: 0, triangles: 0 } };
          return {
            memory: {
              geometries: gl.info.memory.geometries,
              textures: gl.info.memory.textures,
            },
            render: {
              calls: gl.info.render.calls,
              triangles: gl.info.render.triangles,
            },
          };
        },
      };
    }
    return () => {
      off();
      stopWeather();
      simulation.dispose();
      if (import.meta.env.DEV) delete window.__airportLifecycle;
    };
  }, [setStatus, setFlag, setAirportLoadStage]);

  // Airport activation & relocation path: pauses worker + stops weather while
  // selection is open, and relocates the existing worker on confirm.
  useEffect(() => {
    if (selectionOpen || !activeAirport || !spawnPosition) {
      simulation.pause();
      stopWeather();
      navigation.reset();
      return undefined;
    }

    if (import.meta.env.DEV) {
      window.__selectedAirport = activeAirport;
      window.__spawnPosition = spawnPosition;
    }

    if (lastStartedGenRef.current === loadGeneration && simulation.worker) {
      simulation.resume();
      return undefined;
    }

    lastStartedGenRef.current = loadGeneration;
    navigation.reset();
    setAirportLoadStage(loadGeneration, {
      stage: 'relocating',
      detail: `Positioning JSBSim at ${activeAirport.icao}...`,
    });

    if (!simulation.worker) {
      simulation.start(spawnPosition, loadGeneration);
      startWeather({
        runwayHeadingDeg: spawnPosition.runwayHeadingDeg,
        airport: activeAirport,
        loadId: loadGeneration,
      });
    } else {
      simulation.relocate(spawnPosition, loadGeneration);
      relocateWeather({
        runwayHeadingDeg: spawnPosition.runwayHeadingDeg,
        airport: activeAirport,
        loadId: loadGeneration,
      });
    }

    return () => {
      // Cancel in-flight weather fetches if superseded before finishing.
      if (useSimStore.getState().loadGeneration !== loadGeneration) {
        stopWeather();
      }
    };
  }, [activeAirport, spawnPosition, loadGeneration, selectionOpen, setAirportLoadStage]);

  const handleTerrainStage = useCallback((patch) => {
    setAirportLoadStage(loadGeneration, patch);
  }, [loadGeneration, setAirportLoadStage]);

  const handleTerrainReady = useCallback(() => {
    setAirportLoadStage(loadGeneration, { stage: 'ready', progressPct: 100, terrainBadge: null });
  }, [loadGeneration, setAirportLoadStage]);

  const handleChangeAirport = useCallback(() => {
    requestAirportSwitch();
  }, [requestAirportSwitch]);

  const onPose = (position, quaternion) => {
    poseRef.current.position.copy(position);
    poseRef.current.quaternion.copy(quaternion);
  };

  return (
    <div className="app">
      <Canvas
        shadows
        camera={{ position: [30, 12, 40], fov: 55, near: 0.5, far: 60000 }}
        gl={{ logarithmicDepthBuffer: true, antialias: true }}
      >
        {/*
          Fog belongs to the SCENE, so it must be declared as a direct child of
          <Canvas>. It used to live inside <Airport>'s <group>, where R3F
          attached it to that group's `fog` property instead — the scene's fog
          stayed null and no atmospheric depth was ever applied. Verified by
          reading scene.fog at runtime: it was null.
        */}
        <fog attach="fog" args={['#aac4d8', 3000, 26000]} />
        <SimulationDriver r3fRef={r3fRef} />
        {activeAirport && !selectionOpen && (
          <Airport
            key={`${activeAirport.icao}:${loadGeneration}`}
            airport={activeAirport}
            origin={origin}
            loadId={loadGeneration}
            onTerrainStage={handleTerrainStage}
            onTerrainReady={handleTerrainReady}
          />
        )}
        <Aircraft origin={origin} onPose={onPose} interiorView={cameraMode === 'cockpit'} />
        <CockpitRig poseRef={poseRef} />
        <CameraRig poseRef={poseRef} resetKey={loadGeneration} />
        {showDebug && <Stats className="r3f-stats" />}
        <ShadowPolicy cameraMode={cameraMode} />
        {import.meta.env.DEV && <RenderStats />}
        {import.meta.env.DEV && <FlightTestBridge origin={origin} />}
      </Canvas>

      {!selectionOpen && (
        <div className={`hud${showPanels ? '' : ' hidden'}`}>
          {/* Airport identity and simulation status. Bottom-left, alongside the
              FPS counter — see `.titlebar` in styles.css. */}
          <header className={`titlebar${showDebug ? ' has-fps' : ''}`}>
            <strong>Cessna 172S</strong>
            <span className="dim">{sceneAirport.icao} · {sceneAirport.name} · RWY {sceneAirport.runway.designator}</span>
            <span className={`pill ${status}`}>{status}</span>
            {useRealTerrain && status === 'ready' && airportLoadState?.terrainBadge && (
              <span
                className={`pill terrain-pill ${airportLoadState.stage === 'offline' ? 'offline' : 'loading'}`}
                data-testid="terrain-pill"
              >
                {airportLoadState.terrainBadge}
              </span>
            )}
            <button
              type="button"
              className="tiny-btn change-airport-btn"
              data-testid="change-airport-btn"
              onClick={handleChangeAirport}
            >
              Change airport
            </button>
          </header>

          {/* Local time and sun state. Bottom-RIGHT, mirroring the titlebar —
              it answers "why is it dark", which the lighting alone cannot. */}
          <TimeBar />

          {cameraMode === 'cockpit' && !instructorGuidance && <CockpitHints />}
          {instructorGuidance && <InstructorBanner guidance={instructorGuidance} />}

          {/* Left rail: readouts and reference. Each panel is its own card and
              the rail scrolls internally, so nothing is clipped off the bottom
              of the viewport when the stack gets tall. */}
          <div className="left-rail">
            <TelemetryPanel />
            {/* Weather telemetry. Sits directly beneath the flight telemetry it
                complements, in the same card style — no new UI region. */}
            <WeatherPanel />
            {/* Annunciators (only when a condition is active) and the audio
                mixer. The 3D stall light on the glareshield is untouched. */}
            <AnnunciatorPanel />
            {/* Procedural checklists, evaluated against actual aircraft state. */}
            <ChecklistPanel key={loadGeneration} />
          </div>

          {/* Right rail: the controls in the upper half, the keyboard
              reference and voice instructor beneath them. */}
          <div className="right-rail">
            <ControlStrip onStartEngine={runStartSequence} onStopEngine={shutdownEngine} />
            {/* External hardware link (Velxio ESP32 over MQTT). Sits with the
                other control surfaces rather than the telemetry readouts, and
                opens no socket until the pilot presses connect. */}
            <AutopilotPanel />
            <FailuresPanel />
            <HardwarePanel />
            <KeyboardPanel />
            <InstructorPanel
              airport={sceneAirport}
              loadGeneration={loadGeneration}
              onGuidanceChange={setInstructorGuidance}
            />
          </div>

          {cameraMode !== 'cockpit' && showInstruments && <InstrumentPanel />}
        </div>
      )}

      {!selectionOpen && status !== 'ready' && (
        <div className="overlay">
          {status === 'error' ? (
            <div className="err overlay-card">
              <h2>Simulation failed to start</h2>
              <pre>{error}</pre>
              <button
                type="button"
                className="tiny-btn"
                data-testid="overlay-change-airport-btn"
                onClick={handleChangeAirport}
              >
                Change airport
              </button>
            </div>
          ) : (
            <div className="overlay-card">
              <div>Loading {sceneAirport.icao} ({sceneAirport.name})…</div>
              {airportLoadState?.detail && (
                <div className="overlay-detail">{airportLoadState.detail}</div>
              )}
              <button
                type="button"
                className="tiny-btn"
                data-testid="overlay-change-airport-btn"
                onClick={handleChangeAirport}
              >
                Change airport
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const selectedAirportIcao = useSimStore((s) => s.selectedAirportIcao);
  const confirmedAirportIcao = useSimStore((s) => s.confirmedAirportIcao);
  const hasEnteredSimulator = useSimStore((s) => s.hasEnteredSimulator);
  const selectionOpen = useSimStore((s) => s.selectionOpen);
  const loadGeneration = useSimStore((s) => s.loadGeneration);
  const selectAirport = useSimStore((s) => s.selectAirport);
  const confirmAirport = useSimStore((s) => s.confirmAirport);

  const confirmedAirport = confirmedAirportIcao ? getAirport(confirmedAirportIcao) : null;

  if (!hasEnteredSimulator) {
    return (
      <AirportSelectionScreen
        selectedIcao={selectedAirportIcao}
        onSelectAirport={selectAirport}
        onConfirm={() => confirmAirport()}
      />
    );
  }

  return (
    <>
      <SimulatorSession
        selectedAirport={confirmedAirport}
        loadGeneration={loadGeneration}
        selectionOpen={selectionOpen}
      />
      {selectionOpen && (
        <AirportSelectionScreen
          selectedIcao={selectedAirportIcao}
          onSelectAirport={selectAirport}
          onConfirm={() => confirmAirport()}
          overlayMode
        />
      )}
    </>
  );
}
