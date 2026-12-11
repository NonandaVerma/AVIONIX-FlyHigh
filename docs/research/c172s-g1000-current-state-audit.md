# Phase 0 — Current-State Audit against the Cessna 172S / G1000 Target

> **Status: Historical Milestone Roadmap Driver (`2026-12-09`, reconciled `2026-12-11`).**  
> Most gaps identified here (`c172s` promotion, unified `InputManager`, `electricalFuel.js`, PFD bugs/baro/FD, 3D flap lever/trim wheel, MFD moving map/nav DB, radios, audio, warnings, checklists) have since been **implemented** in Phases 1d, 2, D, E, G, H. Remaining open items (Gamepad API, bezel FPL/search UI, lighting/breakers, weather) are tracked in [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md) & [`DEVELOPMENT_ROADMAP.md`](../../DEVELOPMENT_ROADMAP.md).

**Inspection only. No production behaviour was changed in producing this report.**

Date: 2026-12-09
Target: **Cessna 172S Skyhawk, Nav III / G1000**, Lycoming **IO-360-L2A**.

This report does **not** repeat work already documented. It builds on
[`c172p-cockpit-baseline-audit.md`](./c172p-cockpit-baseline-audit.md) (same
day), which established the current aircraft configuration, cockpit inventory
and component-by-component functional classification. Read that first; this
report records only what changes when the target becomes a **172S with G1000**.

---

## 0. Headline: the target change resolves our biggest conflict

The previous audit's **Finding B-1** was a genuine contradiction: we had a
**G1000 glass cockpit** rendered in front of an **analogue 1970s C-172 flight
model**. A trainee would have learned an avionics suite the physics did not
simulate.

Re-targeting to the **172S** removes that contradiction entirely. The 172S Nav
III *is* the G1000 aircraft. Our cockpit asset — whose materials are literally
named `g1000`, `g1000_display` — stops being a mismatch and becomes the
**correct** panel for the target.

**Consequence: the cockpit asset, the PFD, the MFD and the three standby gauges
are all retained. The work moves from "replace the panel" to "complete the
avionics and fix the engine."**

---

## 1. Current architecture assessment

Verified from source; unchanged from the previous audit and all of it is sound
for the new target.

| Layer | File | Status |
| --- | --- | --- |
| FDM | `src/simulation/workers/fdm.worker.js` | JSBSim WASM, 120 Hz fixed step, dedicated Worker. **Keep** |
| Telemetry | `src/simulation/telemetry.js` | Packed `Float64Array`, `T` slot map, `CONTROL_DEFAULTS`, `TELEMETRY_SOURCES`. Never enters React state. **Keep** |
| Control channel | same | Separate inbound channel, commanded-vs-actual discipline. **Keep** |
| Input ownership | `src/controls/axisOwnership.js` | claim/release registry. **This is already the foundation Section 13 of the brief asks for** |
| Cockpit registry | `src/cockpit/krParts.js` | Authority for interactive parts; also what `mergeStatic.js` protects from batching. **Keep and extend** |
| Static batching | `src/cockpit/mergeStatic.js` | 241 meshes → 39. **Keep** |
| Instruments | `src/instruments/sixPack.js`, `glassDisplays.js`, `dialRenderer.js` | Canvas-drawn, telemetry-fed, rate-limited. **Keep** |
| Exterior | `src/aircraft/KrAircraftModel.jsx` | 5 animated surfaces + propeller. **Keep** |
| Terrain | `src/environment/RealTerrain.jsx` | Terrarium + NAIP, datum-corrected to 1.91 m. **Do not touch** |
| Test bridge | `src/devtools/FlightTestBridge.jsx` | Dev-only, verified absent from `dist/`. **Keep** |
| Autonomous testing | `scripts/flight-test/` | Closed-loop PID pilot, route nav, safety monitor, video. **Keep — this already satisfies much of Section 18** |

**Assessment: no architectural rewrite is required.** Every rule in Section 1 of
the brief is already enforced by the existing design.

---

## 2. Aircraft configuration assessment — the central gap

### 2.1 What is loaded today

Established in the previous audit: `public/aircraft-configs/aircraft/c172p/c172p.xml`
declares `<fdm_config name="c172"> <description>Cessna C-172</description>`,
author "Unknown", 2002. Engine `eng_io320` — **Lycoming IO-320, 320 in³**.

### 2.2 Gap against the 172S

| Item | Cessna 172S (target) | Currently loaded | Verdict |
| --- | --- | --- | --- |
| Engine | Lycoming **IO-360-L2A** | `eng_io320` IO-320 | ❌ Wrong displacement |
| Power | **180 hp** @ 2700 rpm | 320 in³ IO-320 (~160 hp) | ❌ Underpowered |
| Induction | Fuel injected | Fuel injected | ✅ Correct family |
| Propeller | McCauley fixed-pitch, ~76 in | `prop_75in2f`, 75 in 2-blade fixed | ✅ Close |
| Fuel | 56 US gal total (53 usable) | 2 × 185 lb ≈ **61.7 gal** | ❌ Too much |
| Empty weight | ~1663–1680 lb | **1500 lb** | ❌ Too light |
| MTOW | 2550 lb | not declared | ⚠ Verify |
| Gear | Fixed tricycle | Fixed tricycle | ✅ |
| Flaps | Electric, 0/10/20/30° | 0–1 norm, 4 detents in UI | ✅ Geometry OK, actuation not modelled |

### 2.3 A much better candidate is already in the repository

`research/JSBSim/aircraft/` contains **`c172p`, `c172r`, `c172x`, `c182`**.
Inspected:

**`c172r` + `engIO360C`** — `research/JSBSim/aircraft/c172r/c172r.xml`:

```xml
<description> Cessna C-172r </description>
<wingspan unit="FT"> 36.1 </wingspan>
<emptywt unit="LBS"> 1620 </emptywt>
<engine file="engIO360C">
  <thruster file="prop_Clark_Y7570">
<tank type="FUEL"> × 2, <capacity unit="LBS"> 168 </capacity>
```

`research/JSBSim/engine/engIO360C.xml`:

```xml
<piston_engine name="IO360C">
  <maxmp unit="INHG">   28.5 </maxmp>
  <displacement unit="IN3"> 360.0 </displacement>
  <maxhp>  180.0 </maxhp>
  <maxrpm> 2700.0 </maxrpm>
```

Comparison against the 172S target:

| Item | 172S target | `c172r` candidate | Current `c172p` |
| --- | --- | --- | --- |
| Engine displacement | 360 in³ | **360 in³** ✅ | 320 in³ ❌ |
| Rated power | 180 hp | **180 hp** ✅ | ~160 hp ❌ |
| Fuel injected | yes | yes ✅ | yes ✅ |
| Fuel capacity | 56 gal | 2 × 168 lb = **56 gal** ✅ | 61.7 gal ❌ |
| Empty weight | ~1670 lb | **1620 lb** ✅ (−3%) | 1500 lb ❌ (−10%) |
| Wingspan | 36 ft 1 in | **36.1 ft** ✅ | 35.8 ft |

**Finding 2-1 — `c172r` with `engIO360C` is a substantially better 172S base
than the config we are running, and it is already on disk under a licence we
already comply with (JSBSim, LGPL-2.1).**

### 2.4 The compatibility finding that makes this low-risk

`c172r` declares **identical landing-gear contact points and eyepoint** to
`c172p`:

```
NOSE      x −6.8    LEFT_MAIN x 58.2, y −43    RIGHT_MAIN x 58.2, y +43
EYEPOINT  x 37, y 0, z 48
```

These are precisely the values `src/aircraft/geometry.js` was derived from and
that `verify-kr-exterior.mjs` checks (main tyres at −1.0 cm, nose float 7.5 cm),
and that `KrCockpit.jsx` uses to place the pilot's eye.

**Finding 2-2 — swapping to `c172r` should not disturb gear alignment, cockpit
eyepoint, or the exterior model placement.** This must still be proven by test,
not assumed.

### 2.5 Honest caveats on the candidate

- `README.c172r` says *"a Cessna 172R with one **160HP** engine"*, while
  `engIO360C.xml` declares `maxhp 180`. The README and the engine file
  disagree. **The 180 hp figure is what the simulation will actually use**, and
  that matches the 172S — but the discrepancy must be recorded, not glossed.
  The README also asks *"Could someone with access to a POH check these?"* —
  this config is **not POH-validated by its own authors.**
- It is a 172**R** config, not a 172**S**. The R and S share the IO-360-L2A
  airframe; the S is the 180 hp / 2550 lb version. Calling it a 172S without
  adjusting weights would repeat exactly the mislabelling this audit exists to
  correct.
- Propeller differs (`prop_Clark_Y7570` vs our `prop_75in2f`). Needs comparison.
- `c172r` still declares only **four FCS channels** (Pitch, Roll, Yaw, Flaps) —
  see §5.

### 2.6 `c172x` — rejected

`<fdm_config name="Cessna C-172 Skyhawk II">`, *"Models a 1982 Cessna 172P"*,
engine `eng_io320`. It has richer FCS channels (`Heading`, `Fuel volume`,
`Automatic Mixture Control`) but it is explicitly a **172P with the wrong
engine**. Useful as a *reference for how JSBSim models a fuel system*, not as a
base aircraft.

---

## 3. Cockpit and avionics assessment

### 3.1 What is already correct for the 172S

| Item | Status |
| --- | --- |
| G1000-style PFD | **Built and live.** Horizon, pitch ladder, bank scale + pointer, IAS tape, ALT tape, VSI, heading strip, slip/skid. `glassDisplays.js` `drawPfd()` |
| MFD | **Built and live**, but it is an **engine page only** |
| Standby ASI / AI / ALT | **Built and live**, correct for a G1000 panel |
| Panel geometry | **Correct for the target** — it is a G1000 panel |
| Yoke / pedals / quadrant | Present, partly interactive (previous audit §C.2) |

All PFD/MFD graphics are **our own code drawn to canvas**. No Garmin artwork,
fonts or software is used, which satisfies rule 11.

### 3.2 Gaps against the brief's §7 PFD list

| Required | Status |
| --- | --- |
| Artificial horizon, pitch ladder, bank, roll | ✅ |
| Airspeed tape, altitude tape, VSI | ✅ |
| Heading indication, slip/skid | ✅ |
| Turn-rate indication | ❌ missing |
| Barometric setting | ❌ missing (no baro model) |
| Selected altitude / selected heading (bugs) | ❌ missing |
| Flight director | ❌ missing |
| Navigation information | ❌ missing |

### 3.3 Gaps against §8 MFD

| Required | Status |
| --- | --- |
| Engine indications, fuel info | ✅ on the engine page |
| **Moving map, aircraft position, track** | ❌ **not started** |
| Waypoints, airport/runway info, flight plan, route | ❌ not started |
| Direct-to, bearing/distance, desired track | ❌ not started |

**`src/navigation/` exists but is EMPTY.** There is no navigation database.

Mitigating facts: we already hold verified KHAF data in
`src/environment/airports.js` (OurAirports, CC0), real terrain tiles, and
`scripts/flight-test/controller/GeoNav.js` already implements geodesic
distance, bearing, destination projection and runway-relative along/cross-track.
**A moving map is therefore mostly a rendering task on data and maths we
already have.**

---

## 4. Control-system assessment

### 4.1 What exists

Per the previous audit §D, twelve controls are functional and test-backed.
`axisOwnership.js` already provides claim/release arbitration between the
keyboard, HUD sliders and the 3D yoke.

### 4.2 Gaps against §10 (keyboard) and §11 (gamepad)

| Requirement | Status |
| --- | --- |
| Simultaneous keys | ✅ already works (`useKeyboardControls.js` holds a key **set**) |
| Frame-rate independent | ✅ uses `dt` |
| Proportional / smoothed | ⚠ **partial** — ramps toward full deflection; effectively bang-bang at the limits |
| Configurable mapping | ❌ `KEY_BINDINGS` is a hard-coded constant |
| Key coverage | ❌ **only 11 keys.** No mixture, magneto, master, avionics, lights, parking-brake or pause key |
| On-screen key reference | ⚠ partial (`CockpitHints`) |
| **Gamepad API** | ❌ **not present anywhere.** `grep getGamepads` → no matches |
| Single authoritative control state | ⚠ `simulation.controls` is authoritative, but `useSimStore.controls` duplicates some values — a real risk of the "separate conflicting values" the brief forbids |

**Finding 4-1 — the brief's proposed binding for `T` (trim nose-up) collides
with the existing terrain-toggle key, and `1/2/3/4` need checking.** Bindings
must be reconciled, not blindly applied — the brief says as much.

---

## 5. Engine and aircraft-systems gap analysis

### 5.1 The hard constraint

Neither `c172p` nor `c172r` declares anything beyond four FCS channels. **No
JSBSim stock C-172 config models an electrical system, fuel selector, lighting,
avionics power, pitot heat or circuit breakers.**

So for brief §6, the honest options are:

- **(a) Build a separate, documented aircraft-systems model** that owns
  electrical/fuel/lighting state and gates JSBSim inputs. The brief explicitly
  permits this (§14: *"design a separate, documented aircraft-system model that
  integrates with JSBSim"*).
- **(b) Extend the JSBSim config** with `<system>` definitions.
- **(c) Adopt FlightGear's systems** — but those are Nasal scripts, not JSBSim,
  and are **GPL-2.0** (see previous audit §F.2).

**Recommendation: (a).** It keeps JSBSim authoritative for flight dynamics,
keeps our licence position unchanged, and is directly testable.

### 5.2 Engine start — current implementation is a shortcut

`controlBindings.js` `runStartSequence()` currently performs the whole start.
The brief (§5.1) explicitly requires the pilot to crank, observe, and release
the starter. **This is a real gap**, though the underlying properties
(`propulsion/magneto_cmd`, `propulsion/starter_cmd`,
`propulsion/engine[0]/set-running`) are already wired and verified.

### 5.3 Parameters available vs required (§5.3)

| Required | Available |
| --- | --- |
| RPM, MAP, fuel flow, oil pressure, fuel quantity | ✅ already in telemetry |
| Oil temperature | ❌ **JSBSim returns constant 0** — currently declared "not modelled" on the MFD, which is the correct behaviour |
| CHT / EGT | ⚠ EGT referenced in `verify-instruments.mjs` (764 °C) — needs confirming for the new config |
| Electrical voltage / current | ❌ not modelled — requires §5.1(a) |
| Engine faults | ❌ not modelled |

---

## 6. Recommended implementation sequence

Each step is independently verifiable and preserves what works.

| # | Milestone | Risk | Gate |
| --- | --- | --- | --- |
| **1** | **Isolated 172S candidate config** — copy `c172r` + `engIO360C` to a candidate path, adjust empty weight/MTOW toward 172S figures, load it **behind a flag**, never as production | Medium — isolated | Full regression suite green on BOTH configs |
| **2** | **Performance validation** of the candidate against POH figures (takeoff roll, climb, cruise, stall, fuel burn). Produce `c172s-aircraft-configuration-verification.md` | Low | Documented deltas |
| **3** | **Promote** the candidate only after 1–2 pass | Medium | Approval gate |
| **4** | **Unified input manager** — single control state; fold `useSimStore.controls` duplication into it; configurable key map; full key coverage | Low | `verify-axis-controls.mjs` + new sync test |
| **5** | **Gamepad support** via the browser Gamepad API (free, no dependency) with dead zones, curves, inversion | Low | New test |
| **6** | **Complete cockpit interactivity** — pedals, flap lever, trim wheel, 4-position magneto, remaining switches (visual-only until their systems exist, and *labelled as such*) | Low | Extend `verify-kr-controls.mjs` |
| **7** | **Aircraft-systems model** — electrical, then fuel selector, then lighting | **High** | New system tests + regression |
| **8** | **Realistic start/shutdown** using the systems model | Medium | Test A |
| **9** | **PFD completion** — turn rate, baro, altitude/heading bugs | Low | Extend instrument tests |
| **10** | **MFD moving map** reusing `GeoNav.js` + `airports.js` | Medium | New test |
| **11** | **Failures** (§17) behind a test mode | Medium | Controlled scenarios |

---

## 7. Risks and dependencies

| Risk | Severity | Mitigation |
| --- | --- | --- |
| Swapping the FDM breaks gear alignment / eyepoint | **High** | Finding 2-2 says contact points and eyepoint are identical; **prove with `verify-kr-exterior.mjs` before promoting** |
| Swapping the FDM invalidates the flight-test baseline | **High** | Keep both configs loadable; re-baseline `flight-test.mjs` deliberately |
| `c172r` is not POH-validated by its authors | **Medium** | Milestone 2 exists precisely to measure it against published 172S figures and document deltas |
| Calling an R config an "S" repeats the mislabelling this audit found | **Medium** | Adjust weights; document exactly what differs; never claim more fidelity than measured |
| Systems model becomes "fake switches" | **High** | Each system ships with explicit state, inputs, outputs and tests, or the switch is labelled non-functional |
| Dual control state (`simulation.controls` vs `useSimStore.controls`) diverging | **Medium** | Milestone 4 collapses this |
| Adding interactive parts without registering them in `krParts.js` | **High** | They would be merged into the static batch and silently stop working. Registry is the authority |
| New input device fighting existing ones | **Medium** | Must claim its axis in `axisOwnership.js` |
| Rendering cost of a moving map | **Medium** | Cockpit is already only ~40 FPS headless; reuse the rate-limiting in `redrawRate.js` |
| GPL contamination if FlightGear assets are adopted | **Medium** | Not required by this plan; avoid |

---

## 8. Phase 0 answers

1. **Current architecture** — sound, no rewrite needed. Worker/telemetry/ownership/registry patterns already satisfy the brief's architectural rules.
2. **Aircraft configuration** — **wrong engine for the target.** Running an IO-320; the 172S needs an IO-360-L2A. A better base (`c172r` + `engIO360C`, 360 in³, 180 hp, 56 gal, 1620 lb) is already on disk and shares our gear geometry and eyepoint.
3. **Cockpit and avionics** — the glass panel is now **correct** for the target. PFD is largely complete; MFD is engine-only; **no moving map, no navigation database**.
4. **Control system** — 12 controls functional; ownership arbitration exists; **no gamepad**, key coverage thin, mapping hard-coded, and a duplicated control-state path to collapse.
5. **Engine and systems** — start sequence is a shortcut; no electrical, fuel-selector, lighting or avionics modelling exists in any stock JSBSim C-172. A separate documented systems model is the honest route.
6. **Sequence** — §6 above, gated so the FDM swap is proven in isolation before promotion.
7. **Risks** — §7 above; the two that matter most are the FDM swap invalidating verified alignment/baselines, and systems work degenerating into decorative switches.

---

## 9. Approval required before Phase 1

The brief asks that a change which could break existing functionality be
isolated and approved first. **Replacing the flight model is exactly that.**

Proposed, pending approval:

> Create an **isolated candidate** at
> `public/aircraft-configs/aircraft/c172s/` from `c172r` + `engIO360C`, with
> 172S weights, loadable behind a flag. Run the full regression suite against
> **both** configurations. Report measured deltas. **Do not promote it to
> production until those results are reviewed.**

No production file is modified by that step.

---

**Status: Phase 0 complete. No implementation performed. Awaiting approval for Phase 1.**
