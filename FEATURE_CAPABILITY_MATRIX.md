# Feature Capability Matrix

**Last Reconciled:** 2026-12-11  
**Classification Labels:**
- **Implementation:** `IMPLEMENTED` | `PARTIALLY IMPLEMENTED` | `UI-ONLY / COSMETIC` | `NOT IMPLEMENTED` | `DEPRECATED`
- **Verification:** `AUTOMATED VERIFIED` | `MANUALLY VERIFIED` | `HISTORICAL RUN` | `NOT VERIFIED` | `KNOWN ISSUE`

---

## 1. Aircraft, Flight Physics & Systems

| Category | Feature | Implementation Status | Verification Status | Current Limitations | Source Files |
|---|---|---|---|---|---|
| **Aircraft** | Cessna 172S (`c172s`) default FDM | `IMPLEMENTED` (`KNOWN ISSUE`) | `AUTOMATED VERIFIED` (2026-12-10) | **−32% climb shortfall** (`121.6 / 180 hp` @ 2,000 ft, `498 fpm` vs POH `730 fpm`); aero tables inherited from JSBSim `c172r` | [`fdm.worker.js`](src/simulation/workers/fdm.worker.js), [`c172s.xml`](public/aircraft-configs/aircraft/c172s/c172s.xml), [`engIO360C.xml`](public/aircraft-configs/engine/engIO360C.xml) |
| **Aircraft** | Legacy Cessna 172P (`?aircraft=c172p`) | `DEPRECATED` (baseline only) | `HISTORICAL RUN` | Legacy regression test `flight-test.mjs` heading capture failed on `c172p` | [`fdm.worker.js`](src/simulation/workers/fdm.worker.js), [`c172p.xml`](public/aircraft-configs/aircraft/c172p/c172p.xml) |
| **Physics** | 120 Hz JSBSim WASM Web Worker loop | `IMPLEMENTED` | `AUTOMATED VERIFIED` | Handle caching unused (`0.012 ms/step` string access suffices); flat ground elevation `66 ft` | [`fdm.worker.js`](src/simulation/workers/fdm.worker.js), [`SimulationClient.js`](src/simulation/runtime/SimulationClient.js) |
| **Physics** | Aerodynamics, stalls, ground effect, mixture leaning | `IMPLEMENTED` | `AUTOMATED VERIFIED` (`Vs1=55.9`, `Vs0=49.9 kt`) | Fixed payload (`480 lb`), zero wind/turbulence, no icing | [`c172s.xml`](public/aircraft-configs/aircraft/c172s/c172s.xml), [`telemetry.js`](src/simulation/telemetry.js) |
| **Physics** | Ground reaction & braking | `PARTIALLY IMPLEMENTED` | `AUTOMATED VERIFIED` | Single `brake` value sent to L/R/C channels — **no differential toe brakes**; nosewheel steer `±10°` | [`fdm.worker.js`](src/simulation/workers/fdm.worker.js#L197-L200) |
| **Systems** | 24V Battery / 28V Alternator / Starter & Avionics gating | `IMPLEMENTED` | `AUTOMATED VERIFIED` | No standby battery; no per-circuit breaker loads; SOC is exposed directly (approximation) | [`electricalFuel.js`](src/simulation/systems/electricalFuel.js) |
| **Systems** | Fuel valve (`OFF` vs open) & consumption | `PARTIALLY IMPLEMENTED` | `AUTOMATED VERIFIED` | `OFF` cuts mixture & stops engine (`0 RPM`), but **`LEFT`/`RIGHT` do NOT select individual tanks** in JSBSim XML | [`electricalFuel.js`](src/simulation/systems/electricalFuel.js#L26-L31) |
| **Systems** | Aircraft lighting, pitot heat, cabin heat/defrost, alt static, breakers | `NOT IMPLEMENTED` | N/A | Omitted from `KrSwitches.jsx` & `electricalFuel.js`; 4 checklist items marked `NOT_SIMULATED` | [`KrSwitches.jsx`](src/cockpit/KrSwitches.jsx#L4-L10), [`definitions.js`](src/checklists/definitions.js) |

---

## 2. Cockpit, Exterior 3D & Controls

| Category | Feature | Implementation Status | Verification Status | Current Limitations | Source Files |
|---|---|---|---|---|---|
| **3D Exterior** | KR Cessna 172 airframe & 5 animated surfaces | `IMPLEMENTED` | `AUTOMATED VERIFIED` | Main tyres aligned; nose tyre floats `+1.3 cm`; gear strut compression is static | [`KrAircraftModel.jsx`](src/aircraft/KrAircraftModel.jsx), [`krExteriorConfig.js`](src/aircraft/krExteriorConfig.js) |
| **3D Exterior** | Propeller animation & anti-alias blur disc | `IMPLEMENTED` | `AUTOMATED VERIFIED` (9/9, 2026-12-10) | None functional | [`propellerSpin.js`](src/aircraft/propellerSpin.js), [`KrLive.jsx`](src/cockpit/KrLive.jsx) |
| **3D Cockpit** | KR G1000 interior, yoke, pedals, throttle/mixture, flap lever, trim wheel, switches | `IMPLEMENTED` | `AUTOMATED VERIFIED` | Model includes unused **blue prop lever** (pinned `1`); added switches/flap lever are primitive shapes; trim indicator travel (`0.045`) uncalibrated; dead code behind `!KR_COCKPIT` | [`KrCockpit.jsx`](src/cockpit/KrCockpit.jsx), [`KrControls.jsx`](src/cockpit/KrControls.jsx), [`KrSwitches.jsx`](src/cockpit/KrSwitches.jsx), [`KrFlapLever.jsx`](src/cockpit/KrFlapLever.jsx), [`Cockpit.jsx`](src/cockpit/Cockpit.jsx) |
| **3D Cockpit** | 3D ignition key (`GRABS.ignition`) | `PARTIALLY IMPLEMENTED` | `AUTOMATED VERIFIED` | `GRABS.ignition` sits over rotary magnetos knob & triggers `runStartSequence()` macro instead of cranking directly | [`KrControls.jsx`](src/cockpit/KrControls.jsx#L40), [`KrControls.jsx`](src/cockpit/KrControls.jsx#L222) |
| **Controls** | Keyboard controls (`W/S/A/D/Q/E`, `↑/↓`, `Shift+↑/↓`, `R/F`, `B`, `I`, `G`, `P`, `M`, `V`, `N`, `O`, `1–9`, `;/'`, `,/.`, `-/=`, `K`, `[/]`) | `IMPLEMENTED` (`KNOWN ISSUE`) | `AUTOMATED VERIFIED` (`KeyO` verified 14/14 2026-12-11) + `MANUALLY VERIFIED` | **`BracketLeft`/`BracketRight` (`[`/`]`) conflict**: triggers both MFD zoom AND camera head glance simultaneously | [`keyBindings.js`](src/controls/keyBindings.js), [`InputManager.js`](src/controls/InputManager.js), [`CameraRig.jsx`](src/camera/CameraRig.jsx#L100-L101) |
| **Controls** | Single control write path (`aircraftControls.js`) | `PARTIALLY IMPLEMENTED` | `NOT VERIFIED` | `ControlStrip.jsx:46-49` and `KrControls.jsx:213-217` (parking brake) bypass `aircraftControls.js` | [`aircraftControls.js`](src/controls/aircraftControls.js), [`ControlStrip.jsx`](src/app/ControlStrip.jsx) |
| **Controls** | Gamepad / Physical Joystick | `NOT IMPLEMENTED` | N/A | Keyboard, HUD sliders, and 3D mouse drag only | [`InputManager.js`](src/controls/InputManager.js) |
| **UI Layout** | Four-zone HUD (left rail, center viewport, right rail, bottom bar) | `IMPLEMENTED` | `AUTOMATED VERIFIED` (114/114 across 3 resolutions, 2026-12-11) | Non-cockpit views show 2D `InstrumentPanel` strip at bottom center | [`App.jsx`](src/app/App.jsx), [`styles.css`](src/app/styles.css) |

---

## 3. Avionics, Instruments & Navigation

| Category | Feature | Implementation Status | Verification Status | Current Limitations | Source Files |
|---|---|---|---|---|---|
| **Avionics (PFD)** | PFD attitude, IAS, altimeter (baro-adjusted), VSI, HDG strip + bug, turn rate, slip ball, FD bars | `IMPLEMENTED` | `AUTOMATED VERIFIED` (2026-12-10) | Heading is true (no mag var); passive FD uses proportional HDG/ALT law only (not Garmin GFC 700) | [`glassDisplays.js`](src/instruments/glassDisplays.js), [`avionicsState.js`](src/instruments/avionicsState.js) |
| **Avionics (MFD)** | Engine strip (RPM, MAP, Oil Press, EGT, CHT, Fuel L/R, Volts, Amps, Batt %, Flaps) | `IMPLEMENTED` | `AUTOMATED VERIFIED` (2026-12-10) | **Oil temp** shows `"not modelled"` (`T.OIL_TEMP === 0`); **MAP** gauge is non-standard for fixed-pitch C172S | [`glassDisplays.js`](src/instruments/glassDisplays.js#L448-L593), [`telemetry.js`](src/simulation/telemetry.js#L46) |
| **Standby / 2D Dials** | Standby ASI, Attitude, Altimeter + 2D HUD six-pack | `PARTIALLY IMPLEMENTED` (`KNOWN ISSUE`) | `AUTOMATED VERIFIED` (telemetry live) | **`altimeter` ignores `avionicsState.baroInHg`**; `airspeedIndicator` paints C172P V-speeds; `fuelGauge` capped at C172P `90.7 kg` (200 lb) | [`sixPack.js`](src/instruments/sixPack.js) |
| **Magnetic Compass** | 3D or 2D magnetic wet compass | `NOT IMPLEMENTED` | N/A | Absent from cockpit/HUD | — |
| **Navigation** | Regional airport DB (`navDatabase.json`: 128 airports, 98 runways), Direct-To, FPL sequencing, track-up MFD map | `PARTIALLY IMPLEMENTED` | `AUTOMATED VERIFIED` (`verify-phase-e.mjs` 38/38 ×2 on 2026-12-11) | US ±1.5° box around KHAF only (CC0 OurAirports); **no MFD bezel UI** for multi-leg entry/search (only `Digit8`/`Digit9` + programmatic API); `movingMap.js` hardcodes KHAF runway | [`navigationState.js`](src/navigation/navigationState.js), [`geo.js`](src/navigation/geo.js), [`movingMap.js`](src/instruments/movingMap.js), [`navDatabase.json`](src/navigation/navDatabase.json) |
| **Radios & XPDR** | COM1 (25 kHz) / NAV1 (50 kHz) / XPDR octal & modes, power-gated | `PARTIALLY IMPLEMENTED` (state & PFD bar only) | `AUTOMATED VERIFIED` (`verify-phase-e.mjs`) | **Zero RF signal reception, VOR/ILS/DME, COM2/NAV2, 8.33 kHz, 3D bezel knobs, or audio-panel stream routing** | [`radioState.js`](src/navigation/radioState.js), [`glassDisplays.js`](src/instruments/glassDisplays.js#L422-L438) |
| **IFR & Autopilot** | VOR/NDB/DME/ILS, airways, SID/STAR/IAP, holding, coupled autopilot in `src/` | `NOT IMPLEMENTED` | N/A | Autopilot PIDs exist **only** in external Playwright test controller (`scripts/flight-test/`) | [`scripts/flight-test/controller/FlightController.js`](scripts/flight-test/controller/FlightController.js) |

---

## 4. Audio, Annunciators, Checklists & Instructor

| Category | Feature | Implementation Status | Verification Status | Current Limitations | Source Files |
|---|---|---|---|---|---|
| **Warnings** | 9 live annunciators (`STALL`, `OIL PRESSURE`, `LOW VOLTS`, `ALTERNATOR`, `BATTERY`, `LOW FUEL L/R`, `FUEL OFF`, `CHT`) w/ hysteresis + 3D stall lamp | `IMPLEMENTED` | `AUTOMATED VERIFIED` (Phase G + 2026-12-10 ground checks) | HUD `.left-rail` card rather than PFD CAS bezel window; `LOW VOLTS`/`BATTERY` thresholds are documented approximations | [`warnings.js`](src/simulation/systems/warnings.js), [`AnnunciatorPanel.jsx`](src/app/AnnunciatorPanel.jsx), [`Cockpit.jsx`](src/cockpit/Cockpit.jsx#L604) |
| **Audio** | Procedural Web Audio: engine RPM, IAS wind, stall horn, flap motor, switch state clicks, milestone chime, mixer/mute | `IMPLEMENTED` | `AUTOMATED VERIFIED` (AudioNode probes & 2026-12-10 WAV RMS) + `MANUALLY VERIFIED` | Synthesized procedural approximation (not authentic IO-360/C172S recordings); **COM/NAV audio-panel source/volume not connected**; no gear/rolling/touchdown rumble | [`audioManager.js`](src/audio/audioManager.js), [`useAircraftAudio.js`](src/audio/useAircraftAudio.js), [`AnnunciatorPanel.jsx`](src/app/AnnunciatorPanel.jsx) |
| **Checklists** | 9 C172S procedures, 53 items (`40 auto`, `4 manual`, `5 cond`, `4 notSimulated`), non-overrideable live evaluation | `IMPLEMENTED` | `AUTOMATED VERIFIED` (`verify-phase-h-checklists.mjs` 14/14 on 2026-12-11) | 4 lighting/standby-battery items marked `NOT_SIMULATED`; 5 items (`ALTIMETER`, `BRAKES_HELD`, `MAG_CHECK`, `MIXTURE_LEAN`, `FUEL_OFF_SECURE`) require manual ack | [`definitions.js`](src/checklists/definitions.js), [`checklistEngine.js`](src/checklists/checklistEngine.js), [`ChecklistPanel.jsx`](src/app/ChecklistPanel.jsx) |
| **Instructor** | Read-only closed-loop flight coach (`COLD_DARK` → `TAXI` → `TAKEOFF` → `CLIMB` → `PATTERN` → `APPROACH` → `FLARE` → `ROLLOUT` → `SHUTDOWN`), 150 ms HUD banner + arrival chimes + MFD pattern | `IMPLEMENTED` | `AUTOMATED VERIFIED` (`verify-instructor.mjs` 14/14 on 2026-12-11) + `MANUALLY VERIFIED` | KHAF RWY 12 pattern only; TTS speech & engine auto-ducking deliberately removed (`2026-12-11`) for instant banner responsiveness | [`instructorEngine.js`](src/instructor/instructorEngine.js), [`patternRoute.js`](src/instructor/patternRoute.js), [`InstructorPanel.jsx`](src/app/InstructorPanel.jsx) |

---

## 5. Environment, Airport Operations, Weather, ATC & Traffic

| Category | Feature | Implementation Status | Verification Status | Current Limitations | Source Files |
|---|---|---|---|---|---|
| **Environment** | Real elevation (AWS Terrarium z14) + NAIP imagery (z16) + EGM96 geoid + procedural terrain fallback | `PARTIALLY IMPLEMENTED` | `AUTOMATED VERIFIED` (`probe-tile-404`, `validate-terrain-elevation`) | **NAIP is US-only**; `TileFlatteningPlugin` mounted **without polygon**; no local tile cache; **FDM terrain remains flat 66 ft** | [`RealTerrain.jsx`](src/environment/RealTerrain.jsx), [`Terrain.jsx`](src/environment/Terrain.jsx), [`geoid.js`](src/utils/geoid.js) |
| **Environment** | Sky, 3-point sunlight, atmospheric fog, 3 clouds | `UI-ONLY / COSMETIC` (hardcoded) | Visual inspection | Static daylight sun, static cloud billboards, fixed fog `[3000, 26000]`; no day/night cycle or dynamic weather | [`Airport.jsx`](src/environment/Airport.jsx), [`App.jsx`](src/app/App.jsx#L186) |
| **Airport** | `KHAF` RWY 12/30 real coords + procedural taxiway/apron/hangars/lights/static windsock | `PARTIALLY IMPLEMENTED` | `AUTOMATED VERIFIED` (`validate-coordinates.mjs` 14/14) | Single field only; `0.46%` runway slope & displaced thresholds not rendered/modelled; lights/buildings/taxiways are procedural placeholders; **no PAPI/VASI, signs, or occupancy** | [`airports.js`](src/environment/airports.js), [`Airport.jsx`](src/environment/Airport.jsx), [`AirportStructures.jsx`](src/environment/AirportStructures.jsx) |
| **Global Support** | Dynamic airport selection, floating ENU origin, global imagery fallback | `NOT IMPLEMENTED` | N/A | `KHAF` hardcoded in `App.jsx`, `airports.js`, `movingMap.js`, `patternRoute.js`; local equirectangular `geodeticToEnu` has no rebasing | [`App.jsx`](src/app/App.jsx#L34-L35), [`units.js`](src/utils/units.js#L55-L63) |
| **Weather** | Wind, gusts, turbulence, METAR/TAF, QNH/OAT physics, rain, icing | `NOT IMPLEMENTED` | N/A | JSBSim runs constant 1976 Standard Atmosphere; zero wind injected | [`fdm.worker.js`](src/simulation/workers/fdm.worker.js) |
| **ATC & Traffic** | ATC engine, two-way voice/PTT, AI traffic, ADS-B/OpenSky, weather radar | `NOT IMPLEMENTED` | N/A | Zero implementation in `src/` | — |
| **Failures** | Deliberate fault injection (engine/fire/pitot-static/instrument/gear/brake failure) | `NOT IMPLEMENTED` | N/A | Only natural starvation (`fuelSelector=0` / empty tanks) and battery discharge (< 18 V) occur | [`electricalFuel.js`](src/simulation/systems/electricalFuel.js) |
