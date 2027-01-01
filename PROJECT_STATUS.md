# Flight Simulator — Project Status (Source of Truth)

**Last Reconciled:** 2027-01-01  
**Project Type:** Browser-based 3D aviation familiarisation and procedural training emulator *(not a certified flight training device or substitute for a real POH/instructor)*  
**Primary Authoritative Docs:** [`README.md`](./README.md) · [`PROJECT_STATUS.md`](./PROJECT_STATUS.md) · [`FEATURE_CAPABILITY_MATRIX.md`](./FEATURE_CAPABILITY_MATRIX.md) · [`ARCHITECTURE.md`](./ARCHITECTURE.md) · [`TESTING_AND_VERIFICATION.md`](./TESTING_AND_VERIFICATION.md) · [`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](./KNOWN_ISSUES_AND_TECHNICAL_DEBT.md) · [`RESOURCES_AND_DATA_SOURCES.md`](./RESOURCES_AND_DATA_SOURCES.md)

---

## 1. Executive Summary & Production Baseline

| Dimension | Current Reality (Verified in Source on 2026-12-11) |
|---|---|
| **Production Aircraft** | **Cessna 172S Skyhawk Nav III** (`public/aircraft-configs/aircraft/c172s/c172s.xml`, `engIO360C.xml`, `prop_Clark_Y7570.xml`, `fdm.worker.js:77`) |
| **Legacy / Testing Config** | `c172p` selectable only via `?aircraft=c172p` for regression comparison (`fdm.worker.js:35-45`) — **not** the production aircraft |
| **3D Airframe & Cockpit Asset** | `public/models/aircraft/cessna-172/cessna_172kr_with_cockpit_ver_iii.glb` (`KrAircraftModel.jsx`, `KrCockpit.jsx`); original `plane.glb` and `cockpit.glb` are deleted |
| **Avionics Target** | Original G1000-style PFD/MFD + 3 standby dials (`glassDisplays.js`, `movingMap.js`, `sixPack.js`); **no proprietary Garmin software, firmware, or artwork** |
| **Authoritative Physics** | **JSBSim (`@0x62/jsbsim-wasm`)** running at **120 Hz** inside dedicated Web Worker (`src/simulation/workers/fdm.worker.js`) |
| **Test Airport & Scenery** | Opens on the **Phase C.1 Light-Theme Airport Selection Screen** (`AirportSelectionScreen.jsx`) presenting **6** validated airfields (`KHAF`, `KSQL`, `KPAO`, `EGHI`, `LOWI`, and multi-runway `OMDB`), reusable **in-session** via `.titlebar` `CHANGE AIRPORT` without page reload (`loadGeneration` + JSBSim worker `relocate` + `TilesRenderer` key disposal). Selecting an airport initialises its **Phase D** local ENU frame, Terrarium DEM, endpoint-derived multi-runway geometry (`runwayGeometry.js` detecting `PHYSICAL_ENDPOINTS` vs `DISPLACED_THRESHOLDS` vs `DISPUTED` conventions), runway-aligned JSBSim spawn (`spawnConfig.js` + `spawnPosition.js`, defaulting deterministically to `12L` at `OMDB`), active-airport MFD moving map (`movingMap.js` drawing all runways), field-elevation-relative Instructor circuit (`patternRoute.js`), multi-runway `displacementMap` flattening (`-0.15 m`), and coverage-based aerial imagery (`USGS NAIP` `~1 m` inside CONUS; `EOX Sentinel-2 Cloudless 2016` `~10 m` `CC BY 4.0` outside CONUS, or shaded terrain-only fallback). At large hubs such as `OMDB`, operating a C172S is for familiarisation only. **(Updated `2026-12-31`: virtual ATC and AI circuit traffic now exist — see the Airport Operations section below. Gate operations and taxi routing still do not; aprons and terminals remain procedural placeholders.)** |
**Current Build (`dist/`)** | Current as of `2027-01-01` (`vite build`, clean) |

---

### Real-World Visuals, Live ADS-B & Product UI (added `2027-01-01`)

| Capability | State |
|---|---|
| **4 user-facing Landing Subpages** (`#/features`, `#/aircraft`, `#/world`, `#/hardware`) + cohesive Screen 2 circular icon-only Manual button & iconized `UserManualModal` | `IMPLEMENTED` / `AUTOMATED VERIFIED` |
| **15 km chunk-streamed OSM scenery** (`public/scenery/chunks/<icao>/`) across all 6 airports — multi-part buildings, pitched roofs, 3D roads, raised bridges, forest trees (palm trees at `OMDB`), and **water/river multipolygon relations** | `IMPLEMENTED` / `AUTOMATED VERIFIED` |
| **Runtime runway clearance filter + fixed `sinH`/`cosH` rotation sign** — eliminates trees spawning inside angled runways (`EGHI` RWY 02/20) | `IMPLEMENTED` / `AUTOMATED VERIFIED` |
| **Sculpted 3D regional road traffic** (day & night headlights/taillights, 7 instanced layers per vehicle, **left-hand drive at `EGHI`**) | `IMPLEMENTED` / `AUTOMATED VERIFIED` |
| **Parked airliners, GA singles, painted stand bays, glass jetways, boarding stairs, tugs, fuel trucks, floodlight masts & moving ramp vehicles** on real OSM aprons | `IMPLEMENTED` / `AUTOMATED VERIFIED` |
| **All-airport real-world landmarks** (`15` sites across all 6 airports; immediate procedural silhouettes + optional CC-BY `.glb` drop-in) | `IMPLEMENTED` / `AUTOMATED VERIFIED` |
| **Runway & atmospheric realism** — asphalt aggregate texture, shoulders, yellow chevron blast pads, painted runway numbers, ICAO TDZ bar pairs, subtle rubber marks, wet rain sheen, concrete aprons, sky **PMREM** reflections, drifting clouds, smooth horizon haze, touchdown tire smoke | `IMPLEMENTED` / `AUTOMATED VERIFIED` |
| **Live real-world ADS-B traffic** (`Off` \| `AI` \| `Live` in Airfield drawer) via same-origin Vite proxies (`/adsb` → `api.adsb.lol`, `/osky` → `opensky-network.org`), compass bearings, toggleable 3D sky tags | `IMPLEMENTED` (user-confirmed live: `38` flights via `adsb.lol`) |
| **One-click `Watch` Live Flight spotter camera** + floating telemetry pill (`Esc` / `Return`) + upgraded close-up Boeing/Airbus silhouettes | `IMPLEMENTED` / `AUTOMATED VERIFIED` |
| **Instructor `keepMounted` fix** — closing the Instructor drawer keeps the 150 ms guidance loop alive instead of freezing the top banner | `IMPLEMENTED` / `AUTOMATED VERIFIED` (`verify-instructor.mjs` `14/14`) |

---

### Airport Operations (added `2026-12-30` / `2026-12-31`)

A complete airport-operations layer now sits on top of the weather and terrain
engines. Reference: [`docs/implementation/airport-operations.md`](docs/implementation/airport-operations.md).

| Capability | State |
|---|---|
| **Day/night cycle** from real location and real time (NOAA solar algorithm, computed locally, no API) | `IMPLEMENTED` |
| **Runway & approach lighting** to published standards, per-runway installed equipment with provenance | `IMPLEMENTED` |
| **Displaced thresholds** — aiming lights at the landing threshold, pavement lights at the concrete | `IMPLEMENTED` (4 of 6 fields affected; OMDB 12R by 715 m) |
| **Pilot-controlled lighting** — 3/5/7 mic clicks, 15-minute timeout, filament inertia | `IMPLEMENTED` |
| **Airfield signage & runway guard lights** | `IMPLEMENTED` |
| **Ground awareness** — surface, taxiway, holding positions, directional runway remaining | `IMPLEMENTED` |
| **ATIS / AWOS** — spoken and text, with the towered/non-towered distinction modelled | `IMPLEMENTED` |
| **AI circuit traffic** — kinematic, self-separating, seeded | `IMPLEMENTED` (primary runway only) |
| **Runway occupancy & RWSL** (REL / THL) | `IMPLEMENTED` |
| **Virtual ATC** — clearances gated on live occupancy, cancelled when the picture changes | `IMPLEMENTED` (towered fields) |
| **CTAF self-announcement** — no controller, no clearance, `granted: null` | `IMPLEMENTED` (GA fields) |
| **ATC stop bars** — lit by default, extinguished by clearance | `IMPLEMENTED` |
| **Tower light-gun** — all six signals, air and ground meanings, always text-logged | `IMPLEMENTED` |
| **Instructor integration** — reads the real PAPI, warns on dark runways, hold-short and clearance state | `IMPLEMENTED` |
| **ATC transcript UI** — transcript, frequency, clearance, light-gun banner and a CALL ATC button, in the merged `AIRFIELD` card | `IMPLEMENTED` |

**New keys:** `Enter` keys the mic (3/5/7× for runway lights) ·
`Shift + Enter` calls ATC or self-announces on the CTAF.

**Airports:** six — `KHAF`, `KSQL`, `KPAO`, `EGHI`, `LOWI`, `OMDB`.
`LOWI` (Innsbruck) added for Alpine terrain, with 30 cm `basemap.at` imagery.

---

## 2. Technology Stack (verified against the codebase `2026-12-31`)

Everything below is actually imported and running. Full external-dependency
detail — URLs, licences, costs and what breaks without each — is in
[`RESOURCES_AND_DATA_SOURCES.md`](RESOURCES_AND_DATA_SOURCES.md).

### Frontend & UI
| | |
|---|---|
| React 19 · Vite 8 | app shell and build |
| Zustand 5 | airport/camera/HUD state |
| Google Fonts — `Oxanium`, `Play` | AVIONIX typography (Screens 1 & 2) |
| Canvas 2D | all instrument faces, PFD/MFD, moving map — no charting library |

### 3D & geospatial scenery
| | |
|---|---|
| Three.js · `@react-three/fiber` · `@react-three/drei` | renderer |
| `3d-tiles-renderer` (NASA-AMMOS) | OGC 3D Tiles streaming — **deliberately not CesiumJS**, which pulls toward paid Cesium ion |
| AWS Open Data Terrarium | global DEM, RGB-encoded PNG |
| basemap.at 30 cm (AT) · USGS ~1 m (US) · EOX Sentinel-2 ~10 m (global) | imagery, resolved per region |
| OpenStreetMap via Overpass (ODbL) | buildings, taxiways, aprons — **pre-baked at build time**, not fetched at runtime |
| FAA AC 150/5340-30 & 150/5340-18 · ICAO Annex 14 | runway lighting and signage standards |

### Flight physics & systems
| | |
|---|---|
| `@0x62/jsbsim-wasm` | C172S 6-DOF FDM at **120 Hz in a Web Worker** — authoritative for all flight physics |
| Web Audio | procedural engine/airframe synthesis, 5 buses (`engine`, `environment`, `warning`, `interaction`, `radio`) + COM/NAV audio panel wiring (`E2`) |
| KAP 140-style 2-axis autopilot | HDG / NAV / ALT / VS with underspeed protection |
| Failure injection | 8 failures applied to commands and instruments |
| Instructor engine | read-only CFI cues; reads the **real PAPI**, never issues clearances |

### Live weather & solar cycle
| | |
|---|---|
| Open-Meteo | global forecast model — `FORECAST` quality |
| NOAA Aviation Weather Center | METAR / TAF / SIGMET via the Vite `/wx` proxy — `OBSERVED` quality |
| `solarPosition.js` + `daylightModel.js` | NOAA solar ephemeris computed **locally — no API** |

### Airport operations
| | |
|---|---|
| `groundAwareness.js` | surface, taxiway, holding positions, directional runway remaining |
| `atisBroadcast.js` / `atisRuntime.js` | ATIS (towered) vs AWOS (GA), `speechSynthesis` **plus text** |
| `pclController.js` | 3/5/7 mic clicks on `122.800`, 15-minute timeout |
| `trafficEngine.js` / `runwayOccupancy.js` | kinematic AI circuits, RWSL (REL/THL) |
| `atcEngine.js` / `atcRuntime.js` | clearances gated on occupancy, stop bars, tower light gun |

### Hardware & hybrid input
| | |
|---|---|
| Gamepad API (`navigator.getGamepads()`) | physical USB controls |
| Velxio ESP32 + Mosquitto over WebSocket (`ws://127.0.0.1:9001`), `mqtt.js` v5 | virtual hardware |
| `axisOwnership.js` | centre-arming, watchdogs, **last-claim-wins** axis arbitration |

### Verification
| | |
|---|---|
| Node `node:test` | **611** unit tests — no Jest, Vitest or Mocha |
| Playwright + headless Chromium | layout, ATC, traffic, instructor, airport-selection suites |

### Flight Deck HUD (Screen 3) — rebuilt `2026-12-31`

The two full-height card rails are gone. In their place: **two floating
pill-shaped icon docks** and **one drawer open at a time**, in the same
frosted cobalt glass, `Play` / `Oxanium` typography and sky-blue accent as
the landing screen and the airport picker.

| | |
|---|---|
| Default state | **Nothing open.** The screen is the aeroplane and the world |
| Dock width | ~54 px a side, versus 252 px rails |
| Status dots | red / amber / cyan / green per icon, so a closed drawer can still shout (`RWY DARK`, `NO RADIO`, injected failure, autopilot engaged, hardware link) |
| Tooltips | styled pills beside the icon, `z-index` above every drawer — never clipped |
| Dismissal | the icon again, the `×`, `Escape`, or a click outside |
| Bottom strip | titlebar, time bar and six-pack bezel all reskinned as glass |
| Dark-panel hint | now floats **above** the instrument frame instead of across the attitude indicator |
| Viewports | `1920x1080`, `1600x900`, `1366x768`, **`768x1024`**, **`390x844`** — all passing |

**Mobile works for the first time.** The rails could not fit a phone at all;
a 54 px dock plus a `calc(100vw - 110px)` drawer can, and on the narrowest
screens the status bars move to the top so the instruments keep the bottom.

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
| **Multi-Airport Lifecycle & Switching + OMDB Multi-Runway Expansion** | Mid-session `CHANGE AIRPORT` UI, `useSimStore.loadGeneration` + `AbortSignal` stale-commit guards, JSBSim worker `relocate` (keeping WASM/worker/GLBs mounted), `TilesRenderer` / runway / structure unmount disposal, weather/nav/instructor/audio reset, plus **OMDB** (2 parallel displaced-threshold runways `12L/30R` & `12R/30L`, `ENDPOINT_CONVENTION` detection across all 5 fields, `navDatabase.json` expanded to `527` airports / `183` runways) | `IMPLEMENTED` / `AUTOMATED VERIFIED` | `test:airport` (**22/22**), `validate-coordinates.mjs` (5 airports), `verify-airport-selection.mjs` (**25/25**), `verify-multi-airport-spawn.mjs` (**31/31**), `verify-multi-airport-correctness.mjs` (**32/32**), `verify-airport-switching.mjs` (**58/58** full `KHAF->KSQL->KPAO->OMDB->EGHI->KHAF` cycle + stale race test, `2026-12-17`) |
| **Stream 3: Virtual Hardware Emulation (Velxio ESP32 + Mosquitto MQTT)** | [`Velxio/esp32-full-cessna-controls-v2.vlx`](Velxio/esp32-full-cessna-controls-v2.vlx) (`16` controls @ ~28 Hz), Windows Mosquitto `2.1.4` (`1883` LAN TCP + `9001` local WS), `mqttAdapter.js` (`mqtt@^5.18.0`), `hardwareMapper.js` (safety arming, thresholds, Tier-3 switches, `±5°` heading-bug encoder, `1.5 s` watchdog), redesigned `HardwareSetupCard.jsx`, collapsible `HardwarePanel.jsx` (see [`virtual-hardware-emulation.md`](docs/implementation/virtual-hardware-emulation.md)) | `IMPLEMENTED` / `AUTOMATED VERIFIED` (unit); live Tier-3 flight `NOT VERIFIED` | `node --test "scripts/hardware-test/unit/*.test.mjs"` (**43/43** on `2026-12-23`); `HardwarePanel.jsx` Tier-3 rows, stub transport test & `Velxio/*.vlx` password rotation open |
| **Stream 2: Physical Hardware (Gamepad API / WebHID)** | USB joystick/yoke, throttle quadrant, rudder pedals (`navigator.getGamepads()` + calibration UI) | `NOT IMPLEMENTED` | Zero implementation in `src/` (researched only; planned in `FLIGHT_SIMULATOR_DEVELOPMENT_ROADMAP.md` Phase 2) |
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

1. **Weather Coverage & Verification Scope:** Global Open-Meteo fetch + interpolation is verified across 8 distant sites (`verify-weather-global`, 23/23) and live `/wx` METAR selection/fallback is verified across the validated airports (`KHAF`, `KSQL`, `KPAO` via `KNUQ` fallback, `EGHI`, and `OMDB` hot/dry METAR + high density altitude), **but dynamic long-distance cross-country routing (Stage 6) has NOT been flown** — only local sessions at the validated fields. Historical weather is not implemented (and is explicitly refused rather than faked); TAF and SIGMET are fetched and parsed but were never exercised against live advisory data; non-standard lapse rates cannot be reproduced through JSBSim's atmosphere; vertical wind is always zero; and no cockpit altimeter can yet be set to the live QNH.
2. **Known Defects & Calibration Mismatches:**
   - `BracketLeft` (`[`) / `BracketRight` (`]`) keybinding collision between MFD zoom (`keyBindings.js`) and pilot glance (`CameraRig.jsx`).
   - Standby & 2D altimeters ignore `avionicsState.baroInHg`; 2D/standby ASI & fuel gauge retain C172P limits (`sixPack.js`).
   - `ControlStrip.jsx` & `KrControls.jsx` (parking brake) bypass `aircraftControls.js`.
   - `c172s` produces `121.6 hp` of `180 hp` at `2,000 ft` (`498 fpm` vs POH `730 fpm`, `-32%`).
   - Asset `ATTRIBUTION.txt` still lists deleted `plane.glb`/`cockpit.glb`, and KR GLB Sketchfab licence confirmation is unverified.
3. **No IFR Radio Navigation, Coupled Autopilot, or ATC/Traffic:** `radioState.js` tunes frequencies only; there is no VOR/ILS/DME reception, COM/NAV audio routing, procedures, autopilot servos in `src/`, ATC, or traffic surveillance.
4. **Remaining Multi-Airport Global Scale Gaps (After OMDB + Switching):** Phases B–D, the Correctness Pass, **Airport Switching & Resource Lifecycle**, and **OMDB** (`verify-airport-switching.mjs`, **58/58**, `verify-multi-airport-correctness.mjs`, **32/32**) are complete for the **6** validated airfields (`KHAF`, `KSQL`, `KPAO`, `EGHI`, `LOWI`, `OMDB`). **Important source-data trap:** OurAirports `le`/`he` coordinates follow **different conventions between airports** (`PHYSICAL_ENDPOINTS` vs `DISPLACED_THRESHOLDS` vs `DISPUTED`), now detected explicitly per runway. **Remaining long-distance / global gaps:** no runway-selection UI or parking stands, floating-origin ENU rebasing for long cross-country routes, global airport catalogue expansion beyond the 6 validated fields, procedural placeholder aprons/terminals/taxiways (especially conspicuous at major hubs like OMDB), and flown Weather Stage 6 verification.

**Recommended Next Phase (see [`DEVELOPMENT_ROADMAP.md`](./DEVELOPMENT_ROADMAP.md)):**  
**Phase I-Next (remainder): Correctness Stabilization.** The atmospheric weather half of this phase was delivered and verified on `2026-12-14`. What remains is the concrete defect list: `sixPack.js` baro/limits, the `Bracket` keybinding collision, the `ControlStrip.jsx` / `KrControls.jsx` control-path bypass, and the asset attribution cleanup. A **Kollsman altimeter subscale** is now the highest-value weather follow-on - JSBSim already receives the live QNH, but no cockpit instrument can be set to it.
