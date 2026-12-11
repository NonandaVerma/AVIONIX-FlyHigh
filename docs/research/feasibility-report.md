# Feasibility Report — CesiumJS + Three.js, and JSBSim in the Browser

> **Status: Historical Phase 0 Research (`2026-12-07`, reconciled `2026-12-11`).**  
> The Three.js sole renderer, 120 Hz JSBSim WASM Web Worker, `Float64Array` telemetry, and Terrarium/NAIP choices were implemented (`fdm.worker.js`, `RealTerrain.jsx`). Pre-POC wording below is historical; quantized-mesh/CTB was dropped for `TerrariumMeshPlugin` and **`c172s`** became the production default. See [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md).

**Status:** research complete, **no proof of concept run yet**. Every performance number quoted here
is from a third party, not measured by us. The two POCs this document specifies
(`experiments/jsbsim-poc`, `experiments/physics-poc`) are the gate before any Phase 1 work.

---

## 1. The constraint that reframes everything

The project constraint is **free and open-source only — no paid services, no billable APIs, no
metered endpoints**.

> **Superseded in part.** An earlier revision of this section rejected CesiumJS partly on licensing
> grounds. That reasoning was wrong and has been withdrawn. **CesiumJS is Apache-2.0 and runs
> perfectly well with no ion account and no token**, and its data formats (quantized-mesh, 3D Tiles)
> are open specs we can generate and host ourselves for free. The full investigation is in
> **[geospatial-data-sources.md](geospatial-data-sources.md)**, which is now the authority on
> everything in this section.

What survives is a purely **technical** objection, unaffected by licensing: running CesiumJS *and*
Three.js side by side means two renderers and two depth buffers, so the aircraft cannot occlude
correctly against terrain and buildings (§2 Approach A). That objection stands.

What is now excluded by the cost constraint is narrower than previously stated — only the
**ion-hosted and billable datasets**:

- **Cesium ion** assets (World Terrain, Bing imagery): require a token; Community tier is
  *individual, non-commercial* and metered (15 GB/mo streaming, 1,000 sessions/mo, 1,000 Google root
  tiles/mo). ([pricing](https://cesium.com/platform/cesium-ion/pricing/)) — **excluded.**
- **Google Photorealistic 3D Tiles**: billing-enabled Google Cloud key — **excluded.**

Everything else we need turns out to be available **public-domain and keyless**: USGS NAIP 1 m
imagery, USGS 3DEP elevation, NASA GIBS, AWS Terrarium, plus an entirely open-source toolchain
(GDAL, cesium-terrain-builder, OSM2World, py3dtiles) for preparing terrain and buildings offline.
See [geospatial-data-sources.md](geospatial-data-sources.md) §2–§5.

---

## 2. The CesiumJS + Three.js integration question, answered

The brief asks us not to assume the two engines combine cleanly. They do not. There are three
distinct ways to do it and they are not equally hard.

### Approach A — Cesium renders the world, Three.js renders the aircraft (dual renderer)

Two stacked canvases (or two renderers sharing one GL context), Cesium's camera driving Three's.
This is what the commonly-cited integration demos do, e.g.
[leon-juenemann/cesiumjs-with-threejs](https://github.com/leon-juenemann/cesiumjs-with-threejs)
and [three-to-cesium](https://github.com/weijun-lab/three-to-cesium).

Concrete problems, in order of severity:

1. **Depth compositing is broken.** With stacked canvases there is one depth buffer per canvas, so
   Cesium geometry cannot occlude Three.js geometry. The reference implementation says so plainly:
   *"3D objects in Cesium (e.g. buildings) that are in front of objects in Three (cube) are not
   displayed correctly."* For a flight simulator this means **the aircraft draws on top of terrain
   and buildings it should be hidden behind** — on final approach, in a valley, taxiing between
   hangars. This is not cosmetic; it destroys the depth cue a pilot flies by.
2. **Cesium uses a logarithmic depth buffer and multi-frustum rendering** to span millimetres to
   planetary distances. Three.js uses a conventional (optionally logarithmic) depth buffer. Making
   the two agree well enough to interleave correctly means reconstructing Cesium's frustum split in
   Three — doable, fragile, and it has to keep working across Cesium upgrades.
3. **Camera sync is more than copying a matrix.** Cesium's camera lives in ECEF with a
   `frustum.fov`/`aspectRatio` of its own and an `infiniteProjectionMatrix`; Three's `PerspectiveCamera`
   has `fov`, `near`, `far`. You must convert ECEF → local ENU for the Three scene *and* re-derive the
   projection each frame, including on window resize and FOV change.
4. **Lighting and shadows do not cross the boundary.** Cesium's sun/atmosphere lighting and Three's
   lights are separate systems. The aircraft will not receive terrain shadows and will not cast onto
   terrain without writing a custom depth-sharing pass.
5. **Two full render passes per frame.** Both engines traverse, cull and submit independently; both
   want the GPU. Expect a material frame-time cost on top of 3D Tiles streaming.
6. **R3F is a poor fit.** R3F owns the render loop (`useFrame`, `invalidate`, its own
   `WebGLRenderer`). Driving it from Cesium's `preRender` event means fighting the reconciler's
   scheduling. Possible with `frameloop="never"` and manual `advance()`, but it is friction on every
   subsequent feature.

**Complexity: high. Advantage: you get Cesium's streaming engine and ion datasets.** Under our
constraint we do not get the ion datasets.

### Approach B — Cesium renders everything, aircraft as a Cesium entity/model

Cesium can load a glTF aircraft and position it by `Cartesian3` + `HeadingPitchRoll`. Depth,
lighting and shadows become consistent for free.

But the brief's entire §2B — a *functional, interactive 3D cockpit* with raycast-picked levers,
switches and canvas-texture instruments, animated with GSAP, composed as React components — is
Three.js/R3F work. Cesium's entity API is a visualization API, not a scene-graph you want to build an
interactive cockpit in. We would be abandoning R3F, Drei and the single most distinctive part of the
product to keep the geospatial layer simple.

**Complexity: low for the world, prohibitive for the cockpit. Rejected.**

### Approach C — Three.js is the only renderer; geospatial data is a data pipeline

One renderer, one depth buffer, one lighting model, one scene graph, R3F throughout. Terrain and
imagery arrive as *data* and become Three.js meshes and textures.

Two independent ways to do this, and we can take either or both:

- **C1 — XYZ raster tiles (the OpenSkyFlight route).** Terrarium/3DEP elevation PNGs + imagery
  tiles, decoded to heightmaps, displaced on a quadtree-LOD mesh grid, in a flat
  local-tangent-plane metric world. **No API key, no account, no quota, no cost.** Already
  implemented in MIT code we hold.
- **C2 — Cesium's formats inside Three.js, no Cesium runtime.**
  [NASA-AMMOS/3DTilesRendererJS](https://github.com/NASA-AMMOS/3DTilesRendererJS) is an
  **Apache-2.0** renderer for Three.js with a **first-class React Three Fiber package**
  (`3d-tiles-renderer/r3f`), an **ellipsoid/globe mode**, and plugins for 3D Tiles,
  **quantized-mesh**, **TMS/XYZ**, **WMTS/WMS**, GeoJSON and vector tiles, plus optional Cesium ion
  and Google plugins. **The quantized-mesh, XYZ and WMTS plugins need no key** — only the ion and
  Google ones do, and we are not using those.

C2 is the important discovery, and the no-token geospatial research strengthens it:
**"use Cesium's data formats" and "run CesiumJS" are separable decisions**, and since we can
*generate* quantized-mesh terrain and 3D Tiles ourselves with open-source tools
([geospatial-data-sources.md](geospatial-data-sources.md) §4–§5), C2 gives us a true globe, real
terrain and real buildings with one renderer and zero tokens.

**Complexity: low. This is the recommendation.**

### Recommendation

> **Adopt Approach C, resolving C1 vs C2 by measurement. Three.js + R3F is the sole renderer.**
> Prepare terrain and imagery offline from public-domain USGS/NASA sources, serve them locally, and
> consume them either as raster tiles (C1) or as self-hosted quantized-mesh/3D Tiles through
> `3d-tiles-renderer` (C2).
>
> **Approach A — CesiumJS and Three.js running together — remains rejected**, now purely on the
> depth-compositing failure, not on licensing. The brief's preferred split
> ("CesiumJS = geographical environment, Three.js = aircraft and cockpit") is Approach A, and an
> aircraft that draws in front of terrain it should be behind is disqualifying for a simulator whose
> MVP is *taxi, take off, fly, land*.
>
> **Approach B — CesiumJS alone, no ion token — is now legitimate and will be measured**, not
> dismissed. It costs nothing to try, and the comparison spikes are specified in
> [geospatial-data-sources.md](geospatial-data-sources.md) §7. Its cost is the interactive cockpit:
> Cesium's entity API is a visualization API, not a scene graph to build manipulable levers and
> switches in.

The brief's underlying *goal* is fully preserved: real-world terrain elevation, real satellite
imagery, real geographic coordinates, flying over real places, streamed rather than hand-modelled.
Only the engine that delivers it changes.

#### What we give up by not using Cesium

Stated honestly:

- **A true globe.** A flat tangent plane is accurate near the origin and degrades with distance.
  At 100 km the Earth's curvature drop is ~780 m — visible, and wrong for altimetry. Mitigation:
  rebase the world origin as the aircraft travels (a standard large-world technique), and/or apply a
  curvature correction to terrain vertices as OpenSkyFlight does visually. For an MVP centred on one
  airport this is a non-issue; for a 500 km cross-country it needs the rebasing work. **Scoped to
  Phase 4.**
- **Quantized-mesh terrain.** Terrarium raster elevation is coarser than Cesium World Terrain and
  must be decoded client-side. Acceptable.
- **Photorealistic 3D buildings/cities.** Not available free. Airport buildings become hand-placed
  or OSM-extruded geometry. **Scoped out of the MVP.**
- **Mature 3D Tiles streaming/caching.** We take OpenSkyFlight's tile proxy + LRU instead.

---

## 3. The free geospatial data pipeline

**Full detail, with licences and caveats, is in
[geospatial-data-sources.md](geospatial-data-sources.md).** Summary of what we will actually use:

| Layer | Source | Key? | Cost | Licence |
| --- | --- | --- | --- | --- |
| Imagery (near) | **USGS Imagery Only / NAIP, 1 m, US only** | no | free | **public domain** |
| Imagery (far/global) | NASA GIBS MODIS/VIIRS, ~250 m | no | free | public domain |
| Elevation (near) | **USGS 3DEP, 10 m (1 m where lidar exists), US** | no | free | **public domain** |
| Elevation (global) | AWS Terrarium (`elevation-tiles-prod`) | no | free | mixed open; attribute Mapzen/Tilezen |
| Buildings | OSM data → OSM2World, generated offline | no | free | ODbL — attribute OSM contributors |
| Night lights | NASA Black Marble | no | free | public domain |
| Geocoding | Nominatim | no | free | ODbL, **max 1 req/s** |

**Dropped:** Esri World Imagery (proprietary, non-commercial only — superseded by USGS NAIP at
comparable resolution with no restrictions). **Not used:** OSM's public tile servers, whose usage
policy forbids the bulk streaming a simulator does; self-host if we want that layer.

All are fetched through a **local caching proxy** in the dev server, which (a) avoids CORS, (b) gives
us an on-disk cache so repeated flights over the same area cost nothing, (c) enables genuine
**offline flight** via prefetch, and (d) lets us set a single identifying User-Agent as the OSM and
Nominatim policies require.

Decoding is three lines: `h = R·256 + G + B/256 − 32768`.

**Caveat to carry forward:** Esri World Imagery is free for non-commercial use only. The moment this
project becomes commercial, imagery must be swapped. Because imagery is one pluggable tile source
behind the proxy, that swap is a config change. See [licensing-review.md](licensing-review.md).

---

## 4. JSBSim in the browser

### Verdict: Option A (WebAssembly), not Option B (local service)

| | **A — WASM in a Web Worker** | **B — native JSBSim as a local service** |
| --- | --- | --- |
| Complexity | medium — build once with emcc, then it is a dependency | low to build, **high to ship**: user must install and run a native process |
| Performance | near-native; `@0x62` reports MEMFS data for speed; Aeronaut runs 120 Hz, OpenSkyFlight-style loops run 240 Hz | native speed, but every step crosses a WebSocket |
| Latency | zero — same process, `postMessage` of a typed array per step batch | 1–5 ms+ per round trip, jittery; needs client-side prediction to stay smooth |
| Browser compat | WASM + Workers: universal | needs localhost networking and a separate install |
| Deployment | static files; works offline | breaks the brief's "runs in Chrome" premise |
| Data sync | shared `Float64Array` / `SharedArrayBuffer` | serialise every frame |

Option B is only attractive if we needed JSBSim features that do not compile, and there is no
evidence of any. **Choose A.**

### Why this is lower-risk than the brief assumes

- JSBSim has **no external dependencies** in its default build (bundled expat + a SimGear subset), so
  there is no dependency chain to port. **[verified in the cloned repo]**
- It ships **`c172p` / `c172r` / `c172x`** out of the box — our exact MVP aircraft, with reset
  (initial-condition) files and even an autopilot definition for `c172x`.
- At least four independent projects already run it in browsers, one of them flying c172p at
  ~0.5 MB compressed, and one of them specifically *"inside a dedicated module worker."*
- `@0x62/jsbsim-wasm` exists as a published, versioned SDK with generated TypeScript bindings over
  `FGFDMExec`, MEMFS data files and optional IDBFS persistence.

### Known risks

1. **`@0x62/jsbsim-wasm` is self-described "early development."** Mitigation: it is a thin wrapper
   over `FGFDMExec`; if it breaks we can build JSBSim ourselves with emcc — the known patches
   (`strerror_r`, POSIX socket/select headers) are published.
2. **LGPL-2.1 compliance for a WASM artefact.** The relinking requirement is awkward when the output
   is a single `.wasm`. See [licensing-review.md](licensing-review.md) §2 — resolvable, but it must
   be decided deliberately, not after we ship.
3. **Property-tree bandwidth.** JSBSim exposes hundreds of properties; reading them one string-keyed
   call at a time, 120×/s, across the WASM boundary is the obvious performance trap. Mitigation: a
   fixed telemetry struct packed into one `Float64Array` per step, which the SDK's *"specialized
   readers for performance optimization"* appear to be designed for.
4. **Initial-condition and trim handling.** Starting on a runway, engine cold, brakes set, then
   starting the engine and taxiing is a *sequence* in JSBSim, not a single reset. This is the part of
   the POC most likely to take longer than expected.
5. **Download size.** ~0.5 MB compressed WASM + c172p XML set. Acceptable.

### POC gate — `experiments/jsbsim-poc`

Before any Phase 1 work, prove, in a plain page with no React and no 3D:

1. JSBSim WASM loads in Chrome inside a module Web Worker.
2. `c172p` + its engine/propeller XML load from MEMFS.
3. Initial condition: on the ground, lined up on a runway, engine off, parking brake set.
4. Engine start sequence works (mixture, magnetos, starter) and RPM is readable.
5. Throttle up → the aircraft accelerates; the simulation holds real time at a fixed 120 Hz step.
6. Rotate → it leaves the ground; altitude, IAS, pitch, bank, heading, VSI are all readable.
7. Telemetry crosses to the main thread as one packed `Float64Array` per step batch, and we can
   measure worker step cost and transfer cost.
8. It still runs with the browser tab's rendering under load.

**Pass criterion: step time well under the 8.33 ms budget of a 120 Hz step, with headroom.**
Fail → fall back to a hand-written C172 model (see
[../architecture/flight-dynamics.md](../architecture/flight-dynamics.md) §5), which is a Phase-3
schedule hit but not a project risk.

---

## 5. Performance risks to track

| Risk | Where | Mitigation |
| --- | --- | --- |
| Terrain tile decode blocking the main thread | `createImageBitmap` + `getImageData` per tile | decode in a worker; OffscreenCanvas |
| React re-rendering at telemetry rate | Zustand + instruments | never put per-frame telemetry in React state — see [../architecture/simulation-data-flow.md](../architecture/simulation-data-flow.md) |
| Canvas-texture instruments redrawing every frame | six-pack | redraw only on meaningful change; cache static dial faces |
| Float32 precision in a large world | positions > ~100 km from origin | origin rebasing |
| WASM↔main-thread chatter | JSBSim property reads | one packed typed array per step batch |
| GPU cost of cockpit + terrain together | whole app | the cockpit occludes most of the view — cull terrain aggressively in cockpit view |

---

## 6. Open questions for you

1. **Commercial intent.** If this may ever be commercial, Esri imagery must be replaced now rather
   than later, and the LGPL/WASM question hardens. Assumed for now: **personal/non-commercial**.
2. **Offline requirement.** Do you want genuine offline flight (prefetched tiles) in the MVP, or is
   online-with-cache enough? Assumed: **online with disk cache**, prefetch later.
3. **Cesium ion token.** ~~Assumed: do not use.~~ **Settled: not used, and not needed.** The
   no-token path is fully mapped in [geospatial-data-sources.md](geospatial-data-sources.md).
4. **MVP airport must be in the US** to get 1 m NAIP imagery and 3DEP elevation. Which one?
