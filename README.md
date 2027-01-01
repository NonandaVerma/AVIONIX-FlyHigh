<div align="center">
  <img src="docs/images/landing-preview.png" alt="AVIONIX Flight Emulator Landing Page" width="100%" />

  <h1>AVIONIX Flight Emulator</h1>
  <p><strong>A real-world 3D flight simulator running right in your browser.</strong></p>

  <p>
    <img src="https://img.shields.io/badge/Physics-JSBSim%20WASM%20120%20Hz-0284c7?style=flat-square" alt="JSBSim WASM 120 Hz" />
    <img src="https://img.shields.io/badge/3D-Three.js%20%2F%20R3F-0ea5e9?style=flat-square" alt="Three.js / R3F" />
    <img src="https://img.shields.io/badge/React-19-38bdf8?style=flat-square" alt="React 19" />
    <img src="https://img.shields.io/badge/Scenery-AWS%20Terrarium%20%2B%20OSM-10b981?style=flat-square" alt="AWS Terrarium + OSM" />
    <img src="https://img.shields.io/badge/Traffic-AI%20Circuit%20%2B%20Live%20ADS--B-f59e0b?style=flat-square" alt="AI Circuit + Live ADS-B" />
  </p>
</div>

---

## Overview

**AVIONIX Flight Emulator** combines authoritative **JSBSim WASM** flight dynamics (running at 120 Hz in a dedicated Web Worker) with real-world terrain, OpenStreetMap 3D cities, live aviation weather, real-time ADS-B traffic, interactive cockpit avionics, and hybrid hardware support (keyboard/mouse, USB controllers, and virtual ESP32 MQTT panels) — **with zero paid API keys or subscriptions required.**

---

## Key Features

- **Authoritative Flight Physics:** Cessna 172S Nav III running JSBSim WASM at **120 Hz** in a Web Worker, driving interactive flight controls, flaps, trim, magnetos, starter, electrical bus, pitot/static systems, and failures.
- **3D Cockpit & Avionics:** Dual **G1000 PFD/MFD** glass displays plus a classic **6-Pack** instrument strip, **KAP 140** 2-axis autopilot (`HDG`, `NAV`, `ALT`, `VS`), COM/NAV radio panel, and clickable 3D cockpit switches.
- **Real-World Terrain & 15 km Streamed Cities:**
  - Global **AWS Open Data Terrarium** elevation tiles with regional orthophotos (**USGS NAIP** in CONUS, **basemap.at** in Austria, **EOX Sentinel-2** globally).
  - Chunk-streamed **OpenStreetMap** buildings (`building:part` skyscraper tiers, pitched roofs, night emissive windows), **3D roads & raised bridges**, **rivers & water bodies** (including multipolygon relations), **instanced forests** (**palm trees at `OMDB`**) with runtime runway clearance, **sculpted 7-layer regional day/night road traffic** (including left-hand drive in the UK), and **15 curated real-world landmarks** across all 6 airports (procedural silhouettes out of the box + optional custom `.glb` drop-in support).
- **Realistic Airport Environments:** Textured asphalt runways with shoulders, yellow chevron blast pads, painted runway numbers, ICAO touchdown zone bar pairs, subtle rubber tracks, wet rain sheen, concrete aprons with painted stand bays, glass passenger jetways, boarding stairs, tugs, fuel trucks, moving ramp vehicles, floodlight masts, and **FAA/ICAO runway & taxiway lighting** (including Pilot-Controlled Lighting on `122.800`).
- **Live Weather & Dynamic Day/Night Cycle:** Live METAR/weather integration (with explicit provenance badges and safe offline fallback), real astronomical solar position matched to each airport's longitude and clock, procedural sky **PMREM** reflections, smooth horizon haze, drifting clouds, rain/snow particles, and runway touchdown tire smoke.
- **ATC, CTAF, RWSL & Live ADS-B Traffic:**
  - Switchable traffic modes inside the **Airfield** drawer: **`Off`** | **`AI`** (3 simulated circuit aircraft driving Runway Status Lights `REL`/`THL` and ATC occupancy) | **`Live`** (free real-world ADS-B traffic within 25 nm via `api.adsb.lol` with `OpenSky Network` fallback, compass bearings, phase badges, toggleable 3D sky tags, and **one-click `Watch` spotter camera** with a live telemetry pill and close-up Boeing/Airbus silhouettes).
  - Towered ATC clearances, backup light-gun signals, uncontrolled CTAF radio calls, and ATIS/AWOS broadcasts.
- **Landing Showcase Pages & Live Flight Instructor:** Four user-facing showcase pages (`#/features`, `#/aircraft`, `#/world`, `#/hardware`), iconized interactive **User Manual**, automated checklists, and phase-aware HUD coaching (`COLD_DARK → TAXI → TAKEOFF → CLIMB → PATTERN → APPROACH → FLARE → SHUTDOWN`) that keeps running continuously even when the Instructor drawer is closed.
- **Hybrid Hardware Support:** Fly seamlessly with keyboard & mouse, plug-and-play USB gamepads/yokes/pedals, or virtual **ESP32 (Velxio + MQTT)** cockpit panels with automatic center-arming axis ownership arbitration.

---

## Included Airports

| ICAO | Airport | Region | Runways | Operations |
| :--- | :--- | :--- | :--- | :--- |
| **KHAF** | Half Moon Bay Airport | California, USA | 12/30 | Uncontrolled CTAF · Pilot-Controlled Lighting |
| **KSQL** | San Carlos Airport | California, USA | 12/30 | Towered ATC · Bay Area |
| **KPAO** | Palo Alto Airport | California, USA | 13/31 | Towered ATC · Silicon Valley |
| **EGHI** | Southampton Airport | Hampshire, UK | 02/20 | Towered ATC · Left-hand road traffic |
| **LOWI** | Innsbruck Airport | Tyrol, Austria | 08/26 | Towered ATC · Alpine valley approach |
| **OMDB** | Dubai International | Dubai, UAE | 12L/30R, 12R/30L | Towered ATC · Widebody stands & skyline |

---

## Getting Started

### Prerequisites
- **Node.js** 18+ (20+ recommended)
- **npm**
- A modern WebGL2-capable browser (Chrome / Edge / Firefox)

### Run Locally
```bash
git clone https://github.com/NonandaVerma/AVIONIX-FlyHigh.git
cd AVIONIX-FlyHigh
npm install
npm run dev
```

Then open the printed `http://localhost:5173` URL in your browser.

> **Why use `npm run dev` or `npm run preview`?** Vite's built-in proxy (`/wx`, `/adsb`, `/osky`) handles same-origin forwarding for `aviationweather.gov`, `api.adsb.lol`, and `opensky-network.org` so browser CORS never blocks live weather or live ADS-B traffic.

### Optional: Extract / Refresh 15 km OpenStreetMap Regional Scenery
Pre-built chunked scenery lives in `public/scenery/chunks/<icao>/`. To regenerate all 6 airports (requires internet access, free & keyless):
```bash
node scripts/build-osm-regional-scenery.mjs
```
Or update a single airport:
```bash
node scripts/build-osm-regional-scenery.mjs --airport=OMDB
```

---

## Quick Controls

| Key | Action |
| :--- | :--- |
| `M` | Master electrical switch |
| `O` | Cycle magnetos (`OFF → L → R → BOTH`) |
| `I` (hold) | Crank engine starter |
| `V` | Avionics bus switch |
| `L` | Exterior / cockpit lights |
| `G` | Cycle flaps (`0° → 10° → 20° → 30°`) |
| `P` | Toggle parking brake |
| `W` / `S` | Pitch down / up |
| `A` / `D` | Roll left / right |
| `Q` / `E` | Rudder / nosewheel steering |
| `↑` / `↓` | Throttle increase / decrease |
| `B` | Wheel brakes |
| `Shift + Enter` | Key radio mic / call ATC (7× for PCL high) |
| `;` / `'` | Adjust altimeter Kollsman (QNH) |

Full interactive documentation is also available inside the app via the **User Manual** icon on Flight Setup (Screen 2) and the **Keyboard** icon on the right flight-deck dock.

---

## Build & Verification

```bash
# Production build
npm run build
npm run preview

# Unit test suites
npm run test:environment
npm run test:weather
npm run test:hardware
npm run test:autopilot
npm run test:failures
npm run test:airport
npm run test:instruments

# Headless browser verification examples
node scripts/verify-instructor.mjs
node scripts/perf-test/verify-traffic-rwsl.mjs
node scripts/verify-ui-layout.mjs
```

---

## Tech Stack

- **Frontend:** React 19, Vite 8, Zustand, Google Fonts (`Play` & `Oxanium`)
- **3D Rendering:** Three.js, React Three Fiber, Drei, `3d-tiles-renderer`
- **Flight Dynamics:** JSBSim WASM (`@0x62/jsbsim-wasm`) in a dedicated Web Worker
- **Audio & Connectivity:** Web Audio API synthesizer, Web Gamepad API, MQTT over WebSocket (`mqtt`)
- **Testing:** Node.js built-in test runner (`node:test`), Playwright (`playwright-core`)

---

## Open Data & Licensing

- **Flight Dynamics:** JSBSim (LGPL-2.1) loaded dynamically from `/wasm/`
- **Elevation:** AWS Open Data Terrain Tiles (Terrarium)
- **Imagery:** USGS NAIP (Public Domain), basemap.at Austria Orthophoto (CC BY 4.0), EOX Sentinel-2 Cloudless 2016 (CC BY 4.0)
- **Map & Scenery Vectors:** OpenStreetMap contributors (ODbL 1.0)
- **Weather:** aviationweather.gov (NOAA/NWS) & Open-Meteo
- **Live ADS-B Traffic:** `api.adsb.lol` & OpenSky Network
- **Optional Landmarks:** Drop any CC0 / CC-BY `.glb` models into `public/models/landmarks/` to automatically replace the built-in procedural silhouettes.
