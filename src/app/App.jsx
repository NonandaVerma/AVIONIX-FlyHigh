/**
 * Application shell.
 *
 * Owns: the simulation lifecycle, the R3F canvas, the HUD overlay.
 * Does NOT own: any aircraft state. That lives in the worker.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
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
import { startWeather, stopWeather } from '../weather/weatherRuntime.js';
import { WeatherPanel } from '../weather/WeatherPanel.jsx';

// Phase D: Selected airport record drives origin, terrain frame, endpoint-anchored
// runway geometry, and runway-aligned JSBSim spawn. Falls back to DEFAULT_AIRPORT (KHAF)
// only when no explicit selection exists (e.g., dev-only `?direct=1` workflow).

/**
 * Drives the simulation's per-frame work from inside the R3F loop:
 * interpolate the telemetry, then flush queued control changes. Runs before
 * other components' useFrame callbacks by virtue of render priority.
 */
function SimulationDriver() {
  const { camera, gl, scene } = useThree();
  useEffect(() => {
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
  }, [camera, gl, scene]);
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

function SimulatorSession({ selectedAirport }) {
  const airport = selectedAirport ?? DEFAULT_AIRPORT;
  const origin = useMemo(() => originFor(airport), [airport]);
  const spawnPosition = useMemo(() => startPositionFor(airport), [airport]);

  const status = useSimStore((s) => s.status);
  const error = useSimStore((s) => s.error);
  const setStatus = useSimStore((s) => s.setStatus);
  const setFlag = useSimStore((s) => s.setFlag);
  const cameraMode = useSimStore((s) => s.cameraMode);
  const showInstruments = useSimStore((s) => s.showInstruments);
  const showPanels = useSimStore((s) => s.showPanels);
  const showDebug = useSimStore((s) => s.showDebug);

  const poseRef = useRef({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion() });
  const [booted, setBooted] = useState(false);
  const [instructorGuidance, setInstructorGuidance] = useState(null);

  useKeyboardControls();
  useAircraftAudio();

  useEffect(() => {
    const off = simulation.onEvent((event, value) => {
      switch (event) {
        case 'ready':
          setStatus('ready');
          setBooted(true);
          break;
        case 'error':
          setStatus('error', value);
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

    simulation.start(spawnPosition);
    // The weather engine reads the FDM's own telemetry for position and feeds
    // environmental properties back in. It starts immediately and simply
    // produces nothing until the FDM reports ready.
    startWeather({ runwayHeadingDeg: spawnPosition.runwayHeadingDeg, airport });
    // Debug handle for the automated flight tests and the browser console.
    if (import.meta.env.DEV) {
      window.__sim = simulation;
      window.__selectedAirport = airport;
      window.__spawnPosition = spawnPosition;
    }
    return () => { off(); stopWeather(); simulation.dispose(); };
  }, [airport, spawnPosition, setStatus, setFlag]);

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
        <SimulationDriver />
        <Airport airport={airport} origin={origin} />
        <Aircraft origin={origin} onPose={onPose} interiorView={cameraMode === 'cockpit'} />
        <CockpitRig poseRef={poseRef} />
        <CameraRig poseRef={poseRef} />
        {showDebug && <Stats className="r3f-stats" />}
        <ShadowPolicy cameraMode={cameraMode} />
        {import.meta.env.DEV && <RenderStats />}
        {import.meta.env.DEV && <FlightTestBridge origin={origin} />}
      </Canvas>

      <div className={`hud${showPanels ? '' : ' hidden'}`}>
        {/* Airport identity and simulation status. Bottom-left, alongside the
            FPS counter — see `.titlebar` in styles.css. */}
        <header className={`titlebar${showDebug ? ' has-fps' : ''}`}>
          <strong>Cessna 172S</strong>
          <span className="dim">{airport.icao} · {airport.name} · RWY {airport.runway.designator}</span>
          <span className={`pill ${status}`}>{status}</span>
        </header>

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
          <ChecklistPanel />
        </div>

        {/* Right rail: the controls in the upper half, the keyboard
            reference and voice instructor beneath them. */}
        <div className="right-rail">
          <ControlStrip onStartEngine={runStartSequence} onStopEngine={shutdownEngine} />
          <KeyboardPanel />
          <InstructorPanel airport={airport} onGuidanceChange={setInstructorGuidance} />
        </div>

        {cameraMode !== 'cockpit' && showInstruments && <InstrumentPanel />}
      </div>

      {status !== 'ready' && (
        <div className="overlay">
          {status === 'error' ? (
            <div className="err">
              <h2>Simulation failed to start</h2>
              <pre>{error}</pre>
            </div>
          ) : (
            <div>Loading JSBSim and the Cessna 172S…</div>
          )}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const selectedAirportIcao = useSimStore((s) => s.selectedAirportIcao);
  const confirmedAirportIcao = useSimStore((s) => s.confirmedAirportIcao);
  const selectAirport = useSimStore((s) => s.selectAirport);
  const confirmAirport = useSimStore((s) => s.confirmAirport);

  const confirmedAirport = confirmedAirportIcao ? getAirport(confirmedAirportIcao) : null;

  if (!confirmedAirport) {
    return (
      <AirportSelectionScreen
        selectedIcao={selectedAirportIcao}
        onSelectAirport={selectAirport}
        onConfirm={() => confirmAirport()}
      />
    );
  }

  return <SimulatorSession selectedAirport={confirmedAirport} />;
}
