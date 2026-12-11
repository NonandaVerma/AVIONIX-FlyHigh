# Real-World Aviation & Geospatial Data Audit

> **Reconciled:** `2026-12-11` — Data provider, coverage, standards, and licensing findings below remain **CURRENT**. See [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md) and [`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](../../KNOWN_ISSUES_AND_TECHNICAL_DEBT.md) for overall simulator status.

**Audit Date:** 2026-12-10  
**Scope:** Verification of all external data sources, local datasets, hardcoded values, licensing, and global airport readiness.

---

## 1. Executive Summary

The simulator **does consume genuine, verified real-world geographic and airport data for Half Moon Bay (KHAF) and its surrounding 1.5° California region**, including live-streamed elevation tiles, aerial photography, a global EGM96 geoid undulation grid, and a filtered OurAirports JSON extract.

However, the application **does NOT have a global, normalized aviation data architecture**. Starting airport selection, local ENU projection origin, home runway rendering, and regional navigation database filtering are all **hardcoded to `KHAF` (`37.5134° N, 122.5010° W`)**, imagery (USGS NAIP) is **US-only**, and there is **zero integration** with authoritative aeronautical or weather feeds (FAA NASR/CIFP, EUROCONTROL EAD, ICAO/AIXM, METAR/TAF, NOTAM, navaids, airspace, or ADS-B traffic).

---

## 2. Data Integration & Source Table

| Data / System | Existing Source | Actual Integration | Real Data Consumed? | Geographic Coverage | Update Mechanism | Missing Work |
|---|---|---|---|---|---|---|
| **Terrain Elevation** | AWS Open Data Terrarium PNG tiles (`s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`, Mapzen/Tilezen, mixed open licences) | `src/environment/RealTerrain.jsx` via `3d-tiles-renderer` `TerrariumMeshPlugin` (maxZoom 14, ~7.6 m/px at KHAF) | **Yes** — live HTTP PNG decode verified (`58` tiles loaded, `0` errors on 2026-12-10) | **Global** | Live runtime tile streaming (no local disk cache/proxy) | Local caching proxy; feeding terrain heightfield into JSBSim (FDM uses flat `fieldElevationFt`); `TileFlatteningPlugin` runway polygon |
| **Aerial Imagery** | USGS National Map NAIP (`basemap.nationalmap.gov/.../USGSImageryOnly/MapServer/tile/{z}/{y}/{x}`, Public Domain) | `src/environment/RealTerrain.jsx` via `XYZTilesOverlay` (`levels: 17`, capped at z16 due to coastal 404s at z17–19) | **Yes** — live HTTP JPEG tiles verified (`139` tiles loaded, `0` errors on 2026-12-10) | **CONUS (US) only** | Live runtime tile streaming (no local cache) | Global fallback imagery layer (e.g., NASA GIBS / Sentinel-2 cloudless / pluggable provider config per region) |
| **Vertical Datum / Geoid** | NGA EGM96 15-arc-minute grid (`public/geoid/egm96-15.pgm`, distributed by GeographicLib, Public Domain) | `src/utils/geoid.js` (`loadGeoid`, `geoidHeight`) loaded by `RealTerrain.jsx`; validated in `scripts/validate-coordinates.mjs` | **Yes** — grid is parsed and queried (`N = -32.640 m` at KHAF) | **Global** (1440×721 grid) | Static local 2.0 MB binary asset | Currently logged/verified only; `RealTerrain` stays in orthometric space (`frameHeightM = orthometricM`) rather than full ECEF ellipsoid |
| **Home Airport (`KHAF`)** | OurAirports `airports.csv` / `runways.csv` (CC0), verified numerically in `scripts/validate-coordinates.mjs` | Hardcoded object `KHAF` in `src/environment/airports.js` (`DEFAULT_AIRPORT`); used by `App.jsx`, `Airport.jsx`, `RealTerrain.jsx`, `movingMap.js` | **Yes** (real published coordinates & runway ends, manually transcribed into JS after validation) | **Single airport (`KHAF`)** | Manual code constant | Dynamic airport selection from database; multi-runway/crosswind runway rendering; runway slope (`0.46%`) in FDM/mesh |
| **Regional Airport & Runway Nav DB** | OurAirports CSVs filtered by `scripts/build-nav-database.mjs` (`CC0`) | Bundled JSON `src/navigation/navDatabase.json` imported by `src/navigation/navigationState.js` & `movingMap.js` | **Yes** — 128 airports, 98 runways | **Regional box only**: ±1.5° around KHAF (~90 NM radius), `iso_country === 'US'` | Offline build script (`node scripts/build-nav-database.mjs <airports.csv> <runways.csv>`); CSVs not in repo | Global/chunked airport & runway service or tiled index; non-US airports; heliports/seaplane bases if needed |
| **Navaids (VOR, NDB, DME, ILS, Fixes)** | None | Not present | **No** | None | None | Authoritative navaid/waypoint dataset (FAA NASR/CIFP, OpenAIP, OurAirports `navaids.csv`, national AIPs) |
| **Instrument Procedures (SID/STAR/IAP) & Airways** | None | Not present | **No** | None | None | ARINC 424 / FAA CIFP / AIXM 5.1 parser and procedure leg/vertical-path engine |
| **Airspace & Obstacles** | None | Not present | **No** | None | None | OpenAIP / FAA / EUROCONTROL airspace polygons and obstacle datasets |
| **Airport Ground Topology (Taxiways, Stands, Lights)** | None (hardcoded geometry in `AirportStructures.jsx`) | `AirportStructures.jsx` draws 1 hardcoded parallel taxiway, 3 links, 1 apron, 3 hangars, 1 FBO, decorative lights | **No** | Hardcoded to single runway relative frame | Manual JSX code | OSM `.osm.pbf` / FAA Airport Diagram / AIXM airport mapping data pipeline |
| **Weather (METAR / TAF / Winds Aloft)** | None | Not present (JSBSim default ISA standard atmosphere; static clouds & static windsock) | **No** | Global ISA constant | None | NOAA Aviation Weather Center (`aviationweather.gov`) / IVAO / VATSIM / Open-Meteo adapter + JSBSim `atmosphere/*` injection |
| **NOTAMs** | None | Not present | **No** | None | None | FAA NOTAM API / ICAO/national AIS adapter |
| **Live Air Traffic / Surveillance** | None (`research/OpenSkyFlight` is an un-installed reference clone only) | Not present | **No** | None | None | OpenSky Network / ADS-B Exchange adapter or local AI traffic generator |
| **Aircraft FDM Config (`c172s` / `c172p`)** | JSBSim upstream XML (`research/JSBSim/aircraft/c172r`, `c172p`, LGPL-2.1) + AOPA/POH specs for `c172s` empty weight | `public/aircraft-configs/aircraft/c172s/*` & `c172p/*` loaded into WASM MEMFS by `fdm.worker.js` | **Partially** (public/textbook aero tables + AOPA weight/fuel/hp; `c172r` README notes not POH-validated) | N/A | Static XML files in `public/` | Fix JSBSim piston altitude power lapse (`121.6` vs `144` hp at 2,000 ft); verify 75% power cruise & ceiling |
| **3D Aircraft & Cockpit Asset** | Sketchfab *"Cessna 172KR with cockpit"* by TonyWony (CC-BY claimed in code comments) | `public/models/aircraft/cessna-172/cessna_172kr_with_cockpit_ver_iii.glb` (3.4 MB) | N/A (3D art) | N/A | Static GLB | **Licensing/attribution debt**: `ATTRIBUTION.txt` & `docs/assets/aircraft-assets.md` still list deleted `plane.glb`/`cockpit.glb`; exact Sketchfab URL & `-NC`/`-ND` check missing |

---

## 3. Aviation Standards & Global Support Assessment

### Standards Coverage
- **ICAO / AIXM 5.1:** **Not implemented.** No AIXM schema or parser exists.
- **FAA Digital Aeronautical Data (NASR / CIFP / ARINC 424):** **Not implemented.** Only `docs/research/` mentions FAA NASR as a future possibility.
- **EUROCONTROL EAD / National AIP / AIS:** **Not implemented.**
- **METAR / TAF / SIGMET / NOTAM:** **Not implemented.**
- **AIRAC Cycle Management:** **Not implemented.** `navDatabase.json` carries no effective date or AIRAC cycle identifier (generated `2026-12-10` from an unspecified OurAirports CSV snapshot).

### Why Global Airport Support Does Not Yet Exist
Supporting airports globally (India, Europe, US, etc.) requires replacing five KHAF-specific assumptions currently baked into the codebase:
1. **Single-airport startup & world origin:** `src/app/App.jsx` (lines 29–30) hardcodes `AIRPORT = DEFAULT_AIRPORT` (`KHAF`). `src/utils/units.js` (`geodeticToEnu`) uses a local equirectangular tangent plane centered at `KHAF` without origin rebasing (precision degrades beyond ~100 km, and `RealTerrain.jsx` aligns its ECEF-to-ENU matrix to `airport` once at mount).
2. **Hardcoded home-field rendering:** `src/environment/Airport.jsx` renders a single flat rectangle sized to `KHAF.runway`; `src/instruments/movingMap.js` (lines 25, 112, 207, 277) imports `KHAF` directly rather than rendering runways dynamically from `NAV_DB.runways`.
3. **US-only imagery:** USGS NAIP returns blank/missing imagery outside the United States. Outside the US, `RealTerrain.jsx` has no configured fallback imagery provider (such as NASA GIBS or Sentinel-2 cloudless).
4. **US-only regional nav extract:** `scripts/build-nav-database.mjs` line 62 explicitly filters `a.iso_country === 'US'` and a ±1.5° lat/lon bounding box around KHAF.
5. **US-only radio assumptions:** `src/navigation/radioState.js` defaults to US CTAF `122.800`, US VFR squawk `1200`, and 25 kHz COM channel spacing (omitting 8.33 kHz spacing required in Europe/ICAO regions).

---

## 4. Licensing & Compliance Observations

1. **JSBSim WASM (`@0x62/jsbsim-wasm`, LGPL-2.1 + MIT):** Loaded dynamically from `/wasm/jsbsim_wasm.wasm` (`vite.config.js` excludes it from bundling). `docs/research/licensing-review.md` notes LGPL-2.1 redistribution obligations apply upon public conveyance.
2. **3D Aircraft Asset Attribution Conflict (Action Required Before Distribution):**
   - `public/models/aircraft/cessna-172/ATTRIBUTION.txt` and `docs/assets/aircraft-assets.md` still attribute `plane.glb` (osmosikum) and `cockpit.glb` (Martin Poirier), both of which were **deleted** from the repo.
   - The active file `cessna_172kr_with_cockpit_ver_iii.glb` (TonyWony) has no entry in `ATTRIBUTION.txt`, and its exact Sketchfab URL / CC-BY vs CC-BY-NC/ND terms are marked **UNVERIFIED** in `docs/research/c172p-cockpit-baseline-audit.md` (§F.1).
3. **Geoid & Geospatial Sources:** EGM96 (`public/geoid/egm96-15.pgm`, Public Domain), USGS NAIP (Public Domain), and OurAirports (`CC0`) have clean open terms; AWS Terrarium requires Mapzen/Tilezen attribution if distributed.
