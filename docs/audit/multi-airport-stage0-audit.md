# Multi-Airport Architecture — Phase A Repository Audit

**Date:** 2026-12-14
**Scope:** Pre-implementation audit for global airport selection, dynamic geospatial environment and multi-airport initialization.
**Status:** AUDIT ONLY — no application code was modified while producing this document.

---

## 0. Headline findings

Five things determine how much work this task actually is, and three of them are good news.

1. **The terrain engine is already coordinate-driven.** `RealTerrain.jsx` takes an `airport` prop and derives its entire ECEF→ENU frame from that airport's latitude, longitude and elevation. The Terrarium URL is a global `{z}/{x}/{y}` template. **There are no hardcoded KHAF tile addresses anywhere in the repository.** Phase D is therefore far smaller than the specification assumes — it is mostly *plumbing a prop that already exists*, plus the imagery-provider question.

2. **The weather engine is already fully position-aware** and needs no structural change. It reads position from JSBSim's own telemetry, not from an airport constant.

3. **The FDM worker's initialisation is already parameterised** — `init(startPosition)` takes lat/lon/field-elevation/runway-heading.

4. **⚠ The specification's technology list is wrong on one point.** It names **CesiumJS** as an existing dependency and instructs that it be preserved. **CesiumJS is not in this project and never has been** — no import in `src/`, nothing in `package.json`. The geospatial renderer is [`3d-tiles-renderer`](https://github.com/NASA-AMMOS/3DTilesRendererJS) (NASA-AMMOS, Apache-2.0) via its R3F bindings. Cesium was evaluated in Phase 0 and deliberately rejected (`docs/research/feasibility-report.md` §2). Every instruction in the spec about "the CesiumJS imagery architecture" must be read as applying to `3d-tiles-renderer`. Recorded permanently as `ARCHITECTURE.md` §1 invariant 5.

5. **⚠ The real work is not terrain — it is airport geometry, spawn placement and teardown.** Those three are genuinely missing, and two of them are not mentioned in the specification's risk framing at all. See §6.

---

## 1. Application startup flow

| Step | Where | Notes |
|---|---|---|
| Entry | `src/main.jsx` → `src/app/App.jsx` | No router; `App` renders the simulator directly |
| Airport binding | `App.jsx` — `const AIRPORT = DEFAULT_AIRPORT;` and `const ORIGIN = originFor(AIRPORT);` | **Module-level constants, evaluated at import time.** This is the single most important thing to change: an airport cannot vary while it is a module constant |
| FDM boot | `App.jsx` effect → `simulation.start(startPositionFor(AIRPORT))` | Posts `init` to the worker |
| Weather boot | `startWeather({ runwayHeadingDeg: AIRPORT.runway.headingDeg })` | Added `2026-12-14` |
| Scene | `<Canvas>` → `<Airport airport={AIRPORT}/>`, `<Aircraft origin={ORIGIN}/>`, `<CockpitRig>`, `<CameraRig>` | |
| Readiness | `useSimStore.status` = `loading` → `ready`, driven solely by the worker's `ready` event | **There is no multi-stage loading model.** Terrain, imagery and weather readiness are not represented in application state at all |

**Consequence:** today "ready" means *JSBSim booted*. It does not mean terrain loaded, imagery resolved or weather evaluated. The specification's 10-stage loading screen has no existing state to render; that model must be built (Phase G).

---

## 2. Current KHAF airport initialisation

`src/environment/airports.js` exports a single hand-curated `KHAF` object plus three helpers:

- `originFor(airport)` → `{latRad, lonRad, altM}`, the local ENU origin
- `startPositionFor(airport)` → the worker's IC payload
- `DEFAULT_AIRPORT = KHAF`

The record is well-documented and **already verified against OurAirports** (`scripts/validate-coordinates.mjs`: endpoint-derived length 1525.2 m vs published 1524.0 m; bearing 137.30 °T vs published 137 °T). It carries runway end coordinates, displaced thresholds (763 ft both ends), a 0.46 % slope and surface type.

**It is a good schema.** The multi-airport catalogue should generalise *this* shape rather than invent a new one.

---

## 3. Airport and runway data sources

| Asset | Location | Status |
|---|---|---|
| OurAirports `airports.csv` (12.8 MB) | `research/JSBSim/experiments/geo-poc/` | On disk, **untracked by git** |
| OurAirports `runways.csv` (4.1 MB) | same | On disk, **untracked by git** |
| Build script | `scripts/build-nav-database.mjs` | Takes both CSV paths as arguments |
| Generated DB | `src/navigation/navDatabase.json` | Committed; 128 airports, 98 runways |

**Confirmed present in the CSVs** — all four target airports, with runway counts:

| ICAO | Airport rows | Runway rows |
|---|---|---|
| KHAF | 1 | 1 |
| CYYC | 1 | **4** |
| EGLL | 1 | **2** |
| NZQN | 1 | **2** |

**⚠ The generated database is KHAF-scoped.** `navDatabase.json.filter` is `{centre: KHAF, halfWidthDeg: 1.5}` — a ±1.5° box around Half Moon Bay. **CYYC, EGLL and NZQN are not in it.** The build script must become multi-centre (Phase B).

**Licensing:** OurAirports is **CC0 / public domain**, already attributed inside the generated file. No restriction, no key, no cost. This is the correct source and needs no replacement.

**Data-quality note:** the sample runway record shows `he.headingDegT: null` for one end — the dataset has gaps. Headings must be derived from endpoint coordinates when absent, and the derivation labelled as such.

---

## 4. Geospatial rendering stack (the spec's "CesiumJS" section)

### 4.1 What is actually used

```
3d-tiles-renderer 0.5.4  (NASA-AMMOS, Apache-2.0)
  └─ TilesRenderer / TilesPlugin / TilesRendererContext   (R3F bindings)
       ├─ TerrariumMeshPlugin   → AWS Terrarium elevation PNGs
       ├─ XYZTilesOverlay       → USGS NAIP imagery
       └─ TileFlatteningPlugin  → mounted WITHOUT a polygon (see risks)
```

Rendered inside the normal Three.js/R3F scene graph. One renderer, one depth buffer.

### 4.2 AWS Terrarium elevation — already global

```js
const TERRARIUM_URL = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const MAX_ELEVATION_ZOOM = 14;
```

Keyless, open data, **worldwide coverage**. Tile selection is handled internally by `3d-tiles-renderer` from the camera frustum and the group transform — **the application never computes tile x/y/z itself**, which is why nothing is KHAF-specific here. Z14 ≈ 7.6 m/px, documented as finer than the source DEM.

**This source requires no change for multi-airport support.**

### 4.3 USGS NAIP imagery — US only, and tuned for KHAF

```js
const NAIP_URL = 'https://basemap.nationalmap.gov/.../USGSImageryOnly/MapServer/tile/{z}/{y}/{x}';
const MAX_IMAGERY_ZOOM = 16;   // measured: z17-19 return 404 at KHAF
```

Public domain, keyless, ~1 m, **CONUS only**. The `MAX_IMAGERY_ZOOM = 16` cap was measured *at KHAF specifically* — it is not necessarily right elsewhere, and is meaningless for a non-US field.

For CYYC / EGLL / NZQN this provider will return nothing useful. **This is the single genuine functional gap in the geospatial stack.**

### 4.4 International imagery — already researched, decision available

`docs/research/geospatial-data-sources.md` already evaluated this and the conclusions remain valid:

| Candidate | Res. | Coverage | Key | Licence | Verdict |
|---|---|---|---|---|---|
| **EOX Sentinel-2 cloudless 2016** | 10 m | global | none | **CC BY 4.0** | **Commercially usable.** Preferred international fallback |
| EOX Sentinel-2 cloudless 2018–2024 | 10 m | global | none | ⚠ CC BY-NC-SA 4.0 | Non-commercial — usable but must be flagged |
| Esri World Imagery | 0.3–1 m | global | none | ⚠ proprietary, non-commercial | **Already rejected** (§2.3 of that doc) |

**Open item flagged in the existing research and still unverified:** current EOX endpoint availability for the CC BY 4.0 (2016) vintage. Must be probed before being relied upon (Phase D).

**Resolution reality check:** NAIP is ~1 m; Sentinel-2 is ~10 m. International airports will look **visibly coarser** than KHAF. That is a documented limitation, not a bug, and must not be described as photorealistic.

---

## 5. Coordinate systems and vertical datum

### 5.1 The two transforms

| Transform | Where | Form |
|---|---|---|
| Aircraft → scene | `src/utils/units.js#geodeticToEnu` | **Equirectangular approximation**, fixed origin, x=east, y=up, **z=SOUTH** |
| Globe → scene | `RealTerrain.jsx` | `rotX(-90°) × inverse(WGS84_ELLIPSOID.getEastNorthUpFrame(lat, lon, h))` |

These are the only two places the geodetic and render frames meet. Both are **already parameterised by the airport** — `geodeticToEnu` takes an `origin` argument, and the terrain frame is computed from the `airport` prop.

`geodeticToEnu`'s own comment states it is accurate to well under a metre within tens of km of the origin, and flags origin rebasing as "Phase 4 when we roam". **Because the origin moves with the selected airport, no rebasing is needed for this task** — each airport is its own local frame. Rebasing only becomes necessary for long cross-country flight, which is out of scope here.

### 5.2 Vertical datum — settled, and must not be disturbed

The project works consistently in **ORTHOMETRIC (MSL)** heights throughout:

- Terrarium tile values are placed as heights above the ellipsoid by the plugin (it has no geoid model), so the tiles are already an orthometric surface treated as ellipsoidal
- JSBSim is given `ic/terrain-elevation-ft` = the published orthometric field elevation
- The runway plane is drawn at `y = 0` = published elevation
- `RealTerrain.jsx` therefore passes `frameHeightM = orthometricM`, **not** ellipsoidal

This was derived from a real 12.52 m misalignment (the geoid being applied twice) and is documented at length in the source. `public/geoid/egm96-15.pgm` is loaded and its value logged (N = −32.640 m at KHAF) but deliberately not applied.

**Measured result at KHAF: terrain sits 1.91 m from the runway plane** (`scripts/verify-terrain-alignment.mjs`).

**Implication for this task:** OurAirports `elevation_ft` is orthometric, which matches. The convention carries over cleanly. **The 1.91 m alignment figure is KHAF-specific and must be re-measured per airport** — it is not a guarantee.

---

## 6. The three genuinely missing capabilities

These are the real work, and two are under-weighted in the specification.

### 6.1 Airport geometry is single-runway and origin-centred

`Airport.jsx` draws **one** runway as a plane centred on the scene origin and rotated by `runway.headingDeg`:

```jsx
<group rotation={[0, -headingRad, 0]}>
  <mesh rotation={[-Math.PI/2,0,0]} position={[0,0,0]}>
    <planeGeometry args={[runway.widthM, runway.lengthM]} />
```

This works at KHAF because KHAF has exactly one runway and its ARP is 14 m from the runway midpoint.

**It does not generalise.** CYYC has 4 runways, EGLL and NZQN have 2. Each must be placed from its **own endpoint coordinates**, not centred on the origin. `RunwayMarkings` (centreline, threshold bars, aiming points) is written against a length/width pair and can be reused per-runway, but the positioning layer does not exist.

`AirportStructures.jsx` is **entirely procedural** — hangars, taxiway, apron, windsock, perimeter, all primitives sized off the runway. It will render anywhere, but it is **invented scenery, not source data**, and must be labelled as such. It must never be described as taxiway or building data.

### 6.2 Aircraft spawns at the airport reference point, not a runway

```js
export function startPositionFor(airport) {
  return { latDeg: airport.latDeg, lonDeg: airport.lonDeg, ... };   // ← the ARP
}
```

The KHAF ARP happens to sit near the runway midpoint, so this looks correct. **It is not transferable.** At EGLL the ARP lies between two parallel runways — the aircraft would spawn on grass. At CYYC, with four runways, the ARP is not on any of them.

`KHAF.runway.thresholdOffsetM: -700` exists in the data but is **not used by `startPositionFor`** — dead configuration.

**A runway-end-relative spawn must be built**, deriving a position from a chosen runway end plus an along-runway offset, using real endpoint coordinates.

### 6.3 There is no teardown or relocation path at all

```js
async start(startPosition) {
  if (this.worker) return;   // ← idempotent guard; a second call is a no-op
```

There is **no** `relocate` message, no scene disposal, no request cancellation, no load-generation token. Nothing in the codebase was ever asked to unload an airport.

The worker side is favourable: `resetToStart()` already re-runs `runIc()` from the module-level `origin` and correctly reapplies the environment afterwards. A `relocate` message that sets `origin` and calls `resetToStart()` is a small, well-bounded addition.

The scene side is the risk: `3d-tiles-renderer` resource disposal on airport change is **unproven in this codebase** and must be measured, not assumed.

---

## 7. Complete KHAF-coupling inventory

Everything that must change, with the nature of the coupling:

| File | Coupling | Severity |
|---|---|---|
| `src/app/App.jsx` | `AIRPORT` / `ORIGIN` module constants | **Blocking** |
| `src/environment/airports.js` | Single hardcoded `KHAF` record | **Blocking** |
| `src/navigation/navDatabase.json` | Built from a 1.5° box around KHAF; other three airports absent | **Blocking** |
| `src/environment/Airport.jsx` | Single origin-centred runway | **Blocking** |
| `src/simulation/runtime/SimulationClient.js` | No relocation path | **Blocking** |
| `src/instruments/movingMap.js` | Imports `KHAF` directly, 6 call sites (lines 25, 112, 116, 144, 207, 220, 277) | High |
| `src/instructor/patternRoute.js` | KHAF circuit built from `KHAF.runway.ends.le` | High |
| `src/instructor/instructorEngine.js` | `PATTERN: 'KHAF Traffic Pattern'`, 850 ft MSL pattern altitude tuned to a 66 ft field | High |
| `src/environment/RealTerrain.jsx` | NAIP (US-only) hardwired; `MAX_IMAGERY_ZOOM` measured at KHAF | Medium |
| `src/devtools/FlightTestBridge.jsx` | `originFor(DEFAULT_AIRPORT)` | Low (dev only) |
| `src/app/InstructorPanel.jsx` | "Show KHAF pattern route on MFD" label | Cosmetic |

Reusable **without modification**: the whole weather engine, `geodeticToEnu`, `geoid.js`, `telemetry.js`, the FDM worker's IC logic, `RunwayMarkings`, `Aircraft.jsx`, `CameraRig.jsx`, the cockpit, instruments, audio and checklists.

---

## 8. Risk register

| # | Risk | Why it matters | Mitigation |
|---|---|---|---|
| R1 | **Terrain/runway vertical mismatch at new airports** | `TileFlatteningPlugin` is mounted **without a polygon**, so nothing actually flattens. KHAF's 1.91 m agreement is partly luck — the DEM is bare-earth and reads −6.9 m at the ARP, +2.3 m at the RWY 12 end. NZQN is mountainous; the error could be far larger | Measure per airport before claiming alignment. Supply the flattening polygon from real runway outlines |
| R2 | **`3d-tiles-renderer` disposal on airport switch** | Unproven. Leaked tile sets would accumulate GPU memory across switches | Measure `renderer.info` across a 4-airport cycle; treat as a blocking acceptance test |
| R3 | **Stale async overwriting a newer selection** | No generation token exists anywhere today | Monotonic load id, checked before every state commit; `AbortController` for fetches |
| R4 | **EOX endpoint availability unverified** | Already flagged as an open item in existing research | Probe before building on it; keep terrain-only fallback |
| R5 | **Imagery resolution cliff** (1 m → 10 m outside the US) | Users will perceive it as a bug | State it in the loading screen and the docs; never call it photorealistic |
| R6 | **EGLL/NZQN elevation and runway data unvalidated** | Only KHAF has been numerically validated | Extend `validate-coordinates.mjs` to all four; publish the residuals |
| R7 | **Pattern/instructor altitudes are KHAF-tuned** | 850 ft MSL is ~780 ft AGL at KHAF but would be *below ground* at CYYC (field elev 3,557 ft) | Make pattern altitude field-elevation-relative, or disable the circuit at unsupported fields rather than give dangerous guidance |
| R8 | **Multi-runway spawn ambiguity** | Which runway, which end? | Explicit selection with a documented default (longest runway, lower-numbered end) |

**R7 is a safety-of-guidance issue, not a cosmetic one** — an instructor panel telling a pilot to fly 850 ft MSL at a 3,557 ft field is actively wrong, and must be prevented rather than left to chance.

---

## 9. Existing tests and documentation

**Relevant existing suites** (must still pass): `verify-instruments.mjs`, `verify-ui-layout.mjs`, `verify-instructor.mjs`, `verify-phase-e.mjs` (radio/nav), `verify-mfd-map.mjs`, `validate-coordinates.mjs`, `validate-terrain-elevation.mjs`, `verify-terrain-alignment.mjs`, `check-terrain.mjs`, plus the weather suites (`npm run test:weather`, `:live`, `:ui`, `:global`).

**Known pre-existing failure, unrelated to this work:** `scripts/verify-controls.mjs` times out on `window.__cockpitControls` — confirmed on unmodified code by stashing.

Coordinate/terrain validators are **KHAF-specific** and should be parameterised by ICAO rather than duplicated.

---

## 10. Proposed implementation plan

Ordered by dependency, with each phase independently testable.

### Phase B — Airport data foundation
- Extend `build-nav-database.mjs` to accept **multiple centres** (the four ICAOs) and emit one merged database with per-centre provenance
- Build a normalised catalogue (`src/environment/airportCatalogue.js`) generalising the existing `KHAF` shape: identity, position, elevation (unit + datum explicit), runway list with real endpoints, data source, attribution, per-field quality label
- Derive missing runway headings from endpoints; **label them derived**
- Extend `validate-coordinates.mjs` to all four airports; publish residuals
- *Deliverable:* catalogue + validation report. No UI, no scene changes.

### Phase C — Airport selection screen
- New top-level view before the simulator; `App.jsx` gains a view state
- Data-driven cards from the catalogue — **no hardcoded airport markup**
- Imagery: source openly-licensed photos (Wikimedia Commons), record licence per image, ship a generated fallback so a missing image never blocks selection
- *Deliverable:* selection UI working with the simulator still booting to KHAF.

### Phase D — Dynamic geospatial environment
- Thread the selected airport through `App.jsx` → `Airport` → `RealTerrain` (the props already exist)
- Introduce imagery-provider **selection**: NAIP where US coverage exists, EOX Sentinel-2 elsewhere, terrain-only fallback — chosen independently of the elevation source
- Probe the EOX endpoint first (R4); if unavailable, ship terrain-only and document it
- *Deliverable:* four airports rendering their own real terrain.

### Phase E — Airport environment and aircraft initialisation
- Per-runway geometry placed from real endpoint coordinates (the actual bulk of the work)
- Runway-end-relative spawn replacing the ARP spawn; documented default
- `relocate` message on the worker; `SimulationClient.relocate()`
- *Deliverable:* aircraft starts on a real runway at each airport.

### Phase F — Weather and navigation
- Re-anchor the weather engine's runway heading on airport change (it already follows the aircraft)
- Parameterise `movingMap.js` off the active airport instead of the `KHAF` import
- Make pattern altitude field-relative, or disable the circuit where unsupported (**R7**)
- *Deliverable:* MFD and instructor reference the selected airport.

### Phase G — Switching and resource lifecycle
- Load-generation token; `AbortController`; disposal of tile sets and geometry
- Multi-stage readiness state driving a real loading screen — **no artificial timers**
- *Deliverable:* 4-airport switching cycle with measured memory.

### Phase H — Verification and documentation
- Targeted automated suites per the spec's §17 matrix
- Update the seven authoritative documents
- *Deliverable:* evidence table with honest classifications.

---

## 11. Recommendation

**Proceed, with one scope correction.** The specification's centre of gravity is terrain generalisation, which is largely already done. The real cost is in **Phase E** (multi-runway geometry, spawn placement) and **Phase G** (teardown and stale-request safety) — neither of which can be verified by looking at a screenshot.

I recommend accepting one deliberate limitation up front rather than discovering it late: **taxiways, aprons and buildings will remain procedural placeholders at all four airports.** OurAirports does not publish that geometry, and sourcing it (OpenStreetMap extraction) is a project of its own. The rendering architecture will support it; the data will not be there. Saying so now is better than shipping invented scenery that looks authoritative.
