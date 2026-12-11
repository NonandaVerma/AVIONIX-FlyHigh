# System Design

> **Status: Historical Phase 0 Proposal (`SUPERSEDED` as of `2026-12-11`).**  
> The simulator is implemented on a newer structure than this initial draft: production default is **`c172s`** (`c172p` legacy), terrain uses `3d-tiles-renderer` (`RealTerrain.jsx`) rather than custom OpenSkyFlight tile modules, single-camera `logarithmicDepthBuffer` replaces the planned dual camera, and Phases 1d, 2, 4A, D, E, G, H, four-zone HUD, and `InstructorPanel` exist under [`src/`](../../src/). For active contracts and module layout, see [`ARCHITECTURE.md`](../../ARCHITECTURE.md).

**Status: proposed.** Nothing here is implemented. This is the architecture the Phase 0 research
recommends; it is subject to the POC results in
[../research/feasibility-report.md](../research/feasibility-report.md) §4.

---

## 1. The one rule everything else follows

> **The flight dynamics engine is authoritative and knows nothing about rendering.**

We make this structurally true rather than merely intended, by putting the physics in a **Web Worker**.
The renderer cannot reach into it; the only channel is a telemetry buffer out and a control buffer
in. Rule 4 of the brief then cannot be violated by accident.

## 2. Threads

```
┌─ WORKER THREAD ────────────────────────────────┐   ┌─ MAIN THREAD ───────────────────────────────┐
│                                                │   │                                             │
│  JSBSim WASM (c172p)                           │   │  requestAnimationFrame / R3F useFrame       │
│    ↑ control inputs   ↓ state                  │   │    ↓                                        │
│  FDM bridge                                    │   │  Interpolator  (alpha between last 2 steps) │
│    - writes JSBSim properties from controls    │   │    ↓                                        │
│    - packs telemetry into Float64Array         │   │  ┌────────┬───────────┬────────┬─────────┐  │
│    ↑                                           │   │  │ Three  │ Instru-   │ Audio  │ Camera  │  │
│  Fixed-step clock @120 Hz                      │   │  │ scene  │ ments     │ graph  │ rig     │  │
│                                                │   │  └────────┴───────────┴────────┴─────────┘  │
└──────────────┬──────────────────────┬──────────┘   └───────────┬─────────────────────────────────┘
               │  telemetry out       │  controls in             │
               │  (transferable       │  (Float32Array)          │  discrete events only
               │   Float64Array)      │                          ↓
               └──────────────────────┴──────────────── Zustand (app state, low rate)
                                                                 ↑
                                               cockpit interaction, keyboard, gamepad, menus
```

Two independent clocks:

- **Simulation**: fixed 120 Hz step, accumulator-driven, never varies with frame rate.
- **Rendering**: whatever the display gives us, reading an *interpolated* pose between the two most
  recent simulation steps so motion stays smooth when a frame spans 2 steps and the next spans 3.

This is OpenSkyFlight's `SimulationClock` + `AircraftState.interpolate()` pattern, moved across a
thread boundary.

## 3. Modules and their contracts

| Module | `src/` | Owns | Reads | Writes |
| --- | --- | --- | --- | --- |
| **Simulation runtime** | `simulation/` | the worker, the fixed-step clock, the telemetry protocol | control buffer | telemetry buffer |
| **Flight dynamics** | `physics/` | JSBSim bridge, property mapping, initial conditions, engine-start sequence | control buffer | aircraft state |
| **Controls** | `controls/` | keyboard, gamepad, and the *logical* control axes/switches | input devices, cockpit interactions | control buffer |
| **Cockpit** | `cockpit/` | interior geometry, hit targets, lever kinematics, GSAP visual tweens | telemetry (for gauges' host surfaces), control values | control values (via `controls/`) |
| **Instruments** | `instruments/` | six-pack + engine gauges, canvas or mesh dials | telemetry | nothing |
| **Aircraft** | `aircraft/` | exterior model, control-surface animation, gear animation, lights | telemetry | nothing |
| **Environment** | `environment/` | terrain tiles, LOD, imagery, sky, lighting, time of day | aircraft position (for LOD centre) | terrain elevation query → simulation |
| **Camera** | `camera/` | cockpit / chase / orbit / free rigs, spring followers | interpolated pose, camera mode | the Three camera |
| **Audio** | `audio/` | Web Audio graph, RPM-parameterised engine, wind, one-shots | telemetry, discrete events | nothing |
| **Navigation** | `navigation/` | airports, runways, waypoints, flight plan, autopilot | telemetry | autopilot → control buffer |
| **Store** | `store/` | Zustand: app state and discrete sim events | — | — |
| **Utils** | `utils/` | units, geodesy, math, logging, config | — | — |

**Dependency rule:** `physics/` imports nothing from `components/`, `cockpit/`, `instruments/`,
`camera/` or `environment/`. It cannot — it runs in a worker. Everything else may read telemetry;
only `controls/` and `navigation/` (autopilot) may write control inputs.

## 4. Coordinate frames

Three frames, converted at exactly one place each.

1. **Geodetic** — latitude, longitude, altitude MSL (WGS84). The frame JSBSim works in, the frame
   airports and flight plans are stored in.
2. **World / local tangent plane (ENU)** — metres, origin at a chosen reference point (initially the
   MVP airport), **x east, y up, −z north**, 1 unit = 1 m. This matches both Three.js convention and
   OpenSkyFlight's world frame. All rendering happens here.
3. **Body** — Three.js convention: **x right, y up, −z forward**.

Conversion geodetic ↔ ENU lives in `utils/geodesy.js` and nowhere else. Aviation convention
(heading clockwise from north) differs from the mathematical convention in the ENU frame; that
conversion also lives in exactly one place.

**Large-world precision:** Float32 positions degrade beyond ~100 km from the origin. Phase 4 adds
**origin rebasing** — when the aircraft passes a threshold distance, shift the world origin and
translate the scene. Deferred because the MVP never leaves one airport's vicinity.

**Earth curvature:** the tangent plane is flat; at 100 km the real surface drops ~780 m. Phase 4
applies a curvature correction to terrain vertices (what OpenSkyFlight does) so the horizon looks and
measures right. The *simulation* has no such error — JSBSim works in a geodetic/ECEF frame
internally.

## 5. Rendering

Single renderer: **Three.js WebGL2 via React Three Fiber.** No CesiumJS. Rationale and the rejected
alternatives: [../research/feasibility-report.md](../research/feasibility-report.md) §2.

Two scene regions with very different needs:

- **Exterior** — terrain out to the horizon, sky, the aircraft. Huge depth range; needs either a
  logarithmic depth buffer or a two-camera near/far split.
- **Cockpit interior** — a few metres, dense geometry, readable text, its own lighting.

Rendering both in one pass with one depth range causes z-fighting in the cockpit. **Plan: two
cameras sharing a position/orientation, rendering near (cockpit) and far (world) layers, composited
by depth-range split.** This is the standard simulator solution and — note — it is also precisely
the problem Cesium solves internally with multi-frustum rendering, which is why naively stacking
Cesium and Three breaks.

## 6. What we reuse

From OpenSkyFlight (MIT), ported to our module layout with attribution headers:

| File | Becomes | Changes |
| --- | --- | --- |
| `js/sim/atmosphere.js` | `src/utils/atmosphere.js` | none — it is correct as written |
| `js/sim/SimulationClock.js` | `src/simulation/SimulationClock.js` | moves into the worker |
| `js/flight/AircraftState.js` | `src/simulation/StateInterpolator.js` | reads the telemetry buffer instead of owning state |
| `js/geo/TileMath.js` | `src/environment/tileMath.js` | none |
| `js/geo/ElevationProvider.js` | `src/environment/ElevationProvider.js` | decode moves to a worker |
| `js/geo/fetchSemaphore.js` | `src/environment/fetchSemaphore.js` | none |
| `js/camera/SpringScalar.js`, `SpringVector3.js` | `src/camera/` | none |
| `scripts/serve.js` tile proxy | Vite dev middleware | adapt |
| `js/flight/GearContact.js` | reference only | JSBSim models gear itself |
| `js/flight/FlightModel.js` | **not reused** | FBW rate-command model, wrong for a C172 |

From JSBSim (LGPL-2.1): the engine itself and stock `c172p`.

## 7. Verification strategy

Per the brief's Rule 9, each subsystem ships with a way to check it:

- **Physics**: headless scenario runs (OpenSkyFlight's `flight:bench` pattern) asserting published
  C172 numbers — ~55 kt rotation, ~122 kt cruise at 75 % power, ~730 ft/min initial climb, ~48 kt
  flaps-down stall, service ceiling ~14,000 ft.
- **Instruments**: a debug overlay showing raw telemetry beside each gauge; they must agree.
- **Controls**: an input-state panel showing commanded vs actual control positions.
- **Terrain**: an elevation probe at the aircraft's lat/lon cross-checked against a known survey
  height.
- **Loop timing**: worker step-time and frame-time histograms.
