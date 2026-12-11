# Technology Evaluation

> **Reconciled (`2026-12-11`):** Phase 0 evaluation. Core stack & discipline decisions (React + JS, Three.js WebGL2, R3F render-only, Zustand discrete-only, transferable `Float64Array`, raw Web Audio) are actively **implemented**. Superseded details: `3d-tiles-renderer` moved from "reserve" to active terrain (`RealTerrain.jsx`), separate `plane.glb`/`cockpit.glb` were replaced by single `cessna_172kr_with_cockpit_ver_iii.glb`, and production aircraft is **`c172s`**. See [`ARCHITECTURE.md`](../../ARCHITECTURE.md).

Brief §5 proposes a stack and asks for confirmation rather than replacement. **Confirmed, with four
qualifications.** Nothing in the proposed stack needs to be swapped out; two things need to be added
and three need a usage rule attached.

Verdicts: ✅ adopt · ⚠️ adopt with a rule · ➕ add · ❌ reject

---

## ✅ React + JavaScript (not TypeScript)

Fine. React is the right fit for menus, HUD overlays, instrument composition and the cockpit
component tree.

The one honest cost of choosing JS over TS: the simulation layer is full of unit-bearing numbers
(metres vs feet, rad vs deg, m/s vs knots, MSL vs AGL), and unit confusion is the single most common
class of bug in flight simulation. Mitigation, in order of effort: **one canonical unit system
enforced at the boundary** (SI internally, conversion only at the display layer), JSDoc `@typedef`
on every state struct, and `// @ts-check` in editors for free inference without a build step.
No TypeScript required.

## ✅ Three.js — renderer, and the *only* renderer

See [feasibility-report.md](feasibility-report.md) §2. Three.js owns the scene graph, depth buffer
and lighting. CesiumJS does not run alongside it.

Use the **WebGL2 renderer**, not WebGPU. OpenSkyFlight's WebGPU/TSL rendering code is impressive but
it is not portable to our stack, and WebGPU would narrow browser support for no MVP benefit.

## ✅ React Three Fiber

Correct choice, and it composes well with the architecture — the cockpit is naturally a component
tree, and R3F's `useFrame` gives us the render-side hook.

⚠️ **Rule: R3F renders, it never simulates.** `useFrame` reads interpolated state and writes to
`object3D` transforms. No force, no integration, no `dt`-dependent physics inside a component.

## ✅ Drei

Adopt. Immediately useful: `useGLTF`, `Environment`, `Sky`, `Html` (cockpit placards/labels),
`PerspectiveCamera`, `OrbitControls` (external/free view only), `useTexture`, `Loader`/`<Suspense>`,
`Detailed` (LOD), `BakeShadows`, `Stats`, `useKeyboardControls`.

⚠️ **Rule:** do not use Drei's camera controls for the flight cameras. Cockpit and chase cameras are
driven by aircraft state through a spring follower (OpenSkyFlight's `SpringScalar`/`SpringVector3`
pattern), not by user mouse-drag. `OrbitControls` is for the external inspection view only.

## ✅ GSAP

Adopt, exactly as the brief scopes it: switch throws, lever detents, gear-handle travel, menu and
camera transitions, UI feedback.

⚠️ **Rule — this is the Rule 3 ("no fake functionality") boundary, and it is subtle.** GSAP animates
the *visual* position of a control. It must never be the source of truth for the *functional* value.
The correct flow is:

```
click/drag → set control value in the store (authoritative, immediate)
           → GSAP tweens the mesh to the position representing that value (cosmetic, lagging)
```

Never the reverse. If the simulation reads the tweened mesh position, throttle response becomes a
function of animation easing, which is precisely the fake functionality the brief forbids.

One exception worth designing in deliberately: controls that have *real* physical lag (gear
extension taking ~6 s, flap travel) should be modelled as a **state machine with a real
time-parameterised position** in the simulation — see OpenSkyFlight's `GearSequence.js` — and GSAP
should animate *that* value, not invent it.

## ⚠️ Zustand — yes, but not for telemetry

Adopt for *application* state: selected aircraft, camera mode, pause, menu state, graphics settings,
flight phase, flight plan, which switches are set.

**Reject it as the carrier of per-frame telemetry.** At 120 Hz, pushing altitude/IAS/attitude through
a Zustand store means up to 120 store notifications per second fanning out to every subscribed
component. Even with selectors and `shallow`, that is a re-render storm, and it violates the brief's
own instruction to keep the simulation loop independent of React rendering.

**The rule:** telemetry lives in a plain mutable object (ideally a `Float64Array` written by the
worker). Consumers read it inside `useFrame` / `requestAnimationFrame` and write directly to Three.js
objects or canvas contexts, bypassing React entirely. Only *discrete, low-rate* events — gear down
and locked, stall warning on, engine started, flight phase changed — are pushed into Zustand.

Full design in [../architecture/simulation-data-flow.md](../architecture/simulation-data-flow.md).

## ✅ Web Audio API ➕ Howler.js (optional, later)

Web Audio is right, and for the reason the brief gives: engine sound must be *parameterised* by RPM
and manifold pressure, not a looping clip. For a piston single, the convincing approach is a
synthesised/granular engine driven by RPM — `AudioBufferSourceNode.playbackRate` + filtered noise +
gain envelopes, as OpenSkyFlight's `EngineSound.js` and jonnyleigh's `EngineAudio.js` both do
procedurally with no audio assets at all.

Howler buys convenience for *discrete* one-shots (switch clicks, gear thunk, warning tones) and
sprite management. It buys nothing for the continuous engine model and adds a layer in front of the
node graph. **Decision: start with raw Web Audio. Revisit Howler only if one-shot management gets
tedious.** Deferred, not rejected.

## ✅ Web Workers + WASM

Adopt. JSBSim WASM runs in a dedicated module worker at a fixed 120 Hz step; the main thread never
integrates physics. This is the architectural rule the brief states in §6 and §Rule 4, made literal
by the thread boundary — it becomes structurally impossible for the renderer to influence the
physics.

➕ Note on `SharedArrayBuffer`: zero-copy telemetry requires cross-origin isolation headers
(`COOP: same-origin`, `COEP: require-corp`). Our dev server can set them; it interacts badly with
third-party tile requests, so **start with `postMessage` of a transferable `Float64Array`** (one
message per step batch, ~8 ms cadence) and only move to SAB if measurement says we need to.

## ✅ glTF / GLB

Correct. Draco or Meshopt compression for the aircraft exterior; the cockpit interior should be a
separate GLB so it can be loaded independently of the exterior model and so cockpit controls can be
addressed as named nodes.

⚠️ **Requirement on the cockpit model:** every interactive control must be a **separately named
node** with a sensible pivot (`throttle_lever`, `yoke`, `gear_handle`, `flap_lever`, `mag_switch`…).
A single merged cockpit mesh cannot be made interactive without re-authoring. This is a hard
acceptance criterion when selecting an asset — see [licensing-review.md](licensing-review.md) §4.

---

## ➕ Additions the brief does not mention

### 1. `3d-tiles-renderer` (Apache-2.0) — as an escape hatch, not a day-1 dependency

[NASA-AMMOS/3DTilesRendererJS](https://github.com/NASA-AMMOS/3DTilesRendererJS) has a dedicated
`3d-tiles-renderer/r3f` package and plugins for Cesium ion, Google Photorealistic 3D Tiles,
quantized-mesh, TMS/XYZ, WMTS/WMS and an ellipsoid globe mode. It is the reason we can decline
CesiumJS now without closing the door on Cesium *data* later. Keep it in the architecture as the
named upgrade path.

### 2. A dev server with a tile-caching proxy

Not optional. It solves CORS, gives us a disk cache, enables offline prefetch, and lets us send the
single identifying User-Agent that the OSM and Nominatim usage policies require. OpenSkyFlight's
`scripts/serve.js` is MIT and does exactly this; adapt it. Vite dev + a small proxy middleware.

### 3. Vite

Unstated in the brief but implied. Vite + `@vitejs/plugin-react`, with the tile proxy as dev
middleware. Fast HMR matters a lot when tuning cockpit geometry.

---

## ❌ Rejected

| | Why |
| --- | --- |
| **CesiumJS in the app** | Dual-renderer depth compositing is broken for aircraft-vs-terrain occlusion; its premium datasets are paid/keyed. [feasibility-report.md](feasibility-report.md) §2 |
| **Three.js WebGPU renderer** | Narrows browser support, no MVP benefit, and R3F's WebGL2 path is the well-trodden one |
| **A rigid-body physics engine (cannon/rapier) for flight** | Aircraft forces are aerodynamic, not contact-dominated. A general solver gives us nothing for lift/drag/moments and fights us on integration order. *Possible* niche use for landing-gear contact later; JSBSim already models gear. |
| **Running JSBSim as a native local service** | Breaks "open it in Chrome"; adds install burden and per-step latency. [feasibility-report.md](feasibility-report.md) §4 |
| **Copying code from jonnyleigh/flight-simulator** | No licence — all rights reserved |

---

## Summary table

| Layer | Choice | Confidence |
| --- | --- | --- |
| App framework | React + JS + Vite | high |
| Rendering | Three.js (WebGL2) + R3F + Drei | high |
| Geospatial | XYZ tile pipeline via local proxy; `3d-tiles-renderer` held in reserve | high |
| Flight dynamics | JSBSim 1.2.4+ → WASM → module Web Worker, `c172p` | medium — **POC-gated** |
| Sim loop | Fixed 120 Hz step, accumulator, render interpolation | high |
| App state | Zustand | high |
| Telemetry | Transferable `Float64Array`, read in `useFrame`, outside React | high |
| UI animation | GSAP (visual only, never authoritative) | high |
| Audio | Raw Web Audio, parameterised by RPM | high |
| Assets | glTF/GLB, named interactive nodes required | high |
