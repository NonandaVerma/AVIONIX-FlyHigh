# Testing & Verification Ledger

**Last Reconciled:** 2027-01-01  
**Policy:** Automated tests and developer manual confirmations are tracked strictly separately. Never cite an outdated test run as current if newer code edits occurred, and never present manual confirmation as an automated regression pass.

---

## 0K. Realism, Live ADS-B Spotter, Subpages & Scenery Pass (Verified `2027-01-01`)

- **Landing Subpages & Screen 2 Manual:** Built `#/features`, `#/aircraft`, `#/world`, `#/hardware` (`LandingSubpage.jsx`, `subpageData.js`, `landingSubpage.css`); converted Screen 2 Manual button to circular icon-only and iconized all 8 `UserManualModal` topics; fixed `syncLandingPageFromHash` back/forward navigation.
- **Instructor Freeze Fix:** Added `keepMounted` to `HudDrawer` on `drawer-instructor` so closing the drawer never unmounts `InstructorPanel.jsx` or freezes top-banner cues.
- **Live Real-World ADS-B & One-Click `Watch` Spotter:** Added `liveTrafficRuntime.js`, `LiveTrafficAircraft.jsx`, same-origin Vite proxies (`/adsb` → `api.adsb.lol`, `/osky` → `opensky-network.org`), `Off | AI | Live` selector, compass bearings, toggleable 3D sky tags, close-up Boeing/Airbus silhouettes, `Watch` camera in `CameraRig.jsx`, and `LiveFlightSpotterHud` in `App.jsx`. Confirmed live by user (`38` flights via `adsb.lol`; external APIs unreachable inside offline sandbox).
- **15 km Scenery, Water Relations & Runway Tree Fix:** All 6 airports extracted under `public/scenery/chunks/<icao>/`; added OSM `relation` multipolygon water stitching (`build-osm-regional-scenery.mjs`); fixed `sinH`/`cosH` runway rotation sign mismatch across `build-osm-regional-scenery.mjs` and `rampPlacement.js`; added runtime `filterTreesOutsideRunways()` and `OMDB` palm crowns in `OsmRegionalScenery.jsx`.
- **World & Airport Realism:** Added sculpted 7-layer day/night `RoadTraffic.jsx` (left-hand drive at `EGHI`), `AirportRampProps.jsx` (parked airliners/GA, painted stand bays, glass jetways, floodlight masts, moving ramp vehicles), all-airport `landmarkRegistry.js` / `Landmarks.jsx` (15 sites + procedural silhouettes), `SkyEnvMap.jsx` PMREM reflections, `TouchdownEffects.jsx` tire smoke, runway aggregate texture / shoulders / blast pads / painted numbers / TDZ bars / soft rubber tracks / wet rain sheen, concrete aprons, mowed grass, drifting clouds, and smoothed low-sun horizon haze.
- **Documentation:** Added root `README.md` with captured `docs/images/landing-preview.png`.

| Suite | Result |
|---|---|
| `vite build` | clean (`dist/assets/index-Cu9H8Si1.js`, `1.19s`) |
| `test:environment` | **304/304** *(+8 in `osmSceneryGeometry` / `rampAndLiveTraffic.test.mjs`)* |
| `test:weather` | **113/113** |
| `verify-instructor.mjs` | **14/14** *(updated `openInstructor` to check visibility with `keepMounted`)* |
| `verify-traffic-rwsl.mjs` | **9/9** *(0 page errors)* |
| `public/scenery/chunks/` scan | All 6 airports present (`EGHI` 8,000 trees / 3,500 roads / 389 water; `LOWI` 8,000 / 3,120 / 80; `OMDB` 420 / 3,500 / 109; etc.); runtime filter removes the 6 angled `EGHI` RWY `02/20` trees |

---

## 0J. Screen 3 Polish, E2/W6 Closure & Offline Cloud Texture (Verified `2027-01-01`)

- **Closed `E2` (radio bus wiring) & `W6` (one-click `Sync QNH`):** Added `radio` mixer category + real Web Audio COM/NAV/panel gain bus in `audioManager.js`, wired from `radioState.js` in `useAircraftAudio.js`; added `pressurePaToInHg()` / `syncBaroFromPressurePa()` in `avionicsState.js` and `Sync QNH` button in `TelemetryPanel.jsx` (manual `;`/`'` preserved). Added `scripts/instrument-test/unit/radioAudio.test.mjs` (+4 tests).
- **Drawer UX & visual polish:** Defaulted embedded `Checklist`, `Audio Mixer`, and `Airfield` panels to open (without hiding `.panel-head`); added inline SVG icons across drawers, AVIONIX glass styling + hover/active micro-animations on inner buttons/switches/radio controls; fixed `useHudBadges.js` (`hardwareLink.snapshot().state`, audio muted dot, instructor active dot); fixed stale `:focus-visible` tooltip on dock hover; added local procedural soft multi-lobe cloud texture in `WeatherVisuals.jsx` (fixing offline/sandbox `rawcdn.githack.com` crash); made `ACESFilmicToneMapping` (`1.05` exposure) explicit on `<Canvas>`; wired smoothstep camera mode transitions in `CameraRig.jsx`; refined responsive status bars across `1920×1080`–`390×844`.
- **Test hygiene fix:** Replaced hardcoded `d:/Aircraft-simulator-3d` path in `scripts/weather-test/jsbsim-environment.test.mjs` with `import.meta.url`-relative resolution so `test:weather` runs cleanly anywhere.

| Suite | Result |
|---|---|
| `vite build` | clean |
| `test:environment` | **296/296** |
| `test:weather` | **113/113** |
| `test:hardware` | **84/84** |
| `test:autopilot` | **47/47** |
| `test:failures` | **23/23** |
| `test:airport` | **22/22** |
| `test:instruments` | **18/18** *(+4 in `radioAudio.test.mjs`)* |
| **Total unit** | **603 / 603** |
| `verify-ui-layout.mjs` | **ALL PASSED** across `1920×1080`, `1600×900`, `1366×768`, `768×1024`, `390×844` (6 sliders, 0 page errors) |
| `verify-instructor.mjs` | **14/14** |
| `verify-atc.mjs` | **19/19** |
| `verify-traffic-rwsl.mjs` | **9/9** |
| `verify-airport-selection.mjs` | **31/33** *(offline sandbox only: 2 failures are `ERR_NAME_NOT_RESOLVED` for remote terrain/weather hosts; zero UI/code errors)* |

---

## 0I. Flight Deck HUD Rebuild (Verified `2026-12-31`)

`verify-ui-layout.mjs` was rewritten for the dock architecture. The old
assertions described rails that no longer exist; everything they PROTECTED
is kept and extended.

| Kept | Added |
|---|---|
| Nothing overlaps the instruments, titlebar or time bar | Dock present, narrow (<70 px) and on screen |
| Nothing escapes the viewport | No drawer open until asked for |
| No horizontal page overflow | Every dock button opens its drawer |
| Flap detents command the aircraft | Never more than one drawer at a time |
| Parking brake toggles | `Escape` closes the drawer |
| Audio mixer sliders present | Tooltip readable and not clipped |
| Checklist evaluates | Dark-panel hint sits ABOVE the gauges |
| Telemetry reading, no truncation | Six-pack centred and fitting at every width |
| `1920x1080`, `1600x900`, `1366x768` | **`768x1024`**, **`390x844`** |

**Result: ALL LAYOUT CHECKS PASSED** at all five viewports.

Other suites updated for the same change: `verify-instructor.mjs` (opens the
Instructor drawer; rail-shaped geometry assertions rewritten) and
`verify-airport-selection.mjs` (opens the Controls drawer for the camera
buttons; checks the docks survive selection rather than the rails).

Screenshots: `test-results/deck/` — clean deck, hovered tooltip, open drawer
and cockpit interior at `1920x1080`, `1366x768` and `390x844`, all with zero
page errors.

---

## 0H. Production Polish Pass (Verified `2026-12-31`)

| Suite | Result |
|---|---|
| `test:environment` | **296/296** |
| `test:weather` | **113/113** |
| `test:hardware` | **84/84** |
| `test:autopilot` | **47/47** |
| `test:failures` | **23/23** |
| `test:airport` | **22/22** |
| `test:instruments` | **14/14** *(was 6; +8 in the new `c172sCalibration.test.mjs`)* |
| **Total unit** | **599** |
| `verify-ui-layout.mjs` | **114/114** across `1920x1080`, `1600x900`, `1366x768` |
| `verify-atc.mjs` | **19/19** |
| `verify-traffic-rwsl.mjs` | **9/9** |
| `verify-instructor.mjs` | **14/14** |
| `vite build` | clean |

### Two flaky tests found and fixed

Both were mine, and both failed intermittently in a way that teaches people to
re-run rather than to look:

- **`verify-atc.mjs` crossing clearance** — polled up to 60 times for a clear
  runway, which depends on where three circuit aircraft happen to be. Now
  parks the AI with `trafficRuntime.reset()` first, keeping the poll only as a
  backstop for an aeroplane still rolling out. Verified stable over repeat runs.
- **`verify-ui-layout.mjs` "checklist still evaluates"** — read `0 items` once
  at `1920x1080` before the checklist had populated, then `4 items` on every
  re-run. Timing, not a defect; recorded here rather than silently re-run.

### Screenshots

`test-results/polish-pass/` — landing, selection and in-flight HUD at
`1920x1080`, `1366x768` and `390x844`, all captured with **zero page errors**.

## 0G. Airport Operations — Lighting, Ground, Traffic & ATC (Verified `2026-12-31`)

Full reference: [`docs/implementation/airport-operations.md`](docs/implementation/airport-operations.md).

`npm run test:environment` — **296/296 passing**.

| Suite | Tests | What it actually guards |
|---|---:|---|
| `atcEngine.test.mjs` | 30 | **No towered field ever clears a take-off onto an occupied runway**, in any state, at any field. Clearances cancel when the picture changes. CTAF grants nothing — `granted: null`, never `true`. Flashing white has no airborne meaning and none is invented |
| `trafficEngine.test.mjs` | 29 | AI **never** taxis onto a runway in use (asserted across 5 seeds × 30 simulated minutes). Holds for aircraft on final. Downwind extends for spacing but is capped. Live circuits drive occupancy through all four states — otherwise RWSL would be wired to a signal that never changes |
| `atisBroadcast.test.mjs` | 27 | Phraseology as payload: digit-by-digit, "niner", calm below 3 kt, 10 SM cap, heights above field, four-digit altimeter. **Only ATIS carries an information letter**; only a towered field states the runway in use. Missing data is omitted, never guessed |
| `runwayLighting.test.mjs` | 24 | PAPI unit ordering (reversed, red-over-white would mean high), caution-zone halving on short runways, per-end approach systems |
| `displacedThresholds.test.mjs` | 24 | Aiming lights move to the landing threshold; **undisplaced ends do not move**; red end lights at the pavement; pre-threshold edges red to the approach only; P2 reads one-and-one as ON SLOPE |
| `pclController.test.mjs` | 23 | The field is **dark until keyed**; "no pilot control" means **fully lit**, not dark; 15 min runs from the **last** keying; wrong frequency is a distinct outcome |
| `solarPosition.test.mjs` | 21 | Sun rises east and sets west (the only test that catches swapped azimuth branches); solar noon is the actual peak, **not** the midpoint of sunrise and sunset; finite everywhere on earth, all year |
| `groundAwareness.test.mjs` | 21 | Hold-short warning fires **before** the line; warning distance **matches where the guard lights are drawn**; north is negative Z; runway remaining is directional and the two directions sum to length |
| `daylightModel.test.mjs` | 16 | `nightness` ramp through civil twilight; night floor |
| `atisRuntime.test.mjs` | 15 | **A browser without speech still delivers the broadcast**; an unchanged broadcast is not repeated; tuning away and back plays it again |
| `instructorGround.test.mjs` | 14 | The engine reaches TAXI and ROLLOUT and evaluates there; at a towered field the cue names the missing clearance, at KHAF it stays geometric |
| `cockpitLighting.test.mjs` | 14 | Bus gating, phosphor floor |
| `airfieldSigns.test.mjs` | 14 | The sign colour code; guard lights alternate and are never both on |
| `instructorApproach.test.mjs` | 8 | The whole approach evaluates mile by mile without throwing, at every airport |
| `glidepathAgreement.test.mjs` | 8 | The instructor and the PAPI agree. One test **greps the engine source** for a second hardcoded glidepath constant |
| `osmSceneryGeometry.test.mjs` | 6 | OSM footprint extrusion |
| `terrainLoadModel.test.mjs` | 2 | Terrain load staging |

### Headless browser suites

| Script | Result | What it proves that unit tests cannot |
|---|---|---|
| [`verify-atc.mjs`](scripts/perf-test/verify-atc.mjs) | **19/19** | Stop bar is in the scene, lit by default, extinguished by a real clearance obtained over a **really tuned radio**; light gun appears on radio failure and is text-logged; KHAF has neither |
| [`verify-traffic-rwsl.mjs`](scripts/perf-test/verify-traffic-rwsl.mjs) | **9/9** | Aircraft are in the scene graph and moving; occupancy drives REL; AI never enters the runway the player occupies |
| [`profile-render.mjs`](scripts/perf-test/profile-render.mjs) | baseline | Draw calls, triangles, materials across KHAF/LOWI/OMDB, day & night, chase & cockpit |

> ⚠️ `profile-render.mjs` runs under **SwiftShader (software rendering)**.
> Absolute FPS is **not** what a user with a GPU sees. Draw calls, triangles,
> materials and programs are hardware-independent and are the figures to act on.

### Why two of these suites exist

`instructorApproach` and `instructorGround` step the engine into a stage and
call `evaluate()`. **438 green tests once failed to notice a `ReferenceError`
that silenced the instructor for the entire approach** — a lighting advisory
read `rel.alongM` four lines above `const rel = ...`. Both suites were verified
to fail (7 of 8) with the bug reintroduced.

### Render baseline (`2026-12-31`, SwiftShader)

| Airport | day chase | day cockpit | night chase | night cockpit |
|---|---:|---:|---:|---:|
| KHAF | 409 draws | 251 | 453 | 319 |
| LOWI | 434 | 269 | 464 | 316 |
| OMDB | 531 | 368 | 562 | 404 |

Scene converges after **~60 s** (terrain 0 → 203 meshes, textures 30 → 430,
draws 352 → 557) and is then **flat** — three independent 20 s windows gave
2.09 FPS each. **There is no leak and no decay**; the perceived "lag for secs"
is progressive terrain streaming, not a rendering fault.

---

## 0F. OMDB Multi-Runway & Displaced-Threshold Addition (Verified `2026-12-17`)

*Executed AFTER adding `OMDB` (`12L/30R` + `12R/30L`), `ENDPOINT_CONVENTION` detection, multi-runway `RunwayFlattening` / `Airport.jsx` / `movingMap.js`, `navDatabase.json` rebuild (`CENTRE_IDENTS: KHAF, EGHI, OMDB`), and `public/images/airports/omdb.jpg`:*

| Command / Suite | Measured Result (`2026-12-17`) | What Was Verified |
|---|---|---|
| `node node_modules/vite/bin/vite.js build` | **EXIT 0** (`674` modules, `559 ms`) | Production bundle compiled cleanly with `omdb.jpg` & updated nav DB |
| `npm run test:airport` | **PASSED (22/22)** *(0 failed, `154.1 ms`)* | Catalogue + `ENDPOINT_CONVENTION` detection (`PHYSICAL_ENDPOINTS` vs `DISPLACED_THRESHOLDS` vs `EGHI` `DISPUTED`), dual parallel runways (`12L/30R` `4353 m` / `12R/30L` `4449 m`), `12L` deterministic spawn & `12R` override, 6-card selection UI, stale lifecycle guards |
| `npm run test:weather` | **PASSED (113/113)** *(0 failed, `404.4 ms`)* | Offline weather engine + JSBSim suites unchanged |
| `node scripts/validate-coordinates.mjs` | **ALL CHECKS PASSED** (`5` airports) | Confirmed convention arithmetic across `KHAF` (`+1.2 m`), `KSQL` (`-2.4 m`), `KPAO` (`+0.3 m`), `EGHI` (`DISPUTED` `-166.4 m` raw / `+115.5 m` disp-adj), and `OMDB` `12L/30R` (`-2.1 m` eff) & `12R/30L` (`-1.4 m` eff) |
| [`scripts/airport-test/verify-airport-selection.mjs`](scripts/airport-test/verify-airport-selection.mjs) | **PASSED (25/25)** *(0 failed)* | All 5 cards + `800x450` thumbnails, `OMDB` Field Details (both runways, `DISPLACED_THRESHOLDS`, `CC BY 4.0`), responsive layouts & preview `?direct=1` rejection |
| [`scripts/airport-test/verify-multi-airport-spawn.mjs`](scripts/airport-test/verify-multi-airport-spawn.mjs) | **PASSED (31/31)** *(0 failed)* | All 5 airports initial spawn (`OMDB` `12L` `dist=0.01 m`, `hdg=121.51°T`, `MSL=20.24 m`), both `OMDB` runways rendered at true geodetic offsets (`4353 m` / `4449.5 m`), zero page/app errors |
| [`scripts/airport-test/verify-multi-airport-correctness.mjs`](scripts/airport-test/verify-multi-airport-correctness.mjs) | **PASSED (32/32)** *(0 failed)* | All 5 airports imagery (`OMDB` `eox-s2-2016`, `108` EOX tiles, `0` NAIP 404s), runway DEM raycast below `y = 0` (`OMDB` `-13.9..-17.0 m` reflecting Terrarium coastal ground ~3–5 m MSL vs `62 ft` ARP), MFD & Instructor (`OMDB` / `OMDB12L`) |
| [`scripts/airport-test/verify-airport-switching.mjs`](scripts/airport-test/verify-airport-switching.mjs) | **PASSED (58/58)** *(0 failed)* | Full cycle `KHAF -> KSQL -> KPAO -> OMDB -> EGHI -> KHAF` (`OMDB` live METAR `11 min`, both runways, preserved `cameraMode`/`mapRangeNm`, `renderer.info` `geometries=[376,350,334,736,395,391]` disposing cleanly after `OMDB`, `textures=[52,59,53,54,50,58]`) + `KSQL -> EGHI` race test |
| `npm run test:weather:ui` / `live` / `global` | **PASSED (20/20 · 27/27 · 23/23)** | Weather panel, live `KHAF` + JSBSim coupling, 8-site global coverage |
| [`scripts/verify-controls.mjs`](scripts/verify-controls.mjs) | **UNMODIFIED (`KNOWN ISSUE`)** | Pre-existing `TimeoutError` at line 24 (`window.__cockpitControls?.throttle` inside dead `!KR_COCKPIT` branch `Cockpit.jsx:615-642`) |

---

## 0E. Airport Switching & Resource Lifecycle (Verified `2026-12-16`)

*Executed AFTER all Airport Switching & Resource Lifecycle edits (`SimulationClient.js`, `fdm.worker.js`, `useSimStore.js`, `App.jsx`, `AirportSelectionScreen.jsx`, `RealTerrain.jsx`, `Airport.jsx`, `AirportStructures.jsx`, `imageryProvider.js`, `weatherEngine.js`, `weatherRuntime.js`, `openMeteoProvider.js`, `aviationWeatherProvider.js`, `weatherCache.js`, `globalWeatherGrid.js`, `WeatherPanel.jsx`, `navigationState.js`, `CameraRig.jsx`, `useAircraftAudio.js`, `InstructorPanel.jsx`):*

| Command / Suite | Measured Result (`2026-12-16`) | What Was Verified |
|---|---|---|
| `node node_modules/vite/bin/vite.js build` | **EXIT 0** (`674` modules, `452 ms`) | Production bundle compiled cleanly |
| `npm run test:airport` | **PASSED (21/21)** *(0 failed, `145.7 ms`)* | Prior 18 checks + 3 new [`airportLifecycle.test.mjs`](scripts/airport-test/unit/airportLifecycle.test.mjs) tests (generation-token rejection, preference preservation across `requestAirportSwitch`/`beginAirportLoad`, stale weather commit blocking) |
| `npm run test:weather` | **PASSED (113/113)** *(0 failed, `392.8 ms`)* | All offline weather unit + JSBSim checks with `AbortSignal` forwarding intact |
| [`scripts/airport-test/verify-airport-switching.mjs`](scripts/airport-test/verify-airport-switching.mjs) | **PASSED (48/48)** *(0 failed)* | Full live browser cycle `KHAF -> KSQL -> KPAO -> EGHI -> KHAF` (JSBSim lat/lon/ground, weather ICAO/fallback `KNUQ` at `KPAO`, imagery provider, active-airport MFD, reset navigation/instructor/cockpit controls, preserved `cameraMode`/`mapRangeNm`) + interrupted `KSQL -> EGHI` race test (`ksqlDelayedRequests=1`, `loadGeneration=3`, zero leaked `KSQL` state). Measured `renderer.info`: `geometries 376->366->334->391->396`, `textures 52->79->53->52->68`, `calls 371->588->330->377->378`, `triangles 60731->112972->60483->47123->76859` across `17/31/17/11/24` terrain meshes *(note: `tilesGroups` metric reported 0 due to class name check while `terrainMeshes` confirmed active tiles; idle-unloaded `renderer.info` was not separately printed)* |
| [`scripts/airport-test/verify-airport-selection.mjs`](scripts/airport-test/verify-airport-selection.mjs) | **PASSED (23/23)** | Landing UI cards, modal, preview `?direct=1` rejection, zero `ERR_ABORTED` |
| [`scripts/airport-test/verify-multi-airport-spawn.mjs`](scripts/airport-test/verify-multi-airport-spawn.mjs) | **PASSED (24/24)** | All 4 airports initial spawn, runway mesh & JSBSim elevation |
| [`scripts/airport-test/verify-multi-airport-correctness.mjs`](scripts/airport-test/verify-multi-airport-correctness.mjs) | **PASSED (25/25)** | All 4 airports imagery, flattening (`-0.15..-10.8 m`), MFD, instructor, clouds |
| `npm run test:weather:ui` / `live` / `global` | **PASSED (20/20 · 27/27 · 23/23)** | Weather UI banners, live KHAF METAR + JSBSim coupling + low-IFR scene, 8-site global check |
| [`scripts/verify-instruments.mjs`](scripts/verify-instruments.mjs) | **PASSED (15/15)** | PFD/MFD/6-pack readings vs JSBSim telemetry in flight |
| [`scripts/verify-mfd-map.mjs`](scripts/verify-mfd-map.mjs) | **PASSED (8/8)** | Moving map rendering, range stepping, aircraft motion |
| [`scripts/verify-instructor.mjs`](scripts/verify-instructor.mjs) | **PASSED (14/14)** | Layout across 3 viewports, `KeyO` mag startup, rotate/stall/steep cues |
| [`scripts/verify-ui-layout.mjs`](scripts/verify-ui-layout.mjs) | **PASSED (114/114)** | Four-zone HUD geometry & widgets across `1920x1080`, `1600x900`, `1366x768` |
| [`scripts/verify-phase-e.mjs`](scripts/verify-phase-e.mjs) | **PASSED (38/38)** | COM/NAV tuning, transponder, geodesic Direct-To, FPL sequencing |
| [`scripts/verify-phase-h-checklists.mjs`](scripts/verify-phase-h-checklists.mjs) | **PASSED (14/14)** | Strict state-verified checklist logic across 9 lists / 40 formatters |
| [`scripts/verify-controls.mjs`](scripts/verify-controls.mjs) | **FAILED (`TimeoutError` at line 24)** | `?direct=1` was added so line 22 (`__sim.ready`) & line 23 (`cockpit` click) pass; times out at [`verify-controls.mjs#L24`](scripts/verify-controls.mjs#L24) waiting on `window.__cockpitControls?.throttle` because `registerControl` (`Cockpit.jsx:66`) sits inside the dead `{!KR_COCKPIT && (...)}` branch (`Cockpit.jsx:615-642`) while active `<KrCockpit />` (`KrControls.jsx`) never populates `__cockpitControls` (plus line 80 uses legacy `ShiftLeft`) |

---

## 0D. Aviation Weather Request Resilience (Verified `2026-12-16`)

*Executed AFTER all METAR query, timeout/cold-start, `/wx` proxy rename, and extension-diagnostic edits (`vite.config.js`, `aviationWeatherProvider.js`, `weatherEngine.js`, `weatherRuntime.js`, `constants.js`, `App.jsx`):*

| Command / Suite | Measured Result (`2026-12-16`) | What Was Verified |
|---|---|---|
| `node node_modules/vite/bin/vite.js build` | **EXIT 0** (`674` modules, `501 ms`) | Production bundle built cleanly |
| `npm run test:weather` | **PASSED (113/113)** *(0 failed)* | All prior 109 checks + 4 new tests covering `/wx` proxy path, `ids=<ICAO>` vs `bbox` (`12 s` vs `20 s`), `25 km` radius & stale-report fallback switching, single cold-start timeout retry without backoff poisoning, and distinct extension 403 / `Failed to fetch` / NOAA upstream 403 / 429 / non-JSON diagnostics |
| `npm run test:airport` | **PASSED (18/18)** | Multi-airport catalogue, selection, runway/spawn, imagery & pattern suites |
| `npm run test:weather:ui` | **PASSED (20/20)** | Left-rail weather panel, failure banner modes & clearing, instructor crosswind hysteresis |
| `npm run test:weather:live` | **PASSED (27/27, 0 skipped)** | Live Open-Meteo + `/wx` KHAF METAR + JSBSim atmosphere & forced low-IFR scene response |
| `npm run test:weather:global` | **PASSED (23/23, 0 skipped)** | 8-coordinate global Open-Meteo coverage, antimeridian, altitude & +12h variance |
| [`scripts/airport-test/verify-multi-airport-correctness.mjs`](scripts/airport-test/verify-multi-airport-correctness.mjs) | **PASSED (25/25)** | All 4 airports (`KHAF`, `KSQL`, `KPAO`, `EGHI`) imagery, flattening, MFD, instructor, clouds |
| [`scripts/airport-test/verify-multi-airport-spawn.mjs`](scripts/airport-test/verify-multi-airport-spawn.mjs) | **PASSED (24/24)** | All 4 airports runway mesh, JSBSim spawn & field elevations |
| `vite preview --port 4173` `/wx` proxy + Playwright 4-airport check | **PASSED** (`KHAF`, `KSQL`, `KPAO`, `EGHI`) | Direct `/wx/metar?ids=...` (`342–425 B`, HTTP 200) vs `bbox` (`13,381 B`, ~39x larger); live sessions in `vite preview` applied `KHAF` (`ids=`, `342 B`), `KSQL` (`ids=`, `397 B`), `EGHI` (`ids=`, `425 B`), and fell back cleanly at `KPAO` (`ids=` overnight `05:00Z` report > 2 h -> `bbox` `19,610 B` -> `KNUQ` `8.78 km` `7.5 min` old) |
| [`scripts/verify-controls.mjs`](scripts/verify-controls.mjs) | **FAILED (`TimeoutError` at line 22)** | Confirmed unchanged pre-existing failure on retired `window.__cockpitControls` |

---

## 0C. Multi-Airport Correctness Pass (Verified `2026-12-16`)

*Executed AFTER all Multi-Airport Correctness Pass edits (Items 1–5 + shared `navigationState.js` singleton):*

| Script / Suite | Result (`2026-12-16`) | Scope & Measured Results | Notes & Limitations |
|---|---|---|---|
| `node node_modules/vite/bin/vite.js build` | **EXIT 0** (`674` modules, `466 ms`) | Production bundle compiles cleanly | Vite >500 kB chunk-size notice unchanged |
| `npm run test:weather` | **PASSED (109/109)** | Offline weather unit + JSBSim suites, including 2 new tests for high cover with `baseMslM === null` generating `cloudLayers > 0` & `cloudRenderBaseMslM > 0` while keeping reported ceiling `null` | Pure unit + headless Node JSBSim |
| `npm run test:airport` | **PASSED (18/18)** | 6 catalogue/DISPUTED tests + 4 selection tests + 5 Phase D runway/spawn tests + **3 new correctness unit tests** (`imageryProvider` CONUS vs EOX `s2cloudless_3857` `CC BY 4.0` vs terrain-only fallback; active-airport `movingMap.js` drawing `EGHI` without `KHAF`; active-airport `buildPatternRoute()` + `+800 ft AGL` field-relative altitudes) | Pure Node unit tests |
| [`scripts/airport-test/verify-multi-airport-correctness.mjs`](scripts/airport-test/verify-multi-airport-correctness.mjs) | **PASSED (25/25)** | All 4 airports (`KHAF`, `KSQL`, `KPAO`, `EGHI`) booted via UI: verified `usgs-naip` vs `eox-s2-2016` (`100` HTTP 200 EOX tiles at `EGHI`, `0` NAIP 404s across all 4), `RunwayFlattening` below `y = 0` at every runway sample point, active-airport MFD (`mfd=true`), active-airport Instructor pattern (`KHAF12`/`KSQL12`/`KPAO13`/`EGHI02`), and `cloudLayers=3` under forced 78% / `null`-base cloud snapshot | EOX Sentinel-2 `2016` is `~10 m` (`CC BY 4.0`) vs NAIP `~1 m`; terrain-only fallback tested offline via unit test |
| [`scripts/airport-test/verify-airport-selection.mjs`](scripts/airport-test/verify-airport-selection.mjs) | **PASSED (23/23)** | Light theme, 4 terrain JPEGs, `Field details`, `EGHI` `DISPUTED` disclosure, responsive viewports, prod `?direct=1` ignored | Pre-existing Phase C/C.1 suite |
| [`scripts/airport-test/verify-multi-airport-spawn.mjs`](scripts/airport-test/verify-multi-airport-spawn.mjs) | **PASSED (24/24)** *(re-run cleared prior transient upstream HTTP 502 on KHAF)* | Runway mesh center/heading & JSBSim spawn (`0.00–0.02 m`), field elevation + gear (`1.32–1.35 m` AGL), zero console/page errors across all 4 airports | First sequential run hit 1 transient external upstream `502` on KHAF (`23/24`); re-run passed `24/24` |
| [`scripts/validate-coordinates.mjs`](scripts/validate-coordinates.mjs) | **ALL CHECKS PASSED** (`4` airports) | Unchanged source residuals (`KHAF` `+1.2 m`, `KSQL` `-2.4 m`, `KPAO` `+0.3 m`, `EGHI` `-166.4 m DISPUTED`) | Re-confirmed |
| `npm run test:weather:ui` / `npm run test:weather:live` / `npm run test:weather:global` | **UI: 20/20** · **LIVE: 27/27** · **GLOBAL: 22/23** *(1 live-forecast variance)* | UI panel + live Open-Meteo/NOAA METAR + JSBSim atmosphere verified cleanly; in `test:weather:global`, 1 of 8 live sites showed minimal `+12h` change in live Open-Meteo forecast (`7/8` sites changed) | Live upstream weather dependent |
| Hosted KHAF Cockpit Suites (`verify-instruments.mjs`, `verify-mfd-map.mjs`, `verify-ui-layout.mjs`, `verify-phase-e.mjs`, `verify-phase-h-checklists.mjs`, `verify-instructor.mjs`) | **INST: 15/15** · **MFD: ALL PASSED** · **UI: ALL PASSED (114)** · **PHASE E: 38/38** · **CHK: 14/14** · **INSTR: 14/14** | Full regression pass against post-edit Vite dev server; `verify-phase-e.mjs` now passes `38/38` deterministically (including `Direct-To cancels`) via shared `navigationState.js` singleton | Temporary `docs/implementation/*.png` cleaned after run; pre-existing `verify-controls.mjs` remains stale/failing on retired `window.__cockpitControls` |

### Measured Per-Airport Runway Terrain Offsets (`verify-multi-airport-correctness.mjs`, `2026-12-16`)

`TerrariumMeshPlugin` stores mesh vertices at `height = 0` on the ellipsoid and displaces via GPU `displacementMap` + `sampleGrid()` raycasting; `RunwayFlattening` clamps overlapping `displacementMap` texels inside a `>= ±65 m` centerline corridor (with `30 m` cosine feather ramp) down to `<= fieldElevationM - 0.15 m` (below `y = 0` asphalt plane):

| ICAO | Imagery Provider | Textured Meshes | NAIP 404s | `spawnY` (m) | `centerY` (m) | `leY` (m) | `heY` (m) | Pre-Fix State |
|---|---|---:|---:|---:|---:|---:|---:|---|
| `KHAF` | `usgs-naip` (`~1 m`, PD) | 25 | 0 | `-0.34` | `-6.90` | `-0.20` | `-10.80` | `1.91 m` prior offset; clamped below asphalt |
| `KSQL` | `usgs-naip` (`~1 m`, PD) | 28 | 0 | `-0.19` | `-0.18` | `-0.17` | `-0.21` | Clamped flat below asphalt |
| `KPAO` | `usgs-naip` (`~1 m`, PD) | 23 | 0 | `-0.16` | `-0.15` | `-0.16` | `-0.17` | Previously `+2.01 m` / `+1.28 m` DEM bump mid-runway |
| `EGHI` | `eox-s2-2016` (`~10 m`, `CC BY 4.0`, `100` EOX tiles) | 16 | 0 | `-4.19` | `-2.08` | `-4.29` | `-0.21` | Previously `83` NAIP 404s & untextured terrain |

---

## 0. Weather & Atmospheric Engine Suites (Verified `2026-12-14`, Re-run `2026-12-16`)

**177 automated checks, 0 failures** (`2026-12-15`). Three suites, split by what they need:

| Script | Checks | Network | What It Actually Proves | Limitations |
|---|---|---|---|---|
| [`scripts/weather-test/unit/*.test.mjs`](scripts/weather-test/unit/) | **93 PASSED** | No | Wind convention & u/v interpolation across the 360/0 seam; ISA against published 1976 table values; density/pressure altitude; antimeridian & pole handling; bilinear weights summing to 1 and reproducing node values exactly; temporal/vertical/horizontal interpolation against hand-computed arithmetic; cache TTL/dedupe/backoff/LRU/expiry; **malformed, null-filled and truncated provider responses**; METAR string forms (`10+`, `1 1/2`), AGL->MSL cloud bases, ceiling rules; advisory hysteresis sequences; fog/overcast/precipitation visual mapping | Pure logic only — proves nothing about the browser, the network or JSBSim |
| [`scripts/weather-test/jsbsim-environment.test.mjs`](scripts/weather-test/jsbsim-environment.test.mjs) | **9 PASSED** | No | Runs the **real JSBSim WASM with the production `c172s`**. Every `atmosphere/*` property is accepted and reads back (not silently ignored); 270/20 yields the predicted NED components; a 20 kt headwind adds ~20 kt **airspeed** while groundspeed is untouched at that instant; crosswind drifts ground track **without yawing**; **50 identical writes do not compound** (no feedback loop); **an environment write never moves the aircraft** (lat/lon/alt/u/v/w bit-identical); temperature bias produces the requested OAT; a 24 hPa lower QNH raises pressure altitude ~660 ft; milspec severity 4 perturbs the wind, severity 0 is perfectly steady | Headless Node — no rendering, no UI, no provider |
| [`scripts/weather-test/verify-weather-live.mjs`](scripts/weather-test/verify-weather-live.mjs) | **27 PASSED** | **Yes** | End-to-end against the real providers: snapshot produced from live data (not fallback), evaluated at the aircraft's own coordinates, 4-corner interpolation, plausible temperature/QNH/density altitude, **a real KHAF METAR matched and applied** (`0.1 km`, `15 min` old), only 2 HTTP fetches (not per-frame), **the steady wind in JSBSim equals what was sent to `1e-6` fps**, and a **forced low-IFR override** drives fog `26 km -> 6 km`, sun `2.9 -> 0.64`, greyed fog colour and spawned rain particles | A provider outage is reported as SKIP, not failure — this tests our integration, not NOAA's uptime |
| [`scripts/weather-test/verify-weather-ui.mjs`](scripts/weather-test/verify-weather-ui.mjs) | **20 PASSED** | **Yes** | Weather card renders in the existing left rail; **every row carries a derivation tag**; source and age are stated; a fallback renders as `NO DATA` + "not a forecast"; a 25 kt crosswind raises a `WARNING` tagged `DERIVED`; **exactly one crosswind advisory** (regression for the duplicate-guidance defect); hysteresis holds the advisory at 13 kt; **instructor flight guidance is not displaced** | Does not OCR the canvas; advisory thresholds are exercised via forced snapshots, not a flown approach |

| [`scripts/weather-test/verify-global-coverage.mjs`](scripts/weather-test/verify-global-coverage.mjs) | **22 PASSED** | **Yes** | **Global provider sanity check.** Drives the real grid + interpolator at 8 deliberately distant coordinates — KHAF, Calgary, London, Delhi, Queenstown (southern hemisphere), 82S (extreme latitude), mid-Pacific (no land, no station) and 179.9E (antimeridian). Proves all 8 return real provider data with **no silent ISA fallback**; all 28 pairs are meteorologically distinguishable (max spread `36.1 C`, `56 kt`, `22.8 hPa`); the tropics are warmer than the polar site; every dataset is 54 hourly UTC steps bracketing the valid time with no clamping; labels are `FORECAST`/`INTERPOLATED` and **never `OBSERVED`**; wind varies with altitude at all 8; the forecast advances over 12 h at all 8; the antimeridian resolves across the seam (`179.5` and `-180`); and 32 evaluations cost **8 HTTP batches and 132 cache hits** | **Coverage is verified at these 8 coordinates only.** This is NOT Stage 6 (route-based verification across a flown track), which remains deferred |

**Commands:** `npm run test:weather` (offline: **107** checks) · `npm run test:weather:live` · `npm run test:weather:ui` · `npm run test:weather:global`

### Defects found and fixed during this work

| # | Defect | How it was found |
|---|---|---|
| **W1** | **Duplicate instructor guidance** — a superseded "Crosswind 18 kt" was displayed beside the current "Crosswind 25 kt" because the panel merged new advisories on top of old ones. Violates "avoid duplicate guidance". | **Reading test output — no assertion caught it.** A regression assertion now exists. |
| **W2** | **Geopotential/geometric mixing in `isaPressure()`** — the tropopause reference pressure recursed with `11000` as a *geometric* altitude when it is defined at 11 km *geopotential*, skewing all stratospheric pressure by `0.3%`. Harmless for a C172 but exactly the error the module exists to prevent. | Unit test against published 1976 table values |
| **W3** | **`lastShownAtMs` defaulted to `0`** in advisory repeat-suppression, so a never-shown advisory compared `now - 0 >= 120000` and was treated as already-alerted. `Date.now()` masks this completely. | Unit test with an injected fake clock |
| **W8** | **The weather proxy was missing from `vite preview`** — `vite.config.js` declared it under `server.proxy` only, which does **not** apply to preview, while its own comment claimed it did. Anyone running a built app silently lost every observation; the cloud ceiling then fell back to an LCL estimate reading `428 ft` against an observed `1,300 ft`, and the flight category to LIFR against MVFR. Proxy is now one shared constant used by both servers. | A user compared the in-app weather panel against the live KHAF METAR and asked why they disagreed |
| **W7** | **Surface-parcel LCL was a bad cloud-base model** — wrong by ~3x in a marine layer, which is KHAF's normal regime. On `2026-12-15` the station reported `12/12` (zero spread), which would have put cloud on the ground against an observed 1,100 ft base. Replaced by the model's own per-level cloud profile; LCL retained as a diagnostic only. | Investigating the ceiling mismatch above |
| **W6** | **Backoff discarded the original error** — a suppressed retry reported the bare word `backoff`, so the panel said the provider was unreachable without saying why, exactly when a user was trying to diagnose it. The first failure's reason, retry countdown and failure count are now carried through. | A user's panel read `Aviation weather unreachable — backoff` |
| **W5** | **Cache statistics did not count grid traffic** — `GlobalWeatherGrid` reaches the cache through `isFresh()`/`set()` rather than `cache.get()`, so its HTTP batches and hits were invisible to `cache.stats`. The live suite's "requests are cached, not per-frame" assertion was therefore **passing on an empty number**. The grid now records its own batches, nodes and hits, and both suites assert on real figures. | The global-coverage script reported `0 HTTP batches` for data that had demonstrably been fetched |
| **W4** | **`verify-instruments.mjs` asserted `IAS != TAS`** — true only because the simulator always flew a standard atmosphere. With real weather (`1026 hPa`, near sea level) they legitimately coincide. **A genuine behaviour change caused by the weather engine**, not a bug papered over. Replaced with the atmosphere-independent `TAS = IAS / sqrt(sigma)`, which is a stronger check. | Running the existing suite after integration |

*Test-authoring errors corrected along the way (recorded so they are not repeated): asserting that a headwind reduces **groundspeed** (JSBSim propagates inertial velocity, so wind changes **airspeed** instantly); reading telemetry before the worker's next 120 Hz batch; comparing `total-wind` (which includes turbulence) against the steady wind sent; a forced-snapshot override being overwritten by the engine's own 1 Hz tick.*

---

## 0B. Multi-Airport Foundation, Selection & Runway/Spawn Suites (Verified `2026-12-15`)

*Executed after Phase B (`airportCatalogue.js`, `airports.js`), Phase C/C.1 (`AirportSelectionScreen.jsx`), and Phase D (`runwayGeometry.js`, `spawnConfig.js`, `spawnPosition.js`, `App.jsx`, `Airport.jsx`):*

| Script / Suite | Result (`2026-12-15`) | Scope & Measured Results | Limitations |
|---|---|---|---|
| `npm run test:airport` ([`airportCatalogue.test.mjs`](scripts/airport-test/unit/airportCatalogue.test.mjs) + [`airportSelection.test.mjs`](scripts/airport-test/unit/airportSelection.test.mjs) + [`runwayAndSpawn.test.mjs`](scripts/airport-test/unit/runwayAndSpawn.test.mjs)) | **PASSED (15/15)** | 6 catalogue/datum/DISPUTED tests + 4 Phase C/C.1 selection/store tests + 5 Phase D endpoint-derived runway geometry (`KSQL` `181.5 m` offset, endpoint reconstruction `< 1e-6 m`), runway-aligned spawn bounds, `EGHI` `DISPUTED` endpoint enforcement (`~1,720.6 m`), and OOB rejection tests | Pure Node unit tests; does not exercise WebGL or live worker |
| [`scripts/airport-test/verify-multi-airport-spawn.mjs`](scripts/airport-test/verify-multi-airport-spawn.mjs) | **PASSED (24/24)** | Independently selects & boots `KHAF`, `KSQL`, `KPAO`, `EGHI` in Chromium: verifies Three.js runway mesh center/width/length/heading match `computeRunwayGeometry()`, JSBSim spawns at runway centerline (`dist <= 0.04 m`, `hdgErr <= 0.04°`, `ON_GROUND=1`, exact field elevation + gear), RealTerrain raycasts (`spawnY = 1.98–2.01 m`), 0 console/page errors | `EGHI` Terrarium tiles load (`78` meshes) without imagery because `NAIP_URL` returns `83` HTTP 404s outside CONUS; `KPAO` DEM (`+2.01 m`) protrudes through flat runway without polygon flattening |
| [`scripts/airport-test/verify-airport-selection.mjs`](scripts/airport-test/verify-airport-selection.mjs) | **PASSED (23/23)** | Light theme (`#F5F7FA` / `#FFFFFF` / `#172B3A`); zero SVG diagrams or overlaid badges; all 4 terrain overview JPEGs (`800×450`); `EGHI` `Unconfirmed` disclosure; `Field details` modal; keyboard & mouse selection; `KHAF` & `EGHI` real session boots; responsive (`1366×768`, `768×1024`, `390×844`); `vite preview` ignores `?direct=1` | `EGHI` card overview uses EOX Sentinel-2 `2024` (`~10 m`, `CC BY-NC-SA 4.0` non-commercial) |
| [`scripts/validate-coordinates.mjs`](scripts/validate-coordinates.mjs) | **ALL CHECKS PASSED** (`4` airports) | Residuals: `KHAF` `+1.2 m` (`137.30°T` vs `137°T`, ARP→Mid `14.1 m`); `KSQL` `-2.4 m` (`138.08°T` vs `138°T`, ARP→Mid `181.5 m`); `KPAO` `+0.3 m` (`141.78°T` vs `142°T`, ARP→Mid `4.8 m`); `EGHI` **`-166.4 m DISPUTED`** (`1720.6 m` derived vs `1887.0 m` / `6191 ft` published; bearing `19.35°T` vs `19°T`, ARP→Mid `0.8 m`) | **`EGHI` runway length discrepancy is unconfirmed against UK AIP**; global airport support is NOT claimed (4 records only) |
| **Post-Phase-D Full KHAF Regression Re-Run (`2026-12-15`)** | `vite build`: **0** (`673` modules, `449 ms`) · `npm run test:weather`: **107 PASSED** · `verify-ui-layout.mjs`: **114/114 PASSED** · `verify-instruments.mjs`: **15/15 PASSED** · `verify-mfd-map.mjs`: **ALL CHECKS PASSED** · `verify-phase-e.mjs`: **38/38 PASSED** · `verify-phase-h-checklists.mjs`: **14/14 PASSED** · `verify-instructor.mjs`: **14/14 PASSED** · `npm run test:weather:ui`: **20/20 PASSED** | Confirms zero regressions across HUD layout, instruments, MFD map, radios/navigation (`488 airports, 159 runways`), checklists, instructor, and weather engine/UI using dev-only `?direct=1`. Pre-existing `verify-controls.mjs` (`TimeoutError` on `window.__cockpitControls`) unchanged. | Active Playwright regression suites use dev-only `?direct=1` to bypass manual selection; temporary screenshots in `docs/implementation/` deleted after run. |

---

## 1. Live Automated Regression Suites (Verified on `2026-12-11` Against Current Source)

*Executed directly against the Vite dev server (`http://localhost:5173/`) after the `2026-12-11` KeyO magneto & banner-only Instructor edits:*

| Script | Scope | Latest Result (2026-12-11) | What It Proves | Limitations |
|---|---|---|---|---|
| [`scripts/verify-instructor.mjs`](scripts/verify-instructor.mjs) | Layout + real keyboard cold-dark flow (`M → ↑ → O×3 → I → V → G → P`) + banner cues + chime toggle + airborne/urgent states | **PASSED (14/14)** | Instant HUD banners, MFD 5-WP load/clear, pure-keyboard engine start with `KeyO` magnetos, zero `speechSynthesis`/ducking, zero clipping at 3 resolutions | Airborne emergency & climb/pattern cues verified via synthetic `evaluate(frame, ctrl)` frames rather than full flight |
| [`scripts/verify-phase-e.mjs`](scripts/verify-phase-e.mjs) | Nav DB, COM/NAV bands & wrapping, octal XPDR, bus power gating, Direct-To geodesic math, FPL sequencing, in-flight movement XTE | **PASSED (38/38)** *(ran **twice back-to-back**, both `exit=0`)* | Geodesic distance/bearing/XTK match independent calculations (`11.914 NM`, `0.091 NM`), abeam sequencing works, no intermittent failure reproduced | Relies on wall-clock sleeps (`10 s`/`18 s`) rather than telemetry predicates for the takeoff roll segment; COM/NAV have no RF backend |
| [`scripts/verify-phase-h-checklists.mjs`](scripts/verify-phase-h-checklists.mjs) | All 9 checklists / 53 items against live JSBSim telemetry & controls | **PASSED (14/14)** | Automatic `verify` strictly beats manual `acknowledge()`, failed items never latch green, 4 unsimulated items excluded from denominator, 40 `ACTUAL_STATE` formatters match | Proves engine enforcement, not FAA certification of POH steps |
| [`scripts/verify-ui-layout.mjs`](scripts/verify-ui-layout.mjs) | Four-zone HUD geometry & live interactions across `1920x1080`, `1600x900`, `1366x768` | **PASSED (114/114)** *(38 checks × 3 viewports)* | Symmetry of `252px` rails, bottom-center gauge alignment, bottom-left titlebar/FPS clearance, scrollable overflow, working flap/brake/mixer/checklist controls | Does not OCR rendered canvas typography; covers default HUD closed/expanded states |

**Production Bundle Verification (`2026-12-11`):** `node node_modules/vite/bin/vite.js build` succeeded (`650 modules transformed`, `✓ built in 525ms`, refreshing `dist/`).

---

## 2. Prior-Run Automated Suites (`2026-12-10`, Pre-`KeyO`/Instructor Edits)

*These suites passed unmodified on `2026-12-10` (recorded in [`docs/audit/flight-simulator-current-state-audit.md`](docs/audit/flight-simulator-current-state-audit.md) and [`test-results/cockpit-flight/`](test-results/cockpit-flight/)); they were NOT re-run after `2026-12-11` documentation/instructor edits because physics/XML/FDM/terrain code was untouched:*

| Script / Artifact | Recorded Result (2026-12-10) | Scope Covered |
|---|---|---|
| `experiments/jsbsim-poc/smoke-test.mjs` *(Phase 0 proof-of-concept; folder removed — superseded by [`scripts/fdm-test/smoke-test.mjs`](scripts/fdm-test/smoke-test.mjs))* | **PASSED (26/26)** | Node WASM boot `49 ms`, `0.0121 ms/step` on `c172p` |
| [`scripts/validate-coordinates.mjs`](scripts/validate-coordinates.mjs) | **PASSED (14/14)** | KHAF RWY `12/30` coords (`+1.2 m`), ENU round-trip `1e-6 mm`, EGM96 `N = -32.640 m` |
| [`scripts/validate-terrain-elevation.mjs`](scripts/validate-terrain-elevation.mjs) | **PASSED (2/2)** | Terrarium orthometric datum alignment (`0.012 m` drift z14→z15) |
| [`scripts/probe-tile-404.mjs`](scripts/probe-tile-404.mjs) | **PASSED** (`58` Terrarium + `139` NAIP, `0` failed) | Live HTTP 200 tile streaming over KHAF |
| [`scripts/verify-instruments.mjs`](scripts/verify-instruments.mjs) | **PASSED (15/15)** | Live telemetry feed (`IAS 93.6 vs TAS 94.1 kt`, `2452 RPM`, `67.4 psi`, `771 °C` EGT) |
| [`scripts/verify-propeller.mjs`](scripts/verify-propeller.mjs) | **PASSED (9/9)** | Prop spin anti-aliasing (`4.3 rev/s`, blade `0.22`, disc `0.10`), fuel cutoff (`0` -> `0 RPM`) |
| [`scripts/flight-test/diagnose-climb-power.mjs`](scripts/flight-test/diagnose-climb-power.mjs) | **PASSED** | `c172s` @ 2,000 ft: `121.6 / 180 hp`, `L/D = 10.5`, `422 fpm` energy balance verified |
| [`scripts/flight-test/measure-performance.mjs`](scripts/flight-test/measure-performance.mjs) | **PASSED** | `c172s` steady sweeps: best climb `498.0 fpm @ 80.1 kt`, `Vs1 = 55.9`, `Vs0 = 49.9 kt` |
| [`scripts/flight-test/verify-controller-physics.mjs`](scripts/flight-test/verify-controller-physics.mjs) | **PASSED (`c172s` & `c172p`)** | Headless PID loop route at KHAF (`5/5 WPs`, TD `-107.8 fpm`, 0 stalls on `c172s`) |
| [`scripts/perf-cockpit.mjs`](scripts/perf-cockpit.mjs) | **MEASURED** | Headless GPU frame timings (`236` draws cockpit, `21.0 FPS` med; chase `33.4 FPS`) |
| [`scripts/flight-test/c172s-full-cockpit-flight-test.mjs`](scripts/flight-test/c172s-full-cockpit-flight-test.mjs) | **PASSED** *(493.6 s WebM + 16/16 ground checks)* | Locked cockpit-only `c172s` flight around KHAF (`14.89 km`, landing, shutdown) + WebM Opus audio (`RMS 0.10022`). *Baseline evidence only — no further full-flight recordings needed for manual-flying workflow.* |
| [`scripts/verify-phase-d.mjs`](scripts/verify-phase-d.mjs) *(23 checks)* & [`scripts/verify-phase-g.mjs`](scripts/verify-phase-g.mjs) *(31 checks)* | **PASSED** (prior runs; older docs noted 22/22 & 39/39 prior to/with different assertions) | Flap lever animation, PFD/MFD additions, trim wheel/indicator; Web Audio nodes & warning hysteresis |

---

## 3. Developer Manual Verification (`MANUALLY VERIFIED`)

The following runtime behaviors were manually exercised and confirmed by the developer in a real browser session:
1. **Procedural Audio Output (`2026-12-10`–`2026-12-11`):** Confirmed audible engine sound, stall-warning horn, switch ON/OFF clicks, and other cockpit audio cues in real playback *(not automated acoustic fidelity vs a real C172S recording)*.
2. **Instructor Panel Live Banners (`2026-12-11`):** Developer manually flew the aircraft in the browser following the Instructor Panel's live cues and confirmed real-time banner updates (subsequently simplified to banner + chimes only by user request).
3. **Pure-Keyboard Magneto Startup (`KeyO`, `2026-12-11`):** Confirmed resolved both by developer manual check and automated check (`verify-instructor.mjs`).
4. **LAN Hosting (`2026-12-11`):** Verified accessible across local network via `vite preview --host 0.0.0.0 --port 4173`.

---

## 4. Historical Intermittent Failure Investigation (`verify-phase-e.mjs`)

- **Reported Issue:** Older technical notes flagged that one Phase E navigation check intermittently failed when run back-to-back while passing standalone.
- **Root-Cause Code Inspection ([`scripts/verify-phase-e.mjs`](scripts/verify-phase-e.mjs#L243-L253), [`L310-L335`](scripts/verify-phase-e.mjs#L310-L335)):** The script uses fixed wall-clock delays (`await sleep(10000)` for engine start and `await sleep(18000)` for takeoff roll, plus `sleep(900)` before display canvas luminance diff). Under simultaneous CPU/headless WebGL load or without an existing dev server on port 5173, fixed sleeps can finish slightly early relative to JSBSim frame stepping (`MAX_CATCHUP_MS = 250`).
- **Verification on `2026-12-11`:** Executed `node scripts/verify-phase-e.mjs` **twice back-to-back** against `localhost:5173`: **Run 1: 38/38 passed (`exit=0`); Run 2: 38/38 passed (`exit=0`)** (`234 m` ground roll, `11.914 NM` exact geodesic match, `0.091 NM` cross-track error matching independent math).
- **Conclusion:** Closed as a timing sensitivity in the test script rather than an aircraft navigation defect. Converting `sleep(10000)`/`sleep(18000)` to telemetry-predicate waits remains a low-priority test-hygiene improvement.

---

## 5. Known Broken / Stale / Legacy Test Scripts (Do Not Use as Gatekeepers)

| Script | Reason It Is Stale / Failing |
|---|---|
| [`scripts/flight-test/control-tests.mjs`](scripts/flight-test/control-tests.mjs) | Expects pre-Phase-2 `Space` key for parking brake (now `P`; `Space` toggles Pause). |
| [`scripts/verify-controls.mjs`](scripts/verify-controls.mjs) | Expects retired `!KR_COCKPIT` `window.__cockpitControls` and `ShiftLeft` throttle (`ArrowUp`/`ArrowDown` since Phase 2). |
| [`scripts/flight-test.mjs`](scripts/flight-test.mjs) | Fails heading capture (`38°` error) on legacy `?aircraft=c172p`; superseded by `c172s` + `scripts/flight-test/c172s-full-cockpit-flight-test.mjs`. |

*Note on screenshot side-effects:* `verify-phase-d.mjs`, `verify-phase-e.mjs`, `verify-phase-g.mjs`, and `verify-ui-layout.mjs` still call `page.screenshot({ path: 'docs/implementation/*.png' })` and expect an active dev server on `http://localhost:5173/`. Clean up or avoid committing emitted `.png`s if running them manually.

---

## 6. Recommended Regression Commands (After Code Changes)

1. **Startup Dev Server (Terminal 1):** `node node_modules/vite/bin/vite.js --port 5173 --strictPort`
2. **Core Fast Checks (Terminal 2):**
   - `node scripts/verify-ui-layout.mjs` (114 layout + interactive UI checks across 3 viewports)
   - `node scripts/verify-instructor.mjs` (14 checks: self-starts Vite via `ensureDevServer`, `KeyO` startup, banner cues)
   - `node scripts/verify-phase-e.mjs` (38 radio/geodesic nav checks)
   - `node scripts/verify-phase-g.mjs` (31 audio-node/warning checks)
   - `node scripts/verify-phase-h-checklists.mjs` (14 checklist-integrity checks)
3. **Multi-Airport Data, Selection, Spawn, Correctness & Switching:** `npm run test:airport` (`21` unit checks), `node scripts/validate-coordinates.mjs` (all 4 catalogue airports + residuals summary), `node scripts/airport-test/verify-airport-selection.mjs` (`23` browser selection & light-UI checks), `node scripts/airport-test/verify-multi-airport-spawn.mjs` (`24` 4-airport runway/terrain/JSBSim checks), `node scripts/airport-test/verify-multi-airport-correctness.mjs` (`25` cross-airport imagery/flattening/MFD/instructor/cloud checks), and `node scripts/airport-test/verify-airport-switching.mjs` (`48` full 4-airport cycle, memory, reset & stale-race checks). *(Note: the core KHAF cockpit suites above use the dev-only `?direct=1` query flag to enter KHAF directly.)*
4. **Weather Engine:** `npm run test:weather` (offline, **113** checks — run after ANY change to `src/weather/`, `telemetry.js` or `fdm.worker.js`), then `npm run test:weather:live`, `npm run test:weather:ui` and `npm run test:weather:global` when a network is available (**27 / 20 / 23**).
5. **Production Build Check:** `node node_modules/vite/bin/vite.js build`
6. **Full Cockpit Flight:** Preserve existing recording [`test-results/cockpit-flight/full-c172s-cockpit-flight.webm`](test-results/cockpit-flight/full-c172s-cockpit-flight.webm) as archival baseline; do not re-run routinely unless autopilot/flight-model physics change.
