# Existing Projects — Source Investigation

> **Status: Historical Phase 0 Reference (`2026-12-07`, reconciled `2026-12-11`).**  
> Reference survey preserved intact. Note that production later promoted from `c172p` to **`c172s`** and adopted `3d-tiles-renderer` (`RealTerrain.jsx`) rather than OpenSkyFlight tile math. See [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md).

**Status of this document:** Research complete for the four repositories cloned into `research/`.
Claims marked **[READ]** come from reading the source in this working copy. Claims marked **[DOC]**
come from the project's own README/docs. Claims marked **[WEB]** come from web sources and have not
been verified by running code.

Investigation date: 2026-12-07.

---

## 1. OpenSkyFlight — `research/OpenSkyFlight`

- Repo: https://github.com/jeanjerome/OpenSkyFlight · version 2.1.0 · **MIT** (source code) **[READ]**
- Stack: **vanilla JavaScript ES modules, no framework, no bundler.** Three.js `0.187.0` using the
  **WebGPU renderer and TSL node materials** (21 modules import from `three/webgpu` or
  `three/tsl`). **[READ]**
- Scale: ~8.6k LOC across `js/`, plus a vendored `three-tile` terrain engine and `takram`
  atmosphere/cloud libraries in `vendor/`. **[READ]**

This is by far the most valuable resource of the four. It is a genuinely engineered simulator, not a
demo.

### 1.1 The brief's assumption needs correcting

The brief says: *"Do not automatically assume its movement implementation represents a complete
aerodynamic flight dynamics model."* The reality is more interesting than either extreme:

`js/flight/FlightModel.js` (439 lines) **[READ]** implements:

- **Translation that is genuinely physical.** Forces are summed in world space from thrust along the
  nose vector, lift along `right × v̂`, drag along `−v̂`, side force, landing-gear reaction forces,
  and weight; then `a = F/m`, integrated semi-implicit Euler. Mass decreases as fuel burns.
- **Real aerodynamic coefficients** (`js/flight/aerodynamics.js`): a `CL(α, M)` curve that rises as a
  sine to `CL_MAX` at `ALPHA_CL_MAX` then decays post-stall, a parabolic drag polar
  `CD = CD0(M) + k(M)·CL² + normal-force term`, and piecewise-linear Mach interpolation of `CD0` and
  `k` through the transonic rise.
- **A correct ISA atmosphere** (`js/sim/atmosphere.js`): four layers to 47 km, geopotential
  conversion, hydrostatic pressure, density and speed of sound. This is textbook-correct and
  directly reusable.
- **Ground effect**, induced drag reduced by `1/(1 + (16h/b)²)`.
- **Equivalent airspeed** computed as `TAS·√(ρ/ρ₀)` for the airspeed indicator.

**But rotation in flight is *not* moment-based.** `_flyByWire()` computes a commanded load factor
from stick position, converts it to a commanded angle of attack via `alphaForLift()`, drives a
second-order lag onto `α`, and then *directly sets the body angular velocity* to the rotation needed
to follow the flight path. There is no `M = Iω̇` for the airborne case, no pitching-moment
coefficient, no static margin, no trim. This is defensible for a Rafale — a real Rafale is
aerodynamically unstable and its pilot genuinely commands load factor through a flight control
computer, so modelling the *command law* instead of the airframe moments is a legitimate shortcut.

It is **the wrong model for a Cessna 172**, which has no FBW, is statically stable, and whose
handling character (trim, phugoid, adverse yaw, pitch-with-power) is exactly what the moments
produce.

Interestingly, `_groundRotation()` **is** moment-based (`ω̇ = M/I` with gear moments, control
authority scaled by `q̄·S·c̄`, and aerodynamic rate damping) — so the repo demonstrates both styles.

### 1.2 Geospatial architecture — important for the Cesium question

OpenSkyFlight does **not** use a globe. **[READ]**

- World frame: *"metres, y up, x east, −z north at the map centre"* (`js/flight/AircraftState.js`) —
  a **flat local tangent plane**, 1 unit = 1 m.
- Terrain: slippy-map XYZ tiles. `js/geo/ElevationProvider.js` fetches **AWS Terrarium** PNG
  elevation tiles and decodes `h = R·256 + G + B/256 − 32768` into a `Float32Array` heightmap.
- LOD: `js/geo/TileMath.js` `buildLodRings()` does quadtree subdivision by camera distance, so
  adjacent tiles at equal distance always share a zoom level (no hard ring seams), bounded by the
  geometric horizon `d = √(2Rh + h²)`.
- Displacement happens on the GPU via TSL `positionNode`. **[DOC]**
- Earth curvature is faked visually by the takram atmosphere meeting a spherical horizon, not by
  actually working in ECEF. **[DOC]**
- Tiles are never requested directly by the browser: `scripts/serve.js` is a dev-server **caching
  proxy** at `/tiles/{source}/{z}/{x}/{y}.png`, and `scripts/prefetch-tiles.js` pre-downloads for
  offline flight. **[READ]**

This is a complete, working, zero-API-key alternative to CesiumJS. See
[feasibility-report.md](feasibility-report.md).

### 1.3 Simulation loop — directly reusable pattern

`js/sim/SimulationClock.js` (47 lines) **[READ]** is a clean fixed-timestep accumulator: runs as many
fixed steps as the elapsed time holds (capped by `maxSteps` to avoid a death spiral after a stall),
and exposes `alpha`, the leftover fraction of a step. `js/flight/AircraftState.js` then exposes
`beginStep()` / `interpolate(alpha, out)` which lerps position and slerps orientation between the two
most recent steps for rendering. Physics runs at **240 Hz** regardless of frame rate. **[DOC]**

This is precisely the architecture the brief asks for in §6, already written and MIT-licensed.
It runs on the main thread, not in a worker — that is the one change we would make.

### 1.4 What exists and what does not

| Subsystem | OpenSkyFlight | Relevant to us |
| --- | --- | --- |
| Aircraft model + animated control surfaces, gear sequence, nozzles | yes | pattern only (Rafale) |
| Aerodynamics, engines, fuel, ISA | yes | **high** |
| Gear contact: spring-damper legs, brakes, nose-wheel steering | yes (`GearContact.js`, 184 lines) | **high** |
| Fixed-step clock + interpolation | yes | **high** |
| Terrain streaming, LOD, elevation | yes | **high** |
| Chase / orbit / first-person cockpit **camera** | yes | medium |
| **Interactive 3D cockpit with manipulable controls** | **no** | — |
| **Round-dial instruments** | **no** — HUD only | — |
| HUD (ASI, altimeter, horizon, AoA, g, FPM, approach guidance) | yes | medium |
| Flight plan record/save/load, heading+altitude autopilot | yes | medium |
| Volumetric clouds, atmospheric scattering, TAAU, auto-exposure | yes (WebGPU/TSL) | low — see below |
| Engine audio synthesis, audio mixer | yes | medium |
| Gamepad + keyboard + mouse-aim input | yes | medium |

`docs/cockpit-rafale.md` is a 1-file **research document in French, explicitly "sans
implémentation"** — a study of the Rafale cockpit, not code. **[READ]** So there is no interactive
cockpit to inherit; that is ours to build, and it is the single largest gap between OpenSkyFlight and
the brief's vision.

### 1.5 The WebGPU problem

The rendering half of OpenSkyFlight is written against `three/webgpu` and TSL. Our stack is React
Three Fiber, which defaults to the WebGL2 renderer. R3F can be pointed at `WebGPURenderer`, but
`three-tile`, the takram clouds, the TAAU pipeline and the TSL terrain displacement are all
node-material code that does **not** run on WebGL2 unchanged.

Consequence: **the physics, geospatial-math and simulation-loop layers of OpenSkyFlight port cleanly;
the rendering layer effectively does not.** We should treat it as a flight-dynamics and
tile-streaming donor, and write our own renderer.

---

## 2. JSBSim — `research/JSBSim`

- Repo: https://github.com/JSBSim-Team/jsbsim · **LGPL-2.1** **[READ]**
- C++, ~4.2 MB of source in `src/`, plus a vendored subset of SimGear (`src/simgear` — props, xml,
  magvar, io) and GeographicLib. **No external library dependencies by default** (`SYSTEM_EXPAT`
  defaults OFF, so expat is bundled). **[READ]** That is exactly what makes an Emscripten build
  tractable.
- Ships 62 aircraft definitions including **`c172p`, `c172r`, `c172x`** (`aircraft/c172p/c172p.xml`
  with `reset00.xml`/`reset01.xml` initial conditions). **[READ]** `c172x` even includes an
  autopilot definition (`c172ap.xml`).
- **There is no Emscripten/WASM support in the repository.** A grep for `emscripten|wasm` across all
  build files, CMake modules, docs and CI returns nothing. **[READ]**

### 2.1 But WASM builds exist outside the repo

- **`@0x62/jsbsim-wasm`** — https://github.com/0x62/jsbsim-wasm — tracks JSBSim as a submodule with
  version parity, builds with CMake + Emscripten, applies a compatibility patch for *"portable
  `strerror_r` handling and POSIX socket/select headers"*, and ships an **ESM-first TypeScript SDK**
  wrapping `FGFDMExec`. Aircraft/engine XML lives in Emscripten **MEMFS**, written at runtime via
  `writeDataFile()` with search paths set by `configurePaths()`; optional **IDBFS** sync gives
  browser persistence. Works in Node 20+ and browsers. The WASM bundle and patches are **LGPL-2.1**;
  the SDK wrapper is MIT. Self-described as *"early development."* **[WEB]**
- Multiple independent projects run JSBSim in the browser today: **eNIX-Sim** (JSBSim 1.3.3 flying
  **c172p**, *"about 0.5 MB compressed"*), **Neon-Flight** (1.3.3 unmodified + a small bridge),
  **FlightDynamicsLab** (1.2.4 *"inside a dedicated module worker"*), and **Aeronaut**
  (`@0x62/jsbsim-wasm@1.2.4-beta.4`, **120 Hz**). **[WEB]**

So the brief's instruction *"Do not assume a ready-made browser integration exists"* is half right:
no official one exists, but at least four third-party ones do, one of them flying the exact aircraft
we want. **This de-risks the physics layer enormously.** It still needs our own proof of concept
before we commit — see [feasibility-report.md](feasibility-report.md) §4.

### 2.2 Aeronaut is our architecture, already built

https://github.com/vinny-palumbo/FlightSim — *"a browser flight simulator with Google 3D scenery,
Three.js, and JSBSim WebAssembly physics."* **[WEB]**

- Three.js renders; CesiumJS supplies Google Photorealistic 3D Tiles; JSBSim WASM at 120 Hz is
  authoritative. *"Rendering uses JSBSim's Earth-fixed position and attitude."*
- Chase / cockpit / orbit cameras driven from physics state; cockpit view uses a per-aircraft
  pilot-seat offset and follows full pitch/bank/heading including inverted.
- MIT code; assets separately licensed (Cessna CC BY 4.0, Rafale CC BY-NC-SA 4.0).
- Stated limitations: no structural damage, no user wind, **takeoff/landing not a supported feature**,
  both models *"allow passing through Google terrain/buildings"* (i.e. **no terrain collision**), and
  it **requires a Google Maps API key** with no offline mode.

The last two points matter a lot for us: it validates the *integration* while failing at exactly the
two things our MVP is defined by (ground handling and no-cost operation).

---

## 3. jonnyleigh/flight-simulator — `research/other-references/js-flight-simulator`

- Repo: https://github.com/jonnyleigh/flight-simulator · ~5.4k LOC, vanilla JS + Three.js, no build
  step. **[READ]**
- **No LICENSE file, and no licence statement in README or spec.md.** **[READ]**
  → Default copyright applies: **all rights reserved. We may read it for ideas; we may not copy
  code from it.** Treated as a reference product, not a dependency.

Despite that, it is the closest existing project to our MVP and worth studying carefully:

- **Cessna 172** built from Three.js primitives — no external assets at all, everything procedural
  (`src/aircraft/Cessna172.js`, `AircraftModel.js` 533 lines).
- **A real analogue six-pack**: `AirspeedIndicator`, `Altimeter`, `AttitudeIndicator`,
  `HeadingIndicator`, `VSIIndicator`, `TurnCoordinator`, all built on a shared `DialRenderer` and
  assembled by `InstrumentPanel.js`. This is the cockpit-instrument pattern our brief §2C asks for,
  and it is the only one of the four repos that has it. **[READ]**
- Cockpit and chase cameras, procedural Web Audio engine/wind/stall/rumble, procedural 256×256 km
  terrain, map view, `localStorage` save state, LOD presets. **[READ]/[DOC]**

### 3.1 Its physics, honestly assessed

`src/physics/PhysicsEngine.js` (251 lines) **[READ]**:

- Forces: thrust ≈ `maxPower/30 · throttle` (a stated *"rough approximation"*, no propeller model, no
  RPM–thrust relationship); lift `0.5ρV²S·CL` with `CL = 5α + 0.2`; drag `CD = 0.03 + 0.1α²`; stall
  as a hard switch at α > 0.25 rad that halves `CL` and doubles drag.
- Fixed sea-level density `1.225` — **no atmosphere model**, so altitude has no effect on performance.
- **Rotation is pure rate-command**: `ω += controlTorque·dt` then `ω *= 0.95` each frame. No moments
  of inertia, no aerodynamic damping derivatives, no trim, no control-force feel. Note the damping is
  applied per-frame rather than per-unit-time, so the handling is **frame-rate dependent**.
- Ground contact is a position clamp (`pos.y = terrainHeight`) with friction coefficients and
  pitch/roll damping — no suspension, no per-wheel contact.

It does get one subtle thing right and documents it well: angular integration composes the delta
quaternion on the **right** (`quat.multiply(deltaQuat)`) so that pitching while banked arcs the nose
around the horizon rather than rotating about the world axis. Worth remembering; easy to get wrong.

**Verdict:** a good "what the MVP feels like" reference and an excellent instrument-panel reference.
Its flight model is roughly the level we would build in a week ourselves, and well below JSBSim's
c172p. Do not use it as the physics foundation.

---

## 4. webgl-games/flight-sim — `research/browser-flight-sim`

- Repo: https://github.com/webgl-games/flight-sim · **MIT** · Next.js + TypeScript + Three.js
  `^0.184.0`. **[READ]**
- ~2.6k LOC of components, of which `FlightSimulator.tsx` is 1310 lines containing essentially the
  whole simulation.
- Three arcade aircraft (biplane / jet / airliner) with *"weight, thrust, drag, lift,
  roll/pitch/yaw rates"*, three missions (free flight, ring challenge, landing trial), procedural
  geometry only, Web Audio engine sound, HUD, **MongoDB leaderboard + auth + file upload**. **[DOC]**

**Verdict: low value for us.** It is an arcade game with a web-app backend. The aviation content is
rate-based arcade flight; roughly half the repository is login/leaderboard/upload plumbing we do not
want. The one transferable idea is its livery-upload/hangar-preview UX. No terrain data pipeline, no
real-world geography, no instruments.

---

## 5. Reference products (not code sources)

### GeoFS — https://www.geo-fs.com/

Closed-source commercial product built on **CesiumJS**, and therefore the strongest existence proof
that the Cesium-globe approach can carry a real flight simulator in a browser: physics-based
lift/drag/stall, instruments, virtual cockpits, weather/wind/turbulence, VOR/NDB/GPS navigation,
multiplayer, live ADS-B traffic, joystick support. Study the product; copy nothing. Worth noting that
GeoFS funds its imagery through a commercial arrangement — a route closed to us under the
free-resources-only constraint.

### Prepar3D — https://www.prepar3d.com/

Lockheed Martin desktop platform. Not a dependency. The one genuinely useful thing here is
**SimConnect**, its client/server API: it exposes the simulation as a set of named *simulation
variables* (read) and *events* (write), with clients subscribing to data definitions at a chosen
frequency. That is a proven interface shape for exactly the problem our brief §6 poses — keeping one
authoritative state and letting cockpit, instruments, audio and navigation all read it without
drifting. We should borrow the *shape* (a named-property store with typed get/set and subscription),
which is also how JSBSim's own property tree works. See
[../architecture/simulation-data-flow.md](../architecture/simulation-data-flow.md).

---

## 6. Summary — what each repo is actually for

| Repo | Licence | Use it as |
| --- | --- | --- |
| OpenSkyFlight | MIT (code) | **Code donor**: ISA atmosphere, fixed-step clock + interpolation, tile math/LOD, elevation decoding, tile proxy, gear contact, camera springs |
| JSBSim | LGPL-2.1 | **Flight dynamics engine** via WASM, with its stock `c172p` |
| jonnyleigh/flight-simulator | **none — all rights reserved** | **Read-only reference**: six-pack instrument design, MVP scope calibration |
| webgl-games/flight-sim | MIT | Largely not useful |
| GeoFS / Prepar3D | proprietary | Product and API-shape references only |
