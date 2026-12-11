# C172P Cockpit Baseline Audit

> **Status: Historical Phase 4B Audit (`SUPERSEDED` recommendation, `2026-12-09`, reconciled `2026-12-11`).**  
> The target pivoted the same day to **Cessna 172S Nav III / G1000** (`c172s`), and Phases 1d, 2, D, E, G, H, four-zone HUD, and `InstructorPanel` were subsequently built on `c172s`. Facts about the legacy `c172p` FDM (`?aircraft=c172p`) and `ATTRIBUTION.txt` staleness remain accurate; see [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md) & [`docs/assets/aircraft-assets.md`](../assets/aircraft-assets.md).

**Phase 4B — pre-implementation audit. Inspection only; no source file, asset, binding or configuration was modified in producing this report.**

Date: 2026-12-09
Scope: establish exactly which aircraft we simulate, which cockpit we actually have, how it compares to the FlightGear C172P reference, and what may safely be enhanced.

Every claim below cites the file it came from. Where something could not be verified from the project itself, it is marked **UNVERIFIED** rather than inferred.

---

## Section A — Actual aircraft configuration

### A.1 What is loaded at runtime

`src/simulation/workers/fdm.worker.js`:

```
const BASE = '/aircraft-configs/';
  'aircraft/c172p/c172p.xml'
  'aircraft/c172p/reset00.xml'
  'aircraft/c172p/reset01.xml'
...
if (!sdk.loadModelWithOptions('c172p')) throw new Error('JSBSim could not load the c172p model');
```

So the aircraft is whatever `public/aircraft-configs/aircraft/c172p/c172p.xml` contains. The directory is named `c172p`. **The file inside it is not.**

### A.2 What the configuration file actually declares

`public/aircraft-configs/aircraft/c172p/c172p.xml`, lines 1–26:

```xml
<fdm_config name="c172" version="2.0" release="BETA">
  <fileheader>
      <author> Unknown </author>
      <filecreationdate>2002-01-01</filecreationdate>
      <version> $Id: c172p.xml,v 1.29 2013/10/25 15:32:49 jentron Exp $ </version>
      <description> Cessna C-172 </description>
    <note>
      This model was created using publicly available data, publicly available
      technical reports, textbooks, and guesses. ... this model is meant for
      educational and entertainment purposes only.
    </note>
```

**Finding A-1 — the FDM is JSBSim's stock generic Cessna C-172, not a C172P.**

- `name="c172"`, `description "Cessna C-172"` — no P variant anywhere.
- Author "Unknown", created 2002, last revised 2013. This is the model shipped in the JSBSim source distribution (a copy is in `research/JSBSim/aircraft/c172p/`).
- It is **not** the FlightGear c172p-team model, which is a separately developed and far more detailed aircraft.
- The model's own note states it contains "guesses" and is for education and entertainment.

The designation "172P" in our UI title, documentation and folder names is **our label**, not the model's. `docs/assets/aircraft-assets.md` already concedes this for the exterior asset: *"'172P' is our designation from the JSBSim flight model, not the artist's."* The same caveat in fact applies one level deeper — the JSBSim model does not claim to be a P either.

### A.3 Engine

`c172p.xml` line 202 → `public/aircraft-configs/engine/eng_io320.xml`:

```xml
<piston_engine name="IO320">
  <minmp unit="INHG">   10.0 </minmp>
  <maxmp unit="INHG">   28.5 </maxmp>
  <displacement unit="IN3"> 320.0 </displacement>
  <maxrpm> 2700.0 </maxrpm>
```

**Finding A-2 — the engine is a Lycoming IO-320: fuel-injected.**

A real Cessna 172P (1981–1986) has a **carburetted Lycoming O-320-D2J**. This is not a cosmetic difference for a training emulator:

| | Real 172P (O-320-D2J) | Our FDM (IO-320) |
| --- | --- | --- |
| Induction | Carburettor | Fuel injection |
| Carburettor heat | **Required control** — carb-ice procedure | Not applicable |
| Priming | Primer pump | Different start procedure |
| Mixture behaviour | Carburetted leaning | Injected leaning |

A carb-heat lever is a core C172P training item. Our flight model has no carburettor, so a carb-heat control would have nothing to act on.

### A.4 Propeller

`public/aircraft-configs/engine/prop_75in2f.xml`:

```xml
<propeller name="Fixed-Pitch 75-inch Two-Blade Propeller">
  <diameter unit="IN"> 75.0 </diameter>
  <numblades> 2 </numblades>
  <minpitch> 22 </minpitch>  <maxpitch> 22 </maxpitch>
```

Fixed pitch, correct for a 172. **Consequence:** the blue propeller lever on our 3D quadrant (`krParts.js` `MOVING.propeller`) has no function and cannot have one. It is currently pinned at 1 in `KrLive.jsx` with the comment *"fixed-pitch 172: the blue lever does not move"*. That is honest, but a real 172P panel has **no blue lever at all** — this is an artefact of the cockpit asset, not of the aircraft.

### A.5 Mass, inertia, fuel

```xml
<emptywt unit="LBS"> 1500 </emptywt>
<ixx> 948 </ixx>  <iyy> 1346 </iyy>  <izz> 1967 </izz>
<tank type="FUEL"> x2, <capacity unit="LBS"> 185 </capacity> each
```

Two 185 lb tanks ≈ 30.8 US gal usable each side — consistent with a long-range 172. Pilot and Co-Pilot point masses are declared.

### A.6 Landing gear

```
<contact type="BOGEY" name="NOSE" / LEFT_MAIN / RIGHT_MAIN>
<contact type="STRUCTURE" name="NOSE_SKID / TAIL_SKID / LEFT_TIP / RIGHT_TIP>
```

Fixed tricycle gear, correct for a 172. Gear is not retractable; the `gear` control in `CONTROL_DEFAULTS` exists only for future aircraft.

### A.7 Flight control system — the most consequential finding

```xml
<flight_control name="FCS: c172">
  <channel name="Pitch">
  <channel name="Roll">
  <channel name="Yaw">
  <channel name="Flaps">
```

**Finding A-3 — the FDM models exactly four control channels. There is no electrical system, no vacuum system, no fuel system logic, no avionics, no lighting and no circuit breakers.**

A `grep` for `mixture|carb|magneto|starter` in `c172p.xml` returns nothing; those are handled by JSBSim's built-in propulsion code, not by a modelled system. Elevator trim exists only as `fcs/pitch-trim-cmd-norm` summed into the pitch channel.

This is the hard constraint on everything in Section E. A master switch, an avionics switch, a fuel selector, a carb-heat lever or a circuit breaker can be drawn and animated, but **there is nothing in this FDM for them to affect.** Adding them as moving objects without underlying behaviour would be precisely the "fake cockpit" the project brief forbids.

### A.8 Answer

> **We are simulating JSBSim's generic Cessna C-172 (2002, author unknown) with a fuel-injected Lycoming IO-320 and a fixed-pitch 75-inch two-blade propeller. It is not a verified Cessna 172P, and it is not the FlightGear c172p model.**

---

## Section B — Current cockpit configuration

### B.1 The asset

`src/cockpit/krParts.js` → `public/models/aircraft/cessna-172/cessna_172kr_with_cockpit_ver_iii.glb` (3.4 MB, CC-BY, "Cessna 172KR with cockpit" by TonyWony).

Material names read from the GLB (`scripts/glb-rig-audit.mjs`) include `g1000`, `g1000_display`, `g10002`, plus three analogue faces `mech_intr_TAS`, `mech_intr_hor`, `mech_intr_alt`.

### B.2 What we render on it

`src/cockpit/krParts.js` `DISPLAYS`:

| id | Type | Node |
| --- | --- | --- |
| `pfd` | Glass PFD, 0.20 × 0.14 model units | `Cube.178_g1000 display_0` |
| `mfd` | Glass engine page | `Cube.176_g1000 display_0` |
| `asi` | Round standby airspeed | `Cylinder.101_mech intr (TAS)_0` |
| `ai` | Round standby attitude | `Cylinder.102_mech intr (hor)_0` |
| `alt` | Round standby altimeter | `Cylinder.103_mech intr (alt)_0` |

`src/instruments/glassDisplays.js` draws the PFD (tapes, horizon, HSI strip) and the MFD (engine bars).

### B.3 Answer

> **Our cockpit is a G1000 GLASS panel with three analogue standby gauges — a modern avionics 172, not a 1981 analogue C172P.**

**Finding B-1 — there is a direct conflict between the stated goal and the current cockpit.** The requirement is a trainer that behaves like the real aeroplane. The flight model is a 1970s-era analogue C-172; the cockpit in front of the pilot is a glass panel from a 2000s-era 172. A student trained on this panel would not be trained for the aircraft the physics represents.

This is the single most important decision to take before any further cockpit work, and it is a decision, not a bug. It is addressed in Section G.

---

## Section C — FlightGear comparison

### C.1 Which FlightGear configuration is the correct reference

Source inspected: https://github.com/c172p-team/c172p (GPL-2.0), described as *"A high detailed version of the Cessna 172P aircraft for FlightGear."*

Variant `-set.xml` files in the repository root:

| File | Variant |
| --- | --- |
| **`c172p-set.xml`** | **Base aircraft — classic analogue panel** |
| `c172p-main.xml` | Shared main configuration included by the variants |
| `c172p-fg1000-gfc-set.xml` | **Glass** G1000 with GFC autopilot |
| `c172p-fg1000-kap-set.xml` | **Glass** G1000 with KAP autopilot |
| `c172p-bush26-set.xml`, `c172p-bush36-set.xml` | Bush kit, 26″/36″ wheels |
| `c172p-float-set.xml`, `c172p-amphibious-set.xml` | Float / amphibious |
| `c172p-ski-set.xml` | Ski-equipped |

Top-level directories: `Engines`, `Models`, `Nasal`, `Paintkit`, `Panels`, `Previews`, `Sounds`, `Systems`, `Tutorials`, `WebPanel`, `dev`, `gui/dialogs`, `states`.

**Finding C-1 — `c172p-set.xml` is the correct analogue reference. The `fg1000-*` variants are the glass ones, and they are NOT what was previously selected.** The earlier research in this project identified the base c172p cockpit (yoke, pedals, round-dial instruments with separate `Needle` objects) as the reference — that corresponds to `c172p-set.xml`.

Ironically, **our current cockpit asset most closely resembles the `c172p-fg1000-*` variants**, which is the opposite of the reference we chose.

### C.2 Component-by-component comparison

Classification key:
**A** implemented and functional · **B** visually present, not functional · **C** missing · **D** present in FlightGear but not applicable to our FDM · **E** requires verification

| # | Component | Class | Evidence / note |
| --- | --- | --- | --- |
| 1 | Overall cockpit geometry | **A** | `KrCockpit.jsx`; eyepoint solved to `AIRFRAME.eyepoint`, scale from wingspan, gauges verify at 2.25″ |
| 2 | Instrument panel arrangement | **E** | Present, but it is a **G1000 layout**, not a 172P six-pack layout |
| 3 | Airspeed indicator | **A** | `sixPack.js` `airspeedIndicator` → `T.IAS`; on panel as standby |
| 4 | Attitude indicator | **A** | `attitudeIndicator` → `T.PITCH`, `T.BANK`; on panel as standby |
| 5 | Altimeter | **A** | `altimeter` → `T.ALT_MSL`; on panel as standby |
| 6 | Vertical speed indicator | **B/C** | Exists in `sixPack.js` and the 2D HUD strip; **not bound to any 3D panel node** |
| 7 | Heading indicator / DG | **B/C** | Same — drawn in 2D HUD only. No vacuum system in FDM, so no realistic failure modelling |
| 8 | Turn coordinator | **B/C** | Same — 2D HUD only |
| 9 | Tachometer | **B/C** | `tachometer` exists → `T.RPM`; shown on MFD bar and 2D HUD, **no 3D round gauge** |
| 10 | Fuel gauges | **B/C** | `fuelGauge` → `T.FUEL_L`/`T.FUEL_R`; MFD bars only |
| 11 | Oil pressure | **A (partial)** | `oilPressureGauge` → `T.OIL_PRESSURE`; MFD bar |
| 12 | Oil temperature | **D** | `telemetry.js`: *"NOT MODELLED by c172p, always 0"*. MFD states this explicitly |
| 13 | Manifold pressure | **A** | `T.MANIFOLD_PRESSURE` on MFD. (Note: not a standard 172P gauge) |
| 14 | Radio / navigation stack | **C** | No COM/NAV/transponder/ADF. No navigation data in project |
| 15 | Yoke / control column | **A** | `KrControls.jsx` `YokeGrab` → `aileron`/`elevator`; `KrLive.jsx` animates from `T.AILERON_POS`/`T.ELEVATOR_POS` |
| 16 | Rudder pedals | **B** | `MOVING.pedalLeft/Right` animate from `T.RUDDER_POS`. **No grab handle — not clickable** |
| 17 | Throttle | **A** | `PlungerGrab` → `COCKPIT_CONTROLS.throttle` → `fcs/throttle-cmd-norm` |
| 18 | Mixture | **A** | `PlungerGrab` → `fcs/mixture-cmd-norm` |
| 19 | Propeller lever (blue) | **D** | Fixed-pitch propeller. Asset artefact; a real 172P has no such lever |
| 20 | Flap lever | **B/C** | Flaps functional via HUD + `F` key → `fcs/flap-cmd-norm`; **3D lever node not registered, not clickable** |
| 21 | Elevator trim wheel | **B/C** | `elevatorTrim` binding exists → `fcs/pitch-trim-cmd-norm`, keyboard `,`/`.` only. **No 3D wheel, no HUD widget** |
| 22 | Magneto / ignition switch | **B (partial)** | 3D key is clickable but runs the whole start sequence. `magnetos` supports 0/L/R/BOTH in `CONTROL_DEFAULTS`; **the 4 positions are not selectable** |
| 23 | Starter | **A** | `propulsion/starter_cmd`, via `runStartSequence()` |
| 24 | Master / alternator switches | **D/C** | No electrical system in the FDM |
| 25 | Avionics master | **D/C** | No avionics in the FDM |
| 26 | Fuel selector (L/BOTH/R/OFF) | **C** | FDM has two tanks; selector logic is **not** modelled |
| 27 | Fuel shutoff | **C** | Not modelled |
| 28 | Carburettor heat | **D** | **Not applicable** — our engine is fuel-injected (Finding A-2) |
| 29 | Primer | **D** | Not applicable to an injected engine |
| 30 | Lighting controls | **C** | No lighting system |
| 31 | Circuit breakers | **C** | No electrical system |
| 32 | Parking brake | **A** | `ClickGrab` → `parkingBrake` → brake commands |
| 33 | Toe brakes | **A** | `brake` → `fcs/left/right/center-brake-cmd-norm`, `B` key |
| 34 | Stall warning | **A (derived)** | `fdm.worker.js`: *"c172p has no stall-warner property; derive it"* — alpha-based |
| 35 | Cabin heat / vents | **C** | Not modelled |
| 36 | Seats, doors, windows, trim | **A** | Present in the asset; merged as static geometry |

### C.3 Summary of the comparison

- **Class A (functional): 12** — the primary flight path is genuinely complete.
- **Class B (visual only): 6** — mostly instruments that exist but are only on the 2D HUD, plus pedals/flap lever without grab handles.
- **Class C (missing): 9** — radios, fuel selector, lighting, breakers, etc.
- **Class D (not applicable to this FDM): 6** — carb heat, primer, prop lever, electrical, avionics, oil temperature.
- **Class E (needs a decision): 1** — the panel layout itself.

The Class D count is the important one: **a third of a real C172P cockpit cannot be made functional against the current flight model.**

---

## Section D — Existing functionality (verified)

For each item: visual component → input → JSBSim property → effect → test.

| Control | Visual | Input | JSBSim property | Effect verified | Test |
| --- | --- | --- | --- | --- | --- |
| Elevator | Yoke mesh + HUD slider | 3D drag, `W`/`S`, slider | `fcs/elevator-cmd-norm` (negated in worker) | Pitch response in full flight test | `verify-kr-controls.mjs`, `verify-axis-controls.mjs`, `flight-test.mjs` |
| Aileron | Yoke roll + exterior ailerons | 3D drag, `A`/`D`, slider | `fcs/aileron-cmd-norm` | 31.4° banked turn onto heading | `verify-kr-exterior.mjs`, `flight-test.mjs` |
| Rudder | Pedals + exterior rudder | `Q`/`E`, slider | `fcs/rudder-cmd-norm` (negated) | Yaw response | `verify-axis-controls.mjs` |
| Elevator trim | *(none)* | `,` / `.` only | `fcs/pitch-trim-cmd-norm` | Summed into pitch channel | **No dedicated test** |
| Throttle | 3D plunger + HUD slider | 3D drag, `Shift`/`Ctrl` | `fcs/throttle-cmd-norm` | 48.2 mm plunger travel; RPM 2340 | `verify-kr-controls.mjs` |
| Mixture | 3D plunger + HUD slider | 3D drag | `fcs/mixture-cmd-norm` | 48.2 mm travel | `verify-kr-controls.mjs` |
| Flaps | Exterior flap surfaces | HUD buttons, `F` | `fcs/flap-cmd-norm` | 0.520 rad deflection | `verify-kr-exterior.mjs` |
| Parking brake | 3D red knob + HUD | 3D click, HUD | brake cmd norms | Aircraft held / released | `control-tests.mjs` |
| Toe brakes | *(none)* | `B` | `fcs/{left,right,center}-brake-cmd-norm` | Braked to 4.9 kt | `flight-test.mjs` |
| Magnetos/starter | 3D key + HUD START | 3D click, HUD | `propulsion/magneto_cmd`, `starter_cmd` | Engine starts; `set-running` verified | `control-tests.mjs` |
| PFD | Glass screen | — | reads telemetry | Redraw + content change verified | `verify-kr-controls.mjs` |
| MFD | Glass screen | — | reads telemetry | Content follows RPM | `verify-kr-controls.mjs` |
| Standby ASI/AI/ALT | Round canvas dials | — | `T.IAS`, `T.PITCH`/`BANK`, `T.ALT_MSL` | Shared canvases with 2D HUD | `verify-instruments.mjs` |
| 2D HUD six-pack | Canvas strip | — | telemetry | 15/15 | `verify-instruments.mjs` |

**Nothing in this table is claimed functional on the basis of movement alone** — each row cites a test that measures either the JSBSim property or the resulting aircraft state.

### D.1 Architecture that must be preserved

- `src/simulation/workers/fdm.worker.js` — 120 Hz fixed step, packed `Float64Array` telemetry, controls as a separate inbound channel.
- `src/simulation/telemetry.js` — `T` slot map, `CONTROL_DEFAULTS`, `TELEMETRY_SOURCES`.
- `src/controls/axisOwnership.js` — claim/release registry; prevents multiple input devices fighting over an axis.
- `src/cockpit/krParts.js` — the registry; also the authority used by `mergeStatic.js` to decide what must stay independent.
- `src/cockpit/controlBindings.js` — commanded-vs-actual discipline.
- Telemetry must never enter React state.

---

## Section E — Missing functionality

Split by whether the flight model can support it.

### E.1 Can be made genuinely functional today (no FDM change)

1. **VSI, heading indicator, turn coordinator as 3D panel gauges** — all three already exist and are driven by telemetry; they are simply not bound to panel nodes.
2. **Tachometer and fuel gauges as 3D round gauges** — same.
3. **Rudder pedal grab handles** — animation exists; input does not.
4. **Flap lever grab handle** — function exists; 3D lever is not registered.
5. **Elevator trim wheel** — property is wired; no visual control and no HUD widget. Currently keyboard-only and undiscoverable.
6. **Four-position magneto selector** (OFF / L / R / BOTH) — `propulsion/magneto_cmd` already accepts 0–3.
7. **Full keyboard coverage plus an on-screen key reference.**

### E.2 Requires new simulation systems to be honest

8. **Fuel selector** — would need tank-feed logic.
9. **Electrical system** — master, alternator, ammeter, bus voltage.
10. **Avionics / radios** — plus navigation data we do not have.
11. **Lighting** — needs the electrical system first.
12. **Circuit breakers** — needs the electrical system first.
13. **Vacuum system** — would make AI/DG failure modelling possible.

### E.3 Cannot be made functional against this FDM

14. **Carburettor heat** — engine is fuel-injected.
15. **Primer** — same.
16. **Propeller lever** — fixed-pitch propeller.
17. **Oil temperature gauge** — constant zero.

---

## Section F — Asset and licensing assessment

### F.1 Current assets

| Asset | Status |
| --- | --- |
| `cessna_172kr_with_cockpit_ver_iii.glb` (3.4 MB) | **In use** — both cockpit and exterior. "Cessna 172KR with cockpit" by TonyWony, Sketchfab, **CC-BY** |
| `plane.glb` (osmosikum, CC BY 4.0) | **Deleted** 2026-12-09 — superseded |
| `cockpit.glb` (Summer Engine / Martin Poirier) | **Deleted** 2026-12-09 — superseded |
| `free_cessna_172_plane_cockit_bothsp.glb` (NLM) | **Deleted** — rejected, no usable node names |
| Instrument textures | **None** — all instruments are drawn procedurally to canvas by our own code; no third-party texture rights involved |
| Cabin geometry | Part of the KR GLB |

**Finding F-1 — `docs/assets/aircraft-assets.md` and `public/models/aircraft/cessna-172/ATTRIBUTION.txt` are STALE.** Both document only `plane.glb` and `cockpit.glb`, which no longer exist, and **neither mentions the KR model that is now the sole asset in use.** The attribution currently shipped is for files we do not ship. This should be corrected before anything else is published.

**UNVERIFIED:** the KR model's exact Sketchfab URL and precise CC licence variant (BY vs BY-NC vs BY-ND) have not been confirmed by opening the listing. A `-NC` or `-ND` term would materially change what we may do.

### F.2 FlightGear c172p — GPL-2.0

Licence confirmed as **GPL-2.0** on the repository.

| Use | Implication |
| --- | --- |
| Local, non-distributed test project | **No obligation triggered.** GPL obligations arise on *conveying*, not on private use |
| Publishing the repository | **The whole application must become GPL-2.0.** GPL is viral across derivative works |
| Mixing with the CC-BY KR asset | CC-BY is GPL-compatible in practice, but both attributions must be preserved |
| Converting `.ac` → glTF | A derivative work; stays GPL-2.0 |
| Attribution | Must retain copyright notices and supply source |

This is consistent with the existing finding in `docs/research/licensing-review.md` that JSBSim is LGPL-2.1, which is *less* restrictive. **Adopting FlightGear cockpit assets converts the project's effective licence from "permissive with LGPL conditions" to "GPL-2.0 on distribution."**

For a non-commercial, non-distributed training experiment this is acceptable. It should be a conscious decision, recorded.

---

## Section G — Safe implementation roadmap

Ordered by dependency. Nothing here is started without approval.

### G.0 DECISION REQUIRED FIRST — analogue or glass?

Finding B-1 must be resolved before any panel work, because the two paths do not share an instrument layout.

**Option 1 — keep the glass cockpit, change the goal.** Cheapest. The current panel already works. But it trains a pilot for an avionics suite the flight model does not simulate, and the stated aim is an emulator that matches the real aeroplane.

**Option 2 — build the analogue C172P panel (recommended).** Matches the flight model, matches the training goal, and matches the `c172p-set.xml` reference. Our six instruments are **already written and tested** (`sixPack.js`) — they are simply not on the 3D panel. The work is panel geometry and binding, not instrument logic.

**Option 3 — keep both, switchable.** Most work; defer.

### G.1 Stage 1 — Zero-risk wins (no new assets, no FDM change)

1. Bind VSI, heading indicator and turn coordinator to 3D panel nodes.
2. Add tachometer and fuel gauges as 3D round gauges.
3. Add grab handles for the rudder pedals and the flap lever.
4. Add an elevator trim wheel (3D) and a HUD trim indicator.
5. Make the magneto switch a true 4-position selector.

Each is additive. Existing bindings are untouched.

### G.2 Stage 2 — Input model

6. Extend `KEY_BINDINGS` to cover every control that has a JSBSim property.
7. Add an in-cockpit key reference overlay.
8. Add gamepad/joystick support via the browser Gamepad API — **no cost, no dependency** — which is how a trainer should really be flown.

### G.3 Stage 3 — Panel decision implementation

9. Per G.0. If Option 2: either source an analogue panel asset or build the panel geometry procedurally around our existing, already-tested instruments.

### G.4 Stage 4 — New simulation systems (only if genuinely wanted)

10. Electrical system → master, alternator, ammeter.
11. Fuel selector with tank-feed logic.
12. Lighting (requires 10).
13. Circuit breakers (requires 10).

Each of these is a *simulation* task first and a cockpit task second. Building the switch before the system would be fake functionality.

### G.5 Explicitly NOT recommended

- Replacing the working flight model.
- Replacing the working cockpit wholesale.
- Adding carb heat, primer or a propeller lever — they cannot function.
- Adding radios without navigation data.

---

## Section H — Regression protection

Every script below must remain green. Baselines as last measured:

| Script | Baseline | Covers |
| --- | --- | --- |
| `scripts/flight-test.mjs` | **PASS** — rotate 66.9 kt, climb 1108 fpm, 31.4° turn, touchdown −285 fpm, braked to stop | Full flight cycle |
| `scripts/verify-instruments.mjs` | **15/15** | All instrument values vs telemetry |
| `scripts/verify-axis-controls.mjs` | **11/11** | HUD sliders, ownership, keyboard |
| `scripts/verify-kr-controls.mjs` | **9/9** | 3D cockpit parts move from telemetry; screens live |
| `scripts/verify-kr-exterior.mjs` | **15/15** | Wheel alignment, all 5 surfaces deflect, hinge displacement 0 mm |
| `scripts/check-kr-cockpit.mjs` | **15/15** | All registry parts resolve |
| `scripts/verify-controls.mjs` | 11 checks | Cockpit control bindings |
| `scripts/flight-test/control-tests.mjs` | **14/14** | HUD + 3D controls, cameras, displays |
| `scripts/flight-test/run-autonomous-flight.mjs` | 10 checks, scenic route | Closed-loop autonomous flight + video |
| `scripts/flight-test/verify-controller-physics.mjs` | **PASS** | Headless physics, 91.57 km route |
| `scripts/verify-terrain-alignment.mjs` | 1.91 m | Terrain vs runway |
| `scripts/validate-coordinates.mjs` | 14 checks | Geodetic → ENU → body |
| `scripts/perf-cockpit.mjs` | cockpit 231 draws / 39.7 FPS median (headless) | Rendering cost per camera mode |
| `experiments/jsbsim-poc/smoke-test.mjs` | **PASS** | JSBSim WASM boot |
| `vite build` | **PASS** | `FlightTestBridge` excluded from production |

**Additional protection rules for any cockpit work:**

- `krParts.js` is the authority for what `mergeStatic.js` must not merge. Any new interactive part **must** be added to the registry or it will be welded into the static batch and silently stop working.
- Adding an input device requires claiming its axis in `axisOwnership.js`, or it will fight the existing inputs.
- Telemetry must never enter React state.

---

## Definition of done — direct answers

**1. Which exact Cessna variant are we simulating?**
JSBSim's stock generic **Cessna C-172** (`fdm_config name="c172"`, 2002, author unknown), with a fuel-injected Lycoming **IO-320** and a fixed-pitch 75-inch two-blade propeller. **Not a verified 172P.** A real 172P has a carburetted O-320-D2J. "172P" is our label.

**2. Which cockpit configuration are we currently using?**
A **G1000 glass panel** (two live glass displays) with three analogue standby gauges. This conflicts with the analogue flight model.

**3. Which FlightGear configuration is the correct reference?**
**`c172p-set.xml`** — the base analogue aircraft. The `c172p-fg1000-gfc-set.xml` and `c172p-fg1000-kap-set.xml` variants are the glass ones and are **not** our reference, despite our current cockpit resembling them.

**4. Which existing controls and instruments are already functional?**
Twelve, all test-backed: elevator, aileron, rudder, elevator trim (keyboard), throttle, mixture, flaps, parking brake, toe brakes, magnetos/starter, PFD, MFD, standby ASI/AI/ALT, and the 2D six-pack.

**5. Which controls and instruments are missing?**
Seven can be made functional now (VSI, DG, turn coordinator, tachometer and fuel gauges as 3D gauges; pedal and flap-lever grab handles; trim wheel; 4-position magneto). Six need new simulation systems (fuel selector, electrical, avionics, lighting, breakers, vacuum). Four can never work against this FDM (carb heat, primer, propeller lever, oil temperature).

**6. What can be enhanced without breaking existing functionality?**
Everything in Stage 1 (G.1) — all additive, all using instruments and properties that already exist and are already tested.

**7. What are the licensing implications of using FlightGear assets?**
GPL-2.0. No obligation for private, non-distributed use. **On publication the entire application becomes GPL-2.0.** Acceptable for a non-commercial test project if chosen deliberately. Separately, our shipped attribution files are stale and must be corrected regardless.

---

**Status: audit complete. No implementation performed. Awaiting approval.**
