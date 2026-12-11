# Licensing Review

> **Reconciled (`2026-12-11`):** Historical Phase 0 licensing review. JSBSim LGPL-2.1, `@0x62/jsbsim-wasm` MIT, `3d-tiles-renderer` Apache-2.0, and `jonnyleigh` (all rights reserved — copy nothing) findings remain valid. However, §3 (Esri) and §4 (no asset downloaded / steam-gauge plan) are **outdated**: Esri was dropped in favour of USGS NAIP + AWS Terrarium, and the simulator uses `cessna_172kr_with_cockpit_ver_iii.glb` (C172S Nav III target). See [`docs/assets/aircraft-assets.md`](../assets/aircraft-assets.md) & [`docs/audit/real-world-data-audit.md`](../audit/real-world-data-audit.md).

**Working assumption: this project is personal and non-commercial.** Several conclusions below flip
if that changes, and they are flagged **[FLIPS IF COMMERCIAL]**. Confirm the assumption before any
public release.

This is an engineering review, not legal advice.

---

## 1. Source code we may reuse

| Project | Licence | Verified | May we copy code? |
| --- | --- | --- | --- |
| OpenSkyFlight | **MIT** | `research/OpenSkyFlight/LICENSE`, © 2026 jeanjerome | **Yes** — keep the copyright notice |
| webgl-games/flight-sim | **MIT** | `research/browser-flight-sim/LICENSE`, © 2026 Charan Raj Kandula | Yes (little of value) |
| 3DTilesRendererJS | **Apache-2.0** | project README | Yes — NOTICE/attribution obligations |
| `@0x62/jsbsim-wasm` SDK | **MIT** (wrapper) | project README | Yes |
| JSBSim | **LGPL-2.1** | `research/JSBSim/COPYING` | Yes, **with conditions** — see §2 |
| **jonnyleigh/flight-simulator** | **NONE** | no LICENSE file; no statement in README or spec.md | **NO — all rights reserved.** Read for ideas only; copy nothing, not even a function |

> **Action:** when we lift files from OpenSkyFlight (ISA atmosphere, `SimulationClock`,
> `AircraftState`, `TileMath`, `ElevationProvider`, gear contact, camera springs), each file keeps a
> header crediting jeanjerome and MIT, and we ship `third-party/LICENSE-OpenSkyFlight-MIT.txt`.
> MIT's only real obligation is that the notice travels with the code — easy, but it must actually
> be done.

---

## 2. JSBSim and LGPL-2.1 compiled to WebAssembly — the one genuinely awkward item

JSBSim is LGPL-2.1, not GPL. (Note: Aeronaut's README describes JSBSim as "GPL-licensed" — that is
imprecise; the repo's `COPYING` is LGPL-2.1.) LGPL is deliberately permissive about *linking*: our
proprietary or differently-licensed application may use the library, provided:

1. We state that JSBSim is used and that it is LGPL-2.1, and supply its licence text.
2. We make JSBSim's source available — including **any modifications we make** (the Emscripten
   compatibility patches are modifications and must be published).
3. We allow the user to **replace** the JSBSim component with a modified version and relink.

Point 3 is the awkward one for a `.wasm` artefact, because "relinking" a statically-linked
WebAssembly module is not something an end user can do with a shell command.

**Practical compliance positions, in increasing order of safety:**

- **(a) Local/personal use only — no distribution.** LGPL obligations are triggered by *conveying*
  the work. Running it on your own PC triggers nothing. **This is where the project is today and the
  POC phase is entirely unaffected.**
- **(b) Published, with source.** Publish our full build pipeline: the JSBSim submodule at a pinned
  commit, our emcc patches, and the CMake/emcc invocation, such that anyone can rebuild the `.wasm`
  from a modified JSBSim and drop it in. Combined with keeping the `.wasm` as a **separately loaded
  file** (not inlined into the JS bundle) so it is trivially swappable, this is the generally
  accepted way to satisfy LGPL §6 for a WASM artefact, and it is what `@0x62/jsbsim-wasm` itself
  does when it distributes the bundle under LGPL-2.1.
- **(c) Belt and braces.** Also licence our own flight-dynamics bridge layer under LGPL or MIT, so
  no question arises about where the boundary sits.

**Decision: build for (b) from day one** — pinned submodule, patches in-repo, `.wasm` loaded as a
separate file, LGPL text shipped. It costs nothing now and avoids a rewrite later.

**[FLIPS IF COMMERCIAL]** — no, actually this one does *not* flip. LGPL permits commercial use under
the same conditions. Good.

---

## 3. Geospatial data — the real constraint

**None of these are "part of CesiumJS" or "free because they render in a browser."** Each is a
separate service with separate terms.

| Dataset | Key/account | Cost | Licence / terms | Attribution |
| --- | --- | --- | --- | --- |
| **AWS Terrarium terrain tiles** | none | free (AWS Open Data) | mixed open data: mostly US-gov public domain, some CC-BY (Australia), OGL (Canada) | *"Terrain data courtesy of Mapzen"* + regional sources per [Tilezen attribution guide](https://github.com/tilezen/joerd/blob/master/docs/attribution.md) |
| **OpenStreetMap tiles** | none | free | tiles **CC BY-SA 2.0**, data **ODbL** | © OpenStreetMap contributors |
| **Esri World Imagery** | none | free | **proprietary.** Non-commercial use permitted with attribution; **commercial use requires a paid Esri licence** | *"Powered by Esri. Sources: Esri, Maxar, Earthstar Geographics, and the GIS User Community"* |
| **NASA Black Marble** (night lights) | none | free | NASA imagery not copyrighted | NASA Earth Observatory / NASA GIBS |
| **Nominatim** (geocoding) | none | free | ODbL; **≤1 req/s, no bulk** | © OpenStreetMap contributors |
| **Cesium ion** (World Terrain, Bing/Google imagery, Photorealistic 3D Tiles) | **ion token** | Community free tier is **non-commercial, individual**, metered (15 GB/mo streaming, 1,000 sessions/mo, 1,000 Google root tiles/mo); Commercial from $149/mo | per plan | per dataset |
| **Google Photorealistic 3D Tiles** (direct) | **Google Cloud key, billing enabled** | billable | Google Maps Platform ToS | required |

**[FLIPS IF COMMERCIAL] — Esri World Imagery.** This is the only item in our planned pipeline that
breaks on commercialisation. Mitigation is architectural, and cheap if done now: imagery is **one
pluggable tile source behind the proxy**, so swapping Esri for a commercially-usable source (e.g. a
paid provider, or public-domain NAIP/Sentinel-2 derivatives) is a config change, not a refactor.
**Requirement: never hard-code a single imagery provider.**

### Usage-policy obligations we must honour in code, not just in docs

- A single identifying **User-Agent** on all proxy requests (OSM and Nominatim both require it).
- **Rate limiting**: ≤1 req/s to Nominatim; a bounded concurrent-fetch semaphore for tiles
  (OpenSkyFlight's `js/geo/fetchSemaphore.js` already does this).
- **Caching** so we do not re-request the same tile — required by OSM policy, and good for us.
- A visible **credits/attribution panel** listing every active source. OpenSkyFlight's
  `js/ui/credits.js` is a good model: each entry names the work, links it, and carries the exact
  credit string its licence requires. Build this in Phase 1, not "later" — attribution added after
  the fact is attribution that gets forgotten.

---

## 4. 3D assets

**We have not downloaded any asset yet.** Deliberately — per Rule 10.

### The aircraft model

Target: a Cessna 172 exterior **plus a cockpit interior with separately named, correctly pivoted
control nodes**. That second requirement eliminates most free models, which are either
exterior-only or a single merged interior mesh.

Candidates found (all **CC-BY**, all need licence re-verification on the asset page at download time,
and none yet inspected):

- [FREE Cessna 172SP](https://sketchfab.com/3d-models/free-cessna-172sp-c9cadc2f026946da8cf9715a683739e9) — NLM, described as high-detail interior
- [Cessna 172Kr (with cockpit) ver III](https://sketchfab.com/3d-models/cessna-172kr-with-cockpit-ver-iii-e104f0a64da5499d9b8b9d60dc896cf8) — TonyWony
- [Cessna 172 G1000 Cockpit](https://sketchfab.com/3d-models/cessna-172-g1000-cockpit-a010952309d1455cab22fea77f947f42) — davidpineda021199 (glass cockpit; we want steam gauges for the MVP)

**CC-BY obligations:** credit the author by name, link the source, state the licence, and note if
modified. Satisfied by the credits panel + an `ASSETS.md` manifest.

**Acceptance checklist before any model is committed to `public/models/`:**

1. Licence permits redistribution within our project, and is recorded in `ASSETS.md` with author,
   URL, licence name and licence URL.
2. **[FLIPS IF COMMERCIAL]** licence is not `-NC`. (Note Aeronaut's Rafale is CC BY-NC-SA 4.0 —
   a live example of this trap.)
3. glTF/GLB, or cleanly convertible.
4. Interior is a separate node hierarchy from the exterior.
5. Interactive controls are individually named nodes with usable pivots.
6. Triangle count and texture budget are sane for a cockpit rendered every frame.

**Fallback if no suitable free cockpit exists: build the cockpit from primitives.** Both jonnyleigh's
sim (entire C172 from Three.js primitives, zero asset files) and OpenSkyFlight's procedurally-built
livery show this is viable, and it sidesteps asset licensing entirely while giving us exactly the
named, pivoted control nodes we need. **This is a serious option, not a consolation prize** — for an
*interactive* cockpit, authoring control geometry ourselves may well be faster than retrofitting
someone else's merged mesh.

### Audio

Plan to **synthesise everything** (Web Audio), as both reference sims do. No sample licences to
review, no download size. Revisit only if synthesis proves unconvincing.

### Fonts

Instrument faces and placards need a font. Use an SIL OFL font (e.g. Rajdhani, as OpenSkyFlight
does) or a system stack. Ship the OFL text with any bundled font.

---

## 5. Obligations checklist

To be satisfied before anything is published:

- [ ] `THIRD-PARTY-LICENSES.md` with full text for MIT (OpenSkyFlight), Apache-2.0
      (3DTilesRendererJS), LGPL-2.1 (JSBSim), and every asset licence
- [ ] `ASSETS.md` manifest: every model/texture/font with author, URL, licence, modifications
- [ ] In-app credits panel listing every live data source with its required credit string
- [ ] JSBSim: pinned submodule + our patches published + `.wasm` kept as a separate loadable file
- [ ] Proxy sends an identifying User-Agent; Nominatim limited to 1 req/s; tile fetches bounded and cached
- [ ] Imagery provider is configurable, never hard-coded
- [ ] No code copied from jonnyleigh/flight-simulator
- [ ] Confirm non-commercial status, or re-run every **[FLIPS IF COMMERCIAL]** item above
