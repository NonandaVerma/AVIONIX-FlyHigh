# Geospatial Implementation Audit

> **Status: Historical Transition Audit (`2026-12-08`, reconciled `2026-12-11`).**  
> Proved live HTTP 200 endpoints and replaced CTB with `3d-tiles-renderer@0.5.4` `TerrariumMeshPlugin`. Its KHAF coordinate and vertical datum blockers were subsequently resolved (`RealTerrain.jsx` + `geoid.js`), while `TileFlatteningPlugin` polygon flattening and tile caching remain pending (`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md` E3).

**Milestone 1 of the real-world geography phase.** An audit of what Phase 0
already established, what has actually been *tested*, and what is still
unknown — so the implementation phase does not repeat completed research or
act on untested assumptions.

Date: 2026-12-07.

> **Reading rule for this document.** "Researched" means someone read a page.
> "Tested" means it was executed and the result recorded here. Phase 0's
> geospatial work was almost entirely research; today's checks (§2) are the
> first time any of it was run.

---

## 1. Existing documents reviewed

| Document | Relevance |
| --- | --- |
| `docs/research/geospatial-data-sources.md` | the main Phase 0 source: licences, keys, quotas, the no-ion Cesium finding |
| `docs/research/feasibility-report.md` | Cesium-vs-Three decision, dual-renderer depth problem |
| `docs/research/existing-projects.md` §1.2 | OpenSkyFlight's terrain architecture, read from its source |
| `docs/research/licensing-review.md` | per-dataset obligations |
| `docs/research/technology-evaluation.md` | `3d-tiles-renderer` named as the escape hatch |
| `docs/implementation/aircraft-model-integration.md` | current aircraft/ground-contact alignment |
| `docs/architecture/system-design.md` §4 | the existing coordinate-frame decision |

Repository-wide search for `terrarium|3DEP|NAIP|GIBS|quantized|3d-tiles` found
no other research beyond these.

---

## 2. Status of every finding

### 2.1 Already researched AND now **tested** (new today)

All four checks below were run from this machine with **no account, no API key,
no credit card, no SDK**. Raw HTTP, as a browser would.

| Source | Test | Result |
| --- | --- | --- |
| **AWS Terrarium elevation** | `GET s3.amazonaws.com/elevation-tiles-prod/terrarium/12/655/1583.png` | **HTTP 200**, 103,867 B, `image/png` |
| **USGS NAIP imagery** | `GET basemap.nationalmap.gov/.../USGSImageryOnly/MapServer/tile/14/6336/2623` | **HTTP 200**, 10,156 B, `image/jpeg` |
| **NASA GIBS** | `GET gibs.earthdata.nasa.gov/wmts/epsg3857/best/BlueMarble_ShadedRelief/...` | **HTTP 200**, 18,760 B, `image/jpeg` |
| **Overpass (OSM query API)** | POST, then GET with User-Agent | **406, then 502 "at capacity"** — see §2.4 |

**The elevation tile was decoded to confirm it contains real terrain**, not a
placeholder (`experiments/geo-poc/terr.png`, decoded with a minimal PNG reader):

```
tile 256x256, RGB8
elevation range : -25.9 m .. 143.9 m
centre pixel    :   5.9 m
below sea level : 368/1024 samples   (the Pacific)
above 100 m     :  17/1024 samples   (coastal hills)
```

That is recognisably the Half Moon Bay coastline. **Real elevation data,
keyless, confirmed working.**

### 2.2 Previously researched, **now tested**, and it changes the plan

Phase 0 concluded we would need **Cesium Terrain Builder in Docker** to convert
elevation into quantized-mesh before anything could render it, and listed that
as an unresolved risk.

**That is no longer necessary.** Inspecting the actual installed package
(`3d-tiles-renderer@0.5.4`, Apache-2.0, 59 plugins) shows:

| Plugin | What it does for us | Verified how |
| --- | --- | --- |
| **`TerrariumMeshPlugin`** | builds terrain meshes **directly from Terrarium PNG tiles** | read its source: it extends `TerrainRGBMeshPlugin` and overrides `decodeElevation` as `R*256 + G + B/256 − 32768` — byte-identical to the formula our own decode used |
| `TerrainRGBMeshPlugin` | base class; takes `projection: 'ellipsoid' \| 'planar'` | source read |
| **`XYZTilesOverlay`** | drapes XYZ imagery (USGS NAIP) onto terrain | export present |
| `WMTSTilesOverlay`, `WMSTilesOverlay` | NASA GIBS and WMS imagery | exports present |
| **`TileFlatteningPlugin`** | flattens terrain inside a given shape — i.e. **the runway** | export present |
| `UnloadTilesPlugin`, `TilesFadePlugin`, `UpdateOnChangePlugin` | streaming, LOD fade, update-on-move | exports present |
| `ReorientationPlugin` | sets the local-origin frame | export present |
| `CesiumIonAuthPlugin`, `GoogleCloudAuthPlugin` | **ignored** — these are the keyed/paid ones | — |

> **Contradiction with Phase 0, resolved.** `geospatial-data-sources.md` §4 says
> "Cesium Terrain Builder is the only open-source option for generating
> quantized-mesh". That statement is still *true*, but it is no longer
> *relevant*: we do not need quantized-mesh at all, because the renderer can
> consume the raster elevation format directly. The CTB/Docker toolchain is
> **dropped from the plan**, removing a Windows build risk and an offline
> preprocessing step.

### 2.3 Previously tested (earlier phases, still valid)

| Thing | Evidence |
| --- | --- |
| JSBSim WASM in a worker, 120 Hz | `docs/implementation/milestone-1-jsbsim-wasm.md`, 26/26 checks |
| Aircraft ↔ JSBSim position/attitude sync | `scripts/flight-test.mjs`, 17/17 |
| Ground contact against a known surface | main wheels within ±2.4 cm, measured in-scene |
| geodetic → local ENU conversion | `src/utils/units.js`, in use and flying correctly |
| Full flight cycle | start → taxi → takeoff → climb → turn → descent → landing |

### 2.4 Researched but **NOT** tested, or newly uncertain

| Item | Status |
| --- | --- |
| **Overpass API** for runway geometry | **Failed today**: 406, then 502 "at capacity… intended for browser-based and human-operated" use. Unsuitable as a build dependency. **Use a Geofabrik regional `.osm.pbf` extract processed locally instead** — free, no key, explicitly meant for bulk use. Not yet tested. |
| NAIP sustained-streaming fair use | No published limit found. Untested under flight-rate load. Must cache. |
| GIBS resolution at low altitude | Researched: ~250 m/px, too coarse for approach. Untested. |
| `TerrariumMeshPlugin` actually rendering in our app | **Not yet run.** Plugin existence is verified; integration is not. |
| `TileFlatteningPlugin` on a runway polygon | Not tested. |
| Terrarium vertical datum | **Unverified.** Terrarium is referenced to EGM96 geoid-ish heights; JSBSim uses WGS84 ellipsoid altitude. The offset at Half Moon Bay is roughly −32 m. **This must be resolved or the runway will sit tens of metres off.** |
| Floating-origin / precision at distance | Researched conceptually; never implemented or measured. |
| CesiumJS without ion | Researched only. **Still not recommended** — the dual-renderer depth problem from `feasibility-report.md` §2 is unchanged and unrelated to licensing. |

### 2.5 Suitable for implementation now

1. **Terrain**: AWS Terrarium via `TerrariumMeshPlugin` — tested source, verified plugin, zero cost.
2. **Imagery**: USGS NAIP via `XYZTilesOverlay` — tested source, 1 m, public domain, US-only.
3. **Far imagery**: NASA GIBS via `WMTSTilesOverlay` — tested source, public domain.
4. **Runway flattening**: `TileFlatteningPlugin`.
5. **Streaming/LOD**: the renderer's own plugins; no custom tile pipeline needed.
6. **Renderer**: Three.js + R3F only. No Cesium runtime.

---

## 3. Zero-cost assessment

| Resource | Account? | API key? | Card? | Quota? | Licence |
| --- | --- | --- | --- | --- | --- |
| AWS Terrarium (`elevation-tiles-prod`) | **no** | **no** | **no** | none published | mixed open data; attribute Mapzen/Tilezen |
| USGS NAIP basemap | **no** | **no** | **no** | none published | **public domain** |
| NASA GIBS | **no** | **no** | **no** | none published | **public domain** |
| OSM data (Geofabrik extract) | **no** | **no** | **no** | n/a (file download) | **ODbL** — attribute OSM contributors |
| `3d-tiles-renderer` | n/a | n/a | n/a | n/a | **Apache-2.0** |
| ~~Cesium ion~~ | yes | yes | — | metered | **excluded** |
| ~~Google / Mapbox / Bing / Esri~~ | yes | yes | often | metered | **excluded** |

**No account was created, no key configured, no billing enabled.** The three
live sources were reached with plain unauthenticated HTTP, proven above.

**Trade-off, stated plainly:** NAIP's 1 m imagery is **US-only**. Outside the
US the best keyless free option drops to ~250 m GIBS. The recommendation is to
keep the first geographical prototype in the US, and to keep the imagery source
pluggable rather than hard-coded.

---

## 4. Recommended approach

1. **Keep Half Moon Bay (KHAF)** as the first location. It already has flight
   testing against it, the elevation tile is confirmed to cover it with real
   coastal relief, and it is inside NAIP coverage. **But verify its coordinates
   against FAA NASR first** — they are currently from memory, and that error is
   harmless today but becomes a visible misalignment the moment real imagery is
   draped. See `src/environment/airports.js`.
2. **Resolve the vertical datum before anything else.** Terrarium heights and
   JSBSim's altitude must be reconciled, or terrain and aircraft will disagree
   by tens of metres. This is the single highest-risk unknown.
3. **Prove the coordinate transform before loading terrain** (Milestone 3):
   place a known runway at known coordinates and verify distances/bearings
   numerically, as was done for the aircraft gear alignment.
4. **Then** swap `Terrain.jsx` for the tiled terrain. It was written as a
   drop-in precisely so this is a contained change.
5. **Use `TileFlatteningPlugin`** so the runway is flat and the FDM's flat-field
   assumption stays valid, rather than feeding a heightfield into JSBSim.
6. **Do not** introduce CesiumJS, CTB, Docker, or any keyed service.

---

## 5. Open questions requiring a decision or a test

1. **Vertical datum offset** — must be measured, not assumed. *(blocking)*
2. **KHAF coordinates unverified** against FAA data. *(blocking for imagery alignment)*
3. **Runway geometry source**: Geofabrik extract vs FAA NASR (both free, both
   bulk-downloadable). Untested.
4. **Terrain → FDM**: keep JSBSim on a flat field and flatten the mesh to match
   (recommended), or ship a heightfield to the worker (deferred).
5. **Tile caching**: a local dev-server proxy, as OpenSkyFlight does, to respect
   fair use and allow offline work. Not yet built.

---

## 6. What was NOT done

- No implementation. This is an audit.
- No Cesium, no CTB, no Docker, no cloud account.
- Phase 0 research was not repeated; it was verified where it was cheap to do
  so, and corrected in one place (§2.2).
