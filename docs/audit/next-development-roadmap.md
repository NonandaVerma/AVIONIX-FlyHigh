# Prioritized Next Development Roadmap

> **Status: Historical Snapshot (`SUPERSEDED` as of `2026-12-11`).**  
> Several items recommended here (`Web Audio Engine`, `Checklists`, `dist/` rebuild, `HUD Instructor Banners`) have since been completed. For the current prioritized roadmap and known technical debt, see [`DEVELOPMENT_ROADMAP.md`](../../DEVELOPMENT_ROADMAP.md) and [`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](../../KNOWN_ISSUES_AND_TECHNICAL_DEBT.md).

**Audit Date:** 2026-12-10  
**Principle:** Ordered strictly by **technical dependencies and operational honesty**, preserving all working foundations (`JSBSim WASM worker`, `axisOwnership`, `aircraftControls`, `electricalFuel`, `RealTerrain` + `geoid`, `glassDisplays` + `movingMap`, `navigationState`). Nothing working is proposed for replacement.

---

## 1. Summary of What Exists vs What Remains

### A. Completed & Verified
- **120 Hz JSBSim WASM Web Worker (`c172s` default, `c172p` legacy)** with transferable `Float64Array` telemetry and frame interpolation (`fdm.worker.js`, `SimulationClient.js`). Verified via `smoke-test.mjs` (26/26), `measure-performance.mjs`, `verify-controller-physics.mjs` (2026-12-10).
- **Real-world coordinate, geoid & KHAF terrain alignment:** EGM96 geoid parser (`geoid.js`), AWS Terrarium elevation + USGS NAIP imagery (`RealTerrain.jsx`), validated by `validate-coordinates.mjs` (14/14), `validate-terrain-elevation.mjs` (2/2), `probe-tile-404.mjs` (58/139 tiles, 0 errors on 2026-12-10).
- **Articulated 3D Cessna 172 exterior & cockpit (`cessna_172kr_with_cockpit_ver_iii.glb`):** 5 animated surfaces from actual JSBSim positions, non-aliasing propeller + blur disc (`verify-propeller.mjs` 9/9 on 2026-12-10), static mesh batching (`241 -> 39`), head-look & 4 camera modes.
- **Primary controls & axis arbitration:** `InputManager.js`, `axisOwnership.js`, `aircraftControls.js`, HUD sliders (`AxisControl.jsx`), 3D cockpit yoke/plungers/flap lever/switches/trim wheel.
- **Electrical & fuel-valve gating:** `electricalFuel.js` (24V battery, 28V alternator, 18V starter interlock, avionics bus gating, fuel cutoff starvation).
- **Live G1000-style PFD/MFD + 3 standby dials:** Live telemetry verified (`verify-instruments.mjs` 15/15 on 2026-12-10), baro Kollsman on PFD, HDG/ALT bugs, passive FD bars, track-up moving map with 128 regional OurAirports airports & geodesic Direct-To/leg math.

### B. Implemented but Incomplete
1. **C172S engine power calibration:** Delivers `121.6 hp` of `180 hp` at `2,000 ft` (`−32%` climb deficit); 75% *power* cruise & service ceiling unverified.
2. **Phase E avionics UI:** Radio state (`COM1/NAV1/XPDR`) & flight-plan engine (`navigationState.js`) exist in code, but lack G1000 bezel/UI interaction for multi-leg plans, airport search, XPDR digit entry, or audio panel toggles.
3. **Standby/2D six-pack calibration (`sixPack.js`):** Standby & 2D altimeters ignore `avionicsState.baroInHg`; ASI arcs & fuel gauge (`90.7 kg`) still reflect legacy C172P rather than C172S.
4. **Input write-path hygiene:** `ControlStrip.jsx` and `KrControls.jsx` (parking brake) bypass `aircraftControls.js` directly; Gamepad API absent; differential toe brakes absent.
5. **Fuel selector tank feed:** `LEFT`/`RIGHT` positions report in telemetry but do not select individual tanks in JSBSim.
6. **Real-world terrain completeness:** `TileFlatteningPlugin` mounted without runway polygon; NAIP US-only with no global imagery fallback or caching proxy; JSBSim flat-field assumption; fixed KHAF ENU origin.
7. **Repo/build hygiene:** `dist/` is stale (lacks `c172s` & Phases 2/D/E); `ATTRIBUTION.txt` & `aircraft-assets.md` reference deleted GLBs; `control-tests.mjs` & `verify-controls.mjs` contain stale key bindings; dead code remains in `Cockpit.jsx`.

### C. Not Implemented or Unverified
- **Audio & aural warnings** (`src/audio/` empty — engine, wind, stall horn, switches).
- **Weather & atmospheric physics** (wind, gusts, turbulence, METAR/TAF, non-standard QNH/OAT, rain, icing, day/night).
- **Coupled autopilot** (HDG/ALT/VS/NAV/APR servos in `src/`).
- **IFR radio navigation & procedures** (VOR/ILS/DME/NDB reception, navaid/fix/airway/procedure database, holding, charts, IMC).
- **Airport ground operations & global airport architecture** (dynamic airport selection, real runway/taxiway/apron data, PAPI/VASI, approach lighting, occupancy/incursion).
- **ATC & two-way voice** (ATC state machine, PTT, STT/TTS).
- **Traffic & radar** (AI traffic, ADS-B/OpenSky, traffic alerts, weather radar).
- **Fault & failure injection** (engine/alternator/instrument/pitot-static/brake failures, G1000 CAS alerts).

---

## 2. Dependency-Ordered Roadmap

### Immediate Housekeeping (0.5–1 Milestone) — Close Known Regressions & Debt
*Must happen before any new subsystem so baselines and legal files are accurate.*
1. **Rebuild `dist/`** (`npm run build`) and verify `c172s` + Phases 2/D/E ship cleanly.
2. **Fix stale asset attribution:** Update `ATTRIBUTION.txt` and `docs/assets/aircraft-assets.md` for `cessna_172kr_with_cockpit_ver_iii.glb` and verify its Sketchfab CC-BY terms.
3. **Align `sixPack.js` & write paths:** Connect `altimeter` in `sixPack.js` to `indicatedAltitudeFt()`, update `fuelGauge` & ASI arcs for C172S, route `ControlStrip.jsx` through `aircraftControls.js`, remove unreachable `!KR_COCKPIT` dead code in `Cockpit.jsx`.
4. **Fix stale test scripts:** Update `control-tests.mjs` (`Space` -> `P`), retire/fix `verify-controls.mjs`, and investigate legacy `c172p` heading-capture regression in `flight-test.mjs`.

---

### Next Phase: Phase F/G — Immersion, Sound, Alerts & Weather Physics
*Why next:* Before adding autopilot, IFR, or global navigation, the single-aircraft flight experience needs sensory feedback (audio + stall horn), CAS annunciations, and genuine atmospheric physics (wind/turbulence/QNH) connected to JSBSim.

1. **Web Audio Engine (`src/audio/`):**
   - Synthesized RPM/MAP-driven engine + propeller blade-pass tone, wind/airflow noise scaled by `T.IAS`, stall warning horn (`T.STALL_WARN`), flap motor hum, switch clicks, touchdown thud.
   - Connects strictly read-only to telemetry/events.
2. **G1000 CAS Alerts & Cockpit Systems Completion:**
   - Wire PFD/MFD CAS annunciations for `LOW VOLTS`, `ALTN OFF`, `LOW FUEL`, `OIL PRESS`, `STALL`.
   - Add electrical loads + working switches/lights for Beacon, Nav, Strobe, Landing, Taxi, and Panel lighting.
3. **Atmospheric Weather & Wind Injection (`fdm.worker.js` + `weatherState.js`):**
   - Expose JSBSim `atmosphere/wind-north-fps`, `wind-east-fps`, `wind-down-fps`, turbulence, sea-level pressure (QNH), and temperature (OAT) so non-standard baro, crosswind landings, and windsock animation are physically real.
   - Optional live METAR fetcher (`aviationweather.gov`) with manual preset fallback.
4. **Engine Climb Power Investigation (Optional Physics Fidelity Fix):**
   - Investigate JSBSim `FGPiston` MAP/altitude lapse (`engIO360C.xml`) causing 121.6 hp @ 2,000 ft, and verify 75% power cruise & service ceiling.

---

### Phase H: Complete G1000 UI, Coupled Autopilot & Gamepad Support
*Why after Weather/Systems:* Autopilot and flight-plan UI must fly in wind/turbulence and obey `axisOwnership.js` and `electricalFuel.js` power gating.

1. **Interactive G1000 Bezel / Softkey UI:**
   - Expose MFD/PFD softkeys or compact avionics drawer for Direct-To search (`searchNav`), multi-leg FPL entry/editing, XPDR 4-digit squawk entry, COM2/NAV2, and audio panel toggles (`radioState.js`).
2. **Coupled Autopilot (`src/navigation/autopilot.js`):**
   - Move/adapt a clean `HDG` / `ALT` / `VS` / `NAV (GPS)` autopilot into `src/` (distinct from the `scripts/flight-test/` test harness), claiming axes via `axisOwnership.js`, gated by `T.AVIONICS_ON`, and coupled to `avionicsState.js` bugs & `navigationState.js` XTK.
3. **Browser Gamepad / Joystick Support (`src/controls/`):**
   - Poll `navigator.getGamepads()` with deadzones, curves, and `axisOwnership.js` arbitration + differential left/right toe brakes.

---

### Phase I: Global Normalized Aviation Data & Multi-Airport World Architecture
*Why before IFR & ATC:* You cannot build real IFR procedures or operational ATC on top of hardcoded `KHAF` constants and US-only imagery.

1. **Global Airport & Runway Service:**
   - Partition global OurAirports (airports + runways + frequencies) into regional tiles/chunks or a lightweight static index so any ICAO/IATA airport worldwide (US, India, Europe, etc.) can be selected at startup or loaded dynamically on the MFD.
   - Replace hardcoded `KHAF` in `App.jsx`, `Airport.jsx`, and `movingMap.js` with active-airport / nearby-airports rendering.
2. **Floating Origin / ECEF-to-ENU Rebasing (`src/utils/units.js` & `RealTerrain.jsx`):**
   - Rebase local ENU origin dynamically during long cross-country flights so Float32 precision stays sub-millimetre globally.
   - Add global imagery fallback (e.g., NASA GIBS / Sentinel-2 cloudless) outside CONUS where USGS NAIP has no coverage, plus a local tile caching proxy.
3. **Real Airport Surface Geometry & JSBSim Terrain Elevation:**
   - Apply `TileFlatteningPlugin` polygons for active airport runways; add OSM/airport-diagram taxiway/apron/stand topology; feed terrain elevation under the aircraft into JSBSim (`ic/terrain-elevation-ft` / ground elevation callback) for off-airport terrain awareness.

---

### Phase J: Real IFR Navigation Database, Radio Signals & Procedures
*Depends on Phase I (global airport/navaid data) & Phase H (avionics UI + autopilot).*

1. **Global Navaid & Fix Database:** Add VOR, VORTAC, NDB, DME, ILS/LOC/GS, and enroute fixes with frequency, declination/magnetic variation, range, and elevation.
2. **Radio Signal Propagation & Receiver Simulation:** Line-of-sight/range check against tuned `NAV1`/`NAV2` frequencies -> drive true VHF CDI deflection, TO/FROM flag, DME slant range, ILS localizer + glideslope needles, and Morse ident audio.
3. **Procedures & Airspace:** Parse FAA CIFP / ARINC 424 / national AIP / OpenAIP for SID, STAR, IAP, holding patterns, and airspace boundaries; implement IMC visibility/ceiling physics tied to weather.

---

### Phase K: Airport Ground Operations, Traffic & ATC
*Depends on Phase I (taxiway/runway topology) & Phase G/H (radios + weather).*

1. **Airport Topology & Occupancy State:** Directed graph of runways, hold-short lines, taxiways, and parking stands; runway occupancy & incursion detection.
2. **Traffic & Surveillance:** Local AI pattern/enroute traffic + optional live OpenSky/ADS-B feed -> MFD traffic overlay & TAWS/traffic alerts.
3. **State-Aware ATC & Voice:** Rule-based ATC controller (ATIS, Clearance, Ground, Tower, Approach) aware of tuned COM frequency, runway occupancy, and weather; optional Web Speech API STT/TTS push-to-talk.
