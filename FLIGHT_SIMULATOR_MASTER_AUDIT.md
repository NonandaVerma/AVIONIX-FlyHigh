# Flight Simulator — Master Audit

**Audit date:** 2026-12-23 · **Revised:** 2026-12-28
**Audited commit:** `2223cec`; **revised against `22f2abf`** (working tree clean)
**Revision scope:** sections D, E, 5.2, 5.5, 6 and 9 were rewritten after Phase 1 (Tier-3), Phase 2A (Gamepad) and Phase 3 (autopilot) landed. Three claims in the original audit are now **factually wrong and are corrected below**: the Velxio publish rate, the absence of Gamepad code, and the absence of an autopilot.
**Method:** full read of `src/`, `scripts/`, `public/aircraft-configs/`, `data/`, `Velxio/` and the seven authoritative root documents, plus live execution of the offline test suites.
**Reference for the level comparison:** the mentor's three-level screenshots supplied with this request (Level 1 / Level 2 / Level 3 and hardware categories A–E).

> **Scope rule applied throughout:** nothing is marked DONE because a file exists. Every DONE / PARTIALLY DONE claim names a file, a test, or a test run executed during this audit. Where evidence could not be obtained the entry says **UNVERIFIED** and says why.

---

## 1. Project overview

**Objective.** A browser-based 3D flight simulator centred on the Cessna 172, progressing from a basic game toward realistic physics, real-world geography, working cockpit instrumentation, weather, and eventually hardware-driven controls.

**What it actually is today.** A single-aircraft (C172S), browser-delivered VFR simulator with an authoritative external flight-dynamics engine, real global elevation data, five real airports, live real-world weather feeding the flight model, an original glass-cockpit instrument suite, procedural audio, state-verified checklists, a read-only flight instructor, and a *virtual* hardware control link over MQTT. It now also has a **two-axis autopilot** and a **Gamepad adapter** — though the latter has never met a physical device. It still has no ATC, no radio-navigation reception, no failure modelling and no night lighting.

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

### D. Virtual hardware emulation (Velxio + MQTT) — DONE and verified live

Verified against the actual sketch embedded in `Velxio/esp32-full-cessna-controls-v2.vlx`:

* ESP32 DevKit V1 with **6 potentiometers** (GPIO 32/33/34/35/36/39), **5 pushbuttons** (4/18/19/21/22), **3 slide switches** (23/27/13), a **KY-040 rotary encoder** (14/25/26, interrupt-driven) and a status **LED** (16).
* Publishes exactly **16 JSON fields** to `flight-simulator/controls/state`, `setBufferSize(512)`. Confirmed field-by-field against the browser parser.
* **CORRECTION (2026-12-28): the real rate is `10 Hz`, not the `~28 Hz` this audit originally claimed.** `delay(35)` asks for ~28 Hz, but the Velxio emulator cannot keep up; measured on the live board at **40 messages in 4.0 s**. Every test now publishes at the measured rate, because a smoothness problem that only appears at 10 Hz would be invisible at 28.
* Browser side: `mqttAdapter.js` (transport; opt-in, single connection attempt, no reconnect storm) and `hardwareMapper.js` (all safety logic, with no knowledge of MQTT).
* The safety rules are real, not decorative: axes are **armed only after roll and pitch are both seen near centre**; the brake is armed only after being seen released; throttle / mixture / trim / encoder command **on movement, never on connect**; slide switches mirror their level; magnetos, fuel selector and encoder click act on a rising edge; the **starter is a level** (cranks while held); the KY-040 rotary encoder steps the PFD **heading bug (`±5°`/detent)** and click-syncs it (`syncHeadingBug`); and a 1.5 s watchdog releases axes and clears both `brake: 0` and `starter: 0` if the stream stops.
* **Verified 2026-12-28:** `npm run test:hardware` → **84 passed**; `verify-hardware-control-path.mjs` **25/25**; `verify-hybrid-input.mjs` **12/12**.
* **The transport gap is CLOSED.** Two things fixed it. `mqttAdapter.test.mjs` adds **17 stub-client tests** (connect, auth, rejected subscribe, malformed payloads, a socket dropped mid-crank, reconnect re-arming) — which found a real defect, `subscribe()` calling listeners unguarded so a throwing subscriber took down the mounting component. And `fly-circuit-velxio.mjs` flies a **complete circuit over the real Mosquitto broker** at the measured 10 Hz: engine start from the switch panel, take-off, climb to 900 ft, two turns onto the reciprocal, flaps in flight, descent, then a deliberate link kill verifying the watchdog releases every axis and the keyboard can fly it home. **25/25**, with whole-trajectory assertions across 1,444 samples.
* **The one thing still not real:** the virtual ESP32 itself. Its potentiometers can only be turned by hand in a browser, so the circuit test publishes in its place — same account, same broker, same topic shape, on a separate topic so the live board is neither disturbed nor able to interfere. Everything downstream of the broker cannot tell the difference.
* **The Tier-3 UI gap is CLOSED.** All eight discretes are surfaced as chips in both `HardwarePanel.jsx` and `HardwareSetupCard.jsx`, from a shared `hardwareDiscretes.js` so the two cannot drift. Switches and momentary buttons are tinted differently on purpose — reading one as the other is the likeliest misdiagnosis at this panel. Verified rendering against a live broker stream. Backward compatibility with the original 4- and 8-field sketches is preserved and explicitly tested: a field the panel does not publish shows no chip at all, rather than a permanently dark one that reads as a broken switch.
* **An ACL trap worth recording:** the publisher account can subscribe successfully and then receive nothing, because it is publish-only by topic ACL. That looks exactly like a dead board. `npm run hardware:listen` now says so explicitly when it sees zero messages.

### E. Physical hardware readiness — BUILT, BLOCKED ON PURCHASE

**CORRECTION (2026-12-28): the original claim that the tree contains zero Gamepad code is no longer true.** `src/controls/gamepadAdapter.js` exists, is mounted in `useKeyboardControls.js`, and flies the aeroplane.

1. **USB joysticks / yokes, throttle quadrants, rudder pedals: BUILT, NEVER CONNECTED.** The adapter polls `navigator.getGamepads()` on `requestAnimationFrame`, merges multiple devices, and feeds the same `hardwareMapper` as the MQTT link with its own owner id and deadzone. Proven against a synthetic `Gamepad` snapshot — 21 unit tests and 18 browser control-path checks, including that a yoke and separate pedals combine correctly, that an idle device never zeroes an axis another is commanding, and that unplugging one device does not steal an axis the MQTT panel is holding. **What remains unproven is everything device-specific:** axis order, axis count, sign conventions, button layout, and whether `GAMEPAD_AXIS_DEADZONE = 0.08` suits a sprung yoke. Tracked as `H2`–`H4`.
2. **Browser capability is favourable.** The Gamepad API needs no permission dialog (a device appears after a user gesture / button press), covers nearly all consumer joysticks, yokes, pedals and quadrants as standard HID gamepads, and supports multiple simultaneous devices natively. WebHID (Chromium-only) is needed for non-standard devices and *does* require an explicit permission prompt and a secure context.
3. **The architecture will accept devices without replacing anything.** `hardwareMapper.js` is already device-agnostic: it consumes a parsed sample object and applies arming, deadzones, change thresholds, edge/level semantics and a watchdog. A Gamepad adapter would be a sibling of `mqttAdapter.js` — poll `navigator.getGamepads()` in a rAF loop, build the same sample shape, feed the same mapper, claim axes through the same `axisOwnership` protocol. Keyboard, HUD, 3D cockpit and the MQTT link all keep working untouched.
4. **MQTT should NOT be in the physical-hardware path.** For a USB device plugged into the same machine it adds a broker, a network hop, credentials and ~35 ms of publish latency for no benefit. MQTT earns its place only where it is used now — reaching a microcontroller that lives on another machine. Keep both transports; do not migrate one onto the other.
5. **Partly built since.** `gamepaddisconnected` handling is DONE, including re-plug re-arming and — found by a browser test reading `aileron 0.800, owner null` — centring the surfaces on abrupt loss rather than merely dropping the ownership claim. The mapper's constants are no longer fixed: `owner`, `axisDeadzone` and `deviceLabel` are per-device, and `invert`/`unipolar` exist as binding data.
   **Still deliberately deferred:** calibration capture (min/centre/max), expo, and the button-mapping UI. These are not hard to build; they are hard to build *correctly* without a device to build them against, and a calibration screen designed around a guess would be rewritten the moment real hardware arrived. `DEFAULT_BINDING` is plain data, so adding that layer later is configuration rather than redesign.

**Explicitly: neither the Velxio emulator nor a synthetic `Gamepad` is evidence of physical hardware support.** Together they prove the decision layer, the arbitration protocol and the control pipeline are correct and safe under a real, asynchronous, noisy 10 Hz external stream and under a multi-device polled API. They prove nothing about USB enumeration, a specific device's axis ordering, calibration, or how a worn yoke behaves near centre.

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
| B | **Physical joystick / flight yoke** | ✔ | ✔ | ✔ | **BLOCKED ON PURCHASE** — adapter built and flying | `gamepadAdapter.js`, mounted in `useKeyboardControls.js`; 21 unit + 18 browser checks against a synthetic device | Connect a real yoke; confirm `DEFAULT_BINDING`; then build calibration | **Highest — Level 1 blocker, now a purchase not a build** |
| B | **Physical throttle control / quadrant** | ✔ | ✔ | ✔ | **BLOCKED ON PURCHASE** — lever axis implemented | Unipolar `[-1,1] → [0,1]` rescale; baselined on connect so a parked lever cannot pull the engine to idle | Confirm lever direction on a real quadrant (`invert` is already binding data) | High |
| B | **Rudder pedals** | — | ✔ | ✔ | **BLOCKED ON PURCHASE** — twist/pedal axis implemented | `mergePads()`; yoke + separate pedals unit-tested as two devices | Toe-brake axes, which no synthetic test can design | High |
| B | Landing-gear control | — | ✔ | ✔ | NOT APPLICABLE for the C172 (fixed gear); channel reserved | `CONTROL_DEFAULTS.gear`, `T.GEAR_POS` | Only if a retractable type is added | Low |
| B | Flaps and trim controls | ✔ | ✔ | ✔ | DONE in software; virtual-hardware flaps button verified | flap detent checks in control-path run; `KrFlapLever.jsx` | Map to a physical switch / trim wheel when hardware arrives | Medium |
| B | Virtual hardware control board (our stand-in) | — | — | — | **DONE and flown live** | **84** hardware unit tests (incl. 17 stub-transport); `Velxio/esp32-full-cessna-controls-v2.vlx` (16 fields at a **measured 10 Hz**, heading-bug encoder + starter watchdog); Tier-3 chips surfaced; `fly-circuit-velxio.mjs` **25/25** over the real broker | — | — |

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
| E | Autopilot control panel | — | ✔ | ✔ | **DONE** — two-axis, KAP 140-style | `autopilot.js`, `AutopilotPanel.jsx`; `ROL`/`HDG`/`NAV` + `ALT`/`VS`/`PIT`; 25° bank and 700 fpm servo limits; envelope and data drop-out; overridden by any pilot input on a claimed axis via `axisOwnership`. **36** unit + **29/29** in flight | A yaw channel is deliberately **not** planned — the real C172S autopilot is two-axis | — |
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
| Flight | Instrument flying / IFR | — | ✔ | ✔ | PARTIALLY DONE — full instrument suite, real weather and now an autopilot, but **no ILS/VOR and no approach procedures** | `glassDisplays.js`, `autopilot.js`; absence of nav receivers | Nav receivers plus published approaches, coupled to the autopilot `NAV` channel that is already in place | High |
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
| Training | Instrument-flying exercises | — | ✔ | ✔ | NOT STARTED | — | Now depends only on nav receivers; the autopilot half is DONE | Medium |
| Audio | Headphones / audio | ✔ | ✔ | ✔ | DONE — procedural engine, wind, stall horn, flap motor, switch clicks | `audio/audioManager.js` (zero sound assets) | No ATC or radio audio | Low |

---

## 6. Current level assessment (honest)

**1. Have we achieved Level 1?** **Substantially, but not completely.** Everything Level 1 exists *for* — learning basic flight controls and navigation — works: real physics, real instruments, real airports, takeoff through landing, GPS navigation, audio. The one Level 1 item missing is the one listed twice in the mentor's list: **a joystick and a throttle control**. Not the software axes — the physical devices and the browser code to read them. Call it **Level 1 at roughly 85 %: complete in software, incomplete in hardware.**

**2. How much of Level 2?** Roughly **50 %** as of 2026-12-28 (was 40 %), and unevenly. The *simulation* half is strong — real weather, turbulence, a full instrument panel, procedures, checklists, multiple airports. The *equipment* half is near zero: no yoke, no pedals, no quadrant, no multiple displays, no physical panels. The autopilot has since landed, so the missing simulation pieces are now: no VOR/ILS, no ATC, no failures.

**3. Are we anywhere near Level 3?** **No.** We have one genuine Level 3 ingredient (aircraft-specific avionics modelled in software) and a partial second (checklist and stage tracking as the seed of assessment). Full cockpit replica, motion, projection and an instructor operating station are not started. And regardless of software, **no claim of a professional flight training device or of regulatory approval can be made.**

**4. What prevents us claiming Level 2?** Three things now, in order: (a) no physical flight controls — the *code* to read them exists, the devices do not; (b) no radio-navigation reception, so instrument flying cannot be practised as a procedure; (c) no failure or emergency modelling, so "flight procedures" stops at the normal checklist. *(The autopilot, previously item (b), is DONE.)*

**5. Biggest technical blockers.** The Gamepad adapter now exists, so the only remaining hardware blocker is **buying a device**. The JSBSim piston shortfall is **confirmed**: re-measured on 2026-12-28, `measure-performance.mjs --fuel=168` reproduces `498.0 fpm` at `2,485.96 lb` exactly, against a POH `730 fpm`. It remains the one thing undermining physics credibility. (A doubt raised against this figure from a live circuit trace has been **withdrawn as wrong** — see §7.) Everything else is additive work, not blocked work.

**6. Completable through software alone (no purchase).** Still open: VOR/ILS reception, failure injection, instructor scenarios, scoring and reports, real taxiway geometry, night lighting, multi-monitor pop-out, and the altimeter/ASI instrument-correctness debt (`D2`, `D3`). **Delivered since this audit:** the Gamepad adapter, the autopilot, Tier-3 panel readouts and the encoder binding. The calibration layer is the one item that is *not* purely software — it needs a device to calibrate against.

**7. Requires buying hardware.** A yoke or joystick, rudder pedals, a throttle quadrant, additional monitors, a VR headset, physical switch panels, motion. Note the ordering: the software adapter should be written *first* — it can be developed against any cheap gamepad or a keyboard-backed stub.

**8. Emulatable until hardware arrives.** Exactly what is already being done, and now in two independent ways: the Velxio ESP32 over a real broker at a measured 10 Hz, and a synthetic `Gamepad` snapshot driven through the real adapter. Between them they can stand in for a yoke, quadrant, pedals and switch panel indefinitely.

### What this project is, most accurately

**A realistic desktop flight-simulator prototype, delivered in the browser.**

Not "a basic flight simulator": the physics come from an external authoritative FDM, the terrain and weather are real-world data, and the instruments are functional rather than decorative. Not merely a POC either: it survives automated verification across weather, airport, control and hardware suites and flies a complete cycle. But explicitly **not a cockpit hardware-integrated simulator** — the only hardware is still virtual, even though the browser-side code to read real devices now exists — and **not a professional flight training device** by any measure.

---

## 7. Remaining gaps by category

**Aircraft and flight physics.** The climb-rate deficit (JSBSim piston model delivering 121.6 of 180 hp) is **confirmed and remains the most valuable single physics fix**. Re-measured 2026-12-28: `498.0 fpm` at `2,485.96 lb`, Vy `80.1 kt` — the original figure reproduced exactly. At a lighter 2,350 lb it manages `529.8 fpm`, still short of book at a weight 200 lb below gross.

> **A measurement lesson worth keeping.** A doubt was raised against this figure on the strength of a live circuit trace showing +835 fpm, and a follow-up browser probe showing 671 fpm. **Both were wrong.** Each averaged over a window of a few seconds, against a C172 phugoid period of 30-40 s, so both sat on a phugoid peak and looked perfectly steady — the browser was even carrying the same 336 lb of fuel, so weight was never the explanation. `measure-performance.mjs` tests steadiness over a proper window and is the only harness whose numbers should be quoted. **Do not make performance claims from ad-hoc flight traces.** There is no failure modelling at all: no engine failure, no magneto drop, no alternator failure, no vacuum or static blockage, no fuel-starvation scenario beyond the honest fuel-valve behaviour. Oil temperature is not modelled. Only one aircraft type exists. *Realistic completion:* a failure-injection channel into the worker, and — if re-measurement confirms it — a power-curve correction validated against the POH climb table.

> **Design constraint for the failure channel.** Model failures as **explicit injected state**, not by writing unusual values into JSBSim properties. A non-finite value reaching the flight model is unrecoverable: it destroys the integrator, the aeroplane disappears and every instrument reads NaN, and nothing short of a reload brings it back. A failures system is by definition in the business of making things go wrong, so it needs that boundary from the first commit. See `R-09` in the tracker.

**Ground operations.** Taxiing, steering and braking work physically, but there is nothing to taxi *on*: one procedural parallel taxiway, no real layout, no hold-short markings, no signage, no apron or gate positions, no ground clearances. *Realistic completion:* pull taxiway polygons from OpenStreetMap or an airport-layout source for the five fields and render them with correct markings.

**World and airport environment.** Five airports against a global DEM — the terrain scales worldwide today, the *airport data* does not (it is a hand-curated literal in `airportCatalogue.js`, although the normaliser is written so adding one is pure data). No buildings, no night lighting, no PAPI/VASI, no approach lighting. Floating-origin rebasing is absent, so very long flights will eventually lose ENU precision.

**Weather.** The strongest subsystem. Remaining: the long cross-country case (Stage 6) has never been flown; TAF and SIGMET are parsed but never exercised against live advisories; non-standard lapse rates cannot be reproduced through JSBSim's atmosphere; vertical wind is always zero; and no cockpit altimeter can be set to the live QNH — so the one place weather should bite the pilot does not.

**Navigation and avionics.** The heading and altitude bugs are **no longer inert selections** — the autopilot consumes both as coupled modes, and the Velxio rotary knob now steers the aeroplane through the heading bug with `HDG` engaged. Still missing: VOR, localiser, glideslope, DME and approach procedures. The radios remain honest state machines with nothing on the other end, and the barometric setting still drives only the PFD (`D2`).

**Hardware.** See §3E, which has been rewritten. Physical-device code now exists and works against synthetic devices: multi-device merging, per-device deadzone and owner, and disconnect handling including centring the surfaces on abrupt loss. What is absent is **calibration capture, expo and button mapping** — deliberately, because they cannot be designed without a device to design them against — and any evidence at all from real hardware. Tracked as `H2`–`H4`.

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

**What have we achieved?** An authoritative JSBSim WASM flight model at 120 Hz driving a Cessna 172S; five real airports built from published OurAirports geometry on global AWS Terrarium elevation with real aerial imagery; in-session airport switching without reloading the engine; a complete C172S control and systems set with honest electrical and fuel interlocks; an original PFD/MFD/six-pack instrument suite; a live, position-aware real-world weather engine that feeds JSBSim atmospheric properties and nothing else; procedural audio, annunciators, state-verified checklists and a read-only flight instructor; a virtual hardware control board (ESP32 in Velxio → Mosquitto → MQTT over WebSocket → mapper → JSBSim + PFD heading bug) that has now **flown a complete circuit over the live broker**; a **Gamepad adapter** for USB yokes, quadrants and pedals, proven against synthetic devices; and a **two-axis KAP 140-style autopilot** with `HDG`, `NAV`, `ALT`, `VS`, `ROL` and `PIT`, whose servos are overridden by any pilot input on a claimed axis — keyboard, HUD, Velxio or gamepad alike — because it is simply another claimant in `axisOwnership`. **255 unit tests pass** (hardware 84, autopilot 36, airport 22, weather 113), alongside browser suites for the autopilot in flight, the gamepad control path, hybrid input and the live circuit.

**Where do we stand today?** A realistic browser-delivered single-aircraft simulator prototype. Level 1 is ~90 % — complete in software, and the browser code to read physical controls now exists, so what is missing is the devices themselves. Level 2 is roughly 50 % now the autopilot has landed: strong on simulation, still empty on equipment. Level 3 has not been approached and cannot be claimed.

**What is missing to reach each level?** *Level 1:* a physical joystick and throttle, plus the browser Gamepad code to read them. *Level 2:* yoke, pedals, quadrant, multiple displays and physical panels — and in software, VOR/ILS reception, failure modelling and real taxiways (the autopilot is now DONE). *Level 3:* a full cockpit replica, motion, projection, an instructor operating station, multiple aircraft, ATC, scenario authoring and assessment — plus regulatory approval, which is outside engineering entirely.

**What should we build next?** Everything in the original recommendation except failure injection has been delivered. The revised order is:

1. **Fly the autopilot by hand.** It has only ever been flown by its own tests. Half an hour, and it will surface feel problems no assertion catches — the same argument that preceded the live circuit, which found four real defects.
2. **Re-measure climb performance** before any engine-XML work is approved (see item 5 above).
3. **`D2` — the altimeter.** The standby and 2D altimeters ignore the Kollsman setting while the PFD honours it, so the instruments actively disagree. Cheap, and it undermines any training scenario built on top of it.
4. **Failure injection and instructor scenarios (Phase 4).** The best-argued next feature, because it pairs with the hardware already built: mag drop, fuel starvation and alternator failure are handled with the magnetos, fuel selector and master switch — exactly the Tier-3 switches on the Velxio panel. Build the failure channel as explicit injected state, **not** by writing unusual values into JSBSim properties: a non-finite value reaching the flight model is unrecoverable, as `R-09` records.
5. **Radio navigation (Phase 5)**, which the autopilot's `NAV` channel is now ready to couple to. The phased plan is in [`FLIGHT_SIMULATOR_DEVELOPMENT_ROADMAP.md`](./FLIGHT_SIMULATOR_DEVELOPMENT_ROADMAP.md) and the tracking sheet in [`FLIGHT_SIMULATOR_MASTER_TRACKER.md`](./FLIGHT_SIMULATOR_MASTER_TRACKER.md).
