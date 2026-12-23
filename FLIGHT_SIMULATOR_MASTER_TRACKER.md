# Flight Simulator — Master Tracker

**Created:** 2026-12-23 · **Last updated:** 2026-12-23
**Full evidence:** [`FLIGHT_SIMULATOR_MASTER_AUDIT.md`](./FLIGHT_SIMULATOR_MASTER_AUDIT.md) · **Plan:** [`FLIGHT_SIMULATOR_DEVELOPMENT_ROADMAP.md`](./FLIGHT_SIMULATOR_DEVELOPMENT_ROADMAP.md)

This is the working checklist. Every mentor requirement has an ID. Update the **Status** column as work lands; do not mark DONE without naming the evidence.

**Status vocabulary:** `DONE` · `PARTIAL` · `IMPL` (code exists, end-to-end unverified) · `RESEARCHED` · `NOT STARTED` · `N/A`

---

## Level snapshot

| Level | Achieved | Blocking items |
|---|---|---|
| **Level 1 — Basic flight simulator** | **~85 %** — complete in software, incomplete in hardware | `B-02` joystick, `B-03` throttle control |
| **Level 2 — Realistic cockpit simulator** | **~40 %** — strong simulation, no equipment | `B-02`/`B-03`/`B-04`, `E-01` autopilot, `C-06` nav receivers, `S-04` failures |
| **Level 3 — Professional training device** | **~5 %** — avionics-in-software only | Nearly everything; no certification claim is made or possible |

---

## A. Computing system

| ID | Requirement | L1 | L2 | L3 | Status | Evidence / Next step |
|---|---|---|---|---|---|---|
| A-01 | Gaming / high-performance PC | ✔ | ✔ | ✔ | N/A | User-supplied |
| A-02 | GPU-class requirement published | — | ✔ | ✔ | PARTIAL | `perf-check.mjs`, `perf-cockpit.mjs` exist → benchmark & publish min/recommended spec |
| A-03 | RAM / storage / OS | ✔ | ✔ | ✔ | N/A | Browser-delivered, no install |

## B. Flight control system

| ID | Requirement | L1 | L2 | L3 | Status | Evidence / Next step |
|---|---|---|---|---|---|---|
| B-01 | Roll / pitch / yaw commanded in software | ✔ | ✔ | ✔ | DONE | `keyBindings.js`, `axisOwnership.js`; control-path test 20/20 (2026-12-23) |
| B-02 | **Physical joystick / flight yoke** | ✔ | ✔ | ✔ | **NOT STARTED** | No Gamepad code in `src/` → Roadmap Phase 2 |
| B-03 | **Physical throttle control / quadrant** | ✔ | ✔ | ✔ | **NOT STARTED** | Software throttle DONE → Roadmap Phase 2 |
| B-04 | **Rudder pedals** | — | ✔ | ✔ | **NOT STARTED** | Software rudder DONE → Roadmap Phase 2 |
| B-05 | Landing-gear control | — | ✔ | ✔ | N/A | C172 is fixed-gear; `gear` channel reserved |
| B-06 | Flaps control | ✔ | ✔ | ✔ | DONE | 4 detents + motor lag; verified in control-path run |
| B-07 | Trim control | ✔ | ✔ | ✔ | DONE | `R`/`F` keys, 3D trim wheel, Velxio trim pot |
| B-08 | Virtual hardware board (Tier 1–2) | — | — | — | DONE | `43/43` unit tests (`2026-12-23`); `verify-hardware-control-path.mjs` |
| B-09 | Virtual hardware board (Tier 3 switches) | — | — | — | IMPL | Mapper + `starter` watchdog + `43/43` unit tests done; **not surfaced in `HardwarePanel.jsx`**, live Mosquitto link UNVERIFIED → Phase 1 |
| B-10 | Rotary encoder bound to a function | — | — | — | IMPL | `encoderPosition` (`±5°`/detent `adjustHeadingBug`) + `encoderButton` (`syncHeadingBug`) wired & unit-tested (`43/43`); **not in `HardwarePanel.jsx`**, live link UNVERIFIED → Phase 1 |
| B-11 | Gamepad calibration / inversion / deadzone / sensitivity | ✔ | ✔ | ✔ | NOT STARTED | → Phase 2 |
| B-12 | Button mapping UI + profile persistence | — | ✔ | ✔ | NOT STARTED | → Phase 2 |
| B-13 | Multiple simultaneous devices | — | ✔ | ✔ | NOT STARTED | Axis-ownership protocol already supports it → Phase 2 |
| B-14 | Device disconnection handling | ✔ | ✔ | ✔ | PARTIAL | MQTT watchdog DONE (`WATCHDOG_MS`); no gamepad equivalent yet |

## C. Cockpit instruments

| ID | Requirement | L1 | L2 | L3 | Status | Evidence / Next step |
|---|---|---|---|---|---|---|
| C-01 | Airspeed indicator | ✔ | ✔ | ✔ | DONE | `sixPack.js`, `glassDisplays.js` (2D/standby still on C172P limits) |
| C-02 | Altimeter | ✔ | ✔ | ✔ | PARTIAL | PFD baro-corrected; standby/2D ignore `baroInHg` → Phase 7 |
| C-03 | Artificial horizon | ✔ | ✔ | ✔ | DONE | `glassDisplays.js` |
| C-04 | Heading indicator + bug | ✔ | ✔ | ✔ | DONE | `avionicsState.headingBug`, keys `,`/`.` |
| C-05 | Vertical speed indicator | ✔ | ✔ | ✔ | DONE | `T.VERTICAL_SPEED` |
| C-06 | Navigation instruments (VOR / ILS / DME) | ✔ | ✔ | ✔ | PARTIAL | GPS/Direct-To CDI only; **no RF reception** → Phase 5 |
| C-07 | Communication panel | ✔ | ✔ | ✔ | PARTIAL | `radioState.js` — correct bands/steps/XPDR; nothing received or transmitted |
| C-08 | Engine instrument panel | — | — | ✔ | DONE | MFD: RPM, MAP, oil press, EGT, CHT, fuel L/R, volts/amps/battery |
| C-09 | Annunciators / warnings | — | ✔ | ✔ | DONE | 9 hysteresis-latched warnings in `systems/warnings.js` |

## D. Visual system

| ID | Requirement | L1 | L2 | L3 | Status | Evidence / Next step |
|---|---|---|---|---|---|---|
| D-01 | One or two monitors | ✔ | — | — | DONE | `verify-ui-layout.mjs` 114/114 (recorded) |
| D-02 | Multiple displays | — | ✔ | ✔ | NOT STARTED | Pop-out instrument window → Phase 8 |
| D-03 | VR headset | — | ✔ (opt) | ✔ | NOT STARTED | WebXR; large effort |
| D-04 | Head tracking | — | ✔ | ✔ | PARTIAL | Mouse-drag + numpad glance in `CameraRig.jsx`; no tracker |
| D-05 | Cockpit view projection | — | — | ✔ | N/A | Physical installation |
| D-06 | Out-the-window scene | ✔ | ✔ | ✔ | PARTIAL | Real DEM + imagery; placeholder airport objects, no buildings → Phase 6 |

## E. Advanced hardware / avionics

| ID | Requirement | L1 | L2 | L3 | Status | Evidence / Next step |
|---|---|---|---|---|---|---|
| E-01 | **Autopilot** | — | ✔ | ✔ | **NOT STARTED** | Passive flight director only → Phase 3 |
| E-02 | Radio navigation panel | — | ✔ | ✔ | PARTIAL | State machine only → Phase 5 |
| E-03 | Engine instrument panel (hardware) | — | — | ✔ | N/A for now | Software MFD DONE |
| E-04 | Physical switches | — | ✔ | ✔ | PARTIAL | Virtual switches via Velxio; no physical panel |
| E-05 | Circuit breakers | — | ✔ | ✔ | NOT STARTED | Phase F — zero implementation |
| E-06 | Motion platform | — | — | ✔ (opt) | N/A | Out of scope |

## S. Simulation capabilities

| ID | Requirement | L1 | L2 | L3 | Status | Evidence / Next step |
|---|---|---|---|---|---|---|
| S-01 | Basic flight controls & navigation | ✔ | ✔ | ✔ | DONE | Control-path test; `navigationState.js` |
| S-02 | Realistic flight dynamics | — | ✔ | ✔ | PARTIAL | JSBSim 120 Hz, POH-checked stalls; **climb 498 vs 730 fpm** → Phase 7 |
| S-03 | Multiple aircraft types | — | — | ✔ | NOT STARTED | Loader parameterised; only C172 configs ship |
| S-04 | Engine failures / emergencies | — | ✔ | ✔ | **NOT STARTED** | No failure injection → Phase 4 |
| S-05 | Takeoff and landing | ✔ | ✔ | ✔ | DONE (stale evidence) | `run-autonomous-flight.mjs`; **not re-flown 2026-12-23** → Phase 7 |
| S-06 | VFR flight | ✔ | ✔ | ✔ | DONE | Instructor pattern, visual scene |
| S-07 | IFR / instrument flying | — | ✔ | ✔ | PARTIAL | Instruments + weather yes; no approaches, no receivers → Phase 5 |
| S-08 | Airport operations and taxiing | — | ✔ | ✔ | PARTIAL | Steering/brakes work; taxiways procedural → Phase 6 |
| S-09 | ATC communication | — | ✔ | ✔ | NOT STARTED | Radios have state, no reception → Track 3 |
| S-10 | Wind direction and speed | — | ✔ | ✔ | DONE | `weatherEngine.js`; 113/113 (2026-12-23) |
| S-11 | Gusts and turbulence | — | ✔ | ✔ | DONE | JSBSim milspec model driven by real conditions |
| S-12 | Visibility, clouds, precipitation | — | ✔ | ✔ | DONE | `weatherVisualModel.js`, `WeatherVisuals.jsx` |
| S-13 | Real-world weather data | — | ✔ | ✔ | DONE | Open-Meteo + NOAA; every value quality-tagged; `NO DATA` fallback |
| S-14 | Weather affecting pilot procedure (set QNH) | — | ✔ | ✔ | NOT STARTED | Altimeter cannot be set to live QNH → Phase 7 |
| S-15 | Navigation and autopilot | — | ✔ | ✔ | PARTIAL | GPS navigation DONE; autopilot NOT STARTED |
| S-16 | Night operations / lighting | — | ✔ | ✔ | NOT STARTED | No runway edge/PAPI/approach lighting → Phase 6 |
| S-17 | Audio / headphones | ✔ | ✔ | ✔ | DONE | Procedural `audioManager.js`, zero sound assets |

## T. Training capabilities

| ID | Requirement | L1 | L2 | L3 | Status | Evidence / Next step |
|---|---|---|---|---|---|---|
| T-01 | Checklists / flight procedures | — | ✔ | ✔ | DONE | 9 procedures, 53 items, strict verification; 4 honestly `NOT_SIMULATED` |
| T-02 | Live instructor guidance | — | ✔ | ✔ | DONE | `instructorEngine.js`, read-only by design; `verify-instructor.mjs` 14/14 (recorded) |
| T-03 | Instructor-controlled scenarios | — | — | ✔ | NOT STARTED | Instructor cannot inject anything → Phase 4 |
| T-04 | Instructor operating station | — | — | ✔ | NOT STARTED | → Track 3 |
| T-05 | Pilot performance assessment | — | — | ✔ | PARTIAL | Stage tracking + checklist state; no scoring |
| T-06 | Training reports | — | — | ✔ | NOT STARTED | Depends on T-05 |
| T-07 | Emergency scenario simulation | — | ✔ | ✔ | NOT STARTED | Depends on S-04 |
| T-08 | Regulatory approval | — | — | ✔ | N/A | **Not claimed, not pursued** |

## W. World and data

| ID | Requirement | Status | Evidence / Next step |
|---|---|---|---|
| W-01 | Real terrain elevation | DONE | AWS Terrarium, global, z≤14, orthometric/MSL |
| W-02 | Real aerial imagery | DONE | USGS NAIP (CONUS ~1 m) / EOX Sentinel-2 (global ~10 m) + honest fallback |
| W-03 | Real airports | PARTIAL | **5** airports (KHAF, KSQL, KPAO, EGHI, OMDB), OurAirports-derived, quality-tagged; `test:airport` 22/22 |
| W-04 | Real runway geometry | DONE | Endpoint-derived with displaced-threshold convention detection |
| W-05 | Airport switching in session | DONE | `relocate` + `loadGeneration`; `verify-airport-switching.mjs` 58/58 (recorded) |
| W-06 | Real taxiways / markings / signage | NOT STARTED | Procedural primitives only → Phase 6 |
| W-07 | Buildings and scenery | NOT STARTED | Hangars/apron are placeholders |
| W-08 | Worldwide airport scalability | PARTIAL | Terrain is global; airport catalogue is a hand-curated literal → Track 3 |
| W-09 | Floating-origin rebasing | NOT STARTED | Matters only for long cross-country |

## R. Risks to clear

| ID | Risk | Severity | Action |
|---|---|---|---|
| R-01 | **`admin@123` MQTT password committed in two tracked `.vlx` files** | High | Rotate credentials, scrub/gitignore sketches — do this first |
| R-02 | Live MQTT transport has no automated test | Medium | Stub-client transport test → Phase 1 |
| R-03 | JSBSim climb deficit (498 vs 730 fpm) | Medium | → Phase 7 |
| R-04 | Root docs reconciled `2026-12-23` (`PROJECT_STATUS`, `FEATURE_CAPABILITY_MATRIX`, `DOCUMENTATION_INDEX` + `virtual-hardware-emulation.md`) | Low | Keep updated as remaining Phase 1 UI/test items close |
| R-05 | Several docs still say "4 airports"; code has 5 | Low | Fix on next doc reconciliation |
| R-06 | Tier-3 work uncommitted; v2 `.vlx` untracked | Low | → Phase 1 |
| R-07 | External free services (Terrarium, NAIP, EOX, Open-Meteo non-commercial, NOAA) | Medium | Keep fallbacks; DEM has none |
