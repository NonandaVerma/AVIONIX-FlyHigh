# Simulation Data Flow

> **Status: Historical Phase 0 Proposal (`SUPERSEDED` as of `2026-12-11`).**  
> The core three-channel worker architecture is implemented, with concrete differences from this Phase 0 draft: `src/simulation/telemetry.js` used **46 slots (`0..45`)** when this note was written and uses **55 (`0..54`)** since `2026-12-14` (`T.BUS_VOLTS..T.MAGNETOS_POS` added; ENU position computed in `Aircraft.jsx`), controls pass as a plain object rather than `Float32Array`, edge events are `ready`, `error`, `onGround`, `engineRunning`, and `stallWarn`, and terrain elevation patches to the worker are unimplemented. See [`ARCHITECTURE.md`](../../ARCHITECTURE.md) for current contracts.

**Status: proposed.**

The brief's §6 requirement — *"Do not maintain separate conflicting values for aircraft position,
altitude, speed or orientation"* — is an easy sentence to agree with and a hard one to keep. This
document defines the mechanism that enforces it.

---

## 1. One authority, three channels

```
             ┌──────────────────────────────┐
  controls → │  JSBSim (worker, 120 Hz)     │ → telemetry
             │  THE authoritative state     │
             └──────────────────────────────┘
                            │
                            ├─ [A] telemetry buffer  — continuous, 120 Hz, NOT React
                            ├─ [B] discrete events   — rare, pushed into Zustand
                            └─ [C] control buffer    — inbound, from UI/input/autopilot
```

Nothing else may own a value that also exists in the telemetry buffer. An instrument does not cache
altitude; a camera does not keep its own position; the audio engine does not track RPM. They read.

## 2. Channel A — telemetry (continuous)

A fixed-layout `Float64Array`. Fixed layout matters: no key strings, no object allocation, no
garbage per step, and it can later become a `SharedArrayBuffer` without changing any consumer.

```js
// src/simulation/telemetryLayout.js — indices into the telemetry Float64Array.
// SI units throughout. Conversion to kt/ft/fpm happens ONLY at the display layer.
export const T = {
  SIM_TIME:      0,  // s
  // Geodetic
  LAT:           1,  // rad
  LON:           2,  // rad
  ALT_MSL:       3,  // m
  ALT_AGL:       4,  // m
  // Local ENU position (m) — derived in the worker so every consumer agrees
  POS_X:         5, POS_Y: 6, POS_Z: 7,
  // Attitude: body→world quaternion
  QUAT_X:        8, QUAT_Y: 9, QUAT_Z: 10, QUAT_W: 11,
  HEADING_TRUE: 12,  // rad
  PITCH:        13, BANK: 14,  // rad
  // Velocity
  VEL_X:        15, VEL_Y: 16, VEL_Z: 17,  // m/s, world ENU
  TAS:          18, IAS: 19,                // m/s
  VERTICAL_SPD: 20,                         // m/s
  // Air data
  ALPHA:        21, BETA: 22,               // rad
  TURN_RATE:    23,                         // rad/s
  SLIP_BALL:    24,                         // -1..1
  LOAD_FACTOR:  25,                         // g
  // Powerplant
  RPM:          26,
  MANIFOLD_PRES:27,                         // Pa
  FUEL_FLOW:    28,                         // kg/s
  FUEL_LEFT:    29, FUEL_RIGHT: 30,         // kg
  OIL_TEMP:     31, OIL_PRES: 32,           // K, Pa
  EGT:          33,                         // K
  // Configuration (actual, as the simulation has moved them — not as commanded)
  THROTTLE_POS: 34, MIXTURE_POS: 35, PROP_POS: 36,  // 0..1
  FLAP_POS:     37,                         // 0..1 actual travel
  GEAR_POS:     38,                         // 0..1 (fixed gear on a C172; present for later aircraft)
  ELEVATOR:     39, AILERON: 40, RUDDER: 41, ELEV_TRIM: 42,  // -1..1 actual surface
  // Discrete-ish flags packed as 0/1 (also emitted as events on change)
  ON_GROUND:    43, ENGINE_RUNNING: 44, STALL_WARN: 45, PARKING_BRAKE: 46,
  LENGTH:       47,
};
```

**Double-buffered.** The worker writes buffer *n* while the main thread reads buffer *n−1*, so a
consumer never sees a half-written frame. Each `postMessage` transfers the completed buffer; the
main thread returns the previous one for reuse, so there is no per-frame allocation.

### Reading it — the rule that keeps React out of the loop

```js
// Correct: read inside the render loop, write straight to the object3D.
useFrame(() => {
  const t = telemetry.interpolated();        // lerp/slerp between the last two steps
  aircraftRef.current.position.set(t[T.POS_X], t[T.POS_Y], t[T.POS_Z]);
  aircraftRef.current.quaternion.set(t[T.QUAT_X], t[T.QUAT_Y], t[T.QUAT_Z], t[T.QUAT_W]);
});

// Wrong: 120 re-renders per second, fanned out to every subscriber.
const altitude = useSimStore(s => s.altitude);
```

**Interpolation** happens on the main thread, using the same `alpha` the worker reports with each
batch — position by `lerp`, orientation by `slerp`, scalars by linear blend. Without it, a 120 Hz
sim rendered at 144 Hz judders.

## 3. Channel B — discrete events (Zustand)

Only things that change rarely and that React genuinely needs to re-render for:

`engineStarted` · `engineStopped` · `onGround` / `airborne` · `stallWarning` on/off ·
`gearDownAndLocked` · `flapsReached(setting)` · `crashed` · `flightPhase` changed ·
`waypointPassed` · `autopilotEngaged/Disengaged` · `fuelLow`

The worker compares each flag against the previous step and emits only on edge. A stall warning that
chatters on and off at the margin gets hysteresis in the worker, not a debounce in the UI.

Zustand also holds pure app state the simulation has no opinion about: camera mode, pause, menu
open, graphics quality, selected airport, flight plan.

## 4. Channel C — control inputs (inbound)

A `Float32Array` in the opposite direction, written by the main thread and read by the worker at the
top of each step.

```js
export const C = {
  ELEVATOR: 0, AILERON: 1, RUDDER: 2,     // -1..1  commanded
  ELEV_TRIM: 3,                            // -1..1
  THROTTLE: 4, MIXTURE: 5, PROP: 6,        // 0..1
  FLAP_CMD: 7,                             // 0..1 target (actual travel is telemetry FLAP_POS)
  GEAR_CMD: 8,                             // 0/1 target
  BRAKE_L: 9, BRAKE_R: 10, PARKING_BRAKE: 11,
  MAGNETOS: 12,                            // 0 off,1 L,2 R,3 both
  STARTER: 13, MASTER: 14, FUEL_PUMP: 15,
  LENGTH: 16,
};
```

### Commanded vs actual — the anti-fake-functionality invariant

Note that `FLAP_CMD` (channel C) and `FLAP_POS` (channel A) are **different values**. The user
commands 20° of flap; the simulation moves the flaps there over several seconds; the cockpit lever
and the flap indicator show the *commanded* and *actual* values respectively, because that is what
the real cockpit shows.

This split is the mechanical expression of the brief's Rule 3. A control writes a command. The
simulation decides what actually happens. The visual reads back the result. **At no point does a
cockpit mesh's position feed the simulation.**

```
user drags throttle lever
  → controls/ writes C.THROTTLE = 0.7              (authoritative, immediate)
  → GSAP tweens the lever mesh toward the position representing 0.7   (cosmetic)
  → worker reads C.THROTTLE, sets JSBSim fcs/throttle-cmd-norm
  → JSBSim computes RPM, manifold pressure, thrust
  → telemetry T.RPM, T.THROTTLE_POS come back
  → tachometer needle, engine audio pitch, and prop-disc blur all read telemetry
```

Three separate consumers, one number, no possibility of drift.

## 5. Terrain elevation — the one upward dependency

The physics needs ground height at the aircraft's position for gear contact and AGL, but terrain
tiles are streamed on the main thread. This is the only place data flows *into* the simulation from
the render side, and it needs care:

- The main thread pushes a small **local elevation patch** (a grid around the aircraft, in metres)
  into the worker whenever the aircraft crosses into a new tile.
- The worker interpolates within that patch. It never waits on a fetch.
- Before any terrain has loaded, ground height is the airport's known field elevation — a constant,
  so the simulation is never blocked or non-deterministic because a network request was slow.

## 6. Pausing and time

Pause stops the accumulator, not the worker. Time acceleration multiplies the accumulator input, not
the step size — the step stays 1/120 s so physics behaviour never changes with time scale.

## 7. Why not just use Zustand for everything

Because at 120 Hz it would re-render the tree 120 times a second, and because a store makes it *easy*
to write `set({ altitude })` from two places. The typed-array buffer is deliberately awkward to write
to from anywhere except the worker. The architecture should make the wrong thing hard.
