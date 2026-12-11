# Aircraft Assets — Licensing and Attribution

**Last Reconciled:** `2026-12-11`  
**Authoritative Project State:** See [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md) and [`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](../../KNOWN_ISSUES_AND_TECHNICAL_DEBT.md).

---

## 1. Active Production Asset — `public/models/aircraft/cessna-172/cessna_172kr_with_cockpit_ver_iii.glb`

This single combined exterior + G1000 cockpit GLB (~3.55 MB) replaced the retired `plane.glb` and `cockpit.glb` pair. Rendered outside by [`KrAircraftModel.jsx`](../../src/aircraft/KrAircraftModel.jsx) (configured via [`krExteriorConfig.js`](../../src/aircraft/krExteriorConfig.js), wheelbase scale `0.8438`) and inside by [`KrCockpit.jsx`](../../src/cockpit/KrCockpit.jsx) + [`krParts.js`](../../src/cockpit/krParts.js) (241 meshes batched to 39 static meshes plus live animated instruments, yoke, pedals, plungers, trim wheel, and articulated surfaces).

| Field | Value |
|---|---|
| Active File | `public/models/aircraft/cessna-172/cessna_172kr_with_cockpit_ver_iii.glb` |
| Creator / Title *(reported in audit notes)* | **TonyWony** — *"Cessna 172KR with cockpit"* (Sketchfab) |
| Flight Model Paired With Asset | `c172s` (`public/aircraft-configs/aircraft/c172s/c172s.xml`, promoted Phase 1d); legacy `c172p` via `?aircraft=c172p` |
| Articulated Exterior Surfaces | Ailerons (`aileron.001` / `aileron.000`), flaps (`flaps.001`), elevator (`elvtoero.001`), rudder (`rudder.001`), prop (`prop.002`, `prop.003`, `spinner.001`) |
| Known Asset Quirks | Cockpit includes an unused blue constant-speed propeller lever (`KrLive.jsx` pins to `1`; C172S is fixed-pitch); nose wheel floats `+1.3 cm` at rest (`KR_NOSE_FLOAT_M = 0.013`); gear compression is static |

### Licensing & Attribution Action Required (`KNOWN ISSUE E1`)
- `public/models/aircraft/cessna-172/ATTRIBUTION.txt` was **not updated** when `plane.glb` and `cockpit.glb` were removed and still attributes those deleted files.
- The exact Sketchfab model URL and exact Creative Commons licence variant (**CC-BY vs CC-BY-NC/ND**) for `cessna_172kr_with_cockpit_ver_iii.glb` remain **UNVERIFIED** (`docs/research/c172p-cockpit-baseline-audit.md` §F.1). Confirm and update `ATTRIBUTION.txt` before public redistribution.

---

## 2. Procedural & Non-GLB Project Components

- **Aircraft XML Configs:** JSBSim upstream aircraft/engine definitions (`c172s` derived from `c172r` + `engIO360C` + `prop_Clark_Y7570`; `c172p` legacy baseline) under `public/aircraft-configs/`, executed via `@0x62/jsbsim-wasm` (`LGPL-2.1` + `MIT`).
- **Procedural 3D Cockpit Additions:** [`KrFlapLever.jsx`](../../src/cockpit/KrFlapLever.jsx), [`KrSwitches.jsx`](../../src/cockpit/KrSwitches.jsx), glareshield stall lamp ([`Cockpit.jsx`](../../src/cockpit/Cockpit.jsx)), and exterior blur disc ([`KrAircraftModel.jsx`](../../src/aircraft/KrAircraftModel.jsx)) — primitive Three.js geometry.
- **Procedural Scenery & Airport:** [`Airport.jsx`](../../src/environment/Airport.jsx), [`AirportStructures.jsx`](../../src/environment/AirportStructures.jsx), and fallback [`Terrain.jsx`](../../src/environment/Terrain.jsx) — self-created geometry.
- **Geospatial & Nav Data:** AWS Terrarium DEM, USGS NAIP imagery (`Public Domain`), NGA EGM96 geoid grid `public/geoid/egm96-15.pgm` (`Public Domain`), and `src/navigation/navDatabase.json` (OurAirports `CC0`). See [`docs/audit/real-world-data-audit.md`](../audit/real-world-data-audit.md).
- **Audio:** Purely procedural Web Audio API synthesis in [`src/audio/audioManager.js`](../../src/audio/audioManager.js) — zero external audio samples.

---

## 3. Historical Record: Retired & Deleted Assets (`REMOVED / SUPERSEDED`)

*Retained strictly for project history; neither file exists in `public/models/aircraft/cessna-172/` anymore:*

1. **`plane.glb` ("Plane" by osmosikum, Sketchfab CC BY 4.0, 31.54 MB):** Deleted because ailerons and flaps were merged into the main wing mesh and could not animate.
2. **`cockpit.glb` ("Cessna 172 Cockpit Panel" by Martin Poirier, Summer Engine Free, 8.89 MB):** Single merged photogrammetry mesh; deleted/replaced alongside `plane.glb` by `cessna_172kr_with_cockpit_ver_iii.glb` (`KrCockpit.jsx`). Note that `docs/implementation/cockpit-asset-inspection.md` referenced in early docs was also superseded/removed.
