# Flight Simulator — Master Tracker

**Created:** 2026-12-23 · **Last updated:** 2026-12-28 (synced to commit `22f2abf`)
**Full evidence:** [`FLIGHT_SIMULATOR_MASTER_AUDIT.md`](./FLIGHT_SIMULATOR_MASTER_AUDIT.md) · **Plan:** [`FLIGHT_SIMULATOR_DEVELOPMENT_ROADMAP.md`](./FLIGHT_SIMULATOR_DEVELOPMENT_ROADMAP.md)

This is the working checklist. Every mentor requirement has an ID. Update the **Status** column as work lands; do not mark DONE without naming the evidence.

**Status vocabulary:** `DONE` · `PARTIAL` · `IMPL` (code exists, end-to-end unverified) · `RESEARCHED` · `NOT STARTED` · `BLOCKED` (built, waiting on a purchase) · `N/A`

> **Test baseline at this sync (`22f2abf`):** 255 unit tests passing — hardware `84`, autopilot `36`, airport `22`, weather `113`. Browser suites: autopilot-in-flight `29/29`, gamepad control path `18/18`, hybrid input `12/12`, live Velxio circuit `25/25`, hardware control path `25/25`.

---

## Level snapshot

| Level | Achieved | Blocking items |
|---|---|---|
| **Level 1 — Basic flight simulator** | **~90 %** — complete in software; the browser-side device code now exists, only the devices are missing | `B-02` joystick, `B-03` throttle — both now **BLOCKED on purchase**, not unbuilt |
| **Level 2 — Realistic cockpit simulator** | **~50 %** — `E-01` autopilot now DONE | `B-02`/`B-03`/`B-04` physical gear, `C-06` nav receivers, `S-04` failures |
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
| B-02 | **Physical joystick / flight yoke** | ✔ | ✔ | ✔ | **BLOCKED** (purchase) | `gamepadAdapter.js` built and mounted; flies a synthetic yoke end-to-end (`18/18` browser, `21` unit). **No physical device has ever been connected** → `H4` |
| B-03 | **Physical throttle control / quadrant** | ✔ | ✔ | ✔ | **BLOCKED** (purchase) | Lever axis implemented, including the unipolar `[-1,1] → [0,1]` rescale and baseline-on-connect so a parked lever cannot pull the engine to idle; unverified against real hardware → `H3`/`H4` |
| B-04 | **Rudder pedals** | — | ✔ | ✔ | **BLOCKED** (purchase) | Twist/pedal axis implemented; the two-device case (yoke + separate pedals) is unit-tested → `H4` |
| B-05 | Landing-gear control | — | ✔ | ✔ | N/A | C172 is fixed-gear; `gear` channel reserved |
| B-06 | Flaps control | ✔ | ✔ | ✔ | DONE | 4 detents + motor lag; verified in control-path run |
| B-07 | Trim control | ✔ | ✔ | ✔ | DONE | `R`/`F` keys, 3D trim wheel, Velxio trim pot |
| B-08 | Virtual hardware board (Tier 1–2) | — | — | — | DONE | `84` hardware unit tests; `verify-hardware-control-path.mjs` `25/25`; **a full circuit flown over the real broker** `25/25` (`fly-circuit-velxio.mjs`) |
| B-09 | Virtual hardware board (Tier 3 switches) | — | — | — | **DONE** | Tier-3 chips surfaced in `HardwarePanel.jsx` and `HardwareSetupCard.jsx` from a shared `hardwareDiscretes.js`, verified rendering against a live broker stream. Engine start, take-off and circuit flown entirely from the switch panel |
| B-10 | Rotary encoder bound to a function | — | — | — | **DONE** | `±5°`/detent heading bug plus click-sync. **Verified live over Mosquitto, and with `E-01` in HDG the knob now steers the aeroplane hands-off** (`verify-autopilot-flight.mjs`) |
| B-11 | Gamepad calibration / inversion / deadzone / sensitivity | ✔ | ✔ | ✔ | **BLOCKED** (purchase) | Per-device `owner`, `axisDeadzone` and `deviceLabel` are parameterised; `invert`/`unipolar` already exist as binding data. The calibration UI is **deliberately deferred** — it cannot be designed without a device to calibrate against → `H3` |
| B-12 | Button mapping UI + profile persistence | — | ✔ | ✔ | **BLOCKED** (purchase) | `DEFAULT_BINDING` is plain, overridable data, so this is configuration rather than redesign → `H2` |
| B-13 | Multiple simultaneous devices | — | ✔ | ✔ | **DONE** | `mergePads()` largest-magnitude rule; yoke + separate pedals unit-tested, including that an idle device never zeroes an axis another device is commanding |
| B-14 | Device disconnection handling | ✔ | ✔ | ✔ | **DONE** | MQTT watchdog, `gamepaddisconnected` release, and re-plug re-arming. **Abrupt loss now CENTRES the surfaces it was holding** — it previously dropped only the ownership claim and left the aileron hard over |

## C. Cockpit instruments

| ID | Requirement | L1 | L2 | L3 | Status | Evidence / Next step |
|---|---|---|---|---|---|---|
| C-01 | Airspeed indicator | ✔ | ✔ | ✔ | DONE | `sixPack.js`, `glassDisplays.js` (2D/standby still on C172P limits) |
| C-02 | Altimeter | ✔ | ✔ | ✔ | **DONE** | `D2` FIXED 2026-12-28: standby/2D altimeters now apply `indicatedAltitudeFt()`, the same conversion as the PFD tape, so the instruments can no longer disagree. A Kollsman subscale window was added so the setting is visible. `npm run test:instruments` 6/6, verified to fail against the pre-fix code. **Remaining (`W6`):** the live weather QNH is still not connected to `avionics.baroInHg`, so the pilot sets it by hand |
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
| E-01 | **Autopilot** | — | ✔ | ✔ | **DONE** | Two-axis, KAP 140-style (`autopilot.js`, `AutopilotPanel.jsx`): `ROL`/`HDG`/`NAV` lateral, `ALT`/`VS`/`PIT` vertical, 25° bank and 700 fpm servo limits, envelope drop-out, mode annunciator. **Pilot override disengages it from keyboard, HUD, Velxio and gamepad alike** — through `axisOwnership`, with no input module knowing it exists. `36` unit, `29/29` in flight |
| E-02 | Radio navigation panel | — | ✔ | ✔ | PARTIAL | State machine only → Phase 5 |
| E-03 | Engine instrument panel (hardware) | — | — | ✔ | N/A for now | Software MFD DONE |
| E-04 | Physical switches | — | ✔ | ✔ | PARTIAL | Virtual switches via Velxio; no physical panel |
| E-05 | Circuit breakers | — | ✔ | ✔ | NOT STARTED | Phase F — zero implementation |
| E-06 | Motion platform | — | — | ✔ (opt) | N/A | Out of scope |

## S. Simulation capabilities

| ID | Requirement | L1 | L2 | L3 | Status | Evidence / Next step |
|---|---|---|---|---|---|---|
| S-01 | Basic flight controls & navigation | ✔ | ✔ | ✔ | DONE | Control-path test; `navigationState.js` |
| S-02 | Realistic flight dynamics | — | ✔ | ✔ | PARTIAL | JSBSim 120 Hz, POH-checked stalls. **Climb deficit CONFIRMED by re-measurement on 2026-12-28:** `498.0 fpm` at `2,485.96 lb`, Vy `80.1 kt`, against POH `730 fpm` — a 32 % shortfall, reproduced exactly. Phase 1c established the cause is the piston model delivering 121.6 of 180 hp, not drag (`L/D` is a correct 10.5). Also measured at a lighter 2,350 lb: `529.8 fpm`, Vy `78.8 kt` — still short, and at a weight 200 lb BELOW gross where it should beat book. See `R-03` |
| S-03 | Multiple aircraft types | — | — | ✔ | NOT STARTED | Loader parameterised; only C172 configs ship |
| S-04 | Engine failures / emergencies | — | ✔ | ✔ | **NOT STARTED** | No failure injection → Phase 4 |
| S-05 | Takeoff and landing | ✔ | ✔ | ✔ | DONE | Re-flown 2026-12-28: engine start, take-off, climb, circuit and descent **commanded entirely from external hardware over the real broker**, with whole-trajectory assertions (peak bank 39.8°, slowest 68 kt, zero engine-out samples across 1,444 samples) |
| S-06 | VFR flight | ✔ | ✔ | ✔ | DONE | Instructor pattern, visual scene |
| S-07 | IFR / instrument flying | — | ✔ | ✔ | PARTIAL | Instruments + weather yes; no approaches, no receivers → Phase 5 |
| S-08 | Airport operations and taxiing | — | ✔ | ✔ | PARTIAL | Steering/brakes work; taxiways procedural → Phase 6 |
| S-09 | ATC communication | — | ✔ | ✔ | NOT STARTED | Radios have state, no reception → Track 3 |
| S-10 | Wind direction and speed | — | ✔ | ✔ | DONE | `weatherEngine.js`; 113/113 (2026-12-23) |
| S-11 | Gusts and turbulence | — | ✔ | ✔ | DONE | JSBSim milspec model driven by real conditions |
| S-12 | Visibility, clouds, precipitation | — | ✔ | ✔ | DONE | `weatherVisualModel.js`, `WeatherVisuals.jsx` |
| S-13 | Real-world weather data | — | ✔ | ✔ | DONE | Open-Meteo + NOAA; every value quality-tagged; `NO DATA` fallback |
| S-14 | Weather affecting pilot procedure (set QNH) | — | ✔ | ✔ | PARTIAL | The altimeter is now settable and its subscale is visible (`D2` fixed, `W6` half-closed), so setting QNH by hand with `;` / `'` is a real procedure with a real effect. **Still missing:** nothing feeds the weather engine's live QNH to the altimeter, and no checklist step asks for it |
| S-15 | Navigation and autopilot | — | ✔ | ✔ | **DONE** (for GPS) | GPS navigation plus autopilot `NAV` tracking a real Direct-To leg with a cross-track intercept — a COURSE, not a bearing chase. RF-based navigation is still absent → `C-06` |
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
| R-01 | `admin@123` MQTT password committed in tracked `.vlx` files | **Accepted** | **Closed as a deliberate decision — do not re-raise.** Private repo; the account can only publish to one topic subtree on a broker bound to one LAN address and localhost. Recorded as `H1` in `KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`. It becomes a live risk only if the repo is made public or the broker leaves the LAN |
| R-02 | Live MQTT transport has no automated test | **Closed** | `mqttAdapter.test.mjs` — 17 stub-client tests covering connect, auth, a rejected subscribe, malformed payloads, a socket dropped mid-crank and reconnect re-arming. It found a real defect: `subscribe()` called listeners unguarded, so a throwing subscriber took down the mounting component |
| R-03 | JSBSim climb deficit (`498` vs `730` fpm) | **CONFIRMED** (re-measured 2026-12-28) | `measure-performance.mjs --fuel=168` reproduces the original figure **exactly**: `498.0 fpm` at `2,485.96 lb`, measured Vy `80.1 kt`. The register was right. **A doubt raised earlier on this register — that a live circuit showed +835 fpm — was WRONG and has been withdrawn:** that reading, and a 671 fpm follow-up, both came from averaging over a 4-second window, which is far shorter than the C172 phugoid period of 30-40 s, so both sat on a phugoid peak and looked steady. The harness tests steadiness over a proper window; ad-hoc browser traces must not be used for performance claims. Fixing it means editing `engIO360C.xml` and needs explicit approval |
| R-04 | Root docs reconciled `2026-12-23` (`PROJECT_STATUS`, `FEATURE_CAPABILITY_MATRIX`, `DOCUMENTATION_INDEX` + `virtual-hardware-emulation.md`) | Low | Keep updated as remaining Phase 1 UI/test items close |
| R-05 | Several docs still say "4 airports"; code has 5 | Low | Fix on next doc reconciliation |
| R-08 | **The Velxio board publishes at `10 Hz`, not the `~28 Hz` the sketch asks for** | Low | Measured on the live board: 40 messages in 4.0 s. The emulator cannot keep up with `delay(35)`. Harmless — a full circuit flies fine at 10 Hz — but every document claiming `~28 Hz` is wrong, and tests should keep using the measured rate so a smoothness problem cannot hide behind a flattering number |
| R-09 | **A non-finite value reaching JSBSim is unrecoverable** | Medium | Learned the hard way: a radians/degrees and field-name mismatch in autopilot `NAV` guidance produced a NaN aileron and destroyed the flight model in flight. Now guarded at three levels — `activeGuidance` rejects a position it cannot read, `readAircraftState` reports a corrupt frame as no state, and `update()` refuses to write a non-finite control. **Any future module that writes controls must do the same** |
| R-06 | Tier-3 work uncommitted; v2 `.vlx` untracked | **Closed** | All committed at `22f2abf`; working tree clean |
| R-07 | External free services (Terrarium, NAIP, EOX, Open-Meteo non-commercial, NOAA) | Medium | Keep fallbacks; DEM has none |
