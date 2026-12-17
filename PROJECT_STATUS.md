# Flight Simulator — Project Status (Source of Truth)

**Last Reconciled:** 2026-12-16  
**Project Type:** Browser-based 3D aviation familiarisation and procedural training emulator *(not a certified flight training device or substitute for a real POH/instructor)*  
**Primary Authoritative Docs:** [`PROJECT_STATUS.md`](./PROJECT_STATUS.md) · [`FEATURE_CAPABILITY_MATRIX.md`](./FEATURE_CAPABILITY_MATRIX.md) · [`ARCHITECTURE.md`](./ARCHITECTURE.md) · [`TESTING_AND_VERIFICATION.md`](./TESTING_AND_VERIFICATION.md) · [`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](./KNOWN_ISSUES_AND_TECHNICAL_DEBT.md) · [`DEVELOPMENT_ROADMAP.md`](./DEVELOPMENT_ROADMAP.md) · [`DOCUMENTATION_INDEX.md`](./DOCUMENTATION_INDEX.md)

---

## 1. Executive Summary & Production Baseline

| Dimension | Current Reality (Verified in Source on 2026-12-11) |
|---|---|
| **Production Aircraft** | **Cessna 172S Skyhawk Nav III** (`public/aircraft-configs/aircraft/c172s/c172s.xml`, `engIO360C.xml`, `prop_Clark_Y7570.xml`, `fdm.worker.js:77`) |
| **Legacy / Testing Config** | `c172p` selectable only via `?aircraft=c172p` for regression comparison (`fdm.worker.js:35-45`) — **not** the production aircraft |
| **3D Airframe & Cockpit Asset** | `public/models/aircraft/cessna-172/cessna_172kr_with_cockpit_ver_iii.glb` (`KrAircraftModel.jsx`, `KrCockpit.jsx`); original `plane.glb` and `cockpit.glb` are deleted |
| **Avionics Target** | Original G1000-style PFD/MFD + 3 standby dials (`glassDisplays.js`, `movingMap.js`, `sixPack.js`); **no proprietary Garmin software, firmware, or artwork** |
| **Authoritative Physics** | **JSBSim (`@0x62/jsbsim-wasm`)** running at **120 Hz** inside dedicated Web Worker (`src/simulation/workers/fdm.worker.js`) |
| **Test Airport & Scenery** | Opens on the **Phase C.1 Light-Theme Airport Selection Screen** (`AirportSelectionScreen.jsx`) presenting 4 validated airfields (`KHAF`, `KSQL`, `KPAO`, `EGHI`), reusable **in-session** via `.titlebar` `CHANGE AIRPORT` without page reload (`loadGeneration` + JSBSim worker `relocate` + `TilesRenderer` key disposal). Selecting an airport initialises its **Phase D** local ENU frame, Terrarium DEM, endpoint-derived runway geometry (`runwayGeometry.js`), runway-aligned JSBSim spawn (`spawnConfig.js` + `spawnPosition.js`), active-airport MFD moving map (`movingMap.js`), field-elevation-relative Instructor circuit (`patternRoute.js`), runway `displacementMap` flattening (`-0.15 m`), and coverage-based aerial imagery (`USGS NAIP` `~1 m` inside CONUS; `EOX Sentinel-2 Cloudless 2016` `~10 m` `CC BY 4.0` outside CONUS, or shaded terrain-only fallback). Global multi-runway datasets remain pending. |
| **Current Build (`dist/`)** | Current as of `2026-12-16` (`vite build`, 674 modules transformed in 452 ms) |

---

## 2. Technology Stack

- **UI & State:** React 19 (`react`, `react-dom`), JavaScript (ES modules — no TypeScript), Vite 8, Zustand 5 (discrete events & UI toggles only; zero continuous telemetry in React state)
- **3D & Animation:** Three.js (`three` 0.187), React Three Fiber 9 (`@react-three/fiber`), Drei 10 (`@react-three/drei`), GSAP 3
- **Geospatial:** `3d-tiles-renderer` 0.5.4 (NASA-AMMOS, Apache-2.0) via its R3F bindings, reading **AWS Terrarium** elevation tiles (open data, keyless) with **USGS NAIP** imagery inside CONUS (public domain, keyless, `~1 m`) and **EOX Sentinel-2 cloudless 2016** (`s2cloudless_3857`, `CC BY 4.0`, keyless, `~10 m` — coarser outside CONUS, not photorealistic) elsewhere, plus shaded terrain-only fallback. **There is no CesiumJS and no Cesium ion in this project** — Cesium was evaluated and rejected in Phase 0 on technical grounds (two renderers cannot occlude one another; incompatible depth strategies). Only Cesium's open *data formats* are used, and those need no Cesium runtime. See [`ARCHITECTURE.md`](./ARCHITECTURE.md) §1 invariant 5.
- **Physics & Audio:** `@0x62/jsbsim-wasm` (`fdm.worker.js` Web Worker), Web Audio API procedural synthesis (`audioManager.js`, zero external sound assets)
- **Weather Data:** Open-Meteo (NOAA GFS / HRRR / DWD ICON output served as point JSON - keyless, CORS-enabled, **free tier non-commercial**) and the NOAA Aviation Weather Center (METAR / TAF / SIGMET - US Government public domain, keyless, reached through a Vite proxy - dev and preview alike - because the service sends no CORS header). **No new npm dependency was added for weather.**
- **Automated Verification:** Playwright (`playwright-core` 1.65) + Chromium

---

## 3. Reconciled Phase Completion Status

Status legend: `IMPLEMENTED` · `AUTOMATED VERIFIED` · `MANUALLY VERIFIED` · `PARTIALLY IMPLEMENTED` · `NOT IMPLEMENTED` · `NOT VERIFIED` · `KNOWN ISSUE` · `SUPERSEDED`

| Phase / Track | Scope | Current Status | Verification Basis |
|---|---|---|---|
| **Phase 0: Research & Design** | Stack evaluation, JSBSim WASM & geospatial feasibility, licensing review | `IMPLEMENTED` / Architecture mostly `SUPERSEDED` by `src/` | Phase 0 decisions implemented; see [`ARCHITECTURE.md`](./ARCHITECTURE.md) |
| **Phase 1: Core JSBSim Worker & HUD** | 120 Hz WASM worker, `Float64Array` telemetry (46 slots at Phase 1; **55 since `2026-12-14`** — 9 atmosphere read-backs added by the weather engine), six-pack & telemetry UI | `IMPLEMENTED` / `AUTOMATED VERIFIED` | `smoke-test.mjs` (26/26, 2026-12-10), `verify-instruments.mjs` (15/15, 2026-12-10) |
| **Phase 1b–1d: C172S Promotion** | `c172s` IO-360/Clark-Y config, drag calibration, KR wheelbase alignment | `IMPLEMENTED` / `AUTOMATED VERIFIED` (`KNOWN ISSUE`: climb deficit) | `measure-performance.mjs`, `diagnose-climb-power.mjs`, `verify-controller-physics.mjs` (2026-12-10) |
| **Model Swap: KR Exterior & Cockpit** | `cessna_172kr_with_cockpit_ver_iii.glb`, 5 animated control surfaces, prop spin/blur, G1000 screens | `IMPLEMENTED` / `AUTOMATED VERIFIED` | `verify-propeller.mjs` (9/9, 2026-12-10), `perf-cockpit.mjs`, prior KR scripts |
| **Phase 4A: Real Geographical World** | AWS Terrarium DEM, USGS NAIP imagery, EGM96 geoid, verified OurAirports `KHAF` | `PARTIALLY IMPLEMENTED` / `AUTOMATED VERIFIED` (at KHAF) | `validate-coordinates.mjs` (14/14), `validate-terrain-elevation.mjs` (2/2), `probe-tile-404.mjs` (58+139 tiles, 0 errors, 2026-12-10) |
| **Phase 2: Unified Inputs & Systems** | `InputManager.js`, `axisOwnership.js`, `aircraftControls.js`, `electricalFuel.js`, `KeyO` magnetos | `IMPLEMENTED` (with minor write-path exceptions & key collision) | `verify-phase2-controls.mjs` (prior), `verify-instructor.mjs` (`KeyO`, 14/14 on 2026-12-11), `KeyO` startup `MANUALLY VERIFIED` |
| **Phase D: Cockpit Instruments & Trim** | 3D flap lever (`KrFlapLever.jsx`), PFD bugs/baro/FD/turn-rate, MFD EGT/CHT/batt, 3D trim wheel | `IMPLEMENTED` / `AUTOMATED VERIFIED` | `verify-phase-d.mjs` (prior 23-check suite; also exercised in `full-c172s-cockpit-flight`) |
| **Phase E: Radios & GPS Navigation** | `radioState.js` (COM1/NAV1/XPDR), `navigationState.js`, `geo.js`, `navDatabase.json` (488 airports, 159 runways around KHAF + EGHI), `movingMap.js` | `PARTIALLY IMPLEMENTED` / `AUTOMATED VERIFIED` (math & keyboard controls) | `verify-phase-e.mjs` (**38/38 passed on `2026-12-16`** after shared singleton fix); no bezel UI or RF reception |
| **Phase G: Warnings & Procedural Audio** | 9 live annunciators w/ hysteresis (`warnings.js`), `AnnunciatorPanel.jsx`, 4-bus procedural audio (`audioManager.js`) | `IMPLEMENTED` / `AUTOMATED VERIFIED` / `MANUALLY VERIFIED` | Prior `verify-phase-g.mjs`, `2026-12-10` flight WAV/WebM RMS check; developer `MANUALLY VERIFIED` engine/stall/switch sounds audible |
| **Phase H: State-Verified Checklists** | 9 POH procedures, 53 items (`definitions.js`), strict `checklistEngine.js`, `ChecklistPanel.jsx` | `IMPLEMENTED` / `AUTOMATED VERIFIED` | `verify-phase-h-checklists.mjs` (**14/14 passed on 2026-12-11**); 4 items marked `NOT_SIMULATED` |
| **Four-Zone Cockpit UI Reorg** | Equal 252px left/right rails, bottom-center 2D gauges, bottom-left titlebar + FPS | `IMPLEMENTED` / `AUTOMATED VERIFIED` | `verify-ui-layout.mjs` (**114/114 checks across 3 resolutions on 2026-12-11**) |
| **Instructor Panel (Live Flight Coach)** | Read-only state machine (`instructorEngine.js`), active-airport pattern (`patternRoute.js`, +800 ft AGL), instant 150 ms banner + chimes (`InstructorPanel.jsx`) | `IMPLEMENTED` / `AUTOMATED VERIFIED` / `MANUALLY VERIFIED` | `verify-instructor.mjs` (**14/14 passed on 2026-12-16**); developer `MANUALLY VERIFIED` flying using live banners |
| **Global Weather & Atmospheric Engine** | Position-aware Open-Meteo + NOAA METAR/TAF/SIGMET (`src/weather/`), JSBSim wind/OAT/QNH/turbulence, visuals & advisories | `IMPLEMENTED` / `AUTOMATED VERIFIED` (Stages 0–5; Stage 6 deferred) | `npm run test:weather` (**109/109 offline passed `2026-12-16`**), live/UI/8-pt global suites (**144+ checks**, Stage 6 flown track deferred) |
| **Multi-Airport Phase B: Data Foundation** | `airportCatalogue.js` (`KHAF`, `KSQL`, `KPAO`, `EGHI`), datum + `QUALITY` tags, refactored `airports.js`, parameterised `validate-coordinates.mjs` | `IMPLEMENTED` / `AUTOMATED VERIFIED` (data foundation only; 4 airports) | `npm run test:airport` (`airportCatalogue.test.mjs`, 6 checks), `validate-coordinates.mjs` (all 4 airports passed) |
| **Multi-Airport Phase C / C.1: Airport Selection Interface** | Light-theme [`AirportSelectionScreen.jsx`](src/app/AirportSelectionScreen.jsx), 3D terrain overview JPEGs (`public/images/airports/`, AWS Terrarium + USGS NAIP / EOX Sentinel-2 2024), `Field details` modal, `useSimStore` ICAO contract, `App.jsx` `SimulatorSession` handoff + dev `?direct=1` bypass | `IMPLEMENTED` / `AUTOMATED VERIFIED` (selection UI & handoff only) | `npm run test:airport` (**18/18 passed `2026-12-16`**), `verify-airport-selection.mjs` (**23/23 passed**) |
| **Multi-Airport Phase D: Runway Geometry & Aircraft Spawn** | `runwayGeometry.js` (endpoint-centred ENU strip), `spawnConfig.js` & `spawnPosition.js` (`le`-end lineup off-ARP), `App.jsx` / `Airport.jsx` / `FlightTestBridge.jsx` wired to `selectedAirport` | `IMPLEMENTED` / `AUTOMATED VERIFIED` (fresh session per airport; 4 airports) | `verify-multi-airport-spawn.mjs` (**24/24 passed**) |
| **Multi-Airport Correctness Pass (Post-Phase D)** | Cloud visual render-height decouple (`weatherVisualModel.js`), active-airport MFD (`movingMap.js`), active-airport +800 ft AGL Instructor (`patternRoute.js`, `instructorEngine.js`), decoupled CONUS/EOX `s2cloudless_3857` (~10 m) imagery (`imageryProvider.js`), `displacementMap` runway flattening (`RealTerrain.jsx`), shared `navigationState.js` singleton | `IMPLEMENTED` / `AUTOMATED VERIFIED` | `npm run test:weather` (**113/113**), `npm run test:airport` (**21/21**), `verify-multi-airport-correctness.mjs` (**25/25** across `KHAF`, `KSQL`, `KPAO`, `EGHI`), `verify-instructor.mjs` (**14/14**), `verify-phase-e.mjs` (**38/38**) |
| **Multi-Airport Lifecycle & Switching** | Mid-session `CHANGE AIRPORT` UI, `useSimStore.loadGeneration` + `AbortSignal` stale-commit guards, JSBSim worker `relocate` (keeping WASM/worker/GLBs mounted), `TilesRenderer` / runway / structure unmount disposal, weather/nav/instructor/audio reset | `IMPLEMENTED` / `AUTOMATED VERIFIED` | `verify-airport-switching.mjs` (**48/48** full `KHAF -> KSQL -> KPAO -> EGHI -> KHAF` cycle + stale `KSQL -> EGHI` race test, `2026-12-16`), `npm run test:airport` (**21/21**) |
| **Phase F: Cockpit Lighting, Pitot, Cabin Env, Breakers** | Aircraft lights, pitot heat, cabin heat/defrost, alt static, circuit breakers | `NOT IMPLEMENTED` | Zero implementation in `src/` |
| **Autopilot, IFR Signals, ATC, Traffic, Global Scale** | Coupled AP, VOR/ILS/procedures, ATC/voice, ADS-B/AI traffic, runway edge/PAPI lighting, floating-origin ENU rebasing, global multi-runway dataset | `NOT IMPLEMENTED` | Zero production implementation in `src/` (only test-only flight controller in `scripts/flight-test/`) |

---

## 4. What the Simulator Can Confidently Do Today

1. **Fly Complete VFR Sessions Manually in Real, Live Weather:** Cold-and-dark startup (including pure-keyboard `M` master → `N` fuel → `Shift+↑` mixture → `↑` throttle → `O` magnetos → `I` starter → `V` avionics → `P` parking brake), taxiing with nosewheel steering (`Q/E`), braking (`B`), takeoff, flaps (`0°/10°/20°/30°` with motor lag), pitch trim (`R/F`), climb, turns, approach, landing, rollout, and shutdown.
2. **Enforce Honest System Interlocks:** Turning Master OFF cuts starter cranking and blanks powered avionics/annunciators; closing the fuel valve (`N` → `OFF`) starves the engine to 0 RPM; low battery voltage (< 18 V) inhibits starter cranking.
3. **Operate Live Glass & Standby Instrumentation:** G1000-style PFD (attitude, IAS, baro-adjusted altitude, VSI, heading strip + bug, turn rate, slip ball, passive FD bars, GPS CDI, COM1/NAV1/XPDR readout), MFD (RPM, MAP, oil pressure, EGT, CHT, fuel L/R, volts/amps/battery %, flaps, track-up moving map), and 3 standby/6-pack dials.
4. **Provide Real-Time Procedural Audio & Annunciators:** RPM-tracking engine synthesis, IAS-scaled wind, stall horn, flap motor hum, and system-transition switch clicks (`MANUALLY VERIFIED` audible), paired with hysteresis-latched HUD warning/caution banners.
5. **Evaluate State-Verified Checklists & Real-Time Instructor Cues:** 9 procedures / 53 checklist items where automatically verified items cannot be bypassed manually, plus an interactive read-only Flight Instructor that guides pilots through the KHAF circuit via instant HUD banners (`MANUALLY VERIFIED` by developer) and optional arrival chimes.

6. **Fly in Real, Position-Aware Weather:** A global weather engine evaluates conditions at the aircraft's live latitude, longitude, altitude and simulation time and feeds them to JSBSim as environmental properties - real wind (including crosswind and shear), outside air temperature, QNH and milspec turbulence. The 3D environment (fog, sky, cloud decks, precipitation, lighting), the left-rail weather card and the Instructor Panel are all driven by the same data. **Every displayed value is tagged with how it was derived** (observed / forecast / interpolated / simulated / fallback), and a loss of data renders as an explicit `NO DATA` fallback rather than as plausible-looking weather.

---

## 5. Biggest Remaining Gaps & Current Focus

1. **Weather Coverage & Verification Scope:** Global Open-Meteo fetch + interpolation is verified across 8 distant sites (`verify-weather-global`, 23/23) and live `/wx` METAR selection/fallback is verified across all 4 validated airports (`KHAF`, `KSQL`, `KPAO` via `KNUQ` fallback, and `EGHI`), **but dynamic long-distance cross-country routing (Stage 6) has NOT been flown** — only local sessions at the 4 fields. Historical weather is not implemented (and is explicitly refused rather than faked); TAF and SIGMET are fetched and parsed but were never exercised against live advisory data; non-standard lapse rates cannot be reproduced through JSBSim's atmosphere; vertical wind is always zero; and no cockpit altimeter can yet be set to the live QNH.
2. **Known Defects & Calibration Mismatches:**
   - `BracketLeft` (`[`) / `BracketRight` (`]`) keybinding collision between MFD zoom (`keyBindings.js`) and pilot glance (`CameraRig.jsx`).
   - Standby & 2D altimeters ignore `avionicsState.baroInHg`; 2D/standby ASI & fuel gauge retain C172P limits (`sixPack.js`).
   - `ControlStrip.jsx` & `KrControls.jsx` (parking brake) bypass `aircraftControls.js`.
   - `c172s` produces `121.6 hp` of `180 hp` at `2,000 ft` (`498 fpm` vs POH `730 fpm`, `-32%`).
   - Asset `ATTRIBUTION.txt` still lists deleted `plane.glb`/`cockpit.glb`, and KR GLB Sketchfab licence confirmation is unverified.
3. **No IFR Radio Navigation, Coupled Autopilot, or ATC/Traffic:** `radioState.js` tunes frequencies only; there is no VOR/ILS/DME reception, COM/NAV audio routing, procedures, autopilot servos in `src/`, ATC, or traffic surveillance.
4. **Remaining Multi-Airport Global Scale Gaps (After Lifecycle & Switching):** Phases B–D, the Correctness Pass, and **Airport Switching & Resource Lifecycle** (`verify-airport-switching.mjs`, **48/48**, measured bounded `renderer.info` across `KHAF -> KSQL -> KPAO -> EGHI -> KHAF` + stale `KSQL -> EGHI` race protection) are complete for the 4 validated single-runway airfields (`KHAF`, `KSQL`, `KPAO`, `EGHI`). **Remaining long-distance / global gaps:** floating-origin ENU rebasing for long cross-country routes, global airport catalogue expansion beyond the initial 4 validated fields (including runway-direction choice / parking stands / multi-runway fields), and flown Weather Stage 6 verification.

**Recommended Next Phase (see [`DEVELOPMENT_ROADMAP.md`](./DEVELOPMENT_ROADMAP.md)):**  
**Phase I-Next (remainder): Correctness Stabilization.** The atmospheric weather half of this phase was delivered and verified on `2026-12-14`. What remains is the concrete defect list: `sixPack.js` baro/limits, the `Bracket` keybinding collision, the `ControlStrip.jsx` / `KrControls.jsx` control-path bypass, and the asset attribution cleanup. A **Kollsman altimeter subscale** is now the highest-value weather follow-on - JSBSim already receives the live QNH, but no cockpit instrument can be set to it.
