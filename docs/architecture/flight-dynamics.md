# Flight Dynamics

> **Status: Historical Phase 0 Proposal (`SUPERSEDED` as of `2026-12-11`).**  
> JSBSim WASM in a 120 Hz Web Worker is now implemented in [`src/simulation/workers/fdm.worker.js`](../../src/simulation/workers/fdm.worker.js), using **`c172s`** as production default (`c172p` legacy only), string-keyed SDK property calls (`~0.012 ms/step`), and `electricalFuel.js` gating. Runtime terrain feeding (§2) remains unimplemented (flat `66 ft` field). For the actual architecture, see [`ARCHITECTURE.md`](../../ARCHITECTURE.md).

**Status: proposed, POC-gated.** The primary plan depends on
[`experiments/jsbsim-poc`](../research/feasibility-report.md) passing. §5 is the fallback.

---

## 1. Why not write our own

We could. Both reference sims did, and §5 describes what that looks like. But a C172's *character* —
the thing that makes it feel like an aeroplane rather than a flying brick — comes from details that
take a long time to get right by hand:

- pitch changes with power, because the thrust line is below the CG
- the aircraft trims to an airspeed, not an attitude
- the phugoid: a slow, lightly damped speed/altitude oscillation
- adverse yaw from aileron drag, and the need to coordinate with rudder
- the left-turning tendencies: P-factor, slipstream, torque, gyroscopic precession — all of which
  make a real C172 drift left on the takeoff roll
- the stall break, and the fact that it is different with flaps and with power on
- ground effect, float on landing, and the behaviour of a tricycle gear at touchdown

JSBSim's stock `c172p` models all of these. Writing them ourselves is months of work and a lot of
guessed coefficients. **Using JSBSim is the single highest-leverage decision in this project.**

## 2. JSBSim as the engine

JSBSim is a general 6-DOF flight dynamics model: full rigid-body equations of motion with moments of
inertia, aerodynamic coefficient tables, a propulsion model (piston engine + propeller with real
charts), a flight control system, landing gear with spring/damper contact, and atmospheric models.

**What we hold already:** `research/JSBSim` ships `aircraft/c172p/c172p.xml` with
`reset00.xml`/`reset01.xml` initial conditions, plus `c172r` and `c172x` (the latter with an
autopilot definition). No external build dependencies — expat and a SimGear subset are vendored —
which is what makes an Emscripten build tractable.

### Runtime shape

```
module Web Worker
 └─ JSBSim WASM  (≈0.5 MB compressed, per eNIX-Sim)
     ├─ MEMFS: c172p.xml + engine/propeller XML, written at startup
     ├─ FGFDMExec
     └─ fixed 120 Hz step  (dt = 1/120 s)
```

Each step:

1. read the control `Float32Array` → set JSBSim properties
2. push the current local terrain elevation
3. `fdmExec.Run()`
4. read a fixed set of properties → pack the telemetry `Float64Array`
5. diff the flag set → emit discrete events
6. every N steps, `postMessage` the buffer (transferable) with the interpolation `alpha`

**Why 120 Hz and not 240:** 120 Hz is what Aeronaut uses with this exact engine, it gives an 8.33 ms
budget per step against a JSBSim step cost measured in tens of microseconds natively, and it leaves
headroom. OpenSkyFlight's 240 Hz is cheap because its model is far simpler. We can raise it if the
POC shows room.

### Property mapping (the bridge)

| Our control | JSBSim property |
| --- | --- |
| elevator / aileron / rudder | `fcs/elevator-cmd-norm`, `fcs/aileron-cmd-norm`, `fcs/rudder-cmd-norm` |
| elevator trim | `fcs/pitch-trim-cmd-norm` |
| throttle / mixture | `fcs/throttle-cmd-norm[0]`, `fcs/mixture-cmd-norm[0]` |
| flaps | `fcs/flap-cmd-norm` |
| brakes | `fcs/left-brake-cmd-norm`, `fcs/right-brake-cmd-norm` |
| magnetos / starter | `propulsion/magneto_cmd`, `propulsion/starter_cmd` |

| Telemetry | JSBSim property |
| --- | --- |
| lat / lon / alt MSL | `position/lat-gc-rad`, `position/long-gc-rad`, `position/h-sl-meters` |
| alt AGL | `position/h-agl-ft` |
| attitude | `attitude/phi-rad`, `theta-rad`, `psi-rad` |
| IAS / TAS | `velocities/vc-kts`, `velocities/vtrue-kts` |
| vertical speed | `velocities/h-dot-fps` |
| α / β | `aero/alpha-rad`, `aero/beta-rad` |
| load factor | `accelerations/Nz` |
| RPM / MAP | `propulsion/engine[0]/engine-rpm`, `propulsion/engine[0]/map-pa` |
| on ground | `position/h-agl-ft` + `gear/unit[*]/WOW` |

**Performance trap:** JSBSim property access is string-keyed. Resolving ~45 strings 120×/s across
the WASM boundary is the obvious way to make this slow. Resolve every property to a **node handle
once at startup** and read by handle thereafter. The `@0x62` SDK's *"specialized readers for
performance optimization"* appear to exist for exactly this; verify in the POC.

**Unit trap:** JSBSim is mixed-unit — feet, knots, slugs, pounds, with some SI properties alongside.
Every conversion happens once, in the bridge. Everything past the bridge is SI.

## 3. Sequences the MVP depends on

These are the parts most likely to be fiddly, and they are what make the MVP *the MVP*:

**Cold start on the runway.** Initial condition from a reset file, modified: on ground, at the
runway threshold, heading down the centreline, engine off, parking brake set, fuel on, mixture rich.
JSBSim needs the ground height to be right before the first step or the aircraft sinks or bounces.

**Engine start.** Master on → mixture rich → fuel pump (as applicable) → magnetos both → starter
engaged → RPM rises → starter released → idle ~1000 RPM. Each of those is a discrete control the
cockpit must expose, and each must actually gate the engine in JSBSim. Getting this right is what
separates "the engine is on" from "I started the engine."

**Taxi.** Differential braking and nosewheel steering (`fcs/steer-cmd-norm`). A C172 has no
steerable tiller — you steer with rudder pedals and brakes, which is a genuine skill the sim should
reproduce.

**Takeoff.** Full throttle, keep straight against the left-turning tendency, rotate ~55 kt,
Vy ~74 kt climb.

**Landing.** Approach ~65 kt with flaps, flare, ground effect float, touch down mains first.
JSBSim's gear model handles the contact; we need the elevation feed to be accurate and smooth or the
aircraft will land on a staircase.

## 4. Verification — the honest check

Headless scenario runs (adapting OpenSkyFlight's `flight:bench` idea) asserting published C172S
figures:

| Check | Target |
| --- | --- |
| Rotation speed | ~55 kt |
| Vy / Vx | ~74 kt / ~62 kt |
| Initial climb rate (sea level, MTOW) | ~730 ft/min |
| Cruise, 75 % power, 8,000 ft | ~122 kt TAS |
| Stall, flaps up / flaps 30 | ~48 kt / ~40 kt |
| Service ceiling | ~14,000 ft |
| Takeoff ground roll | ~960 ft |

If the numbers come out, the model is right and the instruments reading from it are right by
construction. If they do not, we have a bridge or units bug, not a physics bug — JSBSim's c172p is
well validated.

## 5. Fallback — our own C172 model

If the POC fails, we write a moment-based 6-DOF model. **Not** a rate-command model like the two
reference sims: those cannot produce trim, phugoid or the left-turning tendencies, and would cap the
project's fidelity permanently.

What it would take:

- **Forces**: `L = q̄·S·CL(α, flap)`, `D = q̄·S·(CD0 + k·CL²)`, side force from β, thrust from a
  propeller model (not `power/30`), weight.
- **Moments** — this is the part both reference sims skip: pitching moment `Cm(α, δe, q̄, trim)`
  about the CG with a real static margin, rolling moment from ailerons and dihedral effect `Clβ`,
  yawing moment from rudder, fin and adverse yaw `Cnδa`, plus damping derivatives `Cmq`, `Clp`,
  `Cnr`. Then `ω̇ = I⁻¹(M − ω × Iω)`.
- **ISA atmosphere** — take OpenSkyFlight's `atmosphere.js` verbatim; it is correct.
- **Gear** — spring/damper per wheel; OpenSkyFlight's `GearContact.js` (MIT) is a working reference.
- **Integration** — RK4 or semi-implicit Euler at 120 Hz.

Coefficients for a C172 are published in the open literature, and — conveniently — are also readable
straight out of `research/JSBSim/aircraft/c172p/c172p.xml`, which is legitimate to consult as data
even if we do not link the engine.

**Cost estimate: 3–5 weeks to something that flies believably, and it will still lack the character
JSBSim gives for free.** Hence the POC gate.
