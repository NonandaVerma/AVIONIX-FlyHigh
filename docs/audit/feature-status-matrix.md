# Feature Status Matrix — Exhaustive Subsystem Audit

> **Status: Historical Snapshot (`SUPERSEDED` as of `2026-12-11`).**  
> Captured on `2026-12-10` prior to Phase G (`src/audio/`, `warnings.js`), Phase H (`src/checklists/`), four-zone UI layout, `KeyO` magnetos, and `InstructorPanel`. For the current capability matrix, see [`FEATURE_CAPABILITY_MATRIX.md`](../../FEATURE_CAPABILITY_MATRIX.md).

**Audit Date:** 2026-12-10  
**Classification Key:**
- `REAL / DATA-DRIVEN`: Uses genuine external data that is actually consumed.
- `PHYSICS-DRIVEN`: Uses actual simulation physics or system state.
- `FULLY FUNCTIONAL`: Performs its intended operational function end-to-end.
- `PARTIALLY FUNCTIONAL`: Some real functionality exists, but important parts are missing.
- `VISUAL-ONLY`: Exists primarily for appearance and has no meaningful operational effect.
- `HARDCODED`: Uses manually entered fixed values or geometry.
- `MOCK / PLACEHOLDER`: Uses mock data or simplified placeholder behaviour.
- `NOT IMPLEMENTED`: No meaningful implementation found.
- `UNVERIFIED`: Insufficient evidence.

---

## A. Aircraft Model & 3D Environment

| Component | Classification | Source & Implementation | Operational Reality & Limitations |
|---|---|---|---|
| **JSBSim Aircraft Config** | `PHYSICS-DRIVEN`, `PARTIALLY FUNCTIONAL` | `public/aircraft-configs/aircraft/c172s/c172s.xml` (default) + `engIO360C.xml` + `prop_Clark_Y7570.xml`; legacy `c172p` via `?aircraft=c172p` | 180 hp / 360 in³ / 56 gal / 1680 lb empty; **known −32% climb shortfall** (121.6 hp @ 2,000 ft). Inertias & aero tables inherited from `c172r` (`BETA`). |
| **3D Exterior Airframe** | `VISUAL-ONLY` (pose `PHYSICS-DRIVEN`) | `public/models/aircraft/cessna-172/cessna_172kr_with_cockpit_ver_iii.glb` via `KrAircraftModel.jsx` & `Aircraft.jsx` | Genuine 3D GLB (not primitives), scaled by wheelbase (`KR_SCALE = 0.8438`), positioned via `geodeticToEnu` from JSBSim pose. Main wheels on runway; nose wheel floats `+1.3 cm` (`KR_NOSE_FLOAT_M`). |
| **Cockpit 3D Interior** | `PARTIALLY FUNCTIONAL` | `KrCockpit.jsx`, `krParts.js`, `mergeStatic.js`, `KrLive.jsx`, `KrControls.jsx`, `KrSwitches.jsx`, `KrFlapLever.jsx` | Uses KR GLB (241 meshes batched to 39). Model depicts a **constant-speed prop lever** (`blue` plunger, pinned at `1`) even though `c172s` has a fixed-pitch prop. Added switches/flap lever are primitive boxes/cylinders. Dead procedural code in `Cockpit.jsx`. |
| **Moving Control Surfaces** | `PHYSICS-DRIVEN`, `FULLY FUNCTIONAL` | `KrAircraftModel.jsx` (`aileronLeft`, `aileronRight`, `flaps`, `elevator`, `rudder`) | All 5 surfaces hinged at leading edges (`krExteriorConfig.js`) and driven by **actual** JSBSim surface positions (`T.AILERON_POS`, `T.FLAP_POS`, `T.ELEVATOR_POS`, `T.RUDDER_POS`). |
| **Propeller Animation** | `PHYSICS-DRIVEN`, `FULLY FUNCTIONAL` | `KrAircraftModel.jsx`, `KrLive.jsx`, `propellerSpin.js` | Driven by live `T.RPM`. True rate below 350 RPM, blended to 4.3 rev/s above 1100 RPM to prevent 60 Hz stroboscopic aliasing, with blade fade (`0.22`) and blur disc (`0.10`). Verified 9/9 on 2026-12-10. |
| **Landing Gear** | `PHYSICS-DRIVEN` (physics), `VISUAL-ONLY` (strut mesh) | JSBSim `NOSE`, `LEFT_MAIN`, `RIGHT_MAIN` bogeys; `geometry.js` `GEAR` | JSBSim simulates spring/damper ground reaction and steering (`max_steer 10°`). Visual tyres use fixed rest compression (`0.3312 ft` nose / `0.1757 ft` mains); dynamic touchdown compression is **not animated**. |
| **Terrain & Elevation** | `REAL / DATA-DRIVEN`, `VISUAL-ONLY` | `RealTerrain.jsx` (AWS Terrarium PNG + `3d-tiles-renderer`) + `Terrain.jsx` procedural fallback (`T`) | Real global DEM streamed at z14 (~7.6 m/px). **Visual-only**: JSBSim uses flat `ic/terrain-elevation-ft = 66` and knows nothing about terrain hills outside the runway. |
| **Satellite / Aerial Imagery** | `REAL / DATA-DRIVEN`, `VISUAL-ONLY` | `RealTerrain.jsx` (`XYZTilesOverlay` -> USGS NAIP, capped z16) | Real 1–2.4 m/px US aerial photography verified (139 tiles, 0 errors on 2026-12-10). **US-only**; no global imagery fallback. |
| **Runway** | `REAL / DATA-DRIVEN` (coords), `HARDCODED`, `VISUAL-ONLY` (no slope) | `airports.js` (`KHAF`), `Airport.jsx`, `RunwayMarkings` | Real OurAirports endpoints (`1524 m × 46 m`, `137°T`). Drawn as flat procedural plane at `y = 0`; `0.46%` real slope unmodelled; `TileFlatteningPlugin` mounted with no polygon. |
| **Taxiways, Aprons, Hangars, FBO** | `HARDCODED`, `VISUAL-ONLY` | `AirportStructures.jsx` | Manually placed boxes/cylinders/planes relative to `KHAF` runway (`taxiwayX`, 3 links, 1 apron, 3 hangars, 1 FBO). Not real KHAF layout; no surface friction difference or building collision. |
| **Trees & Environmental Objects** | `NOT IMPLEMENTED` (trees), `VISUAL-ONLY` (windsock) | `AirportStructures.jsx` (`Windsock`) | Zero trees or 3D vegetation. Windsock is a static orange cone (`wind is not modelled`). |
| **Clouds, Sky, Lighting** | `HARDCODED`, `VISUAL-ONLY` | `Airport.jsx` (`<Sky>`, `<Clouds>`, 3 lights), `App.jsx` (`<fog>`) | Fixed sun position `[-260, 340, -220]`, fixed rayleigh `0.30` / turbidity `2.2`, 3 static `<Cloud>` billboards at ~3,000 ft, no time-of-day, no aircraft exterior lights. |
| **Airport Signage** | `NOT IMPLEMENTED` | — | No runway/taxiway signs, hold-short markings, or PAPI/VASI. |

---

## B. Flight Physics & Aircraft Controls

### Physics Core
| Aspect | Classification | Evidence & Implementation |
|---|---|---|
| **JSBSim Integration & Worker** | `PHYSICS-DRIVEN`, `FULLY FUNCTIONAL` | `src/simulation/workers/fdm.worker.js` runs `@0x62/jsbsim-wasm` (`v1.2.5.dev1`) in a dedicated module Web Worker at **120 Hz** (`DT = 1/120`, `MAX_CATCHUP_MS = 250`). `SimulationClient.js` interpolates snapshots between steps for smooth rendering. |
| **Aerodynamics, Lift/Drag, Stall, Ground Effect** | `PHYSICS-DRIVEN`, `FULLY FUNCTIONAL` | 33 aerodynamic functions in `c172s.xml` (including `CLwbh`, `CDwbh`, `CLDf`, `kCDge` ground effect). Stall alpha verified at `14.9°` (`Vs1 = 55.9 KIAS`, `Vs0 = 49.9 KIAS`). Stall warning derived in worker (`alpha > 0.227 rad && !onGround`). |
| **Engine & Propeller** | `PHYSICS-DRIVEN`, `PARTIALLY FUNCTIONAL` | `engIO360C.xml` + `prop_Clark_Y7570.xml` in JSBSim. Combustion, RPM, thrust, fuel burn, EGT, CHT, oil pressure, and mixture leaning at altitude work. **Fault:** delivers only `121.6 hp` of `180 hp` at `2,000 ft` due to JSBSim piston altitude/MAP lapse. |
| **Mass & CG** | `PHYSICS-DRIVEN`, `FULLY FUNCTIONAL` | Empty `1,680 lb` + `480 lb` fixed point masses + `336 lb` fuel = `2,496 lb` total (`c172s.xml`). Fuel burn dynamically reduces weight. No UI to edit payload/fuel loadouts. |
| **Crosswind & Turbulence** | `NOT IMPLEMENTED` | `fdm.worker.js` never sets `atmosphere/wind-*` or `atmosphere/turbulence/*`; JSBSim runs in zero-wind ISA conditions. |
| **Ground Handling & Braking** | `PHYSICS-DRIVEN`, `PARTIALLY FUNCTIONAL` | Nose gear steerable (`max_steer 10°` via rudder), static/dynamic/rolling friction (`0.8 / 0.5 / 0.02`). Differential toe brakes are **not exposed** (single `brake` value sent identically to left, right, and center brake channels). |

### Control-by-Control Audit

| Control | Status Category | Input Pathways | JSBSim / System Target | Verification & Notes |
|---|---|---|---|---|
| **Aileron** | **1. Fully connected to JSBSim** | `A/D`, HUD slider (`AxisControl`), 3D yoke drag (`YokeGrab`) | `fcs/aileron-cmd-norm` | Roll response + opposite exterior aileron deflection + 3D yoke roll verified. |
| **Elevator** | **1. Fully connected to JSBSim** | `W/S`, HUD slider, 3D yoke drag | `fcs/elevator-cmd-norm` (negated in worker) | Pitch response + exterior elevator + 3D yoke push/pull verified. |
| **Rudder** | **1. Fully connected to JSBSim** | `Q/E`, HUD slider | `fcs/rudder-cmd-norm` (negated in worker) | Yaw response + nosewheel steering + animated 3D pedals & exterior rudder. Pedals have no direct mouse-drag handler. |
| **Throttle** | **1. Fully connected to JSBSim** | `↑/↓`, HUD slider, 3D plunger drag (`PlungerGrab`) | `fcs/throttle-cmd-norm` | Drives RPM, MAP, thrust, fuel flow; 3D plunger follows `T.THROTTLE_POS`. |
| **Mixture** | **1. Fully connected to JSBSim** | `Shift+↑/↓`, HUD slider, 3D plunger drag | `fcs/mixture-cmd-norm` (gated by fuel valve) | Leaning reduces power/cuts engine; 3D plunger reads commanded `controls.mixture` (no JSBSim readback property). |
| **Flaps** | **1. Fully connected to JSBSim** | `G`, HUD detent buttons, 3D flap lever click (`KrFlapLever`) | `fcs/flap-cmd-norm` -> kinematic motor (`0/10/20/30°`) | Motor lag (`~4s` full travel), lift/drag change, exterior flaps & 3D lever animate from `T.FLAP_POS`. |
| **Elevator Trim** | **1. Fully connected to JSBSim** | `R/F` keys only | `fcs/pitch-trim-cmd-norm` | Summed into pitch channel; trims steady-state airspeed; 3D trim wheel (`2.5 turns`) & indicator animate from commanded trim (indicator travel `0.045` is estimated, not calibrated). |
| **Toe Brakes** | **2. Connected but incomplete** | `B` key (momentary) | `fcs/{left,right,center}-brake-cmd-norm` | Stops aircraft reliably (`flight-test` rollout). **Incomplete:** no left/right differential braking; no pedal click/drag. |
| **Parking Brake** | **1. Fully connected to JSBSim** | `P` key, HUD button, 3D knob click (`ClickGrab`) | `Math.max(brake, parkingBrake)` -> all brake channels | Starts SET (`1`); holds under partial power; 3D knob pulls out/in. |
| **Starter** | **1. Fully connected to JSBSim** | `I` (hold), HUD `START`, 3D ignition key click | `propulsion/starter_cmd` (gated by `electricalFuel.js`) | Cranks only when `master === 1 && busVolts > 18`; JSBSim combustion (`set-running`) catches engine. |
| **Magnetos** | **1. Fully connected to JSBSim** | 3D magneto rotary click (`KrSwitches`), `runStartSequence` | `propulsion/magneto_cmd` (`0=OFF,1=R,2=L,3=BOTH`) | 4-position rotary works; `L/R` spark drop exists in XML (`sparkfaildrop 0.1`) though runtime mag-check test was not executed. |
| **Battery Master / Alternator / Avionics** | **1. Fully connected to Systems Model** | `M` (master), `V` (avionics), 3D rockers (`KrSwitches`) | `electricalFuel.js` inside FDM worker | Master gates starter & avionics; alternator charges 24 Ah battery above 1000 RPM (`28 V`); avionics gates PFD/MFD radios (`T.AVIONICS_ON`). |
| **Fuel Selector** | **2. Connected but incomplete** | `N` key, 3D rotary (`KrSwitches`) | `electricalFuel.js` (`OFF` sets `mixture=0`) | `OFF` starves engine (verified 2026-12-10). **`LEFT`/`RIGHT` do NOT drain individual tanks** (JSBSim XML feeds both tanks symmetrically). |
| **Propeller Lever (Blue)** | **3. Visual / Pinned** | None (pinned at `1` in `KrLive.jsx:301`) | None | Artefact of KR GLB; C172S is fixed-pitch. |
| **Lighting / Pitot Heat / Cabin Heat / Breakers** | **5. Not implemented** | None | None | Deliberately omitted from `KrSwitches.jsx`. |

---

## C. Cockpit Dashboard & Telemetry

Every instrument reads `SimulationClient.current` (populated at 120 Hz from worker `Float64Array` telemetry, repainted at `20 Hz` glass / `15 Hz` dials via `redrawRate.js`).

| Instrument | Type / Location | Relevance to C172S | Data Source & JSBSim Property | Live? | Logic & Accuracy Limitations |
|---|---|---|---|---|---|
| **Airspeed Indicator (PFD Tape + Standby + 2D HUD)** | Glass & Round Canvas | Standard C172S | `T.IAS` (`velocities/vc-kts` × 0.514444) | **Live** | Standby/HUD dial (`sixPack.js`) still paints **C172P V-speed arcs** (Vs0 33, Vs1 44, Vfe 85, Vno 128, Vne 158) rather than C172S. |
| **Attitude Indicator (PFD + Standby + 2D HUD)** | Glass & Round Canvas | Standard C172S | `T.PITCH` (`attitude/theta-rad`), `T.BANK` (`attitude/phi-rad`) | **Live** | "Perfect" gyro: no vacuum pump, spin-up, precession, or toppling. |
| **Altimeter (PFD Tape + Standby + 2D HUD)** | Glass & Round Canvas | Standard C172S | `T.ALT_MSL` (`position/h-sl-meters`) | **Live** | **Discrepancy:** PFD applies `indicatedAltitudeFt()` (`avionicsState.baroInHg`, 1000 ft/inHg), whereas **Standby & 2D HUD altimeters ignore baro setting** and draw raw `T.ALT_MSL`. |
| **Heading / HSI (PFD Strip + 2D DG)** | Glass & Round Canvas | Standard C172S | `T.HEADING` (`attitude/psi-rad`) | **Live** | True heading (no magnetic variation model); perfect gyro (no drift). |
| **Turn Coordinator / Turn Rate (PFD + 2D HUD)** | Glass & Round Canvas | Standard C172S | `T.YAW_RATE` (`velocities/r-rad_sec`), `T.BETA` (`aero/beta-rad`) | **Live** | Standard-rate marks at ±3°/s; slip/skid ball driven by sideslip `BETA` rather than lateral accelerometer `Ny`. |
| **Vertical Speed (PFD + 2D HUD)** | Glass & Round Canvas | Standard C172S | `T.VERTICAL_SPEED` (`velocities/h-dot-fps`) | **Live** | Instantaneous vertical speed (no static-system lag). |
| **Magnetic Compass** | `NOT IMPLEMENTED` | Standard C172S | — | — | No 3D wet compass mesh or canvas rendered. |
| **Tachometer (MFD Bar + 2D HUD)** | Glass & Round Canvas | Standard C172S | `T.RPM` (`propulsion/engine[0]/engine-rpm`) | **Live** | MFD green band `1900–2700`; 2D dial `2100–2700`. |
| **Manifold Pressure (MFD Bar)** | Glass (`drawEngineStrip`) | **Retrofit / Non-standard** for fixed-pitch C172S | `T.MANIFOLD_PRESSURE` (`propulsion/engine[0]/map-pa`) | **Live** | Real C172S fixed-pitch G1000 normally omits MAP; present here because JSBSim exposes it (`map-pa`). |
| **Oil Pressure (MFD Bar + 2D HUD)** | Glass & Round Canvas | Standard C172S | `T.OIL_PRESSURE` (`propulsion/engine[0]/oil-pressure-psi`) | **Live** | Verified `67.4 psi` running on 2026-12-10. |
| **Oil Temperature (MFD Text)** | Glass (`drawEngineStrip`) | Standard C172S | `T.OIL_TEMP` | **Static text** | Honestly displays `"OIL TEMP not modelled"` because JSBSim `c172` returns constant `0`. |
| **EGT & CHT (MFD Bars)** | Glass (`drawEngineStrip`) | Standard C172S | `T.EGT` (`egt-degF`->K), `T.CHT` (`cht-degF`->K) | **Live** | EGT verified `771 °C` running on 2026-12-10. |
| **Fuel Quantity & Flow (MFD Bars + 2D HUD)** | Glass & Round Canvas | Standard C172S | `T.FUEL_L/R` (`tank[0/1]/contents-lbs`), `T.FUEL_FLOW` | **Live** | MFD scaled for C172S (56 gal); **2D `sixPack.js` `fuelGauge` still hardcoded to C172P `90.7 kg` (200 lb)**, saturating at Full above 45.35 kg/tank. |
| **Electrical (Volts, Amps, Batt % on MFD)** | Glass (`drawEngineStrip`) | Standard C172S | `T.BUS_VOLTS`, `T.BUS_AMPS`, `T.BATTERY_PCT` (from `electricalFuel.js`) | **Live** | Driven by systems model inside worker. |
| **Flaps Readout (MFD Text)** | Glass (`drawEngineStrip`) | Standard C172S | `T.FLAP_POS` × 30° | **Live** | Matches actual surface travel. |
| **COM / NAV / XPDR Strip (PFD Top)** | Glass (`drawPfd`) | Standard C172S G1000 | `radioState.js` (gated by `radios.powered`) | **Live state, no signal** | Dims when avionics off; displays COM1 active/stby, NAV1 active/stby, XPDR code/mode. No COM2/NAV2, no radio reception. |
| **GPS / CDI / Flight Director (PFD)** | Glass (`drawPfd`) | Standard C172S G1000 | `navigationState.js` + `avionicsState.js` | **Live** | GPS Direct-To / FPL magenta CDI (±2 NM full scale), DTK/TRK/DIS; FD bars follow heading/alt bugs. |
| **Stall Warning Annunciator** | 3D Glareshield Box (`Cockpit.jsx`) | Standard C172S | `T.STALL_WARN` (derived `ALPHA > 0.227 rad && !onGround`) | **Live visual** | Flashes red in 3D cockpit; **no audible stall horn**. |
| **G1000 CAS Warnings (Low Volts/Oil/Fuel)** | `NOT IMPLEMENTED` | Standard C172S G1000 | — | — | Only bar color changes to red on MFD engine strip; no master warning/caution CAS messages. |

---

## D. VFR Capabilities

| Capability | Classification | Evidence & Reality |
|---|---|---|
| **Visual Ground & Horizon Reference** | `REAL / DATA-DRIVEN`, `FULLY FUNCTIONAL` | Real AWS Terrarium terrain + USGS NAIP imagery at KHAF (`RealTerrain.jsx`), `<Sky>`, atmospheric fog, and 3D airport structures give genuine visual attitude, altitude, and coastline cues. |
| **Visibility / Fog / Haze** | `HARDCODED`, `VISUAL-ONLY` | Fixed `<fog args={['#aac4d8', 3000, 26000]} />` in `App.jsx:179`. Not adjustable, not tied to weather/METAR, does not affect sensors. |
| **Cloud Layers & Cloud Clearance** | `VISUAL-ONLY` | Three static `<Cloud>` billboards in `Airport.jsx:125-132`. No ceiling/visibility weather system, no cloud-clearance rules or IMC entry physics. |
| **Weather Minima / VFR Rules** | `NOT IMPLEMENTED` | No airspace/weather minima checking. |
| **Wind, Gusts, Turbulence** | `NOT IMPLEMENTED` | Zero wind/turbulence in JSBSim; windsock is frozen (`AirportStructures.jsx:48`). |
| **Day / Night Cycle** | `NOT IMPLEMENTED` | Fixed daylight sun position; no dusk/night lighting or cockpit flood/panel lights. |
| **Visual Landmarks & Airspace** | `PARTIALLY FUNCTIONAL` (coastline/terrain real; no VFR checkpoints/airspace) | Real coastal/mountain topography via Terrarium/NAIP; no VFR reporting points, sectional overlays, or airspace boundaries on MFD. |
| **Traffic Patterns & Traffic Awareness** | `NOT IMPLEMENTED` (in user sim) | Only the test harness (`Route.js` / `KeyboardPilotAdapter.js`) flies automated patterns; no traffic pattern guidance or other aircraft in simulator. |
| **VFR Navigation & Flight Planning** | `PARTIALLY FUNCTIONAL` | `movingMap.js` + `navigationState.js` support GPS Direct-To (`Digit8`/`Digit9`) and programmatic multi-leg airport flight plans across 128 regional airports, **but lack in-cockpit flight-plan/search UI**. |

---

## E. IFR Capabilities

| Feature | Classification | Evidence & Reality |
|---|---|---|
| **VOR / CDI (VHF Radio)** | `NOT IMPLEMENTED` | `radioState.js` tunes NAV1 `108.00–117.95 MHz` (`Digit4/5/6`), **but there is no VOR database, no radial receiver, and no VHF CDI**. The PFD CDI (`glassDisplays.js:381`) is GPS-only (`activeGuidance`). |
| **HSI** | `PARTIALLY FUNCTIONAL` (heading strip only) | PFD bottom shows a horizontal heading tape with heading bug (`Comma`/`Period`), not a full 360° HSI rose with OBS/TO-FROM/glideslope needles. |
| **DME / ADF / NDB** | `NOT IMPLEMENTED` | Zero references in `src/`. |
| **ILS Localizer & Glideslope** | `NOT IMPLEMENTED` | Zero ILS signal simulation (`scripts/flight-test/controller/FlightController.js` has an internal test-harness `localizerPid` using GPS runway geometry, not an ILS radio receiver). |
| **GPS / GNSS** | `PARTIALLY FUNCTIONAL` | `navigationState.js` + `geo.js` provide real geodesic Direct-To, cross-track error, desired track, and abeam leg sequencing; lacks search UI, user waypoints, RNAV/WAAS approaches, and LPV vertical guidance. |
| **Navigation Database** | `REAL / DATA-DRIVEN`, `PARTIALLY FUNCTIONAL` | `navDatabase.json` holds 128 airports and 98 runways (CC0 OurAirports) in a ±1.5° US box around KHAF. **No VOR/NDB/DME/fixes/airways/procedures/airspace.** |
| **Airways, SID, STAR, IAP, Holding, Missed Approaches, Charts** | `NOT IMPLEMENTED` | Zero implementation. |
| **IMC (Instrument Meteorological Conditions)** | `NOT IMPLEMENTED` | Always clear daylight VMC with 3 static clouds. |
| **Flight Director** | `PARTIALLY FUNCTIONAL` | `avionicsState.js:135` computes simple proportional roll (max 25°) and pitch (max ±10°) command bars toward heading/altitude bugs (`K`). No NAV/APR/VS/FLC modes. |
| **Autopilot** | `NOT IMPLEMENTED` (in production sim) | No autopilot exists in `src/`. (`FlightController.js` & `KeyboardPilotAdapter.js` are external Playwright/Node test-runner pilots.) |

---

## F. Airport Operations, Runway & Taxiing

| Feature | Classification | Evidence & Reality |
|---|---|---|
| **Airport Type** | `PARTIALLY FUNCTIONAL` (Mixture of genuine KHAF runway metadata + procedural structures) | `airports.js` uses verified OurAirports coordinates/dimensions for `KHAF`; visual buildings/taxiways/lights in `AirportStructures.jsx` are purely procedural placeholders. |
| **Runway Geometry & Dimensions** | `REAL / DATA-DRIVEN` (2D coords), `HARDCODED` (flat elevation) | `1524 m × 46 m`, `137°T` (`KHAF` RWY 12/30). Displaced thresholds (`763 ft`) and slope (`0.46%`) are recorded in metadata but **not rendered or modelled in physics**. |
| **Runway Surface & Markings** | `VISUAL-ONLY` (markings), `PHYSICS-DRIVEN` (flat ground contact) | `RunwayMarkings` draws dashes, threshold bars, aiming points. JSBSim uses uniform ground contact coefficients everywhere regardless of pavement vs grass. |
| **Runway Lights** | `VISUAL-ONLY`, `HARDCODED` | `AirportStructures.jsx:59-78` places emissive boxes every `60 m` along the runway edges. Always dimly lit, not connected to electrical/pilot control/airport data, no threshold green/red split. |
| **Approach Lights / PAPI / VASI** | `NOT IMPLEMENTED` | None present. |
| **Taxiways, Holding Positions, Signage, Stands** | `HARDCODED`, `VISUAL-ONLY` | One arbitrary parallel taxiway + 3 links + 1 apron (`AirportStructures.jsx`); no taxiway names/nodes, no hold-short lines, no parking stands, no taxi routing/guidance. |
| **Ground Movement / Taxiing** | `PHYSICS-DRIVEN` (physical movement only) | Aircraft physically taxis via throttle + nosewheel steering (`Q/E`) + brakes (`B`/`P`). Not an airport ground-operations system (spawns at KHAF ARP/runway midpoint, not a ramp/stand). |
| **Runway Occupancy / Conflict / Incursion / Airport Ops Status** | `NOT IMPLEMENTED` | Zero occupancy, conflict, incursion, or ATIS/operational status logic. |

---

## G. ATC & Communication

| Feature | Classification | Evidence |
|---|---|---|
| **ATC Engine (Clearance/Ground/Tower/Dep/App/Center)** | `NOT IMPLEMENTED` | `airports.js:12` explicitly notes *"Uncontrolled GA field: no ATC modelling needed"*. Zero ATC code in `src/`. |
| **COM1 Radio State** | `PARTIALLY FUNCTIONAL` (local UI/avionics state only) | `radioState.js` implements COM1 active/standby (`118.000–136.975 MHz`, `25 kHz` steps, `Digit1/2/3`), gated by `avionicsPowered`. **COM2 absent.** |
| **Audio Panel & Transponder** | `PARTIALLY FUNCTIONAL` (local state only) | `radioState.js` stores `comSelected/navSelected/volume` and XPDR `OFF/SBY/ON/ALT` (`Digit7`) + octal code (`pushXpdrDigit` has no UI/key binding). No transmission or reception occurs. |
| **PTT / Mic / Speech Recognition / TTS / Radio Static / Clearances / Handoffs** | `NOT IMPLEMENTED` | Zero Web Speech API, WebRTC, audio, chatbot, or ATC state machine anywhere in codebase. |

---

## H. Weather & Atmospheric Conditions

| Feature | Classification | Evidence |
|---|---|---|
| **Atmosphere Model** | `PHYSICS-DRIVEN` (ISA constant only) | JSBSim default 1976 Standard Atmosphere (`29.92 inHg`, `15 °C` SL, density/pressure lapse with altitude verified by `IAS ≠ TAS` in `verify-instruments.mjs`). |
| **METAR / TAF** | `NOT IMPLEMENTED` | Zero weather fetching or parsing. |
| **Wind / Gusts / Crosswind / Wind Shear / Turbulence** | `NOT IMPLEMENTED` | Never injected into JSBSim (`fdm.worker.js`); windsock static. |
| **Pressure & Temperature Config** | `NOT IMPLEMENTED` | Pilot cannot set QNH/OAT in simulation atmosphere (only Kollsman dial `avionicsState.baroInHg` changes indicated altitude on PFD). |
| **Clouds / Fog / Haze** | `VISUAL-ONLY`, `HARDCODED` | Static fog in `App.jsx` + 3 static `<Cloud>` billboards in `Airport.jsx`. |
| **Rain / Snow / Icing / Day-Night** | `NOT IMPLEMENTED` | Zero precipitation, icing, or lighting cycle. |

---

## I. Navigation & Autopilot

| Feature | Classification | Evidence |
|---|---|---|
| **GPS Moving Map** | `REAL / DATA-DRIVEN`, `FULLY FUNCTIONAL` | `movingMap.js` renders track-up map on MFD using live `T.LAT/LON/HEADING/GROUND_SPEED`, `NAV_DB.airports`, `KHAF` runway, flight-plan legs, Direct-To magenta leg, 1-min track vector, range `1–50 NM` (`[`/`]`). |
| **Direct-To & Flight Plan Engine** | `PARTIALLY FUNCTIONAL` | `navigationState.js` + `geo.js` compute real geodesic bearing, distance, DTK, XTK, and abeam sequencing. **Gap:** UI only binds `Digit8` (Direct-To nearest) & `Digit9` (Cancel); multi-leg FPL editing/search (`searchNav`, `addWaypoint`) has no bezel/HUD UI. |
| **VOR / NDB / ILS / DME / Airways** | `NOT IMPLEMENTED` | No navaids or radio navigation signals. |
| **Autopilot (HDG/ALT/VS/NAV/APR/GS/Disconnect)** | `NOT IMPLEMENTED` (in `src/`) | Only passive Flight Director bars (`avionicsState.js`) exist in `src/`. Automated PID flight exists strictly inside `scripts/flight-test/` test scripts. |

---

## J. Engine Failures & Emergencies

| Failure Mode | Classification | Evidence & Reality |
|---|---|---|
| **Fuel Starvation (Valve Cutoff)** | `PHYSICS-DRIVEN`, `FULLY FUNCTIONAL` | `electricalFuel.js` closes valve when `fuelSelector === 0` (`N` or 3D rotary), forcing `fcs/mixture-cmd-norm = 0` in JSBSim -> RPM drops to 0. Verified 2026-12-10 in `verify-propeller.mjs`. |
| **Fuel Exhaustion** | `PHYSICS-DRIVEN` | JSBSim depletes `tank[0]`/`tank[1]` fuel weight during engine run (`0.58 kg` burned in `verify-instruments.mjs`); empty tanks stop combustion in JSBSim. |
| **Battery Discharge / Flat Battery** | `PHYSICS-DRIVEN`, `FULLY FUNCTIONAL` | `electricalFuel.js` drains 24 Ah battery when alternator offline (`4 A` base + `10 A` avionics + `90 A` starter). Below `18 V`, `starterAllowed = false` blocks cranking. |
| **Alternator Switch Off** | `PHYSICS-DRIVEN`, `FULLY FUNCTIONAL` | Turning off alternator (`KrSwitches.jsx`) stops battery charging, leaving bus on battery discharge (`T.BUS_VOLTS`, `T.BUS_AMPS` update live). |
| **Engine Failure / Fire / Overheating / Icing / Pitot-Static Blockage / Instrument / Radio / Nav / Gear / Brake Failures** | `NOT IMPLEMENTED` | Zero fault-injection framework, zero thermal/icing failure physics, zero pitot/static blockage, zero instrument/brake failure states. |

---

## K. Audio & Immersion

| Audio Element | Classification | Evidence |
|---|---|---|
| **All Audio (Engine, Prop, Wind, Cockpit, Gear, Flaps, Switches, Stall Horn, Radio Static, ATC Voice, Airport/Traffic Ambience)** | `NOT IMPLEMENTED` | `src/audio/.gitkeep` and `public/audio/.gitkeep` are empty; zero `AudioContext` / Web Audio / Howler usage anywhere in `src/`. |
| **Microphone Input & Voice Output** | `NOT IMPLEMENTED` | Zero `getUserMedia` or `speechSynthesis` usage. |

---

## L. Radar & Traffic

| Feature | Classification | Evidence |
|---|---|---|
| **AI Traffic / ADS-B / OpenSky Surveillance / Traffic Display / Collision Detection / TAWS / Weather Radar** | `NOT IMPLEMENTED` | Zero traffic entities, zero surveillance network calls, zero collision or weather radar logic in `src/`. (`research/OpenSkyFlight` is an unused reference directory.) |
