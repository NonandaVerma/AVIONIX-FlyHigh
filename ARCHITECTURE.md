# Current Architecture Reference

**Last Reconciled:** 2026-12-31  
**Status:** Authoritative documentation of the implemented codebase in [`src/`](src/) and [`public/`](public/). *(Supersedes early Phase 0 `Status: proposed` architecture docs in `docs/architecture/`.)*

---

## 1. Core Architectural Invariants

1. **Worker-Authoritative Physics:** JSBSim WASM executes exclusively in a dedicated module Web Worker ([`src/simulation/workers/fdm.worker.js`](src/simulation/workers/fdm.worker.js)) at a fixed **120 Hz** (`DT = 1/120`, `MAX_CATCHUP_MS = 250 ms`). The Three.js renderer never computes physics or feeds mesh transforms back into JSBSim.
2. **Zero Continuous Telemetry in React/Zustand:** Telemetry crosses from worker to main thread in a transferable **55-slot `Float64Array`** in SI units (46 flight/systems slots plus 9 atmosphere read-backs added by the weather engine on `2026-12-14`) ([`src/simulation/telemetry.js`](src/simulation/telemetry.js)). [`SimulationClient`](src/simulation/runtime/SimulationClient.js) interpolates `latest`/`previous` snapshots into `client.current`. Renderers, gauges, checklists, audio, and the instructor read `simulation.current` via `useFrame` or timers without triggering React re-renders. [`useSimStore`](src/store/useSimStore.js) holds only UI preferences, commanded UI state, and edge-triggered discrete flags (`onGround`, `engineRunning`, `stallWarning`).
3. **Single Control Intent vs Actuated Telemetry:** Cockpit actuators write commands cleanly via [`aircraftControls.js`](src/controls/aircraftControls.js) → `simulation.setControls()`, while 3D surfaces, needles, and switches read back **actual** telemetry (`T.*`) where JSBSim exposes it (`ELEVATOR_POS`, `AILERON_POS`, `RUDDER_POS`, `FLAP_POS`, `THROTTLE_POS`, `MASTER_ON`, `BUS_VOLTS`, etc.).
4. **Pure JavaScript + Zero-Cost Open Assets:** Built in standard JS/JSX with Vite, R3F, Three.js, Drei, Zustand, GSAP, `3d-tiles-renderer`, Web Audio API, and public-domain/open aviation/geospatial datasets.
5. **ONE Renderer, and it is NOT CesiumJS:** All geospatial rendering goes through **Three.js + React Three Fiber**, with [`3d-tiles-renderer`](https://github.com/NASA-AMMOS/3DTilesRendererJS) (NASA-AMMOS, Apache-2.0) supplying the tiled-terrain engine via its R3F bindings. **CesiumJS is not a dependency and has never been one** — there is no `cesium` import anywhere in `src/`, and none in `package.json`. Cesium was evaluated in Phase 0 and deliberately rejected: running Cesium and Three.js together means two renderers that cannot occlude each other, with incompatible depth-buffer strategies ([`docs/research/feasibility-report.md`](docs/research/feasibility-report.md) §2). **Cesium ion is likewise absent**, and must stay absent — it is a metered, token-gated service. What the project *did* adopt is Cesium's open DATA FORMATS (3D Tiles, quantized-mesh), which `3d-tiles-renderer` reads without any Cesium runtime. *(Recorded explicitly because an external specification asserted CesiumJS was part of this stack; it is not, and any instruction to "preserve the CesiumJS integration" should be read as applying to `3d-tiles-renderer`.)*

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
│  ├─ telemetry.js                        # 55-slot Float64Array schema T, CONTROL_DEFAULTS, TELEMETRY_SOURCES, ENVIRONMENT_DEFAULTS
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
│  ├─ movingMap.js                        # Track-up local projection MFD map (ranges 1–50 NM; active airport from store)
│  ├─ sixPack.js & dialRenderer.js        # Canvas dials for standby 3D bezels & 2D bottom InstrumentPanel
│  ├─ InstrumentPanel.jsx & TelemetryPanel.jsx  # 2D bottom gauge strip & left-rail numeric readouts
│  └─ redrawRate.js                       # Rate limiters (SCREEN_HZ = 20, DIAL_HZ = 15)
├─ navigation/
│  ├─ geo.js                              # Spherical great-circle distance, bearing, legDeviation, wrap360
│  ├─ navDatabase.json                    # 488 airports & 159 runways around KHAF & EGHI (OurAirports CC0)
│  ├─ navigationState.js                  # searchNav(), Direct-To, multi-leg FPL, abeam+radius (900 m) sequencing (`__SIM_NAV_STATE` HMR-safe)
│  └─ radioState.js                       # Bus-gated COM1/NAV1 standby tuning, transfer, octal XPDR, audio panel state
├─ audio/
│  ├─ audioManager.js                     # Procedural Web Audio graph (4 buses, engine/wind/stall/flap/click/chime)
│  └─ useAircraftAudio.js                 # 20 Hz telemetry/warning polling driving audioManager & state-change clicks
├─ checklists/
│  ├─ definitions.js                      # 9 POH-derived C172S procedures, 53 items, ACTUAL_STATE formatters
│  └─ checklistEngine.js                  # Strict evaluator: notSimulated -> verify(ctx) -> manual ack (never overrides FAIL)
├─ instructor/
│  ├─ patternRoute.js                     # Active-airport visual circuit waypoints (+800 ft AGL relative to field elevation, MFD load/clear)
│  └─ instructorEngine.js                 # Read-only CFI state machine emitting 150 ms priority HUD cues (disables cleanly if unsupported)
├─ environment/
│  │  # ── Field data & terrain ──────────────────────────────────────────────
│  ├─ airportCatalogue.js                 # Extensible 6-airport OurAirports public-domain catalogue (KHAF/KSQL/KPAO/EGHI/LOWI/OMDB), datum & QUALITY tags
│  ├─ imageryProvider.js                  # Decoupled imagery selection (basemap.at 30 cm AT / USGS ~1 m CONUS / EOX s2cloudless ~10 m global) & probe
│  ├─ runwayGeometry.js                   # Endpoint-derived ENU runway midpoint, vector length, and true heading calculator
│  ├─ spawnConfig.js & spawnPosition.js   # Centralised runway-end lineup config (`le` + offset) & spherical geodesic spawn calculator
│  ├─ airports.js                         # Exports KHAF, DEFAULT_AIRPORT=KHAF, catalogue-driven originFor() & runway-aligned startPositionFor()
│  ├─ osmScenery.js & osmSceneryGeometry.js  # Build-time OSM buildings/taxiways/aprons (ODbL), obstruction lights on tall structures
│  ├─ RealTerrain.jsx                     # 3d-tiles-renderer (AWS Terrarium z14 + decoupled imageryProvider), ortho ECEF->ENU, runway displacementMap flattening
│  ├─ Terrain.jsx                         # Procedural terrain fallback (toggled by KeyT or loading Suspense)
│  │
│  │  # ── Sun & day/night (2026-12-30) — NO external API ────────────────────
│  ├─ solarPosition.js                    # NOAA solar position, refraction, twilight bands, sunrise/sunset/solar noon, local mean time from longitude
│  ├─ daylightModel.js                    # Sun elevation -> `nightness` (0 day, 1 dark) + sky/cloud/ambient multipliers
│  │
│  │  # ── Airfield lighting (2026-12-30/31) ─────────────────────────────────
│  ├─ runwayLighting.js                   # ALL light geometry: edge/threshold/runway-end/centreline/TDZ/MALSR/ALSF-2/REIL/PAPI/taxiway/REL/THL/stop bars; LIRL-MIRL-HIRL; PCL vocabulary
│  ├─ airportLighting.js                  # Per-runway installed equipment keyed `ICAO/designator`, with PUBLISHED/ASSUMED/DISPUTED provenance
│  ├─ lightSprites.js                     # Per-pixel glow textures (canvas gradients band visibly; these do not)
│  ├─ airfieldSigns.js                    # FAA AC 150/5340-18 sign colour code, layout, runway guard-light (wig-wag) phase
│  ├─ cockpitLighting.js                  # Panel/flood/phosphor levels, electrical-bus gating
│  │
│  │  # ── Pilot-controlled lighting ─────────────────────────────────────────
│  ├─ pclController.js                    # 3/5/7 mic clicks in a 5 s window, 15 min timeout from LAST keying, wrong-frequency detection
│  ├─ fieldLighting.js                    # Live runtime; incandescent filament inertia (tau 1.1 s up / 2.4 s down); announcement de-duplication
│  │
│  │  # ── Ground awareness (2026-12-31) ─────────────────────────────────────
│  ├─ groundAwareness.js                  # Surface identification, OSM taxiway naming, holding positions, DIRECTIONAL runway remaining
│  │
│  │  # ── Weather broadcast (2026-12-31) ────────────────────────────────────
│  ├─ atisBroadcast.js                    # ATIS (towered, information letter) vs AWOS (automated, no letter); spoken aviation phraseology
│  ├─ atisRuntime.js                      # Reception gating (tuned + powered), Web Speech, explicit no-loop policy, text always available
│  │
│  │  # ── AI traffic & runway occupancy (2026-12-31) ────────────────────────
│  ├─ trafficEngine.js                    # Kinematic circuit traffic (NO JSBSim per aircraft); self-separation; downwind spacing; seeded
│  ├─ runwayOccupancy.js                  # CLEAR/OCCUPIED/ARRIVING/DEPARTING; REL & THL activation; time-to-threshold arrival gate
│  ├─ trafficRuntime.js                   # THE single occupancy source shared by lights, renderer, ATC and instructor
│  │
│  │  # ── Virtual ATC (2026-12-31) ──────────────────────────────────────────
│  ├─ atcEngine.js                        # Clearance state machine gated on occupancy; CTAF self-announcement; light-gun signals
│  ├─ atcRuntime.js                       # Radio reachability, stop-bar state (default-DENY), transcript, speech
│  │
│  │  # ── Renderers (three.js only; no domain logic) ────────────────────────
│  ├─ Airport.jsx & AirportStructures.jsx # Runway strip, markings, WeatherVisuals, lit windsock, procedural structures
│  ├─ RunwayLightsNight.jsx               # Two-pass halo+core points, PAPI from the AIRCRAFT eye, rabbit, REIL, scintillation; RWSL/stop bars in a SEPARATE non-fading pass
│  ├─ AirfieldSigns.jsx                   # Internally-lit sign panels and alternating guard lamps
│  ├─ TrafficAircraft.jsx                 # Low-poly AI aircraft; red-left/green-right nav, strobes, beacon, landing light
│  └─ LightGun.jsx                        # Tower signal lamp, AIMED at the aircraft, steady or flashing
├─ utils/
│  ├─ units.js                            # Single SI <-> aviation unit boundary & geodeticToEnu()
│  └─ geoid.js                            # Parses public/geoid/egm96-15.pgm, bilinear geoidHeight() lookup
├─ store/useSimStore.js                   # Zustand store for airport selection ICAOs, cameraMode, HUD panels, discrete worker flags, dev `?direct=1` check
├─ camera/CameraRig.jsx                   # cockpit / chase / orbit / free cameras, zoom, head-look
├─ devtools/FlightTestBridge.jsx          # DEV-only window.__flightTestBridge automation seam
└─ app/
   ├─ App.jsx & styles.css                # Entry view switch (AirportSelectionScreen -> SimulatorSession) & four-zone HUD shell (`logarithmicDepthBuffer: true`)
   ├─ AirportSelectionScreen.jsx & .css   # Phase C.1 light-theme 4-card departure picker, Field details dialog & neutral fallback
   ├─ airportSelectionModel.js            # Pure catalogue card builder, imagery source/licence map & honest QUALITY formatters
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
- **Instructor (`InstructorPanel.jsx` @ `150 ms`):** Calls read-only `instructorEngine.evaluate(simulation.current, simulation.controls)` to display `<InstructorBanner>` at top-center, update the `.right-rail` card, load the 5-waypoint active-airport pattern onto `navigationState` for MFD visualization, and optionally trigger `audio.chime()` on milestone arrivals (no speech synthesis).

### 3.3 Weather & Atmospheric Environment (added `2026-12-14`)

**Direction of flow is one-way and deliberate: weather is an INPUT to the flight model, never a substitute for it.** The engine reads position from JSBSim's own telemetry and writes back only `atmosphere/*` properties. It never touches position, velocity, attitude, lift or drag.

1. **`weatherRuntime.js`** holds the single `WeatherEngine` instance, started from `App.jsx` with the active catalogue airport (`startWeather({ runwayHeadingDeg, airport })`). `readState()` pulls `LAT`, `LON`, `ALT_MSL`, `ALT_AGL`, `SIM_TIME`, heading and groundspeed from `simulation.current`.
2. **`WeatherEngine.tick()` at 1 Hz** (`ENGINE_TICK_MS`) — **never from a render frame**:
   - `GlobalWeatherGrid.ensure()` loads the four surrounding `0.5 deg` lattice nodes, plus an along-track prefetch cell when groundspeed exceeds 10 kt. Open-Meteo accepts comma-separated coordinates, so **four corners cost one HTTP request**; staying inside a cell costs **zero**.
   - `WeatherCache` enforces TTL, in-flight dedupe, stale-serve on failure, exponential backoff and an LRU bound.
   - **Aviation weather proxy & query strategy (`/wx` — renamed `2026-12-16` from `/api/awc`):** `vite.config.js` proxies `/wx/*` to `https://aviationweather.gov/api/data/*` (both `server.proxy` and `preview.proxy` share `WEATHER_PROXY`) so `User-Agent` and same-origin headers work without CORS. Renaming from `/api/awc` avoids common ad/privacy blocker `/api/` path heuristics. Within `DEPARTURE_METAR_RADIUS_M` (`25 km`) of the active departure airport, `_nearestApplicableMetar()` queries `/wx/metar?ids=<ICAO>&format=json` (`~350–440 B`, `12 s` timeout). Beyond `25 km`—or if `ids=` returns no fresh in-range station (e.g. a field closed overnight)—it falls back to `/wx/metar?bbox=...&format=json&hours=2` (`~13–14 KB`, `20 s` timeout). On cold start, a single transient timeout performs one immediate retry before entering cache backoff; non-timeout errors (`HTTP 403` / `429` / blocked network errors) surface immediately and distinguish browser-extension interception from confirmed upstream NOAA firewall 403s.
   - `weatherInterpolator.evaluate()` resolves **temporal first (per corner), then vertical (per corner), then horizontal**. That order matters: blending horizontally first would average profiles whose pressure levels sit at different altitudes, smearing the vertical structure before it is used.
   - A nearby METAR (within `50 km` and `2 h`) is blended into the surface layer with a weight that falls to zero at that distance and at `600 m` AGL. The **QNH is taken outright**, because an altimeter setting is sea-level-reduced and valid over a wide area by construction.
   - `weatherHazards.assessHazards()` classifies every hazard as `ISSUED`, `MODELLED` or `DERIVED`.
   - **Reported cloud base vs visual-only render altitude:** Reported `cloud.baseMslM` and `ceilingMslM` come strictly from the model's own per-level cloud cover — the lowest of **9 pressure levels** (1000/975/950/925/900/850/700/600/500 hPa) carrying at least `SIGNIFICANT_COVER_THRESHOLD` (0.25), overridden by METAR layers when present. When neither meets the threshold, `baseMslM` stays **null and the panel shows a dash**, preserving ceiling honesty (`lclHeightM` stays retired). Separately, `visualBaseMslM` (`VISUAL_COVER_THRESHOLD = 0.05`) and `visualCloudRenderBaseMsl()` derive a **visual-only** render height (`cloudRenderBaseMslM`) with documented layer-band AGL fallbacks (`900 / 2800 / 5500 m` AGL) so 3D cloud decks always render whenever `cloudCover >= 0.08`.
   - **Observation status** is always reported (`snapshot.observation`): `APPLIED`, `UNREACHABLE`, `NO_STATION`, `TOO_FAR`, `TOO_OLD`, `NOT_NOW`, `DISABLED` or `NO_MODEL`. A missing observation is the single most important thing the panel can say, because it is exactly when the remaining values are least trustworthy.
3. **Output A — JSBSim** (`simulation.setEnvironment()` -> worker `environment` message, rate-limited to 2 Hz): wind N/E/D in ft/s local NED, `delta-T` in Rankine, `P-sl-psf`, `RH`, and milspec turbulence type/severity/reference wind. Wind, temperature and pressure are **slew-limited** (`WIND_SLEW_MS2` etc.) so a grid-cell crossing is a meteorological transition rather than a step JSBSim would read as a gust.
4. **Output B — Visuals** (`WeatherVisuals.jsx`): continuous values (fog colour/distances, light intensities) are eased **in place inside `useFrame` with no React involvement**; discrete values (cloud deck count, sky shader parameters) use React state gated on a **quantised signature**, so a flight costs a handful of re-renders rather than thousands.
5. **Output C/D — Panel & Instructor:** `WeatherPanel.jsx` uses the established rAF-and-refs pattern. `weatherAdvisor.js` runs on the Instructor Panel's existing 150 ms tick but writes to its **own slot** — weather advice can never displace a time-critical flight cue such as "rotate".

**Wind convention, stated once and enforced in one file.** `windField.js` is the only place a compass direction becomes a vector. JSBSim's `atmosphere/wind-*-fps` hold the **velocity of the air mass** (the direction air moves TOWARDS), verified against `FGAuxiliary.cpp:158` (`vAeroUVW = vUVW - Tl2b * TotalWindNED`). A wind *from* 270 degrees therefore has a **positive east** component. All interpolation is done on u/v components; compass directions are produced only at the display boundary, because averaging 350 and 010 as numbers yields 180 — the exact opposite direction.

**Data-quality vocabulary, enforced end to end.** Every value carries `OBSERVED` > `FORECAST` > `INTERPOLATED` > `STALE` > `SIMULATED` > `FALLBACK`; a blend takes the **weakest** label. This is what makes it structurally impossible for the UI to present a standard-atmosphere default as an observation.

---

### 3.x Airport Operations Flow (lighting, traffic, ATC)

Added 2026-12-30/31. Full reference: [`docs/implementation/airport-operations.md`](docs/implementation/airport-operations.md).

**One clock, one occupancy picture, one place each is advanced.**

```
weather.snapshot.time.validTimeMs + position
        -> solarPosition()  -> elevation / azimuth
        -> daylight()       -> nightness (0 day .. 1 dark)
        -> sky, clouds, ambient, every light on the field
```

```
TrafficAircraft.useFrame  (THE single driver, once per frame)
   |
   +-> radios.setPowered(T.AVIONICS_ON)        # bus state from TELEMETRY, not from a view
   +-> trafficRuntime.tick(now, player)        # advances AI, recomputes occupancy
   |        -> runwayOccupancy(runway, [...AI, PLAYER])
   |              -> CLEAR | OCCUPIED | ARRIVING | DEPARTING
   |              -> relActive() / thlActive()  --> RunwayLightsNight (separate non-fading pass)
   +-> atcRuntime.tick({comMHz, avionicsOn, onGround, onRunway})
            -> radioUp = avionicsOn && tuned-to-tower
            -> radioUp  : atc.review(occupancy)  # cancels stale clearances
            -> !radioUp : lightGunFor(...)       # towered only; logged AND shown
            -> stopBarLit = !(CROSS | LINE_UP_AND_WAIT | TAKEOFF)
```

- **ATC ticks AFTER traffic**, so the controller acts on this frame's
  occupancy. A clearance issued against a stale picture is the whole class of
  error the occupancy gate exists to prevent.
- `trafficRuntime.tick()` and `fieldLighting.tick()` are **idempotent per
  timestamp** — `RunwayLightsNight` mounts once per runway, so a two-runway
  field would otherwise advance the fleet and the filament twice a frame.
- `fieldLighting` is keyed by **airport, not runway**: pilot-controlled
  lighting is one radio receiver on the field, and keying off the designator
  made the two instances at LOWI and OMDB wipe each other's state every frame.

**Invariants worth not rediscovering:**

| Invariant | Why |
|---|---|
| Scene ENU puts **north on negative Z** | Reading `z` as north mirrors taxiways about the field reference point — confidently wrong, not obviously broken |
| `radios.setPowered` must come from **telemetry** | Its only caller was a cockpit *view* component, so in chase view the bus read dead and `tuneCom` silently refused |
| Aiming lights hang off the **landing threshold**, pavement lights off the **pavement end** | Four of six fields are displaced; OMDB 12R by 715 m |
| The player is **traffic** | They occupy a runway exactly as much as anyone else, and spawn on it |
| The player is **not traffic to themselves** | THL, CROSS and LINE_UP all exclude `PLAYER`, or you block your own clearance |
| One glidepath constant | `PAPI_GLIDEPATH_DEG`; a source-level test greps the instructor for a second one |

---

## 4. Coordinate Systems & Geospatial Alignment

- **Phase C/D Entry, In-Session Airport Switching, Runway Geometry & Spawn Frame:** On load (including production `vite preview`, which compiles out dev query flags), `App` renders [`AirportSelectionScreen`](src/app/AirportSelectionScreen.jsx) until a user selects an airport (`useSimStore.selectedAirportIcao`) and confirms (`confirmedAirportIcao`). `App` resolves `getAirport()` and keeps a single `<SimulatorSession>` mounted across switches (`hasEnteredSimulator`), overlaying `.airport-screen.overlay-mode` whenever `selectionOpen` is true (`CHANGE AIRPORT` via `useSimStore.requestAirportSwitch()`). Each switch increments `useSimStore.loadGeneration` (`loadId`) and triggers:
  - **Worker relocation (no WASM reload):** `SimulationClient.start()` keeps its StrictMode idempotent guard (`if (this.worker) return;`), while `SimulationClient.relocate(startPosition, loadId)` posts `'relocate'` to [`fdm.worker.js`](src/simulation/workers/fdm.worker.js), pausing the 120 Hz step loop, clearing cached `environment` back to defaults, re-running `runIc()` + ground settle on the new coordinates, and committing telemetry only when `data.loadId === this._currentLoadId`.
  - **Stale-request & disposal lifecycle:** `loadGeneration` + `AbortController` `signal` flow through `useSimStore.setAirportLoadStage()`, [`imageryProvider.js`](src/environment/imageryProvider.js) `probeImageryProvider()`, [`weatherEngine.js`](src/weather/weatherEngine.js) (`setLoadId`, `cancelPending`, `relocate`, checked after every `await` and before `environment`/`snapshot` commit), and [`weatherRuntime.js`](src/weather/weatherRuntime.js) (`stopWeather()` clears `weather.snapshot = null` immediately on exit). Unmounting `<Airport>` during selection or switching keys (`${airport.icao}:${loadId}:${providerId}`) disposes per-airport `<TilesRenderer>`, `RunwayFlattening` / `displacementMap` overlays, runway geometry, and structures while retaining the JSBSim worker, WebGL `<Canvas>`, aircraft/cockpit GLBs, and EGM96 geoid. `navigationState.reset()`, `advisor.reset()`, `ChecklistPanel` (`key={loadGeneration}`), `CameraRig` (`resetKey`), and `useAircraftAudio` (`resetKey`) clear stale session state while preserving user preferences (`cameraMode`, `showDebug`, `showInstruments`, `showPanels`, `useRealTerrain`, `mapRangeNm`).
  - **ENU, Multi-Runway & Displaced-Threshold Frame:** `SimulatorSession` sets the Three.js right-handed **ENU** frame (`x = East`, `y = Up`, `z = South`) at `origin = originFor(airport)` (`airport.latDeg`, `airport.lonDeg`, `airport.fieldElevationFt` orthometric MSL) for `<RealTerrain>`, `<Airport>`, `<Aircraft>`, and `<FlightTestBridge>`. **Trap — OurAirports endpoint conventions vary per airport:** [`airportCatalogue.js`](src/environment/airportCatalogue.js) detects `ENDPOINT_CONVENTION` per runway (`PHYSICAL_ENDPOINTS` when `|derived - published| <= 20 m` at `KHAF`/`KSQL`/`KPAO`; `DISPLACED_THRESHOLDS` when `|derived + Σdisplaced - published| <= 20 m` at `OMDB`; `DISPUTED` at `EGHI` matching neither). [`computeRunwaysGeometry()`](src/environment/runwayGeometry.js) builds ENU geometry for **all** runways (rendering both `12L/30R` and `12R/30L` at `OMDB`), extending outward by `leExtensionM`/`heExtensionM` on `DISPLACED_THRESHOLDS` runways so full paved asphalt (`~4,353 m` / `~4,450 m`) is drawn while threshold piano-key bars (`RunwayMarkings`) sit at the displaced thresholds. [`startPositionFor()`](src/environment/airports.js) delegates to [`computeAirportSpawn()`](src/environment/spawnPosition.js) + [`AIRPORT_SPAWN_CONFIG`](src/environment/spawnConfig.js) (`12L` deterministic default at `OMDB`, `+60 m` forward of `12L` threshold) and passes `{ latDeg, lonDeg, fieldElevationFt, runwayHeadingDeg }` into `simulation.start()`/`relocate()`. `movingMap.js` renders all airport runways and `RunwayFlattening` in `RealTerrain.jsx` flattens DEM tiles under every runway (`<= fieldElevationM - 0.15 m`). In DEV only (`import.meta.env.DEV`), `/?direct=1` bypasses selection straight into `KHAF`.
- **Titlebar Action:** In `.titlebar` (and `.overlay`), `[data-testid="change-airport-btn"]` (`CHANGE AIRPORT`) triggers `requestAirportSwitch()` without reloading the page.
- **JSBSim → World:** [`geodeticToEnu()`](src/utils/units.js#L55-L63) converts geodetic lat/lon/MSL altitude to local ENU metres using equirectangular tangent approximation (`EARTH_RADIUS_M = 6378137`).
- **3D Tiles Terrain & Runway Flattening:** [`RealTerrain.jsx`](src/environment/RealTerrain.jsx) computes `toThree * inverse(getEastNorthUpFrame(lat, lon, orthometricM))` so AWS Terrarium orthometric elevations align with JSBSim's field elevation and flat runway plane at `y = 0`. Aerial imagery is selected independently of elevation via [`imageryProvider.js`](src/environment/imageryProvider.js) (`USGS NAIP` `~1 m` inside CONUS; verified `EOX Sentinel-2 2016` `s2cloudless_3857` `CC BY 4.0` `~10 m` outside CONUS after probing WMTS capabilities, or shaded terrain-only fallback on probe failure). Because `TerrariumMeshPlugin` stores mesh vertices at `0 m` ellipsoid height and applies elevation via a GPU `displacementMap` (`Float32Array` `grid`) + `sampleGrid()` raycaster (rendering `TileFlatteningPlugin`'s CPU vertex mutations ineffective against DEM bumps), `RunwayFlattening` directly clamps overlapping `displacementMap` texels inside a `>= ±65 m` corridor with a `30 m` cosine shoulder down to `<= fieldElevationM - 0.15 m`. `public/geoid/egm96-15.pgm` is loaded and logged (`N = -32.640 m` at `KHAF`, `+46.685 m` at `EGHI`) ready for future true-ellipsoid ECEF transitions.

---

## 5. HUD Layout Architecture (Four-Zone Grid)

Defined in [`src/app/App.jsx`](src/app/App.jsx#L198-L231) and [`src/app/styles.css`](src/app/styles.css#L42-L93):
1. **Left Rail (`.left-rail`, fixed `252px`, scrollable):** `TelemetryPanel`, `AnnunciatorPanel` (`ANNUNCIATORS` + `AUDIO` mixer), `ChecklistPanel`.
2. **Right Rail (`.right-rail`, fixed `252px`, scrollable):** `ControlStrip`, `KeyboardPanel`, `InstructorPanel`.
3. **Bottom-Left Status (`.titlebar`):** Aircraft identity, active airport/runway (e.g., `KHAF · Half Moon Bay Airport · RWY 12/30`), simulation status pill (`loading` / `ready` / `error`), and `CHANGE AIRPORT` button (`requestAirportSwitch()`), dynamically offset right of the `80px` FPS `Stats` overlay.
4. **Viewport Center:** Top-center `<InstructorBanner>` (replaces `<CockpitHints>` when active) and bottom-center `<InstrumentPanel>` (six-pack gauges visible in non-cockpit views, centered mathematically between equal 252px side rails).
