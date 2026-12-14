# Current Architecture Reference

**Last Reconciled:** 2026-12-14  
**Status:** Authoritative documentation of the implemented codebase in [`src/`](src/) and [`public/`](public/). *(Supersedes early Phase 0 `Status: proposed` architecture docs in `docs/architecture/`.)*

---

## 1. Core Architectural Invariants

1. **Worker-Authoritative Physics:** JSBSim WASM executes exclusively in a dedicated module Web Worker ([`src/simulation/workers/fdm.worker.js`](src/simulation/workers/fdm.worker.js)) at a fixed **120 Hz** (`DT = 1/120`, `MAX_CATCHUP_MS = 250 ms`). The Three.js renderer never computes physics or feeds mesh transforms back into JSBSim.
2. **Zero Continuous Telemetry in React/Zustand:** Telemetry crosses from worker to main thread in a transferable **46-slot `Float64Array`** in SI units ([`src/simulation/telemetry.js`](src/simulation/telemetry.js)). [`SimulationClient`](src/simulation/runtime/SimulationClient.js) interpolates `latest`/`previous` snapshots into `client.current`. Renderers, gauges, checklists, audio, and the instructor read `simulation.current` via `useFrame` or timers without triggering React re-renders. [`useSimStore`](src/store/useSimStore.js) holds only UI preferences, commanded UI state, and edge-triggered discrete flags (`onGround`, `engineRunning`, `stallWarning`).
3. **Single Control Intent vs Actuated Telemetry:** Cockpit actuators write commands cleanly via [`aircraftControls.js`](src/controls/aircraftControls.js) → `simulation.setControls()`, while 3D surfaces, needles, and switches read back **actual** telemetry (`T.*`) where JSBSim exposes it (`ELEVATOR_POS`, `AILERON_POS`, `RUDDER_POS`, `FLAP_POS`, `THROTTLE_POS`, `MASTER_ON`, `BUS_VOLTS`, etc.).
4. **Pure JavaScript + Zero-Cost Open Assets:** Built in standard JS/JSX with Vite, R3F, Three.js, Drei, Zustand, GSAP, `3d-tiles-renderer`, Web Audio API, and public-domain/open aviation/geospatial datasets.

---

## 2. Directory & Module Architecture

```text
public/
├─ wasm/jsbsim_wasm.{mjs,wasm}          # @0x62/jsbsim-wasm C++ FDM binary
├─ aircraft-configs/
│  ├─ aircraft/c172s/{c172s,reset00,reset01}.xml   # Production default (180 hp IO-360, 56 gal, 1680 lb)
│  ├─ aircraft/c172p/...                           # Legacy regression baseline (?aircraft=c172p)
│  └─ engine/{engIO360C,prop_Clark_Y7570,eng_io320,prop_75in2f}.xml
├─ models/aircraft/cessna-172/
│  └─ cessna_172kr_with_cockpit_ver_iii.glb        # Single GLB for exterior & cockpit (3.55 MB)
└─ geoid/egm96-15.pgm                              # Offline NGA EGM96 geoid undulation grid

src/
├─ weather/                            # Weather & atmospheric environment engine (2026-12-14)
│  ├─ constants.js                     # ISA constants, unit conversions, QUALITY vocabulary, tuning policy
│  ├─ atmosphere.js                    # ISA, density/pressure altitude, humidity, JSBSim bias fit
│  ├─ windField.js                     # THE wind convention boundary: from-direction <-> u/v vector, NED
│  ├─ weatherCache.js                  # TTL, in-flight dedupe, stale-serve, failure backoff, LRU
│  ├─ weatherTimeManager.js            # SIM time -> valid UTC instant; live/forecast; historical REFUSED
│  ├─ globalWeatherGrid.js             # 0.5 deg lattice, bilinear weights, antimeridian, pole clamp
│  ├─ weatherInterpolator.js           # time -> vertical -> horizontal; ISA fallback
│  ├─ weatherHazards.js                # ISSUED / MODELLED / DERIVED hazard rules, flight categories
│  ├─ weatherEngine.js                 # 1 Hz orchestrator; builds the JSBSim environment + UI snapshot
│  ├─ weatherRuntime.js                # Single app instance; binds telemetry in, environment out
│  ├─ weatherAdvisor.js                # Instructor advisories: hysteresis, family dedupe, repeat gate
│  ├─ weatherVisualModel.js            # PURE weather -> visual targets (testable, no Three.js)
│  ├─ WeatherVisuals.jsx               # Sky, lights, fog, cloud decks, precipitation (R3F)
│  ├─ WeatherPanel.jsx                 # Left-rail weather card with per-row data-quality tags
│  └─ providers/
│     ├─ openMeteoProvider.js          # Global model (NOAA GFS/HRRR, DWD ICON) as point JSON
│     └─ aviationWeatherProvider.js    # NOAA METAR / TAF / SIGMET via the /api/awc dev proxy
├─ simulation/
│  ├─ workers/fdm.worker.js               # 120 Hz JSBSim WASM loop, systems gating, edge events
│  ├─ systems/electricalFuel.js           # 24V batt, 28V alt (>1000 RPM), starter/avionics/fuel-valve gating
│  ├─ systems/warnings.js                 # 9 hysteresis-latched WARNING/CAUTION conditions
│  ├─ telemetry.js                        # 46-slot Float64Array schema T, CONTROL_DEFAULTS, TELEMETRY_SOURCES
│  └─ runtime/SimulationClient.js         # Worker lifecycle, snapshot lerp/slerp, control queue flush
├─ controls/
│  ├─ keyBindings.js                      # Physical KeyboardEvent.code maps, EXPO 0.65, AUTHORITY limits
│  ├─ InputManager.js                     # Continuous hold/spring integration & one-shot key actions
│  ├─ axisOwnership.js                    # Arbitrates elevator/aileron/rudder between kbd, sliders, 3D yoke, tests
│  ├─ aircraftControls.js                 # Unified control writer (useSimStore + SimulationClient)
│  └─ useKeyboardControls.js              # Attaches InputManager window listeners
├─ aircraft/
│  ├─ Aircraft.jsx                        # geodeticToEnu() pose + YXZ Euler attitude placement
│  ├─ KrAircraftModel.jsx                 # Exterior GLB wrapper animating 5 hinged surfaces & prop blur
│  ├─ krExteriorConfig.js                 # KR_SCALE (wheelbase 0.8438), KR_OFFSET, KR_SURFACES hinges
│  └─ propellerSpin.js                    # Anti-aliased RPM->rate curve & blade/disc opacity crossfade
├─ cockpit/
│  ├─ Cockpit.jsx                         # Hosts KrCockpit & 3D stall warning box (plus dead !KR_COCKPIT code)
│  ├─ KrCockpit.jsx & krParts.js          # Loads KR GLB once, merges static meshes (241 -> 39), binds live nodes
│  ├─ KrLive.jsx                          # 20 Hz PFD/MFD CanvasTextures, 15 Hz standby dials, yoke/pedals/trim/plungers
│  ├─ KrControls.jsx                      # Invisible raycast proxies for yoke, throttle, mixture, park brake, ignition
│  ├─ KrSwitches.jsx                      # 3D Battery Master, Alternator, Avionics, Fuel Selector, Magnetos rotaries/rockers
│  ├─ KrFlapLever.jsx                     # 3D 4-detent flap selector animated from actual T.FLAP_POS
│  └─ controlBindings.js                  # COCKPIT_CONTROLS specs, runStartSequence(), shutdownEngine()
├─ instruments/
│  ├─ avionicsState.js                    # Baro Kollsman (28.10–31.00 inHg), HDG/ALT bugs, proportional FD law
│  ├─ glassDisplays.js                    # G1000-style PFD & MFD engine/map canvas renderers (original code)
│  ├─ movingMap.js                        # Track-up local projection MFD map (ranges 1–50 NM)
│  ├─ sixPack.js & dialRenderer.js        # Canvas dials for standby 3D bezels & 2D bottom InstrumentPanel
│  ├─ InstrumentPanel.jsx & TelemetryPanel.jsx  # 2D bottom gauge strip & left-rail numeric readouts
│  └─ redrawRate.js                       # Rate limiters (SCREEN_HZ = 20, DIAL_HZ = 15)
├─ navigation/
│  ├─ geo.js                              # Spherical great-circle distance, bearing, legDeviation, wrap360
│  ├─ navDatabase.json                    # 128 US airports & 98 runways (±1.5° around KHAF, OurAirports CC0)
│  ├─ navigationState.js                  # searchNav(), Direct-To, multi-leg FPL, abeam+radius (900 m) sequencing
│  └─ radioState.js                       # Bus-gated COM1/NAV1 standby tuning, transfer, octal XPDR, audio panel state
├─ audio/
│  ├─ audioManager.js                     # Procedural Web Audio graph (4 buses, engine/wind/stall/flap/click/chime)
│  └─ useAircraftAudio.js                 # 20 Hz telemetry/warning polling driving audioManager & state-change clicks
├─ checklists/
│  ├─ definitions.js                      # 9 POH-derived C172S procedures, 53 items, ACTUAL_STATE formatters
│  └─ checklistEngine.js                  # Strict evaluator: notSimulated -> verify(ctx) -> manual ack (never overrides FAIL)
├─ instructor/
│  ├─ patternRoute.js                     # KHAF RWY 12 left/right pattern waypoints (~850 ft MSL, MFD load/clear)
│  └─ instructorEngine.js                 # Read-only CFI state machine emitting 150 ms priority HUD cues
├─ environment/
│  ├─ airports.js                         # KHAF ARP, runway 12/30 endpoints (OurAirports verified), flat 66 ft datum
│  ├─ Airport.jsx & AirportStructures.jsx # Sky shader, 3-point lighting, 3 Cloud billboards, runway & procedural structures
│  ├─ RealTerrain.jsx                     # 3d-tiles-renderer (AWS Terrarium z14 + USGS NAIP z16), ortho ECEF->ENU alignment
│  └─ Terrain.jsx                         # Procedural terrain fallback (toggled by KeyT or loading Suspense)
├─ utils/
│  ├─ units.js                            # Single SI <-> aviation unit boundary & geodeticToEnu()
│  └─ geoid.js                            # Parses public/geoid/egm96-15.pgm, bilinear geoidHeight() lookup
├─ store/useSimStore.js                   # Zustand store for cameraMode, HUD panels, discrete worker flags
├─ camera/CameraRig.jsx                   # cockpit / chase / orbit / free cameras, zoom, head-look
├─ devtools/FlightTestBridge.jsx          # DEV-only window.__flightTestBridge automation seam
└─ app/
   ├─ App.jsx & styles.css                # Four-zone HUD shell & R3F <Canvas> (logarithmicDepthBuffer: true)
   ├─ AnnunciatorPanel.jsx                # Left-rail live warnings + procedural audio mixer UI
   ├─ ChecklistPanel.jsx                  # Left-rail interactive checklist card (350 ms evaluation tick)
   ├─ ControlStrip.jsx & AxisControl.jsx  # Right-rail 2D sliders, detents, START/SHUT DOWN, camera selector
   ├─ KeyboardPanel.jsx                   # Right-rail collapsible binding legend (from KEY_BINDINGS_HELP)
   └─ InstructorPanel.jsx                 # Right-rail CFI card & top-center 150 ms InstructorBanner
```

---

## 3. End-to-End Runtime Data Flows

### 3.1 Flight Control → Physics → Telemetry → Visuals
1. **Input capture:**
   - Keyboard (`useKeyboardControls.js` → `InputManager.js`) integrates axis holds/spring-back (`AXIS_KEYS`, `RATES`, `EXPO`, `AUTHORITY`) and triggers one-shot actions (`ACTION_KEYS`).
   - 2D HUD sliders (`AxisControl.jsx`) and 3D cockpit grabs/switches (`KrControls.jsx`, `KrSwitches.jsx`, `KrFlapLever.jsx`) claim axes via `axisOwnership.js` when active.
   - `aircraftControls.js` writes both `useSimStore` (for React button highlights) and `simulation.setControls()`. *(Known exception: `ControlStrip.jsx` and `KrControls.jsx` parking brake call `setControl` + `simulation.setControls` directly.)*
2. **Worker tick (`fdm.worker.js` at 120 Hz):**
   - `electricalFuel.js` computes `busVolts`, `busAmps`, `batteryCharge`, `avionicsPowered`, `starterAllowed` (`master && busVolts > 18`), and gates `mixture` (`0` when `fuelSelector === 0`).
   - `applyControls()` sends gated commands into JSBSim WASM (`fcs/*`, `propulsion/magneto_cmd`, `propulsion/starter_cmd`).
   - `applyEnvironment()` writes the latest weather into JSBSim's `atmosphere/*` properties. Applied **on message receipt, not per step** — JSBSim rebuilds its whole pressure column whenever `delta-T` or `P-sl-psf` is written.
   - `sdk.run()` steps 6-DOF aerodynamics & `engIO360C` piston propulsion.
   - `snapshot()` fills `Float64Array(55)` in SI (`T.*`), derives `ON_GROUND`, `ENGINE_RUNNING` (`set-running`), `STALL_WARN` (`alpha > 0.227 rad && !onGround`), reads back JSBSim's own atmosphere (`T.WIND_*`, `T.OAT`, `T.AMBIENT_PRESSURE`, `T.AIR_DENSITY`, `T.DENSITY_ALTITUDE`, `T.PRESSURE_ALTITUDE`, `T.SEA_LEVEL_PRESSURE`), emits edge changes (`emitEdges`), and transfers buffer to main thread.
3. **Render frame (`App.jsx` `SimulationDriver` priority `-100`):**
   - `simulation.update()` interpolates `current` between `previous` and `latest` (shortest-angle interpolation on `LAT`, `LON`, `HEADING`, `PITCH`, `BANK`).
   - `simulation.flushControls()` posts dirty control patches to worker.
   - `Aircraft.jsx`, `KrLive.jsx`, `KrSwitches.jsx`, `KrFlapLever.jsx` read `simulation.current` directly inside `useFrame`.

### 3.2 Avionics, Navigation, Audio, Checklists & Instructor
- **PFD/MFD (`KrLive.jsx`):** On each `useFrame`, `GlassScreen` syncs `radios.setPowered(t[T.AVIONICS_ON] > 0.5)` and calls `navigation.sequence(lat, lon)`, then repaints 512×364 `CanvasTexture` surfaces at `20 Hz` (`SCREEN_HZ`).
- **Audio & Annunciators (`useAircraftAudio.js` @ `20 Hz`):** Evaluates `createWarningSystem().update(t)` with hysteresis (`set`/`clear`) and drives `audioManager.update({ rpm, iasKt, stallActive, flapMoving })` + transition `click()` sounds. Publishes `window.__activeWarnings` for `AnnunciatorPanel.jsx` (200 ms poll) and `BEFORE_TAKEOFF/ANNUNCIATORS_CLEAR`.
- **Checklists (`ChecklistPanel.jsx` @ `350 ms`):** Evaluates `checklistEngine.evaluate(activeId, makeContext(simulation.current, simulation.controls))` — automatic `verify(ctx)` results strictly outrank manual acknowledgements.
- **Instructor (`InstructorPanel.jsx` @ `150 ms`):** Calls read-only `instructorEngine.evaluate(simulation.current, simulation.controls)` to display `<InstructorBanner>` at top-center, update the `.right-rail` card, load the 5-waypoint KHAF pattern onto `navigationState` for MFD visualization, and optionally trigger `audio.chime()` on milestone arrivals (no speech synthesis).

### 3.3 Weather & Atmospheric Environment (added `2026-12-14`)

**Direction of flow is one-way and deliberate: weather is an INPUT to the flight model, never a substitute for it.** The engine reads position from JSBSim's own telemetry and writes back only `atmosphere/*` properties. It never touches position, velocity, attitude, lift or drag.

1. **`weatherRuntime.js`** holds the single `WeatherEngine` instance, started from `App.jsx`. `readState()` pulls `LAT`, `LON`, `ALT_MSL`, `ALT_AGL`, `SIM_TIME`, heading and groundspeed from `simulation.current`.
2. **`WeatherEngine.tick()` at 1 Hz** (`ENGINE_TICK_MS`) — **never from a render frame**:
   - `GlobalWeatherGrid.ensure()` loads the four surrounding `0.5 deg` lattice nodes, plus an along-track prefetch cell when groundspeed exceeds 10 kt. Open-Meteo accepts comma-separated coordinates, so **four corners cost one HTTP request**; staying inside a cell costs **zero**.
   - `WeatherCache` enforces TTL, in-flight dedupe, stale-serve on failure, exponential backoff and an LRU bound.
   - `weatherInterpolator.evaluate()` resolves **temporal first (per corner), then vertical (per corner), then horizontal**. That order matters: blending horizontally first would average profiles whose pressure levels sit at different altitudes, smearing the vertical structure before it is used.
   - A nearby METAR (within `50 km` and `2 h`) is blended into the surface layer with a weight that falls to zero at that distance and at `600 m` AGL. The **QNH is taken outright**, because an altimeter setting is sea-level-reduced and valid over a wide area by construction.
   - `weatherHazards.assessHazards()` classifies every hazard as `ISSUED`, `MODELLED` or `DERIVED`.
3. **Output A — JSBSim** (`simulation.setEnvironment()` -> worker `environment` message, rate-limited to 2 Hz): wind N/E/D in ft/s local NED, `delta-T` in Rankine, `P-sl-psf`, `RH`, and milspec turbulence type/severity/reference wind. Wind, temperature and pressure are **slew-limited** (`WIND_SLEW_MS2` etc.) so a grid-cell crossing is a meteorological transition rather than a step JSBSim would read as a gust.
4. **Output B — Visuals** (`WeatherVisuals.jsx`): continuous values (fog colour/distances, light intensities) are eased **in place inside `useFrame` with no React involvement**; discrete values (cloud deck count, sky shader parameters) use React state gated on a **quantised signature**, so a flight costs a handful of re-renders rather than thousands.
5. **Output C/D — Panel & Instructor:** `WeatherPanel.jsx` uses the established rAF-and-refs pattern. `weatherAdvisor.js` runs on the Instructor Panel's existing 150 ms tick but writes to its **own slot** — weather advice can never displace a time-critical flight cue such as "rotate".

**Wind convention, stated once and enforced in one file.** `windField.js` is the only place a compass direction becomes a vector. JSBSim's `atmosphere/wind-*-fps` hold the **velocity of the air mass** (the direction air moves TOWARDS), verified against `FGAuxiliary.cpp:158` (`vAeroUVW = vUVW - Tl2b * TotalWindNED`). A wind *from* 270 degrees therefore has a **positive east** component. All interpolation is done on u/v components; compass directions are produced only at the display boundary, because averaging 350 and 010 as numbers yields 180 — the exact opposite direction.

**Data-quality vocabulary, enforced end to end.** Every value carries `OBSERVED` > `FORECAST` > `INTERPOLATED` > `STALE` > `SIMULATED` > `FALLBACK`; a blend takes the **weakest** label. This is what makes it structurally impossible for the UI to present a standard-atmosphere default as an observation.

---

## 4. Coordinate Systems & Geospatial Alignment

- **World Frame:** Three.js right-handed **ENU** centered at `KHAF` ARP (`37.513401° N, -122.500999° W`, `66 ft` = `20.12 m` orthometric), mapped as `x = East`, `y = Up`, `z = South` (`-z = North`).
- **JSBSim → World:** [`geodeticToEnu()`](src/utils/units.js#L55-L63) converts geodetic lat/lon/MSL altitude to local ENU metres using equirectangular tangent approximation (`EARTH_RADIUS_M = 6378137`).
- **3D Tiles Terrain:** [`RealTerrain.jsx`](src/environment/RealTerrain.jsx#L88-L140) computes `toThree * inverse(getEastNorthUpFrame(lat, lon, orthometricM))` so AWS Terrarium orthometric elevations align consistently with JSBSim's `ic/terrain-elevation-ft = 66` and the flat runway plane at `y = 0` (`1.91 m` measured airport offset). `public/geoid/egm96-15.pgm` is loaded and logged (`N = -32.640 m` at KHAF) ready for future true-ellipsoid multi-airport/ECEF transition.

---

## 5. HUD Layout Architecture (Four-Zone Grid)

Defined in [`src/app/App.jsx`](src/app/App.jsx#L198-L231) and [`src/app/styles.css`](src/app/styles.css#L42-L93):
1. **Left Rail (`.left-rail`, fixed `252px`, scrollable):** `TelemetryPanel`, `AnnunciatorPanel` (`ANNUNCIATORS` + `AUDIO` mixer), `ChecklistPanel`.
2. **Right Rail (`.right-rail`, fixed `252px`, scrollable):** `ControlStrip`, `KeyboardPanel`, `InstructorPanel`.
3. **Bottom-Left Status (`.titlebar`):** Aircraft identity, airport/runway (`KHAF · Half Moon Bay · RWY 12/30`), simulation status pill (`loading` / `ready` / `error`), dynamically offset right of the `80px` FPS `Stats` overlay.
4. **Viewport Center:** Top-center `<InstructorBanner>` (replaces `<CockpitHints>` when active) and bottom-center `<InstrumentPanel>` (six-pack gauges visible in non-cockpit views, centered mathematically between equal 252px side rails).
