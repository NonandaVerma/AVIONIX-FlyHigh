# Resources, Libraries & Data Sources

**The definitive registry of everything this project depends on.**
Last verified against the codebase: **2026-12-30**

Written so that the names, URLs, licences and costs are never lost. Every
entry records **what it is, where it is used, what it costs, and what breaks
without it.**

> **Standing constraint:** this project is **zero-cost, absolute**. No paid
> APIs, no paid subscriptions, no mandatory API keys, no Cesium ion. Every
> source below is free and keyless. If a future source needs a key or a card,
> it is out of scope — not "nice to have later".

---

## 1. NPM dependencies

### Runtime

| Package | Version | What it does | Notes |
|---|---|---|---|
| `@0x62/jsbsim-wasm` | ^1.2.4-beta.4 | **The flight model.** JSBSim compiled to WebAssembly | Runs at 120 Hz in a Web Worker and is **authoritative for all flight physics**. Nothing else may integrate aircraft state. |
| `three` | ^0.187.0 | 3D rendering | |
| `@react-three/fiber` | ^9.8.2 | React renderer for three.js | |
| `@react-three/drei` | ^10.7.9 | three.js helpers | |
| `3d-tiles-renderer` | ^0.5.4 | OGC 3D Tiles streaming (NASA-AMMOS) | **Deliberately chosen over CesiumJS** — see §6. |
| `react` / `react-dom` | ^19.3.1 | UI | |
| `zustand` | ^5.1.0 | State store | |
| `mqtt` | ^5.18.0 | MQTT v5 over WebSocket | Virtual hardware / Velxio transport. |
| `gsap` | ^3.15.1 | Animation | |

### Development

| Package | Version | What it does |
|---|---|---|
| `vite` | ^8.4.1 | Build & dev server |
| `@vitejs/plugin-react` | ^6.3.1 | React fast-refresh |
| `playwright-core` | ^1.65.2 | Headless browser for live verification flights |

Tests use the **built-in `node:test` runner** — no Jest, Vitest or Mocha.

---

## 2. Terrain elevation

### AWS Open Data — Terrain Tiles (Terrarium)

```
https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png
```

| | |
|---|---|
| **What** | Global DEM, RGB-encoded height in PNG ("Terrarium" encoding) |
| **Licence** | Open, attributed as `AWS Open Data Terrain Tiles` |
| **Cost** | **Free, no key** |
| **Used by** | `src/environment/RealTerrain.jsx:56`, `scripts/lib/terrariumSampler.mjs:14`, `scripts/airport-test/thumbRenderer.mjs:21` |
| **Cached** | `data/terrain-tiles/` (636 KB) |
| **If it dies** | Terrain goes flat. Airport elevations still come from OurAirports, so flight remains valid — the world just loses relief. |

> **Terrarium decode:** `height_m = (R * 256 + G + B / 256) - 32768`.
> Worth remembering — it is not a standard format and is easy to get wrong.

---

## 3. Satellite & aerial imagery

Resolved per-region by `src/environment/imageryProvider.js`, which picks the
**highest-resolution source that covers the airport** and falls back outward.

| Provider | Resolution | Coverage | Licence | URL |
|---|---|---|---|---|
| **basemap.at** (Vienna) | **30 cm** | Austria only (LOWI) | **CC BY 4.0** | `https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg` |
| **USGS National Map** | ~1 m | United States (KHAF, KSQL, KPAO) | **Public domain** | `https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}` |
| **EOX Sentinel-2 cloudless** | ~10 m | **Global fallback** | CC BY-NC-SA — *see warning* | `https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg` |

**Attribution strings are already embedded in `imageryProvider.js`** and must
stay there:

- `basemap.at — Österreich Orthofoto 30cm (CC BY 4.0)`
- `USGS The National Map: Orthoimagery (Public domain)`
- `Sentinel-2 cloudless - https://s2maps.eu by EOX IT Services GmbH (Contains modified Copernicus Sentinel data 2016)`

> ⚠️ **EOX s2cloudless is CC BY-NC-SA — non-commercial.** Fine for this
> project, which is explicitly non-commercial. It would have to be replaced
> before any commercial use, and the `-SA` share-alike clause has reach.
> Recorded here so the decision is never made by accident.

**The regional-imagery pattern is the realism roadmap.** basemap.at at 30 cm
is roughly 30× the detail of the global fallback. The way to make other
regions look like Innsbruck is to find the equivalent national open-data
orthophoto service and add it to the provider chain — not to buy
photogrammetry.

> ❌ **Google / Cesium photogrammetry is paid. Hard stop.** This is the thing
> that looks like the obvious answer and is not available at zero cost.

---

## 4. Airport, runway & navigation data

### OurAirports

```
https://davidmegginson.github.io/ourairports-data/
```

| | |
|---|---|
| **What** | Global airports, runways, navaids, frequencies — CSV |
| **Licence** | **Public domain** |
| **Cost** | **Free, no key** |
| **Cached** | `data/ourairports/` (**17 MB** — the largest local dataset) |
| **Used by** | `src/environment/airportCatalogue.js:58`, `scripts/build-nav-database.mjs:31` |
| **Derived artefact** | `src/navigation/navDatabase.json` (160 KB), built by `scripts/build-nav-database.mjs` |

**This is the single source of truth for runway geometry** — threshold
coordinates, elevations, headings, lengths, surface, and **`displaced_threshold_ft`**,
which the airport lighting system depends on.

> ⚠️ **Known data conflict (open):** OurAirports gives KHAF 12/30 a
> `763/763 ft` displacement. AirNav reportedly gives `752/762 ft`. The
> `763/763` figure is what the airport lighting currently uses. **Unresolved —
> needs an AirNav / FAA Chart Supplement check. Do not silently pick one.**
>
> Three related KHAF facts are also unverified and currently assumed: whether
> its PAPI is a 2-box (P2) or 4-box (P4) system, whether its REIL is on
> runway 30 only, and whether its taxiway is lit at all.

Every field in the catalogue carries a **quality tag** (`PUBLISHED` /
`DERIVED`) so a derived value can never be mistaken for a published one.

---

## 5. Buildings, taxiways & ground features

### OpenStreetMap, via Overpass API

```
https://overpass-api.de/api/interpreter          (primary)
https://overpass.kumi.systems/api/interpreter    (mirror / fallback)
```

| | |
|---|---|
| **What** | Building footprints + heights, taxiways, aprons, terminals |
| **Licence** | **ODbL** — attribution **and share-alike on derived data** |
| **Cost** | **Free, no key** (rate-limited; be polite) |
| **Fetched by** | `scripts/build-osm-regional-scenery.mjs`, `scripts/build-osm-scenery.mjs` |
| **Consumed by** | `src/environment/osmScenery.js`, `osmSceneryGeometry.js`, `OsmRegionalScenery.jsx` |

**Pre-baked at build time, not fetched at runtime** — this is why the airport
loads without waiting on Overpass:

```
public/scenery/osm-regional-khaf.json   176 KB
public/scenery/osm-regional-omdb.json   216 KB
public/scenery/osm-regional-kpao.json   264 KB
public/scenery/osm-regional-ksql.json   280 KB
public/scenery/osm-regional-lowi.json   300 KB
public/scenery/osm-regional-eghi.json   320 KB
```

Plus `src/environment/osmAirportScenery.json` for close-in airport geometry.

**To add a new airport you must re-run the scenery build** — the JSON is a
committed artefact, not something that regenerates itself.

OSM is also where **obstruction lights** come from: red beacons are placed on
tall OSM buildings by `osmSceneryGeometry.js`.

---

## 6. Weather

Two providers, chained by quality. The vocabulary is
`OBSERVED > FORECAST > INTERPOLATED > STALE > SIMULATED > FALLBACK`, and the
UI shows which one it is — the sim never pretends a model forecast is an
observation.

### NOAA Aviation Weather Center — `OBSERVED`

```
https://aviationweather.gov/api/data/...
```

| | |
|---|---|
| **What** | METAR / TAF / SIGMET |
| **Licence** | US Government — **public domain** |
| **Cost** | **Free, no key** |
| **Used by** | `src/weather/providers/aviationWeatherProvider.js` |

> ⚠️ **Needs a dev-server proxy (CORS).** A static production deploy with no
> server loses METAR/TAF/SIGMET and degrades to `FORECAST` from Open-Meteo
> alone. This is a **deployment constraint**, not a bug — but it will look
> like a bug the first time someone deploys to static hosting.

A METAR is a **point observation at one airfield** — it is not valid beyond
`METAR_MAX_DISTANCE_M`, beyond which the engine downgrades the quality tag.

### Open-Meteo — `FORECAST`, global fallback

```
https://api.open-meteo.com/v1/forecast
```

| | |
|---|---|
| **What** | Global numerical weather model |
| **Licence** | Free for non-commercial use |
| **Cost** | **Free, no key** |
| **Used by** | `src/weather/providers/openMeteoProvider.js:42` |
| **Why it exists** | METAR only covers airfields. This gives worldwide coverage so the sim works anywhere. |

---

## 7. Sun position — computed, not fetched

**There is no API for this.** `src/environment/solarPosition.js` implements
the **NOAA solar position algorithm** locally, from latitude, longitude and
UTC time.

This drives the whole day/night cycle: sun elevation and azimuth, refraction
at the horizon, the twilight bands (civil / nautical / astronomical),
sunrise / sunset / solar noon, and **local mean time derived from longitude**
rather than from a timezone table.

> Worth knowing: **solar noon is not the midpoint of sunrise and sunset.**
> Assuming it is puts KHAF's solar noon at local midnight. There is a test
> for this.

Zero external dependency, zero cost, works offline, works on any planet
surface position. Nothing needs to be procured for this feature.

---

## 8. Hardware transport

### MQTT over WebSocket — Mosquitto

| | |
|---|---|
| **Broker** | Mosquitto, with topic ACLs |
| **Client** | `mqtt` npm package (v5) |
| **Endpoint** | `localhost` in development |
| **Cost** | Free, self-hosted |

> 📌 **The broker password is hardcoded, deliberately, by the user's explicit
> and repeated instruction.** The user's git is private and this is
> intentional. **Do not raise it as a finding.**

Used for the **Velxio** physical controls and the virtual-hardware tiers.
Axis arbitration is `claimAxis` / `releaseAxis` / `holdsAxis`, last-claim-wins.

### Gamepad API

Browser-native, no dependency. `src/controls/gamepadAdapter.js`.

---

## 9. Aviation standards referenced

Not software, but the sources the lighting and signage are built to. These
matter because the project's rule is **"configured, not inferred"** — where a
value cannot be confirmed it must be recorded as unconfirmed.

| Standard | Covers |
|---|---|
| **FAA AC 150/5340-30** | Runway & taxiway lighting — spacing, colour, caution zones, PAPI |
| **FAA AC 150/5340-18** | Airfield signage — the mandatory/location/direction/distance colour code |
| **ICAO Annex 14** | International equivalent of both |
| **FAA Chart Supplement** | Per-airport facts for the US fields (KHAF, KSQL, KPAO) |
| **UK AIP** | EGHI (Southampton) |
| **Austro Control AIP** | LOWI (Innsbruck) |
| **GCAA AIP** | OMDB (Dubai) |

---

## 10. Airports currently modelled

Catalogue order is fixed and asserted by tests:

| ICAO | Name | Why it is in the set |
|---|---|---|
| `KHAF` | Half Moon Bay | Primary home field. GA, non-towered, MIRL + PAPI, pilot-controlled lighting |
| `KSQL` | San Carlos | Nearby GA, no displacement — the control case |
| `KPAO` | Palo Alto | Nearby GA, 13/31 |
| `EGHI` | Southampton | Regional, instrument approach to 20, HIRL |
| `LOWI` | Innsbruck | **Alpine terrain**, 30 cm imagery, terrain-limited approaches. Includes an unlit grass strip |
| `OMDB` | Dubai Intl | CAT IIIB, two parallel runways, full ALSF-2 — the high-end case |

---

## 11. Rebuild commands

The committed artefacts do **not** regenerate themselves. To rebuild after
adding an airport or changing source data:

```bash
node scripts/build-nav-database.mjs           # -> src/navigation/navDatabase.json
node scripts/build-osm-regional-scenery.mjs   # -> public/scenery/osm-regional-*.json
node scripts/build-osm-scenery.mjs            # -> src/environment/osmAirportScenery.json
```

### Test commands

```bash
npm run test:environment     # lighting, solar position, daylight, signs
npm run test:airport         # catalogue, runway geometry, spawn
npm run test:weather         # providers, quality vocabulary
npm run test:instruments
npm run test:failures
npm run test:autopilot
npm run test:hardware
npm run test:flight          # live autonomous flight (Playwright)
```

---

## 12. Decisions deliberately made — and why

Recorded so they are not silently revisited.

| Decision | Reason |
|---|---|
| **`3d-tiles-renderer`, not CesiumJS** | Rejected in Phase 0. Cesium pulls toward Cesium ion, which is paid. |
| **No Google / Cesium photogrammetry** | Paid. Hard stop, regardless of how good it looks. |
| **Regional imagery chain over photogrammetry** | basemap.at at 30 cm is free, CC BY, and ~30× the global fallback. This is the realism path. |
| **OSM pre-baked at build time** | Runtime Overpass calls would make airport load depend on a rate-limited third party. |
| **Solar position computed locally** | No API exists, none is needed, and it works offline. |
| **`node:test`, not Jest/Vitest** | Zero dependency, already present. |
| **Terrain/visuals deprioritised vs flight & cockpit** | User's explicit build priority. |
| **No calibration / button-mapping UI yet** | Deferred until physical hardware exists to calibrate. |
| **RWSL, stop bars, ATC light-gun deferred** | Require traffic and ATC, which do not exist. Building them yields lights that can never illuminate. |

---

## 13. What has *no* external dependency

Useful to know, because these can never break from the outside:

- Flight dynamics (JSBSim WASM, bundled)
- Sun / daylight / twilight (`solarPosition.js`, `daylightModel.js`)
- All runway, approach and taxiway lighting geometry (`runwayLighting.js`)
- Airfield signage and the colour code (`airfieldSigns.js`)
- Cockpit and exterior aircraft lighting
- Autopilot, failures, instructor engine
- Aircraft systems (electrical, fuel, engine)

Roughly: **everything that determines whether the simulation is correct is
local.** The network only supplies terrain, imagery, weather and OSM —
scenery and conditions, not behaviour.
