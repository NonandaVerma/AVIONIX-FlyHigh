# Flight Simulator — Project Status (Source of Truth)

**Last Reconciled:** 2026-12-14  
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
| **Test Airport & Scenery** | Half Moon Bay Airport (**KHAF**, California, RWY 12/30, `137°T`) with global AWS Terrarium DEM + CONUS USGS NAIP imagery (`RealTerrain.jsx`) aligned via offline EGM96 geoid (`egm96-15.pgm`) |
| **Current Build (`dist/`)** | Current as of `2026-12-11` (`vite build`, 650 modules transformed in 525 ms) |

---

## 2. Technology Stack

- **UI & State:** React 19 (`react`, `react-dom`), JavaScript (ES modules — no TypeScript), Vite 8, Zustand 5 (discrete events & UI toggles only; zero continuous telemetry in React state)
- **3D & Animation:** Three.js (`three` 0.187), React Three Fiber 9 (`@react-three/fiber`), Drei 10 (`@react-three/drei`), GSAP 3, `3d-tiles-renderer` 0.5.4
- **Physics & Audio:** `@0x62/jsbsim-wasm` (`fdm.worker.js` Web Worker), Web Audio API procedural synthesis (`audioManager.js`, zero external sound assets)
- **Weather Data:** Open-Meteo (NOAA GFS / HRRR / DWD ICON output served as point JSON - keyless, CORS-enabled, **free tier non-commercial**) and the NOAA Aviation Weather Center (METAR / TAF / SIGMET - US Government public domain, keyless, reached through a Vite dev proxy because the service sends no CORS header). **No new npm dependency was added for weather.**
- **Automated Verification:** Playwright (`playwright-core` 1.65) + Chromium

---

## 3. Reconciled Phase Completion Status

Status legend: `IMPLEMENTED` · `AUTOMATED VERIFIED` · `MANUALLY VERIFIED` · `PARTIALLY IMPLEMENTED` · `NOT IMPLEMENTED` · `NOT VERIFIED` · `KNOWN ISSUE` · `SUPERSEDED`

| Phase / Track | Scope | Current Status | Verification Basis |
|---|---|---|---|
| **Phase 0: Research & Design** | Stack evaluation, JSBSim WASM & geospatial feasibility, licensing review | `IMPLEMENTED` / Architecture mostly `SUPERSEDED` by `src/` | Phase 0 decisions implemented; see [`ARCHITECTURE.md`](./ARCHITECTURE.md) |
| **Phase 1: Core JSBSim Worker & HUD** | 120 Hz WASM worker, 46-slot `Float64Array` telemetry, six-pack & telemetry UI | `IMPLEMENTED` / `AUTOMATED VERIFIED` | `smoke-test.mjs` (26/26, 2026-12-10), `verify-instruments.mjs` (15/15, 2026-12-10) |
| **Phase 1b–1d: C172S Promotion** | `c172s` IO-360/Clark-Y config, drag calibration, KR wheelbase alignment | `IMPLEMENTED` / `AUTOMATED VERIFIED` (`KNOWN ISSUE`: climb deficit) | `measure-performance.mjs`, `diagnose-climb-power.mjs`, `verify-controller-physics.mjs` (2026-12-10) |
| **Model Swap: KR Exterior & Cockpit** | `cessna_172kr_with_cockpit_ver_iii.glb`, 5 animated control surfaces, prop spin/blur, G1000 screens | `IMPLEMENTED` / `AUTOMATED VERIFIED` | `verify-propeller.mjs` (9/9, 2026-12-10), `perf-cockpit.mjs`, prior KR scripts |
| **Phase 4A: Real Geographical World** | AWS Terrarium DEM, USGS NAIP imagery, EGM96 geoid, verified OurAirports `KHAF` | `PARTIALLY IMPLEMENTED` / `AUTOMATED VERIFIED` (at KHAF) | `validate-coordinates.mjs` (14/14), `validate-terrain-elevation.mjs` (2/2), `probe-tile-404.mjs` (58+139 tiles, 0 errors, 2026-12-10) |
| **Phase 2: Unified Inputs & Systems** | `InputManager.js`, `axisOwnership.js`, `aircraftControls.js`, `electricalFuel.js`, `KeyO` magnetos | `IMPLEMENTED` (with minor write-path exceptions & key collision) | `verify-phase2-controls.mjs` (prior), `verify-instructor.mjs` (`KeyO`, 14/14 on 2026-12-11), `KeyO` startup `MANUALLY VERIFIED` |
| **Phase D: Cockpit Instruments & Trim** | 3D flap lever (`KrFlapLever.jsx`), PFD bugs/baro/FD/turn-rate, MFD EGT/CHT/batt, 3D trim wheel | `IMPLEMENTED` / `AUTOMATED VERIFIED` | `verify-phase-d.mjs` (prior 23-check suite; also exercised in `full-c172s-cockpit-flight`) |
| **Phase E: Radios & GPS Navigation** | `radioState.js` (COM1/NAV1/XPDR), `navigationState.js`, `geo.js`, `navDatabase.json` (128 US airports), `movingMap.js` | `PARTIALLY IMPLEMENTED` / `AUTOMATED VERIFIED` (math & keyboard controls) | `verify-phase-e.mjs` (**38/38 passed twice back-to-back on 2026-12-11**); no bezel UI or RF reception |
| **Phase G: Warnings & Procedural Audio** | 9 live annunciators w/ hysteresis (`warnings.js`), `AnnunciatorPanel.jsx`, 4-bus procedural audio (`audioManager.js`) | `IMPLEMENTED` / `AUTOMATED VERIFIED` / `MANUALLY VERIFIED` | Prior `verify-phase-g.mjs`, `2026-12-10` flight WAV/WebM RMS check; developer `MANUALLY VERIFIED` engine/stall/switch sounds audible |
| **Phase H: State-Verified Checklists** | 9 POH procedures, 53 items (`definitions.js`), strict `checklistEngine.js`, `ChecklistPanel.jsx` | `IMPLEMENTED` / `AUTOMATED VERIFIED` | `verify-phase-h-checklists.mjs` (**14/14 passed on 2026-12-11**); 4 items marked `NOT_SIMULATED` |
| **Four-Zone Cockpit UI Reorg** | Equal 252px left/right rails, bottom-center 2D gauges, bottom-left titlebar + FPS | `IMPLEMENTED` / `AUTOMATED VERIFIED` | `verify-ui-layout.mjs` (**114/114 checks across 3 resolutions on 2026-12-11**) |
| **Instructor Panel (Live Flight Coach)** | Read-only state machine (`instructorEngine.js`), KHAF pattern (`patternRoute.js`), instant 150 ms banner + chimes (`InstructorPanel.jsx`) | `IMPLEMENTED` / `AUTOMATED VERIFIED` / `MANUALLY VERIFIED` | `verify-instructor.mjs` (**14/14 passed on 2026-12-11** after TTS removal); developer `MANUALLY VERIFIED` flying using live banners |
| **Phase F: Cockpit Lighting, Pitot, Cabin Env, Breakers** | Aircraft lights, pitot heat, cabin heat/defrost, alt static, circuit breakers | `NOT IMPLEMENTED` | Zero implementation in `src/` |
| **Weather, Autopilot, IFR Signals, ATC, Traffic, Global World** | Wind/turbulence/METAR, coupled AP, VOR/ILS/procedures, ATC/voice, ADS-B/AI traffic, global airport loader | `NOT IMPLEMENTED` | Zero production implementation in `src/` (only test-only flight controller in `scripts/flight-test/`) |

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

1. **Weather Is Verified at One Airport Only (`KHAF`):** The engine is architecturally global and accepts arbitrary coordinates, but **global coverage has NOT been verified** - only KHAF has been flown, so no claim of worldwide accuracy is made. Historical weather is not implemented (and is explicitly refused rather than faked); TAF and SIGMET are fetched and parsed but were never exercised against live advisory data; non-standard lapse rates cannot be reproduced through JSBSim's atmosphere; vertical wind is always zero; and no cockpit altimeter can yet be set to the live QNH.
2. **Known Defects & Calibration Mismatches:**
   - `BracketLeft` (`[`) / `BracketRight` (`]`) keybinding collision between MFD zoom (`keyBindings.js`) and pilot glance (`CameraRig.jsx`).
   - Standby & 2D altimeters ignore `avionicsState.baroInHg`; 2D/standby ASI & fuel gauge retain C172P limits (`sixPack.js`).
   - `ControlStrip.jsx` & `KrControls.jsx` (parking brake) bypass `aircraftControls.js`.
   - `c172s` produces `121.6 hp` of `180 hp` at `2,000 ft` (`498 fpm` vs POH `730 fpm`, `-32%`).
   - Asset `ATTRIBUTION.txt` still lists deleted `plane.glb`/`cockpit.glb`, and KR GLB Sketchfab licence confirmation is unverified.
3. **No IFR Radio Navigation, Coupled Autopilot, or ATC/Traffic:** `radioState.js` tunes frequencies only; there is no VOR/ILS/DME reception, COM/NAV audio routing, procedures, autopilot servos in `src/`, ATC, or traffic surveillance.
4. **Single-Airport Scope (`KHAF`):** Local ENU projection without origin rebasing, US-only NAIP imagery fallback missing outside CONUS, flat FDM runway elevation (`66 ft`), unused `TileFlatteningPlugin`, and hardcoded `KHAF` startup/map rendering.

**Recommended Next Phase (see [`DEVELOPMENT_ROADMAP.md`](./DEVELOPMENT_ROADMAP.md)):**  
**Phase I-Next (remainder): Correctness Stabilization.** The atmospheric weather half of this phase was delivered and verified on `2026-12-14`. What remains is the concrete defect list: `sixPack.js` baro/limits, the `Bracket` keybinding collision, the `ControlStrip.jsx` / `KrControls.jsx` control-path bypass, and the asset attribution cleanup. A **Kollsman altimeter subscale** is now the highest-value weather follow-on - JSBSim already receives the live QNH, but no cockpit instrument can be set to it.
