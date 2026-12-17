# Development Roadmap

**Last Reconciled:** 2026-12-16  
**Sequencing Principle:** Ordered strictly by technical dependencies — correctness fixes and atmospheric physics before IFR radio navigation, coupled autopilot, and global multi-airport operations. Nothing currently working (`fdm.worker.js`, `electricalFuel.js`, `warnings.js`, `audioManager.js`, `checklists/`, `navigationState.js`, `InstructorPanel.jsx`, `RealTerrain.jsx`) is proposed for replacement.

---

## Baseline Already Achieved (Phases 0–H + Four-Zone UI + Instructor + Weather Engine)

- **Core Physics & Airframe:** 120 Hz JSBSim WASM worker (`c172s` production default), KR articulated 3D exterior & cockpit, unified input/axis arbitration (`KeyO` magnetos included), battery/alternator/fuel-valve systems.
- **Avionics & Terrain:** G1000-style PFD/MFD, 3 standby dials, real Terrarium + NAIP terrain at `KHAF`, geodesic Direct-To/FPL math (`488` airports / `159` runways around KHAF & EGHI), COM1/NAV1/XPDR state, plus validated 4-airport Multi-Airport Phase B data foundation (`src/environment/airportCatalogue.js`: `KHAF`, `KSQL`, `KPAO`, `EGHI`).
- **Immersion & Training:** 9 hysteresis annunciators, procedural Web Audio engine/wind/stall/flap/click voices, 9 state-verified POH checklists (53 items), four-zone symmetric HUD, and read-only instant-banner Flight Instructor.

---

## Delivered `2026-12-14`: Global Weather & Atmospheric Environment Engine

**Status:** Stages 0–5 complete and `AUTOMATED VERIFIED` (144 checks). Stage 6 deferred by decision.

- **Stage 0 — Audit:** [`docs/audit/weather-engine-stage0-audit.md`](docs/audit/weather-engine-stage0-audit.md). JSBSim's writable environmental properties were confirmed by reading the vendored C++ (`FGWinds.cpp`, `FGStandardAtmosphere.cpp`, `FGAuxiliary.cpp`), not assumed.
- **Stage 1 — Data:** Open-Meteo (global model) + NOAA aviation weather (METAR/TAF/SIGMET), normalised to SI, with TTL/dedupe/stale-serve/backoff caching. **No new npm dependency.**
- **Stage 2 — Position-aware evaluation:** `0.5 deg` lattice, temporal -> vertical -> horizontal interpolation, u/v wind vectors, documented missing-data policy ending in an explicitly-labelled ISA fallback.
- **Stage 3 — JSBSim integration:** wind (NED ft/s), `delta-T`, `P-sl-psf`, `RH`, milspec turbulence. Proven not to teleport the aircraft, not to double-apply, and not to form a feedback loop.
- **Stage 4 — Visualisation:** fog, sky, lighting, cloud decks and precipitation driven by engine output, with the previous hardcoded look preserved as the fallback.
- **Stage 5 — Hazards & Instructor:** flight categories, icing/shear/convective/crosswind rules classified `ISSUED` / `MODELLED` / `DERIVED`, surfaced through the existing Instructor Panel with hysteresis and family deduplication.
- **Stage 6 — Global/route verification:** **NOT DONE.** Deferred until multi-airport routing exists (Phase 4-Next), since the simulator currently departs and lands at KHAF only. Until then, no claim of verified global coverage is made.

**Immediate weather follow-ons (small, high value):** a Kollsman altimeter subscale fed by the engine's QNH (`W6`); wiring TAF into a destination-weather view (`W5`); and a cheap three-coordinate check that distant locations return genuinely different data.

---

## Recommended Next Phase: Phase 1-Next — Correctness Stabilization

**Why this must come next:**  
1. Pilots currently fly in **permanent calm 1976 ISA air** (`0 kt` wind, `0` turbulence, static windsock), which prevents crosswind takeoffs/landings, altimetry/QNH training (`ALTIMETER` checklist stays manual), and wind-drift practice.
2. Five concrete UI/instrument bugs directly contradict pilot inputs or readings (`BracketLeft`/`BracketRight` collision with camera glance, `sixPack.js` ignoring `baroInHg` & retaining C172P limits, `ControlStrip.jsx`/`KrControls.jsx` bypassing `aircraftControls.js`, and stale `ATTRIBUTION.txt`).
3. Coupled autopilot, VOR/ILS navigation, and airport operations all depend on stable wind/turbulence physics and clean instrument/control wiring.

### Objective
Eliminate remaining active cockpit/input defects and wire real runtime atmospheric conditions (wind, gusts, turbulence, QNH, OAT) into JSBSim and cockpit visuals.

### Scope & Remaining Work
1. **Fix Active Defects ([`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](KNOWN_ISSUES_AND_TECHNICAL_DEBT.md) D1–D5, E1):**
   - Separate MFD zoom `[`/`]` from `CameraRig.jsx` `BracketLeft`/`BracketRight` glance keys (`D1`).
   - Connect `sixPack.js` `altimeter` to `indicatedAltitudeFt()` and update ASI arcs & `fuelGauge` cap (`152.4 kg`) for `c172s` (`D2`, `D3`).
   - Route `ControlStrip.jsx` and `KrControls.jsx` parking brake through `aircraftControls.js`, and separate `GRABS.ignition` from running `runStartSequence()` (`D4`, `D5`).
   - Verify TonyWony KR GLB Sketchfab licence and update `public/models/aircraft/cessna-172/ATTRIBUTION.txt` (`E1`), plus remove dead `!KR_COCKPIT` code (`E4`).
2. **Weather & Wind Injection (`weatherState.js` + `fdm.worker.js`):**
   - Inject JSBSim runtime atmosphere properties (`atmosphere/wind-north-fps`, `wind-east-fps`, `wind-down-fps`, turbulence, QNH sea-level pressure, OAT temperature) from presets (Calm, Light Breeze, KHAF Coastal Crosswind 15G22 kt, IMC ceiling) and optional live public `aviationweather.gov` METAR fetch (free, no key).
   - Animate the 3D windsock (`AirportStructures.jsx`) from actual live wind speed/direction and couple dynamic `ALTIMETER` QNH verification (`definitions.js`).
3. **Optional Physics Approval Track (`P1`, `P2`):**
   - Subject to explicit developer approval before modifying XML: diagnose/tune `engIO360C.xml` power lapse (`121.6 → 144 hp` @ 2,000 ft) and implement JSBSim left/right fuel tank feed selection.

### Dependencies
- Zero external paid dependencies; uses existing `fdm.worker.js` property bridge and `AirportStructures.jsx`.

### Acceptance Criteria & Verification
- Pressing `[` / `]` zooms the MFD range **without** panning pilot head yaw (`verify-phase-e.mjs` + camera assertion).
- Setting Kollsman `30.42 inHg` moves **both** PFD and standby/2D `sixPack.js` altimeters by `+500 ft`.
- Setting `15 kt` crosswind in `fdm.worker.js` visibly deflects ground track vs heading in flight, animates the windsock proportionally, and maintains steady aerodynamic ground handling without console/worker errors.
- Automated checks pass in headless Chromium (`verify-ui-layout`, `verify-phase-e`, `verify-phase-g`, `verify-phase-h-checklists`, `verify-instructor`) + manual pilot verification flight with wind enabled.

---

## Subsequent Phases (Dependency-Ordered)

### Phase 2-Next: Phase F Cockpit Systems & Core G1000 Interactive Controls
- **Objective:** Complete remaining C172S cockpit systems (`Beacon`, `Landing`, `Strobe`, `Nav`, `Taxi`, `Pitot Heat`, standby battery) in `electricalFuel.js` + `KrSwitches.jsx` (unlocking the 4 `NOT_SIMULATED` Phase H checklist items), add a minimal G1000 bezel/softkey UI for multi-leg FPL entry, `searchNav()`, and 4-digit XPDR squawk entry, add Gamepad API + differential toe brakes (`InputManager.js`), and add procedural touchdown/ground-roll rumble audio.
- **Dependencies:** Phase 1-Next stabilization (`D1`–`D5`); weather/temperature if pitot icing is modelled.

### Phase 3-Next: Coupled Autopilot & Day/Night Visibility
- **Objective:** Port/adapt a clean `HDG`, `ALT`, `VS`, and `GPS NAV` two-axis autopilot into `src/navigation/autopilot.js` claiming axes strictly via `axisOwnership.js` and gated by `T.AVIONICS_ON`; add time-of-day sky lighting, cockpit panel backlighting, runway edge/PAPI lights, and dynamic fog visibility tied to weather ceiling/visibility.
- **Dependencies:** Weather QNH/wind (Phase 1-Next) & electrical lighting circuits (Phase 2-Next).

### Phase 4-Next: Multi-Airport Architecture & Real Surface Geometry (Phases B–D, Switching & OMDB Multi-Runway Complete `2026-12-17`; Remaining Global Scale)
- **Delivered in Phase B–C.1 (`2026-12-15`):** Normalised extensible airport catalogue ([`src/environment/airportCatalogue.js`](src/environment/airportCatalogue.js)) with explicit `ft` (`ORTHOMETRIC_MSL`) datum and per-field `QUALITY` metadata, parameterised `validate-coordinates.mjs`, and light-theme Airport Selection Screen ([`AirportSelectionScreen.jsx`](src/app/AirportSelectionScreen.jsx), [`airportSelectionModel.js`](src/app/airportSelectionModel.js)) with `3d-tiles-renderer` terrain overview JPEGs + dev-only `?direct=1` bypass.
- **Delivered in Phase D + Correctness Pass (`2026-12-15`–`2026-12-16`):** Endpoint-derived local ENU runway geometry ([`runwayGeometry.js`](src/environment/runwayGeometry.js)), centralised runway-end departure spawn ([`spawnConfig.js`](src/environment/spawnConfig.js), [`spawnPosition.js`](src/environment/spawnPosition.js)), active-airport MFD moving map ([`movingMap.js`](src/instruments/movingMap.js)), field-elevation-relative Instructor circuit ([`patternRoute.js`](src/instructor/patternRoute.js)), decoupled aerial imagery ([`imageryProvider.js`](src/environment/imageryProvider.js): `USGS NAIP` `~1 m` CONUS / `EOX Sentinel-2 2016` `s2cloudless_3857` `CC BY 4.0` `~10 m` global / shaded terrain-only fallback), and `TerrariumMeshPlugin` runway `displacementMap` flattening (`-0.15 m`).
- **Delivered in Airport Switching & Resource Lifecycle (`2026-12-16`):** In-session `CHANGE AIRPORT` action without page reload, persistent `SimulatorSession` retaining JSBSim WASM worker (`relocate`), WebGL `<Canvas>`, GLBs, and EGM96 geoid, `useSimStore.loadGeneration` + `AbortSignal` stale-commit protection, per-airport `TilesRenderer` / runway / structure disposal, and clean subsystem resets (`48/48` -> `58/58`).
- **Delivered in OMDB Multi-Runway & Displaced-Threshold Support (`2026-12-17`):** Added `OMDB` (Dubai International) with both parallel runways (`12L/30R` & `12R/30L`), explicit `ENDPOINT_CONVENTION` detection (`PHYSICAL_ENDPOINTS` vs `DISPLACED_THRESHOLDS` vs `DISPUTED`) across all 5 airports, full displaced-extended runway paving + threshold markings (`Airport.jsx`), multi-runway `RunwayFlattening` (`RealTerrain.jsx`) & MFD map rendering (`movingMap.js`), deterministic `12L` default spawn, `navDatabase.json` expanded to `527` airports / `183` runways (KHAF & EGHI unchanged record-for-record), and `omdb.jpg` (`CC BY 4.0`) card overview (`test:airport` `22/22`, `verify-airport-switching.mjs` `58/58`).
- **Remaining Global Scale Work:** Runway-direction/parking-stand selection UI, floating-origin ENU rebasing for long cross-country routes, global airport dataset expansion beyond the 5 verified fields (plus replacing procedural placeholder aprons/terminals), and route-based global weather verification (Weather Stage 6).
- **Dependencies:** Core navigation/weather phases complete.

### Phase 5-Next: Real IFR Navaids, Signal Simulation & Instrument Procedures
- **Objective:** Add global VOR/VORTAC/NDB/DME/ILS/fixes database (`OurAirports navaids.csv` / OpenAIP / FAA CIFP), line-of-sight VHF/GS signal simulation wired to `radioState.js` + Morse ident audio via `audioManager.js`, HSI OBS/TO-FROM & glideslope needles on PFD, autopilot `APR`/`LOC`/`GS` tracking, and SID/STAR/IAP procedure legs.
- **Dependencies:** Phase 4-Next global dataset + Phase 3-Next autopilot & IMC weather.

### Phase 6-Next: Airport Ground Operations, Traffic & ATC
- **Objective:** Parse OSM/airport ground topology (named taxiways, hold-short lines, parking stands), implement runway occupancy/incursion state, add local AI pattern traffic + optional OpenSky ADS-B feed on MFD, and build a state-aware ATC controller (ATIS, Ground, Tower) with optional COM voice/text interaction over real tuned frequencies.
- **Dependencies:** Phase 4-Next multi-airport topology + Phase 2-Next/5-Next radio audio routing.
