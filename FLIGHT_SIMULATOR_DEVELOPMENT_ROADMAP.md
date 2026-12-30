# Flight Simulator — Development Roadmap

**Created:** 2026-12-23 · **Last updated:** 2026-12-28 (synced to commit `22f2abf`)
**Status:** Phases **1, 2 and 3 are DELIVERED**. Their sections are kept below as the record of what was planned, each marked with what actually shipped and where it differed.
**Basis:** [`FLIGHT_SIMULATOR_MASTER_AUDIT.md`](./FLIGHT_SIMULATOR_MASTER_AUDIT.md)
**Tracking sheet:** [`FLIGHT_SIMULATOR_MASTER_TRACKER.md`](./FLIGHT_SIMULATOR_MASTER_TRACKER.md)
**Relationship to the existing [`DEVELOPMENT_ROADMAP.md`](./DEVELOPMENT_ROADMAP.md):** that document plans the simulation phases (Phase F, autopilot, IFR). This one re-orders the same work against the mentor's three levels and adds the hardware track, which the older roadmap does not cover.

---

## Governing constraints

1. **Preserve what works.** Keyboard, mouse HUD, 3D cockpit and the MQTT link must keep working unchanged through every phase. No phase replaces the control architecture — every new input device becomes another adapter feeding the existing `hardwareMapper` → `aircraftControls` → `axisOwnership` path.
2. **JSBSim stays the only authority on flight dynamics.** Nothing below writes position, velocity or attitude.
3. **No feature is "done" without a verification step.** Each phase below names how completion is proved.
4. **Zero-cost first.** Every phase in Track 1 is software-only and needs no purchase.

---

# Track 1 — Work we can do immediately, with no hardware purchase

## Phase 1 — Close out the virtual hardware track (Tier 3) — ✅ **DELIVERED** (`22f2abf`)

> **Shipped:** Tier-3 chips in both `HardwarePanel.jsx` and `HardwareSetupCard.jsx` from a shared `hardwareDiscretes.js`; 17 stub-client transport tests; a **full circuit flown over the live broker** (`fly-circuit-velxio.mjs`, 25/25). Hardware unit tests went `43 → 84`.
> **Differed from plan:** task 2 (rotate and scrub `admin@123`) was **not done, by explicit decision** — the credential is kept deliberately and is recorded as accepted in `H1`. Do not re-raise it.
> **Learned:** the board publishes at a measured **10 Hz**, not the `~28 Hz` `delay(35)` implies.

* **Objective.** Finish and prove the ESP32 Tier-3 integration that is currently half-landed in the working tree.
* **Tasks.**
  1. Commit the modified `hardwareMapper.js`, `mqttAdapter.js`, `hardwareMapper.test.mjs` and `styles.css`; add `Velxio/esp32-full-cessna-controls-v2.vlx` (see the credential task below before committing it).
  2. **Rotate the Mosquitto credentials and scrub `admin@123` from the two tracked `.vlx` files** (`asp32-mqttConnect.vlx`, `esp32-roll-pitch-throttle-brake-rudder-trim-flap-v1.vlx`). Decide whether sketches belong in git at all; if yes, strip credentials to placeholders.
  3. Extend `HardwarePanel.jsx` with Tier-3 rows: parking brake, master, avionics, magnetos, starter, fuel selector, encoder position and encoder button — rendered only when the publisher actually sends them, following the existing Tier-2 conditional pattern.
  4. **Rotary encoder (`DONE` in `hardwareMapper.js` / `mqttAdapter.js`):** Bound `encoderPosition` (`±5°`/detent → `avionics.adjustHeadingBug`) and `encoderButton` (`avionics.syncHeadingBug`), plus `starter` watchdog/disconnect release (`43/43` unit tests passing); keep verified via live broker flight.
  5. Add an automated test for the **transport**: feed `createMqttAdapter({ connectImpl })` a stub client, publish real captured ESP32 payloads, and assert the controls that result. This closes the one untested seam.
  6. Fly the live board: Mosquitto running, Velxio publishing, full cold-and-dark start → taxi → takeoff → circuit → landing driven from the hardware panel.
* **Expected outcome.** Tier-3 is DONE rather than IMPLEMENTED, and the live MQTT path stops being unverified.
* **Dependencies.** None.
* **Priority.** Highest — it is unfinished work already in progress.
* **Verification.** `npm run test:hardware` (`43/43` passing today; expect >43 with the new transport tests), `npm run test:hardware:control`, plus a written live-flight log with screenshots in `docs/implementation/virtual-hardware-emulation.md`.

## Phase 2 — Gamepad input adapter and calibration layer — ✅ **DELIVERED IN PART** (`22f2abf`)

> **Shipped:** `gamepadAdapter.js` with rAF polling, multi-device merging, `gamepaddisconnected` safety and re-plug re-arming; mapper constants made per-device (`owner`, `axisDeadzone`, `deviceLabel`); 21 unit + 18 browser checks against a synthetic `Gamepad`.
> **Deliberately NOT shipped:** tasks 3 and 5 — the calibration capture, expo curve, button-mapping UI and `GamepadPanel`. These cannot be designed correctly without a device to design them against, and a screen built around a guess would be rewritten the moment real hardware arrived. `DEFAULT_BINDING` is plain data, so adding them later is configuration rather than redesign. Tracked as `H2`–`H4`.
> **Also found:** abrupt device loss used to release the ownership claim while leaving the control surface hard over. Now it centres the surfaces it held.

* **Objective.** Make the simulator able to read **any** USB joystick, yoke, quadrant or pedal set the moment one is plugged in — before buying one.
* **Tasks.**
  1. New `src/controls/gamepadAdapter.js`, a sibling of `mqttAdapter.js`: poll `navigator.getGamepads()` from a rAF loop, build the same sample shape `hardwareMapper` already consumes, and reuse the existing mapper with a distinct owner id (e.g. `gamepad`) so the two hardware sources can coexist without fighting for an axis.
  2. Handle `gamepadconnected` / `gamepaddisconnected`, and treat disconnection exactly as the MQTT watchdog does — release every axis, clear the brakes.
  3. Calibration and shaping, stored in `localStorage` alongside the existing hardware config: min/centre/max capture per axis, per-axis inversion, configurable deadzone (today a fixed `AXIS_DEADZONE = 0.04`), sensitivity/expo curve, and a button-to-action mapping table reusing the `ACTION_KEYS` vocabulary.
  4. Make the mapper's fixed constants injectable per device rather than module-global, without changing their defaults for the MQTT path.
  5. A `GamepadPanel` card in the right rail, matching the existing `HardwarePanel` conventions (device name, live axis bars, calibrate button, honest status).
  6. Support **multiple simultaneous devices** — a yoke, a quadrant and pedals commonly enumerate as three separate gamepads; the axis-ownership protocol already makes this safe.
* **Expected outcome.** The Level 1 "joystick + throttle control" requirement becomes a purchase decision rather than an engineering project. Level 2's yoke, pedals and quadrant become the same.
* **Dependencies.** Phase 1's mapper refactor is easier if done first, but not blocking.
* **Priority.** Highest value-per-effort in the whole roadmap.
* **Verification.** Unit tests for calibration maths and mapping (no browser needed); a browser test mirroring `verify-hardware-control-path.mjs` that injects synthetic `Gamepad` objects and asserts JSBSim surface positions; then a real device when one is available.

## Phase 3 — Autopilot and flight-director coupling — ✅ **DELIVERED** (`22f2abf`)

> **Shipped:** `autopilot.js` + `AutopilotPanel.jsx`. `ROL`/`HDG`/`NAV` and `ALT`/`VS`/`PIT`, 25° bank and 700 fpm servo limits, envelope and data drop-out, mode annunciator. 36 unit tests (most of which *fly* a synthetic aeroplane and assert the whole trajectory) plus 29/29 in flight. The Velxio rotary knob steers the aeroplane hands-off with `HDG` engaged.
> **Differed from plan:** `PidController.js` was **not** reused. The autopilot needs cascaded attitude loops with outer bank and vertical-speed limits — reusing a single-loop PID would have meant driving a surface straight from heading error, which is the shape that produces wing-overs on a large heading change.
> **Cost a production incident:** the live `NAV` wiring passed `{lat, lon}` in radians to a function expecting `{latDeg, lonDeg}` in degrees. The resulting NaN reached JSBSim and destroyed the flight model mid-flight. Guarded at three levels now; see `R-09`.

* **Objective.** Deliver the Level 2 "navigation and autopilot" requirement and the Level 2/3 autopilot panel in software.
* **Tasks.** A KAP140-class two-axis autopilot: HDG (to `avionics.headingBug`), NAV (to the active Direct-To / flight-plan leg), ALT hold (to `avionics.altitudeBug`) and VS. It must command through `aircraftControls` while **claiming the axes through `axisOwnership`**, so that any pilot input — keyboard, cockpit, gamepad, MQTT — takes the axis back immediately. Reuse the PID work already proven in `scripts/flight-test/controller/PidController.js` rather than inventing a second controller.
* **Expected outcome.** Hands-off cruise, altitude capture and hold, heading and GPS tracking; the heading and altitude bugs stop being decoration.
* **Dependencies.** None technically; it is far more useful after Phase 4.
* **Priority.** High.
* **Verification.** An autonomous flight script that engages the autopilot and asserts the *whole trajectory* — heading held within ±2°, altitude within ±50 ft over several minutes, and clean disengagement on pilot input. A single sample proves nothing.

## Phase 4 — Failures, emergencies and instructor scenarios

* **Objective.** The mentor's "engine failures and emergency situations" plus "instructor-controlled scenarios" — the cheapest large step toward Level 2/3 training value.
* **Tasks.**
  1. A `failures` message type on the FDM worker that can disable the engine, drop a magneto, fail the alternator, block the static port or restrict fuel flow — JSBSim property overrides applied in the same disciplined "write only what we own" style as `applyEnvironment()`.
  2. A scenario definition format (initial state, trigger conditions, injected failure, success criteria), and an instructor UI to arm one.
  3. Keep `instructorEngine.js` read-only; scenarios are a separate injector, so the coaching engine never becomes an actuator.
* **Expected outcome.** Emergency procedures can actually be practised; the checklist system gains abnormal procedures.
* **Dependencies.** None.
* **Priority.** High.
* **Verification.** Scripted scenario runs asserting that the failure reaches JSBSim (RPM decays, bus volts fall) and that the aircraft remains controllable and landable.

## Phase 5 — Radio navigation and IFR capability

* **Objective.** Make "instrument flying" and IFR real rather than nominal.
* **Tasks.** VOR, localiser, glideslope and DME reception computed from navaid positions and the aircraft's live position, with correct reception geometry and service volumes; CDI/GS needle drive on the PFD and standby; coupling to the autopilot's NAV mode; at least one published ILS approach at a suitable field. Extend `navDatabase.json` with navaids (it currently holds airports and runways only).
* **Expected outcome.** An ILS approach can be flown to minimums, coupled or hand-flown.
* **Dependencies.** Phase 3 for coupled approaches.
* **Priority.** High for Level 2, after the hardware track.
* **Verification.** Geometry unit tests (bearing, deviation, cone of confusion, service volume), then a flown ILS asserting the full approach trajectory against the glidepath.

## Phase 6 — Ground environment and airport realism

* **Objective.** Deliver "airport operations and taxiing" as something more than a procedural strip.
* **Tasks.** Real taxiway geometry and markings for the five fields from an open source; hold-short bars, taxiway centrelines and signage; runway-edge, threshold and PAPI lighting; a night lighting mode tied to the weather engine's existing time management; aprons and parking positions.
* **Expected outcome.** Taxiing has a real layout to follow, and night operations become possible.
* **Dependencies.** None; isolated to `src/environment/`.
* **Priority.** Medium.
* **Verification.** Extend `verify-multi-airport-correctness.mjs` with taxiway and lighting assertions; screenshot comparisons per airport as already done in `test-results/`.

## Phase 7 — Physics calibration and verification refresh

* **Objective.** Close the credibility gap in the flight model and refresh stale evidence.
* **Tasks.** Correct the JSBSim piston power shortfall so climb performance matches the POH; re-run `measure-performance.mjs` against the full POH table (climb, cruise, stall, takeoff/landing distance); re-fly `run-autonomous-flight.mjs` and record fresh output; wire the standby and 2D altimeters to `avionicsState.baroInHg`; allow setting the altimeter to the live QNH so weather affects the pilot's procedure, not just the aircraft.
* **Dependencies.** None.
* **Priority.** Medium-high (it is the one open physics defect).
* **Verification.** A measured performance table in `docs/research/` with each figure compared to the POH and the deviation stated.

## Phase 8 — Visual and display expansion

* **Objective.** The Level 2 "multiple displays" requirement, cheaply.
* **Tasks.** A pop-out instrument window (second browser window driven over `BroadcastChannel`, reading the same telemetry), so a second monitor can show the PFD/MFD while the main window shows the outside view. Performance budget work and a published minimum spec. VR/WebXR only if specifically wanted — it is a large effort for one optional Level 2 line.
* **Dependencies.** None.
* **Priority.** Medium.
* **Verification.** A layout test at multiple resolutions mirroring `verify-ui-layout.mjs`, plus a measured frame-rate budget.

---

# Track 2 — Work that requires buying hardware

Phase 2's adapter is now in place, so each item below is configuration and verification rather than development — with the exception of the calibration UI, which is deliberately deferred until there is a device to calibrate (`H2`–`H4`).

| Item | Unlocks | Prerequisite | Expected work after purchase |
|---|---|---|---|
| USB joystick **or** flight yoke | Level 1 and Level 2 primary controls | Phase 2 | Calibrate, map, fly; expect axis-inversion and deadzone tuning only |
| Throttle quadrant | Level 1 throttle, Level 2 quadrant | Phase 2 | Map throttle/prop/mixture axes; detent handling for the mixture cut-off |
| Rudder pedals | Level 2 | Phase 2 | Map rudder plus toe-brake axes; verify nosewheel steering feel on the ground |
| Second / third monitor | Level 2 multiple displays | Phase 8 | Window placement only |
| Physical switch / breaker panel | Level 2–3 panels | Phase 2 + Phase F breakers | Map switches to the same level/edge semantics the Velxio board already uses |
| VR headset, head tracker | Level 2 optional, Level 3 | Phase 8 | WebXR session work — a real project, not a mapping |
| Motion platform, projection, full cockpit replica | Level 3 only | — | Out of scope for this project as currently defined |

**Verification standard for every purchased device:** it must drive JSBSim surface positions through the existing mapper — the same assertion `verify-hardware-control-path.mjs` already makes — and the keyboard must still work alongside it.

---

# Track 3 — Advanced capabilities that can wait

| Capability | Level | Why it waits |
|---|---|---|
| ATC communication (scripted, then interactive) | 2–3 | Large subsystem; ATIS playback is the cheap first slice and could be pulled forward |
| Additional aircraft types | 3 | The worker's `AIRCRAFT` map is already parameterised, but each type is a full config, model and tuning effort |
| Pilot performance scoring and session reports | 3 | Needs the instructor and scenario work from Phase 4 first |
| Instructor operating station | 3 | Depends on Phase 4 and on the pop-out window plumbing from Phase 8 |
| Global airport coverage | — | Terrain is already global; this is an airport-data pipeline (parse OurAirports CSVs at build time rather than hand-curating a literal) |
| Floating-origin ENU rebasing | — | Only matters for long cross-country flight |
| AI traffic / ADS-B | 3 | No dependency, but no training value until ATC exists |

---

## Recommended immediate sequence

*Phases 1, 2 and 3 are delivered. Revised 2026-12-28:*

1. **Fly the autopilot by hand.** It has only ever been flown by its own tests. Half an hour, and it will surface feel problems no assertion catches — the same argument that preceded the live circuit, which found four real defects.
2. ~~Re-measure climb performance~~ — **DONE 2026-12-28. The deficit is CONFIRMED:** `498.0 fpm` at `2,485.96 lb`, Vy `80.1 kt`, reproducing the original figure exactly against a POH `730 fpm`. The doubt raised from a live circuit trace was wrong and has been withdrawn (short averaging window vs the phugoid period). **Fixing it means editing `engIO360C.xml` — Phase 7, and it needs explicit approval.**
3. **`D2` — the altimeter.** The standby and 2D altimeters ignore the Kollsman setting while the PFD honours it, so the instruments actively disagree. Cheap, and it undermines any training scenario built on top of it.
4. **Phase 4 — failures and instructor scenarios.** The best next feature, and the reason is specific: it pairs with the hardware already built. Mag drop, fuel starvation and alternator failure are handled with the magnetos, fuel selector and master switch — exactly the Tier-3 switches on the Velxio panel. It turns that panel from something that works into something you need.
   **Build the failure channel as explicit injected state, not as unusual values written into JSBSim properties.** A non-finite value reaching the flight model is unrecoverable (`R-09`), and a failures system is by definition in the business of making things go wrong.
5. **Phase 5 — radio navigation**, which the autopilot `NAV` channel is now ready to couple to.
6. Reassess against [`FLIGHT_SIMULATOR_MASTER_TRACKER.md`](./FLIGHT_SIMULATOR_MASTER_TRACKER.md) before starting Phases 6 or 8.
