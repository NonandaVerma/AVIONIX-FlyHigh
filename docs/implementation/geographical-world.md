# Milestone 4A — Real Geographical World

**Status: implemented and verified (KHAF-scoped).** Date: 2026-12-08 *(Reconciled `2026-12-11` — see [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md) & [`docs/audit/real-world-data-audit.md`](../audit/real-world-data-audit.md)).*

The procedural landscape is replaced by real elevation and real aerial
photography of Half Moon Bay, streamed live and positioned from the aircraft's
actual JSBSim coordinates.

**Reproduce:**
```bash
npm run dev
node scripts/verify-terrain-alignment.mjs   # terrain vs runway, measured
node scripts/probe-tile-404.mjs             # tile request success/failure counts
```

---

## 1. What was built

`src/environment/RealTerrain.jsx` — one new component.

| Layer | Source | Access |
| --- | --- | --- |
| Elevation | AWS Terrarium PNG tiles | no account, no key, open data |
| Imagery | USGS NAIP (~1 m, US) | no account, no key, public domain |
| Renderer | `3d-tiles-renderer` 0.5.4 | Apache-2.0 |

Plugins used: `TerrariumMeshPlugin` (terrain mesh from the raster elevation),
`XYZTilesOverlay` (NAIP draped on it), `TileFlatteningPlugin` (mounted for
runway flattening).

**No new dependency beyond the already-installed `3d-tiles-renderer`.** No key,
no account, no billing. Nothing was researched again — the endpoints were
already verified in the audit.

## 2. How it connects to the simulation

The tiles are built on the WGS84 ellipsoid in ECEF. Our scene is a local ENU
frame with its origin at the KHAF airport reference point, so the entire tile
set is transformed by the **inverse of the east-north-up frame** at that origin,
plus a −90° X rotation to convert `x,y,z = east,north,up` into our
`east, up, south`.

That transform is the single place the two coordinate systems meet. **The
aircraft is still positioned only by `geodeticToEnu` from JSBSim's own latitude
and longitude.** Nothing in the terrain layer moves the aeroplane.

## 3. Three bugs found and fixed

### 3.1 The vertical datum was applied twice — terrain 12.52 m too high

The frame height was set to the *ellipsoidal* height (orthometric + geoid N =
20.12 + (−32.64) = −12.52 m), which seemed obviously right. Measured result:
the terrain sat **12.52 m above the runway** — exactly the ellipsoidal height,
i.e. the geoid had been applied twice.

The reason is that **nothing else in this simulation works in ellipsoidal
space**:

- The terrain plugin has no geoid model, so it places a tile's height value
  directly as a height above the ellipsoid. The tiles are therefore an
  orthometric surface being *treated* as ellipsoidal.
- JSBSim is given `ic/terrain-elevation-ft = 66` — the published **orthometric**
  field elevation. Its "sea level" is whatever we told it. `h-sl` reads 70 ft
  with the aircraft 4.36 ft above ground: 66 + 4.36. Orthometric.
- The runway plane is drawn at `y = 0`, meaning published elevation.

So the system is already internally consistent in orthometric heights, and the
frame origin must use the same surface. Using orthometric brought the terrain
to **1.91 m from the runway plane**.

> The geoid work from Milestone 3 is **not wasted**. `N` is what reconciles the
> two datums and becomes required the moment the aircraft is placed on a true
> ECEF globe instead of a local tangent frame. It is still loaded, and the value
> is logged at startup so it stays visible rather than being silently dropped.

### 3.2 NAIP 404s at z17–z19

30 failed requests per load, plus an "image could not be decoded" error as the
404 body was handed to the image decoder. The NAIP cache does not go that deep
along this stretch of coast, despite the service advertising 24 levels globally.

Capped imagery at z16 (~2.4 m/px here, finer than the terrain mesh resolves).
The option is `levels` (a level *count*) on the overlay — `maxZoom` belongs to
the terrain plugin and never reaches it.

### 3.3 Plugin churn — `Cannot read properties of null (reading 'maxLevel')`

The overlay was constructed inline inside the plugin `args` object, so a fresh
instance was created on **every React render**. The R3F binding tore down and
rebuilt the plugin underneath the running tile set, and in-flight tiles
dereferenced a disposed image source. It only appeared during flight, when
tiles are actively streaming.

Fixed by memoising both the overlay and the args object.

## 4. Measured results

### Alignment (`scripts/verify-terrain-alignment.mjs`)

| Check | Result |
| --- | --- |
| Terrain meshes in the scene | **83** |
| Terrain surface under the airport origin | found |
| Terrain height vs runway plane | **1.91 m** (threshold 5 m) |
| Console errors | none |

The 1.91 m residual is expected and explained: Terrarium is bare-earth DEM
data, and the published airport elevation is the top of the landing surface.
Milestone 3 measured −6.9 m at the ARP and +2.3 m at the RWY 12 end from the
source tiles themselves.

### Tile loading (`scripts/probe-tile-404.mjs`)

| | |
| --- | --- |
| Terrarium tiles loaded | **60** |
| NAIP tiles loaded | **142** |
| Failed requests | 0 after the z16 cap |

### Performance

| Metric | Before (procedural) | After (real terrain) |
| --- | --- | --- |
| FPS | 60 | **60.1** |
| Draw calls | 93 | **90** |
| Triangles | 117k | **54.8k** |
| Textures | 16 | 19 |
| JS heap | 109 MB | 153 MB |

No regression. Triangle count actually fell, because the tiled terrain is LOD'd
where the 24 km procedural mesh was uniformly dense.

### Regression — all suites still pass

| Suite | Result |
| --- | --- |
| Instruments | **15/15** |
| Controls | **11/11** |
| Coordinate validation | **14/14** |
| Full flight cycle | **17/17** — touchdown −282 fpm |

## 5. Design decisions

**The procedural terrain is kept as a fallback**, toggled by `useRealTerrain`
in the store. The real terrain depends on two external services; a simulator
that shows nothing when the network is down is worse than one showing an
approximation. They are never drawn together — the procedural mesh would
z-fight with the real one.

**The hand-built grass strips are hidden when real terrain is active.** Painting
flat green over actual photographed ground is exactly the "painted landscape
pretending to be scenery" the brief rules out.

## 6. Known limitations

- **NAIP is US-only.** Outside the US there is no imagery at this resolution
  from a keyless source; the terrain mesh will render untextured or need GIBS
  (~250 m/px). The URL is a constant and swappable.
- **Imagery capped at z16** by the service's cache depth here, not by choice.
- **`TileFlatteningPlugin` is mounted but no runway polygon is registered yet** —
  the runway is still a drawn plane sitting on terrain that happens to be within
  1.91 m. Flattening a polygon to the published elevation is the next
  refinement; honest status is "mounted, not yet used".
- **Runway slope not modelled** — the real runway drops 7.0 m end to end;
  JSBSim still assumes a flat field.
- No tile caching proxy yet; every session re-requests tiles.
- Terrain is visual only; JSBSim still uses its flat-field assumption, which is
  deliberate and documented.

## 7. Outcome & Superseded Pointer

*Historical 2026-12-08 note resolved:* Photogrammetry `cockpit.glb` integration was superseded by the articulated G1000 asset `cessna_172kr_with_cockpit_ver_iii.glb` (`KrCockpit.jsx`), followed by `c172s` promotion (Phase 1d), Phases 2/D/E/G/H, four-zone HUD, and `InstructorPanel` (no `cockpit-asset-inspection.md` remains). See [`docs/assets/aircraft-assets.md`](../assets/aircraft-assets.md) for current asset & licence debt (`ATTRIBUTION.txt`).
