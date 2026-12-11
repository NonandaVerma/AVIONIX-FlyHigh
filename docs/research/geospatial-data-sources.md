# Geospatial Data Sources — Zero-Cost, No-Token Investigation

> **Reconciled (`2026-12-11`):** Source URLs, free/PD licensing, and coverage research remain valid reference material. Note that the proposed Docker/CTB quantized-mesh pipeline (`geo-poc`) was **superseded** by `3d-tiles-renderer`'s `TerrariumMeshPlugin` + `XYZTilesOverlay` (USGS NAIP) in [`src/environment/RealTerrain.jsx`](../../src/environment/RealTerrain.jsx). See [`docs/audit/real-world-data-audit.md`](../audit/real-world-data-audit.md).

**Constraint driving this document:** free and open-source only. No paid APIs, no subscriptions, no
usage-based billing, no paid datasets. Where a resource has a free tier that requires an account,
token, quota or carries commercial restrictions, that is stated explicitly below rather than glossed
over.

**Status:** research complete. Nothing downloaded, nothing integrated, no POC run yet.
Investigation date: 2026-12-07.

---

## 1. Headline answer: can we use CesiumJS without Cesium ion?

**Yes. Completely.** CesiumJS is **Apache-2.0** open source, and ion is a separate hosted service.
Nothing in the library requires a token *unless you request ion-hosted assets.*

Three caveats that trip people up, and all three are solvable:

1. **The default `Viewer` reaches for ion automatically.** Out of the box it creates an ion Bing
   imagery base layer and (depending on version) warns or fails without `Ion.defaultAccessToken`.
   The fix is to construct the viewer with your own `baseLayer`/`imageryProvider`, and
   `baseLayerPicker: false`, `geocoder: false` — the geocoder is also an ion service by default.
2. **`createWorldTerrain()` is ion.** It is the one-liner every tutorial uses, and it is exactly the
   thing we cannot use. The token-free terrain options are listed in §3.
3. **Nothing about the *data formats* requires ion.** Quantized-mesh terrain and 3D Tiles are open
   specifications (OGC, in the case of 3D Tiles). You can serve both from your own `python -m
   http.server` and CesiumJS will stream them happily. This is the key realisation: **"use Cesium's
   formats" and "use Cesium's cloud" are completely separable decisions.**

Sources: [Is it possible to use CesiumJS without Cesium ion?](https://community.cesium.com/t/is-it-possible-to-use-cesiumjs-without-cesiumion/13587),
[Using CesiumJS without a Cesium ion token](https://blog.banesullivan.com/using-cesiumjs-without-a-cesiumion-token-open-access-tile-providers-a1fa70657319),
[Self-host Cesium terrain tiles](https://mantle.place/learn/self-host-cesium-terrain-tiles).

**So the licensing objection to CesiumJS is withdrawn.** A separate, purely *technical* objection to
running CesiumJS *alongside* Three.js remains, and is unchanged — see §7.

---

## 2. Imagery — ranked by what we can actually use

| Source | Resolution | Coverage | Key/account | Quota | Licence | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| **USGS Imagery Only (NAIP)** | **1 m** (6 in in places); 10 m Alaska | **US only** | **none** | none published | **Public domain** | ★ **best available** |
| NASA GIBS (MODIS/VIIRS true colour) | ~250 m | global | **none** | none published | Public domain | far-field / fallback |
| NASA Black Marble (night lights) | ~500 m | global | none | none published | Public domain | night scenes |
| NASA Blue Marble Next Generation | ~500 m | global | none | none published | Public domain | far-field basemap |
| EOX Sentinel-2 cloudless 2016 | 10 m | global | none | fair use | **CC BY 4.0** | good global mid-range |
| EOX Sentinel-2 cloudless 2018–2024 | 10 m | global | none | fair use | **CC BY-NC-SA 4.0** ⚠ non-commercial | usable now, flag it |
| OpenStreetMap raster tiles | vector-derived | global | none | ⚠ **usage policy: no heavy/bulk use** | tiles CC BY-SA 2.0, data ODbL | self-host only |
| ~~Esri World Imagery~~ | 0.3–1 m | global | none | none | ⚠ **proprietary, non-commercial only** | **dropped** — see §2.3 |
| ~~Cesium ion imagery~~ | — | global | **token** | 1,000 sessions/mo | per plan | excluded by constraint |
| ~~Google Photorealistic 3D Tiles~~ | — | global | **billable key** | billable | ToS | excluded by constraint |

### 2.1 USGS Imagery Only is the find of this investigation

`https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer`

Verified directly from the service metadata:

- **24 LODs (0–23)**, max resolution **0.0187 m/px** at level 23, 256×256 tiles, **EPSG:3857**
  (WKID 102100) — a standard XYZ/Web-Mercator scheme, trivially consumable by any tile renderer.
- Source is **NAIP** at 1 m, 2017–2021 for CONUS.
- Attribution string from the service: *"USDA, USGS The National Map: Orthoimagery. Data refreshed
  June, 2024.v1.2"*
- **No API key. Public domain** (USGS/USDA federal work).
- One restriction noted in the metadata, and it does not affect us: the 10 m **Alaska** imagery is
  not available for direct bulk download due to a licence on that specific dataset. Tile viewing is
  fine; just don't pick an Alaskan airport.

1-metre public-domain imagery, keyless, at the zoom levels a landing approach needs, is better than
anything the paid-tier conversation was going to get us. The trade is **US-only coverage**.

### 2.2 NASA GIBS: free and global, but understand the resolution

GIBS is genuinely excellent and genuinely free — *"no registration requirement"*, public domain,
standards-compliant WMTS at
`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/{Layer}/default/{Time}/{TileMatrixSet}/{z}/{y}/{x}.jpg`.

But the workhorse true-colour layers are **MODIS and VIIRS at ~250 m/pixel**. That is a tile where
one pixel is two and a half football pitches. It looks superb from 30,000 ft and like coloured
porridge on short final.

**Correct role for GIBS: the far-field and the global fallback layer**, plus Black Marble for night
flying. It is not the approach-and-landing imagery.

### 2.3 Why I am dropping Esri World Imagery

It appeared in the earlier draft because OpenSkyFlight uses it and it costs nothing. Under your
stated rule — *"if a resource has... commercial restrictions, explicitly identify those limitations
before recommending it"* — it fails the spirit of the constraint even though it passes the cost
test: it is **proprietary data, free for non-commercial use only**, and commercial use requires a
paid Esri licence. USGS NAIP gives comparable resolution with **no restriction whatsoever**, so
there is no reason to take on the liability.

**Recommendation: public-domain sources first (USGS, NASA). CC BY second. Never proprietary.**

### 2.4 A note on OSM tiles

OSM raster tiles are free, but the [tile usage policy](https://operations.osmfoundation.org/policies/tiles/)
explicitly forbids heavy or bulk use, and a flight simulator streaming tiles across a continent is
exactly the "heavy use" they mean. Using `tile.openstreetmap.org` as a sim basemap would be abusing
a volunteer-funded service. **If we want an OSM road-map layer, we self-host it, or we don't ship
it.** The underlying OSM *data* (ODbL) is a different matter and is fine to process locally — see §5.

---

## 3. Elevation — all public domain, all keyless

| Source | Resolution | Coverage | Key | Licence | Access |
| --- | --- | --- | --- | --- | --- |
| **USGS 3DEP 1/3 arc-second** | **~10 m** | US (excl. parts of AK) | none | **Public domain** | The National Map, **AWS open bucket (`--no-sign-request`)**, OpenTopography, ScienceBase |
| **USGS 3DEP 1 m (lidar)** | **1 m** | partial US | none | Public domain | same |
| USGS 3DEP 1 arc-second | ~30 m | US | none | Public domain | same |
| AWS Terrarium / Tilezen | ~30 m effective | **global** | none | mixed open: mostly US-gov PD, some CC-BY (AU), OGL (CA) | `s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png` |
| Mapterhorn | to z17 | global | **none claimed** | ⚠ **licence not stated on the page I read** | Terrarium-encoded WebP XYZ, mirrorable |

All of these are confirmed to need **no login and no API key**. USGS states plainly that *"all 3DEP
products are public domain, so you can use them without restrictions,"* and OpenTopography/AWS
access works with `--no-sign-request`.

**Mapterhorn caveat, flagged per your instruction:** it is attractive (global, z17, Terrarium
encoding, no token, and you can point it at your own mirror), but the community post I read does
**not** state the data licence or any usage quota for the hosted endpoint. **Do not adopt it until
we read its licence.** If its terms check out, it is the easiest global elevation source available;
if not, AWS Terrarium covers the same need with a known licence.

**Plan:** USGS 3DEP (10 m, or 1 m where lidar exists) for the MVP airport region, processed offline
and shipped locally; AWS Terrarium as the global roaming layer. Both free, both keyless, both
cacheable to disk for genuine offline flight.

---

## 4. Terrain for CesiumJS without ion — the quantized-mesh route

CesiumJS's token-free terrain options:

| Provider | What it gives | Token |
| --- | --- | --- |
| `EllipsoidTerrainProvider` | a perfectly smooth globe (no relief) | none |
| `CustomHeightmapTerrainProvider` | relief from a callback you write — e.g. decoding Terrarium PNGs | none |
| `CesiumTerrainProvider.fromUrl(...)` | **streams quantized-mesh from any HTTP URL** | none |
| ~~`createWorldTerrain()`~~ | Cesium World Terrain | **ion token** ✗ |

So the real question is: can we *produce* quantized-mesh tiles ourselves? Yes, and there is
essentially one open-source toolchain:

**`cesium-terrain-builder` (CTB)** — a C++/GDAL tool that turns a DEM raster into a tiled terrain
pyramid. The original [geo-data/cesium-terrain-builder](https://github.com/geo-data/cesium-terrain-builder)
emits the older heightmap format; the quantized-mesh fork is packaged and maintained as a Docker
image by TU Munich:

```
docker pull ghcr.io/tum-gis/ctb-quantized-mesh
```
([tum-gis/cesium-terrain-builder-docker](https://github.com/tum-gis/cesium-terrain-builder-docker))

Pipeline, run **once, offline, on our own machine**:

```
USGS 3DEP GeoTIFF  →  gdalwarp / gdal_merge (reproject, mosaic)
                   →  ctb-tile --output-format Mesh
                   →  layer.json + {z}/{x}/{y}.terrain
                   →  served as static files
```

Everything in that chain is free and open source (GDAL is MIT/X, CTB is MIT). The output is static
files on our own disk — **no runtime service, no API, no quota, offline by construction.**

Community consensus is that CTB is *"the only open source option for generating quantized-mesh
terrain tiles for self-hosting with CesiumJS."* That is a single point of dependency, but it is a
build-time dependency, not a runtime one, which makes it low-risk: if CTB breaks, our already-built
tiles keep working.

---

## 5. 3D Tiles and buildings, generated locally

All Apache-2.0 or MIT, all run offline:

| Tool | Licence | Does |
| --- | --- | --- |
| **OSM2World** | **MIT** | turns OpenStreetMap data into 3D models; exports **glTF/GLB, OBJ, and 3D Tiles** |
| **py3dtiles** | **Apache-2.0** (OSGeo project) | CLI + Python library to create/manipulate 3D Tiles; converts las/laz, xyz, ply, wkb |
| **3d-tiles-tools** (CesiumGS) | Apache-2.0 | Node CLI: build `tileset.json` hierarchies from GLBs, validate, optimise |
| **GDAL** | MIT/X | the universal raster/vector workhorse |
| **QGIS** | GPL-2.0+ | inspection, clipping, sanity-checking the DEM |
| **PDAL** | BSD | point-cloud processing if we ever use lidar directly |

This answers "3D buildings and cities" within the constraint: **OSM2World + OSM data (ODbL) →
glTF/3D Tiles of the airport and surrounding town, generated once, served locally.**
Lower visual quality than Google Photorealistic 3D Tiles — flat-shaded extruded footprints rather
than photogrammetry — which is exactly the trade you said you'd accept.

ODbL obligation: attribute © OpenStreetMap contributors, and note that ODbL's share-alike applies to
*derived databases*. Rendered 3D geometry used in a game is a "produced work", which ODbL permits
under attribution — but if we ever redistribute the processed *data*, that is share-alike territory.
Worth a note in the licence file; not a blocker.

---

## 6. What this costs, and what it never costs

| | One-off | Recurring |
| --- | --- | --- |
| Cesium ion | — | **$0 — not used** |
| Google 3D Tiles | — | **$0 — not used** |
| Imagery | $0 (USGS/NASA public domain) | **$0, no quota** |
| Elevation | $0 (USGS 3DEP / AWS open data) | **$0, no quota** |
| Terrain processing | your CPU time + disk | $0 |
| Buildings | your CPU time | $0 |
| **Any API key anywhere** | **none** | **none** |

There is **no account to create, no token to leak, no card on file, and no metered endpoint that can
surprise us with a bill.** Flight over a prepared region works fully offline.

---

## 7. The remaining decision: CesiumJS, or Three.js consuming Cesium's formats?

Licensing no longer separates these. The remaining difference is purely technical, and it is the
same problem identified before the constraint arrived:

**Running CesiumJS *and* Three.js together** (Cesium draws the world, Three draws the aircraft and
cockpit) means two renderers, two depth buffers. The reference integrations say so themselves:
*"3D objects in Cesium (e.g. buildings) that are in front of objects in Three are not displayed
correctly."* For a simulator whose MVP is taxi/takeoff/landing, an aircraft that draws on top of the
terrain it should be hidden behind is disqualifying. Cesium additionally uses logarithmic depth and
multi-frustum rendering, which Three does not, so reconciling them is ongoing work.

**But there is now a third option that was previously ion-gated and no longer is:**

> **[NASA-AMMOS/3DTilesRendererJS](https://github.com/NASA-AMMOS/3DTilesRendererJS)** —
> **Apache-2.0**, with a **first-class React Three Fiber package** (`3d-tiles-renderer/r3f`), an
> **ellipsoid/globe mode**, and plugins for **quantized-mesh**, **TMS/XYZ**, **WMTS/WMS**, 3D Tiles,
> GeoJSON and vector tiles. Its ion and Google plugins need keys; **the quantized-mesh, XYZ and WMTS
> plugins do not.**

That is the whole wish-list — real globe, Cesium's terrain format, our self-hosted tiles, our USGS
imagery, our OSM2World buildings — **inside Three.js, with one renderer, one depth buffer, one
lighting model, and native R3F support.** No token, no Cesium runtime, no dual-renderer seam.

### Proposed resolution

Settle it with evidence rather than argument. Build **two small spikes of the same scene** — one
airport, real terrain, real imagery, a cube for an aircraft, a camera on a flight path:

- **Spike A — `experiments/cesium-poc`**: CesiumJS, no ion token, `CesiumTerrainProvider.fromUrl()`
  on our self-hosted quantized-mesh, `UrlTemplateImageryProvider` on USGS NAIP. Proves the
  token-free Cesium path end to end, and measures it.
- **Spike B — `experiments/geo-poc`**: R3F + `3d-tiles-renderer`, same terrain tiles, same imagery,
  globe mode.

Compare: visual quality, frame time, tile-streaming behaviour, altitude-vs-terrain accuracy, and —
decisively — **whether the aircraft occludes correctly against terrain and buildings.**

My expectation is that B wins, for the depth-buffer reason. But you asked for CesiumJS to be
investigated independently of ion, and it now deserves a fair, measured trial rather than a
dismissal — the data-licensing obstacle that justified dismissing it is gone.

---

## 8. Consequences for the MVP

1. **Pick a US airport.** NAIP 1 m imagery and 3DEP 1 m/10 m elevation are US-only. Outside the US
   we fall back to ~10 m Sentinel-2 (CC BY-NC-SA for recent years) and ~30 m Terrarium — flyable,
   but visibly coarser on approach. Choosing a US field costs nothing and buys the best free data on
   Earth. A quiet GA field with a single runway, modest terrain and good lidar coverage is ideal.
2. **Prepare one region offline.** Download 3DEP for a ~50 km box, build quantized-mesh with CTB,
   prefetch NAIP tiles to disk. The MVP then runs with **no network at all.**
3. **Keep every source pluggable.** Imagery and terrain are configuration, not code. This is what
   lets us swap Sentinel-2 in for non-US flying, or add ion later if you ever change your mind,
   without a refactor.
4. **Build the attribution panel in Phase 1.** USGS/NASA are public domain and strictly need no
   credit, but OSM (ODbL) and any CC BY source do, and attribution retrofitted later is attribution
   forgotten.

## 9. Still to verify

- [ ] Mapterhorn's data licence and any quota — **must read before use**
- [ ] NAIP tile-service fair-use expectations for sustained streaming (no published limit found;
      we will cache aggressively and identify ourselves regardless)
- [ ] Whether `3d-tiles-renderer`'s quantized-mesh plugin consumes CTB output unmodified
- [ ] CTB quantized-mesh Docker build on Windows (Docker Desktop) with a 3DEP GeoTIFF
- [ ] Current EOX Sentinel-2 cloudless 2016 endpoint availability (the CC BY 4.0 vintage)
