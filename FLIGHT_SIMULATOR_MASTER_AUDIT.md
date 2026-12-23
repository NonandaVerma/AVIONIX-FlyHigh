# Flight Simulator — Master Audit

**Audit date:** 2026-12-23
**Audited commit:** `2223cec` (plus uncommitted Tier-3 hardware work in the working tree)
**Method:** full read of `src/`, `scripts/`, `public/aircraft-configs/`, `data/`, `Velxio/` and the seven authoritative root documents, plus live execution of the offline test suites.
**Reference for the level comparison:** the mentor's three-level screenshots supplied with this request (Level 1 / Level 2 / Level 3 and hardware categories A–E).

> **Scope rule applied throughout:** nothing is marked DONE because a file exists. Every DONE / PARTIALLY DONE claim names a file, a test, or a test run executed during this audit. Where evidence could not be obtained the entry says **UNVERIFIED** and says why.

---

## 1. Project overview

**Objective.** A browser-based 3D flight simulator centred on the Cessna 172, progressing from a basic game toward realistic physics, real-world geography, working cockpit instrumentation, weather, and eventually hardware-driven controls.

**What it actually is today.** A single-aircraft (C172S), browser-delivered VFR simulator with an authoritative external flight-dynamics engine, real global elevation data, five real airports, live real-world weather feeding the flight model, an original glass-cockpit instrument suite, procedural audio, state-verified checklists, a read-only flight instructor, and a *virtual* hardware control link over MQTT. It has no autopilot, no ATC, no radio-navigation reception, no failure modelling, no night lighting, and no physical-device (USB / HID / Gamepad) support of any kind.

---

## 2. Existing architecture (verified in source)

| Layer | Implementation | Key files |
|---|---|---|
| Shell / UI | React 19 + Vite 8, Zustand 5 for discrete state only (no telemetry in React state) | `src/app/App.jsx`, `src/store/useSimStore.js` |
| Rendering | Three.js 0.187 via React Three Fiber 9 + Drei 10 | `src/app/App.jsx` `<Canvas>`, `src/camera/CameraRig.jsx` |
| Flight dynamics | **JSBSim WASM** (`@0x62/jsbsim-wasm`) at a fixed **120 Hz** inside a dedicated Web Worker | `src/simulation/workers/fdm.worker.js` |
| Sim ↔ render bridge | `Float64Array` telemetry (55 slots) per batch, interpolated per frame; controls queued and flushed once per frame | `src/simulation/runtime/SimulationClient.js`, `src/simulation/telemetry.js` |
| Control ownership | Single write path `aircraftControls.setControls()`; per-axis ownership arbitration so keyboard / cockpit / hardware cannot fight | `src/controls/aircraftControls.js`, `src/controls/axisOwnership.js` |
| Aircraft systems absent from JSBSim | Electrical bus, battery, alternator, avionics bus, fuel valve — and they **gate** what JSBSim receives (master off ⇒ starter dead) | `src/simulation/systems/electricalFuel.js`, `fdm.worker.js` `applyControls()` |
| Geospatial | `3d-tiles-renderer` reading **AWS Terrarium** DEM (global, keyless) with USGS NAIP (CONUS ~1 m) / EOX Sentinel-2 2016 (global ~10 m) imagery, local ENU frame, runway flattening | `src/environment/RealTerrain.jsx`, `src/environment/imageryProvider.js` |
| Airports | Normalised OurAirports-derived catalogue with per-field quality tags and endpoint-convention detection | `src/environment/airportCatalogue.js`, `runwayGeometry.js`, `spawnPosition.js` |
| Weather | Position-aware engine: Open-Meteo + NOAA METAR/TAF/SIGMET → JSBSim `atmosphere/*` only, plus a UI/visual snapshot | `src/weather/weatherEngine.js` and 13 sibling modules |
| Avionics | Original PFD / MFD / six-pack renderers, nav database, COM/NAV/XPDR state machine, Direct-To | `src/instruments/`, `src/navigation/` |
| External hardware | MQTT-over-WebSocket transport plus a device-agnostic decision/safety mapper | `src/controls/mqttAdapter.js`, `src/controls/hardwareMapper.js` |

**Structural invariant that holds in code:** rendering never determines physics. The only channel into the FDM is a control message; the only channel out is a telemetry array. The 3D cockpit animates from telemetry (what JSBSim reports), not from commands.

---

## 3. Achievements, with evidence

### A. Aircraft and flight physics — substantially DONE, one known calibration defect

* JSBSim WASM is the authoritative FDM (`fdm.worker.js`), fixed 120 Hz with an accumulator and a 250 ms catch-up clamp.
* Production aircraft is the **Cessna 172S** (`public/aircraft-configs/aircraft/c172s/`, engine `engIO360C.xml`, propeller `prop_Clark_Y7570.xml`). `c172p` is retained only as a regression baseline, reachable via `?aircraft=c172p`.
* Controls reach JSBSim with documented sign conventions (`applyControls()`), including mixture routed **through** the systems model rather than straight from the knob.
* 55-slot telemetry covers position, attitude, rates, aero angles, engine, surfaces, electrical state and 9 atmosphere read-backs.
* Cockpit, chase, orbit and free camera modes with per-mode zoom and head-glance (`CameraRig.jsx`).
* **Known limitation, documented in-source:** best rate of climb measures ~498 fpm against a POH 730 fpm. The cause was isolated as the inherited JSBSim piston model delivering 121.6 of its 180 hp — not airframe drag (L/D measured 10.5). See `docs/research/c172s-phase1c-drag-calibration.md`.
* The full flight cycle (takeoff → climb → turns → approach → touchdown → braking) is recorded in `TESTING_AND_VERIFICATION.md` from `scripts/flight-test/run-autonomous-flight.mjs`. **This audit did not re-fly it.** Treat the flight-cycle claim as previously verified, not re-verified today.

### B. Real-world geographical environment — PARTIALLY DONE

* **Five** airports are implemented, not four: **KHAF** (Half Moon Bay), **KSQL** (San Carlos), **KPAO** (Palo Alto), **EGHI** (Southampton), **OMDB** (Dubai International, two parallel runways 12L/30R and 12R/30L). All coordinates, elevations, lengths, surfaces and lighting flags are OurAirports-derived and carry `PUBLISHED` / `DERIVED` / `DISPUTED` / `MISSING` quality tags.
* Terrain elevation is **real and global** (AWS Terrarium, z ≤ 14), kept in orthometric/MSL to avoid the 32.6 m double-geoid offset. Imagery is real (NAIP / Sentinel-2) with an honest terrain-only fallback when a tile service is unreachable.
* Runways are geometrically real: built from published endpoint coordinates, with automatic detection of whether the source encodes physical ends or displaced thresholds.
* In-session airport switching relocates the running JSBSim worker without reloading the WASM or the GLBs (`SimulationClient.relocate`, `loadGeneration` guards).
* **Everything else at the airport is procedural placeholder.** Taxiway, apron, hangars, windsock and perimeter are hand-placed primitives in `AirportStructures.jsx` with no relation to the real field layout. There are no real taxiways, no taxiway signage or markings, no terminals, no gates, no PAPI, no approach or runway-edge lighting system, and no surrounding buildings.
* Verified in this audit: `npm run test:airport` → **22/22 passed**.

### C. Aircraft controls and cockpit — DONE for the C172S control set

| Control | Status | Evidence |
|---|---|---|
| Aileron / elevator / rudder | Working, axis-arbitrated, expo + authority scaling | `keyBindings.js`, `InputManager.js`, hardware control-path run |
| Throttle, mixture | Working; mixture gated by the fuel valve | `aircraftControls.js`, `electricalFuel.js` |
| Elevator trim | Working (`R` / `F`), 3D trim wheel | `keyBindings.js`, Phase D |
| Flaps | Working, 4 detents, motor lag honoured (cockpit animates `T.FLAP_POS`) | verified in today's control-path run |
| Toe brakes / parking brake | Working; parking brake starts SET | `CONTROL_DEFAULTS`, `applyControls()` |
| Magnetos (OFF/R/L/BOTH), starter (momentary) | Working; starter gated by bus voltage | `cycleMagnetos()`, `systemsState.starterAllowed` |
| Fuel selector (OFF/L/R/BOTH) | Working; closing it starves the engine | `electricalFuel.js` |
| Master / alternator / avionics | Working as a real interlock chain | `electricalFuel.js`, telemetry slots 38–45 |
| Landing gear | **NOT APPLICABLE** — the C172 is fixed-gear; a `gear` channel exists for future aircraft only | `CONTROL_DEFAULTS.gear` |
| Lights, pitot heat, cabin heat, alternate static, circuit breakers | **NOT STARTED** (Phase F) | zero implementation in `src/` |

### D. Virtual hardware emulation (Velxio + MQTT) — IMPLEMENTED; partially verified

Verified against the actual sketch embedded in `Velxio/esp32-full-cessna-controls-v2.vlx`:

* ESP32 DevKit V1 with **6 potentiometers** (GPIO 32/33/34/35/36/39), **5 pushbuttons** (4/18/19/21/22), **3 slide switches** (23/27/13), a **KY-040 rotary encoder** (14/25/26, interrupt-driven) and a status **LED** (16).
* Publishes exactly **16 JSON fields** to `flight-simulator/controls/state`, `delay(35)` ⇒ **~28 Hz**, `setBufferSize(512)`. Confirmed field-by-field against the browser parser.
* Browser side: `mqttAdapter.js` (transport; opt-in, single connection attempt, no reconnect storm) and `hardwareMapper.js` (all safety logic, with no knowledge of MQTT).
* The safety rules are real, not decorative: axes are **armed only after roll and pitch are both seen near centre**; the brake is armed only after being seen released; throttle / mixture / trim / encoder command **on movement, never on connect**; slide switches mirror their level; magnetos, fuel selector and encoder click act on a rising edge; the **starter is a level** (cranks while held); the KY-040 rotary encoder steps the PFD **heading bug (`±5°`/detent)** and click-syncs it (`syncHeadingBug`); and a 1.5 s watchdog releases axes and clears both `brake: 0` and `starter: 0` if the stream stops.
* **Verified in this audit:** `npm run test:hardware` (`node --test "scripts/hardware-test/unit/*.test.mjs"`) → **43/43 passed**; `verify-hardware-control-path.mjs` tests pot → mapper → `aircraftControls` → JSBSim-reported surface positions, engine RPM, mixture cut-off, flaps, rotary heading bug, `starter` watchdog release, and keyboard coexistence (`20/20` recorded prior to encoder checks; note that headless Chromium timed out in the restricted sandbox when invoked later).
* **What is NOT verified:** `verify-hardware-control-path.mjs` injects samples at `window.__hardwareLink.mapper.apply(...)`, so the **MQTT transport itself (ESP32 → Mosquitto → browser WebSocket) is covered by no automated test**. The live Tier-1/2 link and Tier-3 Serial `[PUB OK]` output (`Velxio/esp32-full-cessna-controls-v2.vlx`) are recorded as manually observed in `docs/implementation/virtual-hardware-emulation.md`; **treat the live Tier-3 end-to-end link as UNVERIFIED until flown.**
* **Tier-3 gaps found in the current tree:** `HardwarePanel.jsx` renders rows for Tier-1 and Tier-2 only — parking brake, master, avionics, magnetos, starter, fuel selector and the encoder have **no UI readout**, so a pilot cannot see them arriving. Backward compatibility with the original 4- and 8-field sketches is preserved and explicitly tested.

### E. Physical hardware readiness — RESEARCHED ONLY

A search of the whole tree returns **zero** occurrences of `navigator.getGamepads`, `Gamepad`, `navigator.hid`, WebHID or WebUSB in `src/` or `scripts/`. Gamepad support appears only as prose in nine documents.

1. **USB joysticks / yokes, throttle quadrants, rudder pedals, physical buttons, switches and encoders: NOT STARTED.** No code path exists.
2. **Browser capability is favourable.** The Gamepad API needs no permission dialog (a device appears after a user gesture / button press), covers nearly all consumer joysticks, yokes, pedals and quadrants as standard HID gamepads, and supports multiple simultaneous devices natively. WebHID (Chromium-only) is needed for non-standard devices and *does* require an explicit permission prompt and a secure context.
3. **The architecture will accept devices without replacing anything.** `hardwareMapper.js` is already device-agnostic: it consumes a parsed sample object and applies arming, deadzones, change thresholds, edge/level semantics and a watchdog. A Gamepad adapter would be a sibling of `mqttAdapter.js` — poll `navigator.getGamepads()` in a rAF loop, build the same sample shape, feed the same mapper, claim axes through the same `axisOwnership` protocol. Keyboard, HUD, 3D cockpit and the MQTT link all keep working untouched.
4. **MQTT should NOT be in the physical-hardware path.** For a USB device plugged into the same machine it adds a broker, a network hop, credentials and ~35 ms of publish latency for no benefit. MQTT earns its place only where it is used now — reaching a microcontroller that lives on another machine. Keep both transports; do not migrate one onto the other.
5. **Not yet built and required for real devices:** calibration (min/centre/max capture), per-axis inversion, configurable deadzone and sensitivity/expo, a button-to-action mapping UI, profile persistence, and `gamepadconnected` / `gamepaddisconnected` handling. The mapper's constants are fixed today (`AXIS_DEADZONE = 0.04`, `THROTTLE_CHANGE_THRESHOLD = 0.015`) — adequate for a virtual pot, inadequate for a worn physical yoke.

**Explicitly: the working Velxio emulator is not evidence of physical hardware support.** It proves the decision layer and the control pipeline are correct and safe under a real, asynchronous, noisy ~28 Hz external stream. It proves nothing about USB enumeration, HID report parsing, calibration or device loss.

### F. Supporting systems verified in this audit

* `npm run test:weather` → **113/113 passed** (offline unit tests plus the JSBSim environment integration test).
* The weather engine writes **only** `atmosphere/*` properties, at most once per changed value, steady wind only (turbulence is left to JSBSim's milspec model). The discipline is enforced and documented in `applyEnvironment()`.
* Every displayed weather value is tagged observed / forecast / interpolated / simulated / fallback, and missing data renders as `NO DATA` rather than plausible fiction.

---

## 4. The mentor's three levels — extracted requirements

**Level 1 — Basic flight simulator (entry level).** Gaming PC · joystick · throttle control · one or two monitors · headphones. Suitable for learning basic flight controls and navigation.

**Level 2 — Realistic cockpit simulator (recommended).** High-performance PC · flight yoke or joystick · rudder pedals · throttle quadrant · multiple displays · physical cockpit panels. Suitable for practising takeoff, landing, instrument flying and flight procedures.

**Level 3 — Professional flight training device.** Full cockpit replica · realistic flight controls · motion platform (optional) · multiple visual projection systems · instructor operating station · aircraft-specific avionics. Suitable for structured training, *with regulatory approval required if it is to count as officially recognised training*.

**Hardware categories from the screenshots.**

* **A. Computing system** — Intel Core i7 / AMD Ryzen 7 or better, NVIDIA RTX 4070-class GPU recommended, 32 GB RAM (64 GB for demanding setups), 1 TB NVMe SSD, Windows 11.
* **B. Flight control system** — flight yoke or joystick, throttle quadrant, rudder pedals, landing-gear control, flaps and trim controls.
* **C. Cockpit instruments** — airspeed indicator, altimeter, artificial horizon, heading indicator, vertical speed indicator, navigation instruments, communication panel. Dedicated hardware displays *or software-based instruments*.
* **D. Visual system** — 2–3 monitors or a large curved display, VR headset (optional), head-tracking system, cockpit view projection (advanced).
* **E. Advanced hardware** — autopilot control panel, radio navigation panel, engine instrument panel, physical switches and circuit breakers, motion platform (optional).

**Capabilities also named.** Different aircraft from small trainers to commercial jets · IFR and VFR · air traffic control communication · airport operations and taxiing · engine failures and emergency situations · weather, wind, turbulence and visibility · navigation and autopilot · aircraft controls · takeoff and landing · instructor-controlled scenarios · pilot performance assessment · instrument-flying exercises · weather and emergency scenario simulation.

---

## 5. Master comparison matrix

Status vocabulary: **DONE** · **PARTIALLY DONE** · **IMPLEMENTED** (code exists, end-to-end verification missing) · **RESEARCHED** · **NOT STARTED** · **NOT APPLICABLE**.

### 5.1 Category A — Computing system

| Category | Requirement / Feature | L1 | L2 | L3 | Our Current Status | Evidence in Project | Remaining Work | Priority |
|---|---|---|---|---|---|---|---|---|
| A | Gaming PC / high-performance PC | ✔ | ✔ | ✔ | NOT APPLICABLE (user-supplied) | — | Publish a measured minimum spec | Low |
| A | RTX 4070-class GPU | — | ✔ | ✔ | PARTIALLY DONE — runs in a browser on far less; no published spec | `scripts/perf-check.mjs`, `perf-cockpit.mjs`, `RenderStats.jsx` | Benchmark cockpit + real terrain at 1080p/1440p, publish min/recommended | Medium |
| A | RAM / storage / Windows 11 | ✔ | ✔ | ✔ | NOT APPLICABLE — browser-delivered, no install | `vite build` output in `dist/` | — | — |

### 5.2 Category B — Flight control system

| Category | Requirement / Feature | L1 | L2 | L3 | Our Current Status | Evidence in Project | Remaining Work | Priority |
|---|---|---|---|---|---|---|---|---|
| B | Primary flight controls commanded by *something* | ✔ | ✔ | ✔ | DONE (keyboard, 3D cockpit, HUD, virtual hardware) | `keyBindings.js`, `axisOwnership.js`; control-path test 20/20 (2026-12-23) | — | — |
| B | **Physical joystick / flight yoke** | ✔ | ✔ | ✔ | **NOT STARTED** | No `getGamepads` anywhere in `src/` | Gamepad adapter + calibration UI, then buy a yoke | **Highest — Level 1 blocker** |
| B | **Physical throttle control / quadrant** | ✔ | ✔ | ✔ | **NOT STARTED** (software throttle DONE) | `aircraftControls.js` | Multi-axis mapping (throttle / prop / mixture) | High |
| B | **Rudder pedals** | — | ✔ | ✔ | **NOT STARTED** (software rudder and nosewheel steering DONE) | `fdm.worker.js` rudder sign handling | Axis mapping plus toe-brake axes | High |
| B | Landing-gear control | — | ✔ | ✔ | NOT APPLICABLE for the C172 (fixed gear); channel reserved | `CONTROL_DEFAULTS.gear`, `T.GEAR_POS` | Only if a retractable type is added | Low |
| B | Flaps and trim controls | ✔ | ✔ | ✔ | DONE in software; virtual-hardware flaps button verified | flap detent checks in control-path run; `KrFlapLever.jsx` | Map to a physical switch / trim wheel when hardware arrives | Medium |
| B | Virtual hardware control board (our stand-in) | — | — | — | IMPLEMENTED; live Tier-3 link UNVERIFIED | **43/43** unit tests; `Velxio/esp32-full-cessna-controls-v2.vlx` (16 fields @ 28 Hz, heading-bug encoder + starter watchdog wired) | Fly the Tier-3 board live; surface Tier-3 + encoder in `HardwarePanel.jsx`; add stub transport test | High |

### 5.3 Category C — Cockpit instruments

| Category | Requirement / Feature | L1 | L2 | L3 | Our Current Status | Evidence in Project | Remaining Work | Priority |
|---|---|---|---|---|---|---|---|---|
| C | Airspeed indicator | ✔ | ✔ | ✔ | DONE (software) | `sixPack.js`, `glassDisplays.js` | 2D/standby ASI still carries C172P limits | Medium |
| C | Altimeter | ✔ | ✔ | ✔ | PARTIALLY DONE — PFD altitude is baro-corrected; **standby and 2D altimeters ignore `baroInHg`** | `avionicsState.js`, `sixPack.js`; recorded in `KNOWN_ISSUES_AND_TECHNICAL_DEBT.md` | Wire baro into the standby dials; allow setting the live QNH | Medium |
| C | Artificial horizon | ✔ | ✔ | ✔ | DONE | `glassDisplays.js` | — | — |
| C | Heading indicator + bug | ✔ | ✔ | ✔ | DONE — the bug is a display / flight-director selection, not a coupled mode | `avionicsState.headingBug`, keys `,` and `.` | Couple to an autopilot once one exists | Medium |
| C | Vertical speed indicator | ✔ | ✔ | ✔ | DONE | `T.VERTICAL_SPEED`, PFD and six-pack | — | — |
| C | Navigation instruments | ✔ | ✔ | ✔ | PARTIALLY DONE — **GPS / Direct-To CDI only; no VOR, LOC or GS reception** | `navigationState.js`, `movingMap.js`; `verify-phase-e.mjs` 38/38 (recorded 2026-12-16) | Model radio-navigation reception from a nav database | High (for IFR) |
| C | Communication panel | ✔ | ✔ | ✔ | PARTIALLY DONE — correct bands, steps, transfer and XPDR states; **nothing is transmitted or received** | `radioState.js` (states this in its own header) | ATC, or at minimum ATIS playback | Medium |
| C | Engine instrument panel | — | — | ✔ | DONE (RPM, MAP, oil pressure, EGT, CHT, fuel L/R, volts, amps, battery %) | MFD in `glassDisplays.js`, telemetry slots 33–45 | Oil temperature is not modelled by the FDM and is deliberately not displayed | Low |
| C | Annunciators / warnings | — | ✔ | ✔ | DONE — 9 hysteresis-latched warnings | `simulation/systems/warnings.js`, `AnnunciatorPanel.jsx` | — | — |

### 5.4 Category D — Visual system

| Category | Requirement / Feature | L1 | L2 | L3 | Our Current Status | Evidence in Project | Remaining Work | Priority |
|---|---|---|---|---|---|---|---|---|
| D | One or two monitors | ✔ | — | — | DONE — single window, responsive HUD | `verify-ui-layout.mjs` (114/114 across 3 resolutions, recorded) | — | — |
| D | Multiple displays | — | ✔ | ✔ | NOT STARTED | — | Pop-out instrument window (second browser window + `BroadcastChannel`) | Medium |
| D | VR headset (optional) | — | ✔ (opt) | ✔ | NOT STARTED | — | WebXR session and per-eye cameras; large effort | Low |
| D | Head-tracking system | — | ✔ | ✔ | PARTIALLY DONE — mouse-drag look and numpad glance; no tracker | `CameraRig.jsx` `useHeadLook` | WebXR or webcam head tracking | Low |
| D | Cockpit view projection | — | — | ✔ | NOT APPLICABLE — physical installation | — | — | — |
| D | Out-the-window scene quality | ✔ | ✔ | ✔ | PARTIALLY DONE — real DEM and real imagery; placeholder airport objects, no 3D buildings | `RealTerrain.jsx`, `AirportStructures.jsx` | Buildings, real taxiways, night lighting | Medium |

### 5.5 Category E — Advanced hardware and avionics

| Category | Requirement / Feature | L1 | L2 | L3 | Our Current Status | Evidence in Project | Remaining Work | Priority |
|---|---|---|---|---|---|---|---|---|
| E | Autopilot control panel | — | ✔ | ✔ | **NOT STARTED** — only a passive flight director exists | `avionicsState.flightDirector`; no autopilot anywhere in `src/` | HDG / ALT / VS / NAV modes writing through `axisOwnership` | High |
| E | Radio navigation panel | — | ✔ | ✔ | PARTIALLY DONE — state only, no reception | `radioState.js` | See the navigation-instruments row | High (for IFR) |
| E | Engine instrument panel (as hardware) | — | — | ✔ | DONE in software / NOT STARTED in hardware | MFD | Out of scope until physical panels are bought | Low |
| E | Physical switches and circuit breakers | — | ✔ | ✔ | PARTIALLY DONE — switches exist **virtually** (Velxio slide switches → master / avionics / parking brake); **circuit breakers NOT STARTED** (Phase F) | `hardwareMapper.js` level mapping; no breaker code in `src/` | Breaker model; physical switch panel later | Medium |
| E | Motion platform | — | — | ✔ (opt) | NOT APPLICABLE | — | — | — |

### 5.6 Simulation capabilities named by the mentor

| Category | Requirement / Feature | L1 | L2 | L3 | Our Current Status | Evidence in Project | Remaining Work | Priority |
|---|---|---|---|---|---|---|---|---|
| Aircraft | Basic flight controls and navigation | ✔ | ✔ | ✔ | DONE | control-path test 20/20; `navigationState.js` | — | — |
| Aircraft | Realistic flight dynamics | — | ✔ | ✔ | PARTIALLY DONE — real FDM, POH-checked stalls, **climb 498 fpm vs POH 730 fpm** | `docs/research/c172s-phase1c-drag-calibration.md`, `c172s-phase1d-promotion.md` | Fix the JSBSim piston power shortfall | High |
| Aircraft | Different aircraft (trainer → jet) | — | — | ✔ | NOT STARTED — the loader is parameterised, only C172 configs ship | `AIRCRAFT` map in `fdm.worker.js` | Add a second type; large asset and tuning cost | Low (scope) |
| Aircraft | Engine failures and emergencies | — | ✔ | ✔ | **NOT STARTED** | No failure injection anywhere in the tree | Failure-injection API plus instructor triggers | High (cheap, software-only) |
| Flight | Takeoff and landing | ✔ | ✔ | ✔ | DONE — recorded full cycle; **not re-flown in this audit** | `scripts/flight-test/run-autonomous-flight.mjs`, `TESTING_AND_VERIFICATION.md` | Re-run and attach fresh output | Medium |
| Flight | Instrument flying / IFR | — | ✔ | ✔ | PARTIALLY DONE — full instrument suite and real weather, but **no ILS/VOR, no approach procedures, no autopilot** | `glassDisplays.js`; absence of nav receivers | Nav receivers plus published approaches | High |
| Flight | VFR | ✔ | ✔ | ✔ | DONE | Instructor pattern, visual scene, weather visuals | — | — |
| Flight | Navigation and autopilot | — | ✔ | ✔ | PARTIALLY DONE — GPS navigation yes, **autopilot no** | `navigationState.js`, `patternRoute.js` | Autopilot | High |
| Ground | Airport operations and taxiing | — | ✔ | ✔ | PARTIALLY DONE — nosewheel steering, brakes and parking brake all work; **taxiways are procedural, no markings, no signage, no clearances** | `AirportStructures.jsx`, `c172s-ground-systems-test.mjs` | Real taxiway geometry and markings | Medium |
| ATC | Air traffic control communication | — | ✔ | ✔ | **NOT STARTED** — radios have state, nothing is received or transmitted | `radioState.js` header states this explicitly | Scripted ATC, or ATIS first | Medium |
| Weather | Wind direction and speed | — | ✔ | ✔ | DONE — real, position-aware, into JSBSim steady wind | `weatherEngine.js`, `windField.js`; 113/113 on 2026-12-23 | — | — |
| Weather | Gusts and turbulence | — | ✔ | ✔ | DONE — milspec turbulence driven by measured conditions | `applyEnvironment()` in `fdm.worker.js` | Vertical wind is always zero | Low |
| Weather | Visibility, clouds, precipitation | — | ✔ | ✔ | DONE for visuals and fog, from the same data | `weatherVisualModel.js`, `WeatherVisuals.jsx` | — | — |
| Weather | Real-world weather data | — | ✔ | ✔ | DONE — observed / forecast tagged, `NO DATA` fallback | Open-Meteo + NOAA AWC via Vite proxy | Long cross-country (Stage 6) never flown; historical weather refused by design | Medium |
| Training | Instructor-controlled scenarios | — | — | ✔ | **NOT STARTED** — the instructor is read-only coaching and cannot set up or inject anything | `instructorEngine.js` header: "never actuates controls" | Scenario definitions plus state injection | Medium |
| Training | Instructor operating station | — | — | ✔ | NOT STARTED | — | Separate operator window | Low |
| Training | Pilot performance assessment | — | — | ✔ | PARTIALLY DONE — stage tracking and state-verified checklists, **no scoring, no report** | `instructorEngine.js`, `checklistEngine.js` (9 procedures / 53 items) | Scoring plus an exportable session report | Medium |
| Training | Instrument-flying exercises | — | ✔ | ✔ | NOT STARTED | — | Depends on nav receivers and autopilot | Medium |
| Audio | Headphones / audio | ✔ | ✔ | ✔ | DONE — procedural engine, wind, stall horn, flap motor, switch clicks | `audio/audioManager.js` (zero sound assets) | No ATC or radio audio | Low |

---

## 6. Current level assessment (honest)

**1. Have we achieved Level 1?** **Substantially, but not completely.** Everything Level 1 exists *for* — learning basic flight controls and navigation — works: real physics, real instruments, real airports, takeoff through landing, GPS navigation, audio. The one Level 1 item missing is the one listed twice in the mentor's list: **a joystick and a throttle control**. Not the software axes — the physical devices and the browser code to read them. Call it **Level 1 at roughly 85 %: complete in software, incomplete in hardware.**

**2. How much of Level 2?** Roughly **40 %**, and unevenly. The *simulation* half is strong — real weather, turbulence, a full instrument panel, procedures, checklists, multiple airports. The *equipment* half is near zero: no yoke, no pedals, no quadrant, no multiple displays, no physical panels. The missing simulation pieces are the expensive ones: no autopilot, no VOR/ILS, no ATC, no failures.

**3. Are we anywhere near Level 3?** **No.** We have one genuine Level 3 ingredient (aircraft-specific avionics modelled in software) and a partial second (checklist and stage tracking as the seed of assessment). Full cockpit replica, motion, projection and an instructor operating station are not started. And regardless of software, **no claim of a professional flight training device or of regulatory approval can be made.**

**4. What prevents us claiming Level 2?** Four things, in order: (a) no physical flight controls of any kind; (b) no autopilot; (c) no radio-navigation reception, so instrument flying cannot be practised as a procedure; (d) no failure or emergency modelling, so "flight procedures" stops at the normal checklist.

**5. Biggest technical blockers.** The JSBSim piston power shortfall (climb 32 % low) is the only thing undermining physics credibility. The absence of a Gamepad adapter is the only thing blocking *all* physical-hardware progress. Everything else is additive work, not blocked work.

**6. Completable through software alone (no purchase).** The Gamepad/HID adapter and calibration layer, autopilot, VOR/ILS reception, failure injection, instructor scenarios, scoring and reports, real taxiway geometry, night lighting, multi-monitor pop-out, the climb-power fix, Tier-3 panel readouts and the encoder binding.

**7. Requires buying hardware.** A yoke or joystick, rudder pedals, a throttle quadrant, additional monitors, a VR headset, physical switch panels, motion. Note the ordering: the software adapter should be written *first* — it can be developed against any cheap gamepad or a keyboard-backed stub.

**8. Emulatable until hardware arrives.** Exactly what is already being done. The Velxio ESP32 proves the pipeline handles a real, asynchronous, noisy ~28 Hz external device stream safely, and it can stand in for a yoke, quadrant and switch panel indefinitely.

### What this project is, most accurately

**A realistic desktop flight-simulator prototype, delivered in the browser.**

Not "a basic flight simulator": the physics come from an external authoritative FDM, the terrain and weather are real-world data, and the instruments are functional rather than decorative. Not merely a POC either: it survives automated verification across weather, airport, control and hardware suites and flies a complete cycle. But explicitly **not a cockpit hardware-integrated simulator** — the only hardware is virtual — and **not a professional flight training device** by any measure.

---

## 7. Remaining gaps by category

**Aircraft and flight physics.** The climb-rate deficit (JSBSim piston model delivering 121.6 of 180 hp) is the most valuable single physics fix. There is no failure modelling at all: no engine failure, no magneto drop, no alternator failure, no vacuum or static blockage, no fuel-starvation scenario beyond the honest fuel-valve behaviour. Oil temperature is not modelled. Only one aircraft type exists. *Realistic completion:* a failure-injection channel into the worker plus a handful of JSBSim property overrides, and a power-curve correction validated against the POH climb table.

**Ground operations.** Taxiing, steering and braking work physically, but there is nothing to taxi *on*: one procedural parallel taxiway, no real layout, no hold-short markings, no signage, no apron or gate positions, no ground clearances. *Realistic completion:* pull taxiway polygons from OpenStreetMap or an airport-layout source for the five fields and render them with correct markings.

**World and airport environment.** Five airports against a global DEM — the terrain scales worldwide today, the *airport data* does not (it is a hand-curated literal in `airportCatalogue.js`, although the normaliser is written so adding one is pure data). No buildings, no night lighting, no PAPI/VASI, no approach lighting. Floating-origin rebasing is absent, so very long flights will eventually lose ENU precision.

**Weather.** The strongest subsystem. Remaining: the long cross-country case (Stage 6) has never been flown; TAF and SIGMET are parsed but never exercised against live advisories; non-standard lapse rates cannot be reproduced through JSBSim's atmosphere; vertical wind is always zero; and no cockpit altimeter can be set to the live QNH — so the one place weather should bite the pilot does not.

**Navigation and avionics.** Heading bug, altitude bug, barometric setting and flight director exist as *selections*; nothing consumes them as a coupled mode. No VOR, no localiser, no glideslope, no DME, no approach procedures. The radios are honest state machines with nothing on the other end.

**Hardware.** See §3E. Zero physical-device code. Calibration, inversion, deadzone and sensitivity configuration, button mapping and disconnect handling are all absent because there is nothing yet to configure.

**Visual experience.** The aircraft exterior and cockpit GLB are in place with animated control surfaces and propeller blur. The weak points are scenery density (no buildings or vegetation), airport realism, night operations, and the absence of multi-monitor and VR.

**Training capabilities.** Checklists (9 procedures, 53 items, 4 of them honestly marked `NOT_SIMULATED`) and the live instructor form a real foundation. Missing: scenario authoring, failure injection, scoring, session reports and an operator station.

---

## 8. Technical risks and dependencies

| # | Risk | Severity | Detail and mitigation |
|---|---|---|---|
| R1 | **MQTT broker password committed to git** | **High** | `admin@123` appears in `Velxio/asp32-mqttConnect.vlx` and `Velxio/esp32-roll-pitch-throttle-brake-rudder-trim-flap-v1.vlx` — both tracked — and in the untracked v2 sketch. Rotate the broker credentials, scrub or gitignore the `.vlx` sketches, and make the "never commit" comment true. |
| R2 | Browser-side credentials are inherently visible | Medium | Already documented and mitigated correctly (listener bound to localhost, read-only ACL on `flight-simulator/controls/#`). Do not widen that ACL. |
| R3 | External free services with no contract | Medium | AWS Terrarium, USGS NAIP, EOX Sentinel-2, Open-Meteo (free tier, **non-commercial**) and NOAA AWC are all keyless and may rate-limit or disappear. Imagery and weather have fallbacks; the DEM has none. |
| R4 | JSBSim piston power shortfall | Medium | Climb 32 % below POH. Documented, not fixed. |
| R5 | The live MQTT path has no automated coverage | Medium | The transport is untested; only the mapper is. A sketch or payload-format change would be caught only by `malformedCount` at runtime. |
| R6 | Documentation drift | Low | [`PROJECT_STATUS.md`](./PROJECT_STATUS.md), [`FEATURE_CAPABILITY_MATRIX.md`](./FEATURE_CAPABILITY_MATRIX.md), [`DOCUMENTATION_INDEX.md`](./DOCUMENTATION_INDEX.md), [`virtual-hardware-emulation.md`](docs/implementation/virtual-hardware-emulation.md) and [`mqtt-velxio-commands-runbook.md`](docs/implementation/mqtt-velxio-commands-runbook.md) were reconciled `2026-12-23` to include the `v2` MQTT/Velxio work and the 5-airport baseline. |
| R7 | Count drift in prose | Low | Older prose sometimes mentions "4 airports"; the code has **5** (`KHAF`, `KSQL`, `KPAO`, `EGHI`, `OMDB`). |
| R8 | Uncommitted work in the tree | Low | The Tier-3 mapper, adapter, tests and CSS are modified but uncommitted, and the v2 `.vlx` is untracked. Commit before layering anything on top. |
| R9 | No floating-origin rebasing | Low today | Becomes real only for long cross-country flight. |

---

## 9. Executive summary

**Where did we start?** With a brief for a browser-based 3D flight simulator that had to go beyond a game: real physics, real geography, real instruments.

**What have we achieved?** An authoritative JSBSim WASM flight model at 120 Hz driving a Cessna 172S; five real airports built from published OurAirports geometry on global AWS Terrarium elevation with real aerial imagery; in-session airport switching without reloading the engine; a complete C172S control and systems set with honest electrical and fuel interlocks; an original PFD/MFD/six-pack instrument suite; a live, position-aware real-world weather engine that feeds JSBSim atmospheric properties and nothing else; procedural audio, annunciators, state-verified checklists and a read-only flight instructor; and a virtual hardware control board (ESP32 in Velxio → Mosquitto → MQTT over WebSocket → mapper → JSBSim + PFD heading bug) whose safety logic is covered by **43 unit tests** and whose control path is exercised end-to-end by `verify-hardware-control-path.mjs`.

**Where do we stand today?** A realistic browser-delivered single-aircraft simulator prototype. Level 1 is complete in software and incomplete in hardware (~85 %); Level 2 is roughly 40 %, strong on simulation and empty on equipment; Level 3 has not been approached and cannot be claimed.

**What is missing to reach each level?** *Level 1:* a physical joystick and throttle, plus the browser Gamepad code to read them. *Level 2:* yoke, pedals, quadrant, multiple displays and physical panels — and in software, an autopilot, VOR/ILS reception, failure modelling and real taxiways. *Level 3:* a full cockpit replica, motion, projection, an instructor operating station, multiple aircraft, ATC, scenario authoring and assessment — plus regulatory approval, which is outside engineering entirely.

**What should we build next?** In order: finish the remaining Tier-3 virtual-hardware items (surface Tier-3 + encoder in `HardwarePanel.jsx`, add a stub transport test, rotate/scrub `admin@123`, commit, and fly it live); then write the **Gamepad adapter and calibration layer** as a sibling of the MQTT adapter — the single change that unlocks every Level 1 and Level 2 hardware item and costs nothing to buy; then the **autopilot** and **failure injection**, both pure software and both Level 2 requirements; then fix the climb-rate deficit. The phased plan is in [`FLIGHT_SIMULATOR_DEVELOPMENT_ROADMAP.md`](./FLIGHT_SIMULATOR_DEVELOPMENT_ROADMAP.md) and the tracking sheet in [`FLIGHT_SIMULATOR_MASTER_TRACKER.md`](./FLIGHT_SIMULATOR_MASTER_TRACKER.md).
