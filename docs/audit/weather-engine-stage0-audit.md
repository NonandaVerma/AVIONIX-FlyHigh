# Stage 0 — Weather Engine Repository & Integration Audit

**Date:** 2026-12-14
**Scope:** Read-only audit performed before any weather code was written. No application code was modified during this audit.

---

## 1. What already exists (and is reused)

| Capability | Location | Reused how |
|---|---|---|
| Authoritative FDM | [`fdm.worker.js`](../../src/simulation/workers/fdm.worker.js) — JSBSim WASM at 120 Hz, fixed step | Weather is injected as JSBSim **properties** inside this worker. No second physics model. |
| Worker/main channel | `self.onmessage` switch (`init`/`start`/`pause`/`controls`/`reset`/`probe`) | A new `environment` message type was added alongside `controls`. Same pattern, same one-way discipline. |
| Telemetry contract | [`telemetry.js`](../../src/simulation/telemetry.js) — index-addressed `Float64Array`, all SI | Extended with weather slots at the end of `T`; `LENGTH` grew. No existing slot index changed. |
| Live position/altitude | `T.LAT` (rad), `T.LON` (rad), `T.ALT_MSL` (m), `T.ALT_AGL` (m), `T.SIM_TIME` (s) | These are the weather engine's only position inputs. |
| Main-thread runtime | [`SimulationClient.js`](../../src/simulation/runtime/SimulationClient.js) — `current` interpolated view, `onEvent`, `setControls`/`flushControls` | `setEnvironment()` added mirroring `setControls()`. |
| App state | [`useSimStore.js`](../../src/store/useSimStore.js) — discrete/application state only | Weather *status* (discrete, ~1 Hz) added here; continuous weather values are read from the engine ref, never through React state. |
| Unit boundary | [`utils/units.js`](../../src/utils/units.js) | All weather conversions go through it or through `weather/constants.js` which imports it. |
| Geodesy | [`navigation/geo.js`](../../src/navigation/geo.js) (`distanceMeters`, `bearingDeg`, `wrap360`) | Reused for nearest-station and grid-distance checks. |
| Scene / fog / sky / clouds | [`Airport.jsx`](../../src/environment/Airport.jsx) — `Sky`, `Clouds`, lights; `fog` is declared in [`App.jsx`](../../src/app/App.jsx) as a direct `Canvas` child | Weather visuals **drive these existing nodes** rather than adding a parallel sky/cloud system. |
| Instructor guidance | [`instructorEngine.js`](../../src/instructor/instructorEngine.js) — `evaluate(t, c)` returns one prioritised cue `{calloutId, headline, keyBadge, targetInfo, priority}`; panel de-dupes by signature at 150 ms | Weather advisories are produced by a separate hazard advisor and surfaced through the **existing** panel, with hysteresis, without touching the flight-stage state machine. |
| Left-rail panel convention | [`TelemetryPanel.jsx`](../../src/instruments/TelemetryPanel.jsx) — rAF loop writing to refs, `.panel` card markup | The weather panel copies this exact pattern. No UI redesign. |
| Test convention | `scripts/*.mjs` + `scripts/flight-test/*.mjs`, Playwright-core against a Vite dev server; [`devServer.js`](../../scripts/flight-test/lib/devServer.js) auto-spawns one | Weather unit tests use Node's built-in `node:test` (no new dependency); the JSBSim integration test drives the real worker in a browser via the existing dev-server helper. |
| Dev proxy | **Did not exist.** `vite.config.js` had no `server.proxy`. | Added — required because aviationweather.gov is not browser-CORS-accessible. |

### Missing capabilities found

- No weather, wind, atmosphere, METAR or forecast code of any kind in `src/` (`grep -riE "weather|metar"` returns zero production hits).
- JSBSim therefore ran a constant 1976 ISA with **zero wind**, exactly as `FEATURE_CAPABILITY_MATRIX.md` section 5 recorded.
- Fog was a hardcoded `['#aac4d8', 3000, 26000]`; clouds were three fixed `Cloud` billboards; the sun position was a constant. None of it was data-driven.
- No HTTP proxy, no caching layer, and no scheduled (non-per-frame) fetch infrastructure existed to build on.

---

## 2. JSBSim environmental-input constraints (verified against source)

The vendored JSBSim source in `research/JSBSim/` was read directly rather than assumed. Writable (`Tie` with a setter) environmental properties:

**`FGWinds::bind()`** — `research/JSBSim/src/models/atmosphere/FGWinds.cpp`

| Property | Unit | Frame | Writable |
|---|---|---|---|
| `atmosphere/wind-north-fps`, `wind-east-fps`, `wind-down-fps` | ft/s | local NED | yes |
| `atmosphere/gust-north-fps` / `-east-` / `-down-fps` | ft/s | local NED | yes |
| `atmosphere/turb-type`, `turb-rate`, `turb-gain`, `turb-rhythmicity` | — | — | yes |
| `atmosphere/turbulence/milspec/windspeed_at_20ft_AGL-fps`, `.../severity` | ft/s, 0-1 | — | yes |
| `atmosphere/total-wind-north-fps` / `-east-` / `-down-fps` | ft/s | local NED | **read-only** (steady + gust + turbulence) |

**Sign convention — verified, not assumed.** `FGAuxiliary.cpp:158`:

```
vAeroUVW = in.vUVW - in.Tl2b * in.TotalWindNED;
```

`TotalWindNED` is the **velocity of the air mass** in NED, i.e. the direction the air is moving **TOWARDS**. A meteorological wind *from* 270 degrees therefore has a **positive east** component. Confusing this with wind-from direction reverses every wind in the simulator, so the conversion lives in exactly one function (`windFromToVector` in `src/weather/windField.js`) and is unit-tested.

**`FGStandardAtmosphere::bind()`** — `research/JSBSim/src/models/atmosphere/FGStandardAtmosphere.cpp`

| Property | Unit | Writable | Note |
|---|---|---|---|
| `atmosphere/delta-T` | deg R | yes | uniform temperature bias at **all** altitudes |
| `atmosphere/SL-graded-delta-T` | deg R | yes | sea-level delta that fades linearly to 0 at `GradientFadeoutAltitude` (top of the standard table) |
| `atmosphere/P-sl-psf` | lbf/ft^2 | yes | sea-level pressure — this is the QNH/QFF input |
| `atmosphere/dew-point-R` | deg R | yes | |
| `atmosphere/RH` | 0-100 | yes | |
| `atmosphere/vapor-pressure-psf` | lbf/ft^2 | yes | |

**`FGAtmosphere::bind()`** — `research/JSBSim/src/models/FGAtmosphere.cpp` — everything there (`T-R`, `P-psf`, `rho-slugs_ft3`, `a-fps`, `density-altitude`, `pressure-altitude`, `sigma`, ...) is **read-only output**. This is the key constraint:

> **KNOWN LIMITATION:** JSBSim's standard atmosphere cannot be given an arbitrary temperature/pressure *profile*. It accepts only a sea-level pressure and one of two temperature-bias shapes (uniform, or linearly fading to zero at the top of the table). A forecast profile with an inversion or a non-standard lapse rate cannot be reproduced exactly. The engine therefore fits the forecast profile to the two biases JSBSim does accept (see `src/weather/atmosphere.js`, `fitJsbsimBiases`) and **reports the residual**, rather than pretending the profile is matched.

No change to the WASM build, the C172S XML, the engine model or any aerodynamic coefficient was required or made. Every environmental input above is a standard runtime property reachable through the SDK's existing `setPropertyValue`.

---

## 3. Proposed integration points (all subsequently implemented)

```
SimulationClient.current (LAT, LON, ALT_MSL, SIM_TIME)
  -> WeatherEngine.tick()           1 Hz, main thread, never per-frame
    -> GlobalWeatherGrid            snapped cells, lazy fetch + prefetch
      -> OpenMeteoProvider          HTTPS, CORS-OK, keyless
      -> AviationWeatherProvider    METAR/TAF/SIGMET via /api/awc dev proxy
      -> WeatherCache               TTL + in-flight dedupe + stale-serve
    -> WeatherInterpolator          bilinear lat/lon, log-p vertical, linear time
    -> WindField / Atmosphere       U/V vectors, ISA blend, derived diagnostics
    |-> simulation.setEnvironment() -> worker `environment` msg -> JSBSim properties
    |-> weatherTelemetry store      -> WeatherPanel (left rail), Instructor advisories
    \-> WeatherVisuals              -> existing fog, Sky, Clouds nodes
```

## 4. Potential conflicts identified

1. **`T.LENGTH` is a wire contract.** The worker allocates `new Float64Array(T.LENGTH)` and transfers it. Weather slots were appended **after** the existing 46 so no reader's index moves; `scripts/flight-test/controller/*` read by name from `T` and are unaffected.
2. **`fog` must stay a direct `Canvas` child** — `App.jsx` carries a comment recording that moving it inside a `group` silently attached it to that group instead. Weather visuals mutate `scene.fog` in place rather than re-parenting it.
3. **Instructor banner de-dupes on a signature string** and shows exactly one cue. Injecting weather cues into the same return value would starve flight-stage guidance. Weather advisories are therefore merged only when no higher-priority flight cue is active, and carry their own hysteresis.
4. **StrictMode double-mount** — `SimulationClient.start()` is already idempotent for this reason; `WeatherEngine.start()` follows the same guard.
5. **`atmosphere/P-sl-psf` vs the altimeter.** Setting sea-level pressure changes JSBSim's pressure altitude, so the altimeter reads correctly *only if set to the local QNH*. The Kollsman setting is a separate, not-yet-implemented instrument input — recorded as a known limitation rather than papered over.

## 5. External service / licensing risks

| Service | Key? | CORS | Licence | Risk |
|---|---|---|---|---|
| Open-Meteo | No | Yes | Free tier **non-commercial**, <=10k calls/day; API source AGPL-3.0; data CC-BY-4.0 derived from national models | **Non-commercial restriction** — acceptable for this project (a non-commercial test project) but a blocker for any commercial deployment. Must be attributed. |
| NOAA Aviation Weather Center | No | **No** | US Government work, public domain | Requires a server-side proxy. Available in `vite dev`/`vite preview`; a production static deploy would need its own proxy. |
| NOAA GFS (raw GRIB2) | No | n/a | Public domain | Not integrated. GRIB2 decoding in-browser is not viable; would need a server-side decode/tile layer. Open-Meteo's GFS-derived output is used instead. |
| NOAA HRRR | No | n/a | Public domain | Not integrated as a backbone; reachable through Open-Meteo's `models=gfs_hrrr` as an optional US-only refinement. |

No paid service, no API key, and no Cesium ion dependency was introduced.
