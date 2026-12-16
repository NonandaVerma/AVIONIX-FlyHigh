# Flight Simulator — Complete Post-Development Forensic Audit

> **Status: Historical Forensic Snapshot (`SUPERSEDED` as of `2026-12-11`).**  
> Captured on `2026-12-10` before Phase G (audio & warnings), Phase H (checklists), four-zone HUD reorganisation, `KeyO` magnetos, `InstructorPanel`, and the `2026-12-11` `dist/` rebuild. Its `2026-12-10` headless/JSBSim/geospatial runtime measurements remain valid baseline evidence; for current project status, see [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md), [`TESTING_AND_VERIFICATION.md`](../../TESTING_AND_VERIFICATION.md), and [`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](../../KNOWN_ISSUES_AND_TECHNICAL_DEBT.md).

**Audit Date:** 2026-12-10  
**Repository:** `d:\Aircraft-simulator-3d`  
**Role:** Independent Technical Audit (Zero code, asset, or config modifications performed)  

**Companion Audit Deliverables:**
- [feature-status-matrix.md](./feature-status-matrix.md) — Exhaustive feature-by-feature classification (Sections A–L)
- [development-phase-assessment.md](./development-phase-assessment.md) — Phase chronology, phase-status table, and current phase
- [real-world-data-audit.md](./real-world-data-audit.md) — External data, hardcoded data, standards, licensing, and global readiness
- [next-development-roadmap.md](./next-development-roadmap.md) — What is achieved vs missing, and dependency-ordered roadmap

---

## 1. Executive Summary

The application is an **operating, JSBSim-WASM-driven 3D Cessna 172S browser flight simulator** anchored at Half Moon Bay Airport (**KHAF**, California, USA). Unlike superficial WebGL prototypes, the simulator enforces a strict thread boundary: **JSBSim (`@0x62/jsbsim-wasm` v1.2.5.dev1)** runs at a fixed **120 Hz** inside a dedicated Web Worker (`src/simulation/workers/fdm.worker.js`), and the Three.js / React Three Fiber renderer consumes interpolated `Float64Array` telemetry (`SimulationClient.js`) without ever computing flight physics or feeding mesh state back into the FDM.

At the same time, this audit establishes clear boundaries between **what genuinely works today** and **what does not yet exist**:

- **Genuinely Working Today:** Full cold-and-dark startup (with electrical master & fuel-valve interlocks), ground taxiing, takeoff, climb, turns, flaps with motor lag, elevator trim, landing, braking, and shutdown on real JSBSim 6-DOF aerodynamics; articulated 3D Cessna 172 exterior & G1000 cockpit (`cessna_172kr_with_cockpit_ver_iii.glb`); live G1000-style PFD/MFD + 3 standby dials; real AWS Terrarium elevation + USGS NAIP aerial imagery aligned to KHAF via EGM96 geoid validation; and regional GPS Direct-To / leg-sequencing math across 128 OurAirports US airports.
- **Key Deficiencies & Discrepancies Uncovered:**
  1. **Aircraft identity mismatch vs original context:** The production flight model is **`c172s`** (180 hp IO-360, promoted in Phase 1d from `c172p`), rendered inside a **`Cessna 172KR`** GLB asset (which visually includes an unused blue constant-speed prop lever), while `c172p` remains selectable via `?aircraft=c172p`.
  2. **Climb performance shortfall:** `c172s` produces **498 fpm** best climb at `2,486 lb` vs POH **730 fpm** (`−32%`), caused by JSBSim piston altitude/MAP lapse delivering `121.6 hp` of `180 hp` at `2,000 ft`.
  3. **Zero implementation of major aviation domains:** **No audio** (`src/audio/` empty), **no weather/wind/turbulence**, **no coupled autopilot in `src/`**, **no VOR/ILS/DME/NDB/IFR procedures**, **no ATC or voice communication**, **no traffic/ADS-B/radar**, **no fault injection**, and **no global airport architecture** (hardcoded `KHAF` origin & US-only NAIP imagery).
  4. **Stale build, docs, and test artifacts:** `dist/` was last built `2026-12-09 13:11` (missing `c172s` XMLs and Phases 2/D/E); `ATTRIBUTION.txt` and `docs/assets/aircraft-assets.md` still document deleted `plane.glb`/`cockpit.glb`; `control-tests.mjs` and `verify-controls.mjs` contain pre-Phase-2 key bindings (`Space`/`ShiftLeft`).

---

## 2. End-to-End Architecture & Traceability Chains

### 2.1 Control & Physics Pipeline (Verified in Source)
```text
User Input (Keyboard InputManager.js / HUD AxisControl.jsx / 3D KrControls.jsx + KrSwitches.jsx + KrFlapLever.jsx)
  └─> axisOwnership.js (claim/release arbitration for elevator, aileron, rudder)
  └─> aircraftControls.js -> SimulationClient.setControls() -> flushControls() per R3F frame
  └─> Web Worker (fdm.worker.js @ 120 Hz fixed step):
        1. systems.step(controls, rpm, DT) [electricalFuel.js] -> gates starter_cmd & mixture-cmd-norm
        2. applyControls() -> sdk.setPropertyValue('fcs/*' / 'propulsion/*')
        3. sdk.run() [JSBSim WASM C++ 6-DOF]
        4. snapshot() -> Float64Array(46) SI telemetry + edge events (onGround, engineRunning, stallWarn)
           [superseded 2026-12-14: 55 slots, +9 atmosphere read-backs]
  └─> SimulationClient.update() (lerp / shortest-angle slerp)
  └─> Renderers (useFrame / rAF, zero React re-renders for continuous data):
        ├─ Aircraft.jsx -> geodeticToEnu() -> root pose + KrAircraftModel.jsx (5 surfaces + prop)
        ├─ KrCockpit.jsx -> KrLive.jsx (20 Hz PFD/MFD canvas, 15 Hz standby dials, yoke/pedals/plungers/trim)
        └─ TelemetryPanel.jsx / InstrumentPanel.jsx (2D HUD)
```

### 2.2 Notable Architectural Exceptions Found
- **Bypassed single-owner path:** `src/app/ControlStrip.jsx:47-50` and `src/cockpit/KrControls.jsx:213-217` call `setControl()` + `simulation.setControls()` directly instead of `src/controls/aircraftControls.js`.
- **Standby vs PFD baro divergence:** `glassDisplays.js:121` applies `indicatedAltitudeFt()` (`avionicsState.baroInHg`), whereas `sixPack.js:159` (`altimeter`) reads raw `T.ALT_MSL` directly—so standby and 2D altimeters disagree with the PFD whenever Kollsman ≠ `29.92"`.
- **Legacy C172P calibration in `sixPack.js`:** `airspeedIndicator` (`sixPack.js:21`) uses C172P V-speeds, and `fuelGauge` (`sixPack.js:358`) divides by `90.7 kg` (200 lb) instead of C172S's `152.4 kg` (336 lb).
- **Dead code in `Cockpit.jsx`:** Lines `615-642` (`PushPullControl`, `FlapLever`, `ParkingBrake`, `MagnetoSwitch`, `Yoke`, `CabinInterior`) plus `LiveGauges` and `PanelProbe` are unreachable behind `const KR_COCKPIT = true`.

---

## 3. Live Test Execution Results (Run During Audit on 2026-12-10)

Every test below was executed unmodified against the existing repository on `2026-12-10`. Browser tests connected to the live Vite dev server on `http://localhost:5173/`.

| # | Test Name & Script | Command Executed | Actual Result | What It Proves | What It Does NOT Prove |
|---|---|---|---|---|---|
| 1 | **JSBSim WASM Smoke Test** (`experiments/jsbsim-poc/smoke-test.mjs`) | `node experiments/jsbsim-poc/smoke-test.mjs` | **PASSED (26/26)** — WASM boot `49 ms`, `0.0121 ms/step` (690× headroom), `145 ms` for 100 s sim time, `0.0061 ms` telemetry read | JSBSim WASM loads cleanly in Node, steps at 120 Hz, responds to engine start & flight controls on `c172p` | Does not test browser Web Worker, 3D rendering, or `c172s` production config |
| 2 | **Coordinate & Datum Validation** (`scripts/validate-coordinates.mjs`) | `node scripts/validate-coordinates.mjs` | **PASSED (14/14)** — KHAF length err `1.2 m`, bearing `137.30°T`, ENU round-trip `0.000001 mm`, EGM96 `N = -32.640 m` vs GEOID18 `-33.062 m` | Geodetic↔ENU math, KHAF runway geometry, EGM96 PGM parsing, and tile index calculation are exact | Does not test runtime tile streaming or JSBSim ground contact |
| 3 | **Terrain Elevation Validation** (`scripts/validate-terrain-elevation.mjs`) | `node scripts/validate-terrain-elevation.mjs` | **PASSED (2/2)** — worst converged DEM residual `6.97 m` vs `32.64 m` datum error; `0.012 m` drift z14→z15 | Terrarium tiles and KHAF elevations are on the same orthometric datum (no 32.6 m geoid bug) | Uses cached sample tiles in `experiments/geo-poc/`; does not test live streaming |
| 4 | **C172S Climb Power Diagnostic** (`scripts/flight-test/diagnose-climb-power.mjs`) | `node scripts/flight-test/diagnose-climb-power.mjs c172s 2000 75 0.02` | **PASSED (exit 0)** — `2486 lb`, `80.3 kt`, `422 fpm`, `2338 RPM`, `22.9 inHg`, **`121.6 hp`** shaft, `L/D = 10.5`, energy balance `31.8 vs 32.7 hp` | Quantifies exact `c172s` power deficit (`121.6 / 180 hp` at 2,000 ft) and proves airframe drag (`L/D 10.5`) is not excessive | Does not test takeoff, landing, or browser UI |
| 5 | **C172S Steady-State Performance** (`scripts/flight-test/measure-performance.mjs`) | `node scripts/flight-test/measure-performance.mjs --fuel=168` | **PASSED (exit 0)** — Best climb **`498.0 fpm` @ `80.1 kt`**, 75% throttle cruise `88.1 kt` @ `2027 RPM`, `Vs1 = 55.9 kt` (`14.9°`), `Vs0 = 49.9 kt` (`14.9°`) | Steady-state `c172s` climb, 75%-throttle cruise, and clean/flap stall envelopes in headless JSBSim | Does not verify 75%-*power* cruise, Vh, or service ceiling |
| 6 | **Headless Closed-Loop Route (`c172s`)** (`scripts/flight-test/verify-controller-physics.mjs`) | `node scripts/flight-test/verify-controller-physics.mjs` | **PASSED (`COMPLETED`)** — start `4.2s`, roll `409 m`, Vr `53.1 kt`, climb `570 fpm`, 5/5 WPs, TD `-107.8 fpm`, centerline `5.9 m`, rollout `236 m`, 0 stalls | End-to-end `c172s` flight physics stability through external PID test harness | Tests test-harness PID, not human UI/keyboard or browser rendering |
| 7 | **Headless Closed-Loop Route (`c172p`)** (`scripts/flight-test/verify-controller-physics.mjs`) | `node scripts/flight-test/verify-controller-physics.mjs --aircraft=c172p --fuel=100` | **PASSED (`COMPLETED`)** — roll `342 m`, climb `1016.5 fpm`, 5/5 WPs, TD `-163.7 fpm`, centerline `-13.7 m`, 0 stalls | Legacy `c172p` baseline remains flyable end-to-end headlessly | Does not explain `flight-test.mjs` real-time Chrome heading failure on `c172p` |
| 8 | **Live Tile Streaming Probe** (`scripts/probe-tile-404.mjs`) | `node scripts/probe-tile-404.mjs` | **PASSED** — `{"terrarium":58,"naip":139,"other":0}`, **`non-200 responses: 0`** | Live AWS Terrarium & USGS NAIP endpoints stream cleanly into Chrome with zero 404s | Tests initial KHAF load only, not extended cross-country streaming |
| 9 | **Instrument Telemetry Sources** (`scripts/verify-instruments.mjs`) | `node scripts/verify-instruments.mjs` | **PASSED (15/15)** — `IAS 93.6 vs TAS 94.1 kt`, `MSL 340 vs AGL 274 ft`, `379 fpm`, `18.7°` bank, `3.63 deg/s`, `2452 RPM`, `0.58 kg` burned, `67.4 psi`, `771 °C` | All live telemetry slots feeding cockpit & HUD gauges reflect real flight physics in Chrome | Asserts `window.__sim.current` values; does not OCR rendered dial pixels |
| 10 | **Propeller & Fuel Cutoff** (`scripts/verify-propeller.mjs`) | `node scripts/verify-propeller.mjs` | **PASSED (9/9)** — `2125 RPM`, exterior `4.3 rev/s`, blade opacity `0.22`, disc `0.10`, cockpit blades animated, `fuelSelector=0` -> `0 RPM` & blades `1.00` opacity | Both exterior & cockpit propellers follow RPM without aliasing, and fuel cutoff genuinely stops the engine | Does not test `LEFT`/`RIGHT` tank split |
| 11 | **Rendering Cost per Camera** (`scripts/perf-cockpit.mjs`) | `node scripts/perf-cockpit.mjs` | **COMPLETED** — Cockpit: `236 draws, 245k tris, 21.0 FPS med (12.3 1% low)`; Chase: `701 draws, 378k tris, 33.4 FPS med`; Orbit: `804 draws, 30.6 FPS`; Free: `780 draws, 34.2 FPS` | Measures actual GPU draw calls & headless Chrome frame rate across all 4 camera modes | Headless software/shared GPU rendering is slower than native hardware; not a feature pass/fail |

*Note on un-executed browser screenshot scripts:* `verify-phase2-controls.mjs`, `verify-phase-d.mjs`, `verify-phase-e.mjs`, `verify-kr-controls.mjs`, `verify-kr-exterior.mjs`, `check-kr-cockpit.mjs`, `verify-axis-controls.mjs`, and `flight-test.mjs` were inspected in full rather than run because they overwrite `.png` assets in `docs/implementation/` (prohibited by Audit Rule 1). Their prior artifacts (`docs/implementation/*.md`, `test-results/cockpit-flight/flight-report.md`, `artifacts/flight-tests/...`) are recorded in context but treated as **prior runs**, not live re-runs. `scripts/flight-test/control-tests.mjs` and `scripts/verify-controls.mjs` contain stale key bindings (`Space`/`ShiftLeft`) and were not run.

---

## 4. Project Maturity Scorecard

| System | Implemented | Tested | Operationally Functional | Real-World Data | Physics-Connected | Actual Maturity |
|---|---|---|---|---|---|---|
| **Aircraft model** | Yes (`c172s` + KR GLB) | Yes (2026-12-10) | Mostly (`-32%` climb deficit) | Partial (AOPA specs + JSBSim `c172r` aero) | Yes (JSBSim 6-DOF) | **Functional Prototype** |
| **3D environment** | Yes (Terrarium + NAIP + fallback) | Yes (2026-12-10) | Visual only (flat FDM) | Yes (Terrarium + NAIP @ KHAF) | No (terrain not fed to FDM) | **Visual Beta (KHAF-scoped)** |
| **Flight dynamics** | Yes (JSBSim 120 Hz worker) | Yes (2026-12-10) | Yes (all basic flight regimes) | Partial (ISA, uncalibrated power lapse) | Core engine | **Mature Core** |
| **Flight controls** | Yes (kbd + HUD + 3D cockpit) | Yes (prior + 2026-12-10) | Yes (no gamepad / diff brakes) | N/A | Yes (all primary + trim/flaps/brakes) | **Mature (minus gamepad)** |
| **Cockpit** | Yes (KR G1000 + standby + switches) | Yes (prior + 2026-12-10) | Yes (minus bezel UI & alt/sixPack baro) | N/A | Yes (reads actual telemetry) | **High Visual/Primary Functional** |
| **Telemetry** | Yes (`Float64Array(46)`; **55 since 2026-12-14**) | Yes (2026-12-10) | Yes | N/A | Yes (worker-authoritative) | **Production-Grade Architecture** |
| **VFR** | Partial | Partial | Visual VFR @ KHAF only | Yes (KHAF terrain/imagery) | No wind/weather | **Early VFR Demonstrator** |
| **IFR** | Minimal (GPS D-> / FD bars) | Partial (Phase E prior) | No (no VOR/ILS/procedures/IMC) | No navaids/procedures | No radio signal physics | **Not Operational** |
| **Airport** | Partial (`KHAF` only) | Partial (`validate-coordinates`) | Visual + basic surface only | Partial (KHAF runway coords; procedural buildings) | Flat ground contact only | **Single-Field Prototype** |
| **Runway** | Yes (`KHAF` 12/30) | Yes (2026-12-10) | Physical takeoff/landing only | Yes (OurAirports endpoints) | Flat `y=0` (0.46% slope omitted) | **Basic Functional** |
| **Taxiing** | Physical movement only | Yes (prior flight tests) | Physical roll/steer/brake only | No real taxiway graph | Yes (nosewheel steer + brakes) | **Physics-Only (No Ground Ops)** |
| **ATC** | **No** | No | No | No | No | **Not Implemented** |
| **Voice communication** | **No** | No | No | No | No | **Not Implemented** |
| **Weather** | ISA default + static clouds | No | No | No | Standard atmosphere only | **Stub / Visual-Only Clouds** |
| **Navigation** | Partial (GPS D->, FPL engine, map) | Partial (Phase E prior) | Direct-To & moving map work | Yes (128 US airports CC0) | Reads live GPS telemetry | **Partial (GPS-only, no bezel UI)** |
| **Autopilot** | **No** (test-harness PID only) | N/A (test harness tested) | No (only passive FD bars in `src/`) | N/A | N/A | **Not Implemented in App** |
| **Failures** | Minimal (fuel cutoff + flat battery) | Partial (`verify-propeller` 2026-12-10) | Only fuel valve & battery drain | N/A | Yes (gates worker inputs) | **Minimal / Early** |
| **Audio** | **No** | No | No | No | No | **Not Implemented** |
| **Radar/traffic** | **No** | No | No | No | No | **Not Implemented** |
| **Global airport support** | **No** | No | No (`KHAF` hardcoded) | US regional box only (128 airports) | Fixed local ENU origin | **Not Implemented** |

---

## 5. Domain-by-Domain Maturity Assessments

1. **Visual Maturity — Good Prototype:** Articulated Cessna 172KR exterior/cockpit, 5 moving surfaces, realistic prop fade/blur, 3-point lighting, scene fog, and real 1–2.4 m/px NAIP + Terrarium terrain at KHAF. Still lacks dynamic gear strut compression, aircraft exterior lights, night/weather visuals, and real airport buildings/taxiways.
2. **Flight Physics Maturity — Strong Core, Incomplete Envelope/Environment:** 120 Hz JSBSim WASM in a Web Worker is rock-solid (`0.012 ms/step`) and reproduces stalls (`Vs1/Vs0` within 4–6%), ground effect, and mixture leaning. Limited by `−32%` climb power deficit (`121.6 hp`), zero wind/turbulence, flat-field terrain assumption, and symmetric fuel drain.
3. **Aircraft Systems Maturity — Honest but Narrow:** `electricalFuel.js` cleanly models 24V battery discharge, 28V alternator charging, 18V starter gating, avionics power gating, and fuel-valve starvation. Left/right tank selection, lighting circuits, pitot heat, vacuum gyros, and fault injection do not exist.
4. **Cockpit Maturity — High for Primary Flight, Partial for G1000:** PFD/MFD, 3 standby dials, yoke, pedals, throttle/mixture plungers, flap lever, trim wheel, and electrical switches work from live telemetry. Missing G1000 bezel/softkey UI for FPL/search/XPDR, audio, CAS warnings, and standby altimeter baro sync.
5. **Airport Maturity — Single-Field Visual Placeholder:** Real `KHAF` runway coordinates and dimensions are wrapped in hardcoded procedural taxiways, hangars, windsock, and decorative lights; zero runway occupancy, signage, PAPI/VASI, or real ground operations.
6. **Aviation Data Maturity — Regional US VFR Seed Only:** Real Terrarium (global), NAIP (US), EGM96 (global), and 128 OurAirports US airports/runways exist; zero navaids, airways, procedures, airspace, METAR/TAF, NOTAM, or global airport loader.
7. **VFR Maturity — Local Daylight VFR Only:** Flyable visually around KHAF with real coastal terrain and a track-up moving map, but lacks wind, variable visibility/weather, VFR airspace/checkpoints, traffic, and audio cues.
8. **IFR Maturity — Essentially Unstarted:** Has attitude/airspeed/altitude/VSI/heading, baro Kollsman on PFD, passive FD bars, and GPS Direct-To CDI. Lacks VOR, ILS, DME, NDB, procedures, holding, charts, IMC, and coupled autopilot.
9. **ATC Maturity — Zero:** Only COM1/XPDR local state variables exist (`radioState.js`); no ATC engine, frequencies database, traffic, or voice/text communication.
10. **Overall Simulation Maturity — Solid Single-Aircraft VFR Flight Physics & Cockpit Baseline:** Roughly an **early-to-mid VFR single-airport demonstrator** with a clean, scalable core architecture, but still missing audio, weather, autopilot, IFR radio navaids, ATC, traffic, and global airport infrastructure.

---

## 6. Direct Answers to the 30 Final Audit Questions

1. **What aircraft are we actually simulating?**  
   **Cessna 172S** (`public/aircraft-configs/aircraft/c172s/c172s.xml`, promoted to default in Phase 1d from `c172p`), using JSBSim's `engIO360C` (180 hp, 360 in³) and `prop_Clark_Y7570` (75 in fixed-pitch). Legacy `c172p` remains loadable via `?aircraft=c172p`.
2. **Is the aircraft's flight model genuinely JSBSim-driven?**  
   **Yes.** JSBSim WASM (`@0x62/jsbsim-wasm`) runs 6-DOF rigid-body dynamics at 120 Hz inside `fdm.worker.js`.
3. **Is its 3D model a genuine aircraft model or procedural geometry?**  
   **A genuine imported 3D GLB model** (`cessna_172kr_with_cockpit_ver_iii.glb`), with small procedural additions only for the 3D flap lever (`KrFlapLever.jsx`), electrical/fuel switches (`KrSwitches.jsx`), stall annunciator (`Cockpit.jsx`), and prop blur disc (`KrAircraftModel.jsx`).
4. **Is the environment based on real geographic data?**  
   **Partially (at KHAF / CONUS).** `RealTerrain.jsx` streams real global AWS Terrarium elevation and US-only USGS NAIP aerial imagery, aligned using a real NGA EGM96 geoid grid and OurAirports `KHAF` coordinates.
5. **Which environment components are hardcoded or procedural?**  
   The runway surface/markings (`Airport.jsx`), parallel taxiway, links, apron, 3 hangars, FBO, static windsock, runway edge lights (`AirportStructures.jsx`), 3 `<Cloud>` billboards, `<Sky>` scattering/sun position, `<fog>`, and the fallback `Terrain.jsx` heightfield.
6. **Are cockpit instruments connected to live simulation data?**  
   **Yes.** PFD, MFD engine strip, moving map, 3 standby dials, and the 2D HUD six-pack/telemetry panel all read live `SimulationClient.current` telemetry. *(Exception: standby/2D altimeters ignore `baroInHg`, and MFD oil temp displays `"not modelled"` because JSBSim outputs `0`.)*
7. **Are all displayed instruments appropriate for the selected aircraft?**  
   **Mostly, with three mismatches:** (a) the 3D cockpit GLB includes a blue **constant-speed propeller lever** (pinned unused) not found on a fixed-pitch 172S; (b) the MFD shows **Manifold Pressure (MAP)**, normally absent on fixed-pitch G1000 172S; (c) `sixPack.js` standby/2D dials still paint **C172P V-speeds** and **200 lb fuel capacity**.
8. **Are all cockpit controls functional?**  
   **All implemented flight/engine/electrical controls are functional** (yoke, pedals via keyboard, throttle, mixture, flaps, trim wheel, parking brake, toe brakes, magnetos, starter, master, alternator, avionics, fuel cutoff). However, **rudder pedals cannot be mouse-dragged**, **blue prop lever is fixed**, **fuel `LEFT/RIGHT` does not switch tanks**, and **lighting/pitot/breakers/audio panel/FPL bezel buttons do not exist**.
9. **Which controls are only visual?**  
   The **blue propeller plunger** (`KrLive.jsx:301`, pinned at `1`), the **static windsock** (`AirportStructures.jsx`), and the **inactive `LEFT`/`RIGHT` tank-feed distinction** on the fuel selector (`electricalFuel.js` only treats `OFF` vs open).
10. **Is the aircraft's electrical, fuel and engine system simulation complete?**  
    **No—partial.** Battery/alternator/master/avionics/starter interlock and fuel-valve cutoff (`OFF`) work; **missing** are per-tank left/right fuel feed, lighting/pitot/breaker loads, oil temperature, vacuum system, and C172S full-rated climb power (`121.6 / 180 hp` @ 2,000 ft).
11. **Is VFR genuinely implemented?**  
    **Partially (local daylight VFR only).** Real terrain/imagery, visual horizon, and GPS moving map support VFR flying around KHAF, but there is no wind, variable visibility, airspace, or traffic.
12. **Is IFR genuinely implemented?**  
    **No.** There is no VOR, ILS, DME, NDB, navaid/procedure database, IMC weather, or coupled autopilot.
13. **Can the aircraft follow published instrument procedures?**  
    **No.** No SIDs, STARs, IAPs, airways, or holding logic exist.
14. **Are runway and airport operations implemented?**  
    **No.** Only physical takeoff/landing on a single flat `KHAF` rectangle exists; no runway occupancy, conflict/incursion detection, or airport ops state.
15. **Is taxiing operationally simulated or just aircraft movement?**  
    **Just physical aircraft movement** (throttle, rudder nosewheel steering, brakes) on an arbitrary procedural taxiway/runway layout with no ground routing, signs, or ATC.
16. **Are airport lights based on actual airport data?**  
    **No.** `RunwayLights` (`AirportStructures.jsx:59-78`) are hardcoded white/blue emissive boxes placed every 60 m with no PAPI/VASI, approach lights, or electrical control.
17. **Is ATC implemented?**  
    **No.**
18. **Does voice communication work in both directions?**  
    **No.** Zero microphone input, speech recognition, or speech synthesis exists.
19. **Are weather conditions connected to actual flight physics?**  
    **No** (beyond JSBSim's default constant 1976 Standard Atmosphere density/pressure lapse). No METAR, rain, icing, or dynamic weather exists.
20. **Is wind and turbulence genuinely simulated?**  
    **No.** Zero wind or turbulence properties are ever written to JSBSim.
21. **Are navigation and autopilot operational?**  
    **Navigation: Partially** (GPS Direct-To, multi-leg math, moving map, and 128 regional airports work, though multi-leg UI is missing; no VOR/ILS). **Autopilot: No** (passive FD bars only in `src/`; PID autopilot exists only in `scripts/flight-test/` test runners).
22. **Are engine failures and emergency procedures simulated?**  
    **Minimally.** Fuel cutoff (`fuelSelector=0`), fuel exhaustion, and battery discharge (`busVolts <= 18`) occur naturally; **no** fault injection, engine fire, overheating, icing, pitot/static blockage, or brake/gear failures exist.
23. **Are sounds connected to actual aircraft states?**  
    **No.** There is **zero audio** in the application (`src/audio/` is empty).
24. **Is radar/traffic based on real data or generated visuals?**  
    **Neither—not implemented.** Zero radar or traffic exists.
25. **Does the application support global airport data?**  
    **No.** Startup, ENU origin, home runway rendering, and nav DB filtering are tied to `KHAF` and 128 US airports within ±1.5°; NAIP imagery is US-only.
26. **What is the latest genuinely completed development phase?**  
    **Phase D (Cockpit Instruments, Avionics Bugs, 3D Flap Lever & Trim Wheel)** following **Phase 1d (C172S Promotion)** and **Phase 2 (Unified Inputs & Electrical/Fuel-Valve Systems)**.
27. **Which phase are we currently in?**  
    **In-progress Phase E (Radios & GPS Navigation) / Pre-Phase F**, where backend radio/navigation state and moving map exist, but bezel UI, audio, CAS warnings, and weather remain unbuilt.
28. **What are the five biggest gaps?**  
    1. **Zero audio & aural warnings** (engine, wind, stall horn).  
    2. **Zero weather, wind, gusts, or turbulence** in JSBSim.  
    3. **No global airport/imagery/floating-origin architecture** (locked to `KHAF` & US-only NAIP).  
    4. **No IFR radio navaids/procedures or coupled autopilot** (no VOR/ILS/SID/STAR/IAP or AP servos in `src/`).  
    5. **No ATC, traffic surveillance, or airport ground-operations topology** (plus the `-32%` C172S climb power shortfall & stale `dist/`).
29. **What should be the next development phase?**  
    **Short Housekeeping Pass** (rebuild `dist/`, fix stale `ATTRIBUTION.txt` & `sixPack.js` baro/fuel discrepancies, fix stale test scripts) followed immediately by **Phase F/G: Web Audio Engine, G1000 CAS Alerts, Cockpit Lighting, and JSBSim Wind/Weather Integration**.
30. **What can we confidently claim the simulator can do TODAY?**  
    Today, the simulator genuinely runs **120 Hz JSBSim 6-DOF C172S physics** in a browser Web Worker; simulates **cold-and-dark electrical/fuel-valve startup**; responds to **simultaneous keyboard, HUD, and 3D cockpit controls**; renders an **articulated 3D exterior & G1000 cockpit** with live telemetry on PFD/MFD/standby dials; streams **real AWS Terrarium elevation & USGS NAIP aerial imagery** accurately aligned at **KHAF**; computes **geodesic GPS Direct-To & moving-map guidance** across 128 nearby California airports; and supports **complete manual VFR flights (taxi, takeoff, climb, cruise, turns, flaps, trim, flare, landing, braking, and shutdown)** in zero-wind daylight conditions.
