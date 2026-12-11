# Cockpit Control Mapping — Cessna 172S

> **Reconciled:** `2026-12-11` — Updated for `KeyO` magnetos, Phase D (3D trim wheel/indicator, PFD/MFD updates), Phase E (`1–9`, `;/'`, `,/.`, `-/=`, `K`, `[/]`), four-zone HUD, and [`FEATURE_CAPABILITY_MATRIX.md`](../../FEATURE_CAPABILITY_MATRIX.md).

How the aircraft is operated, and the honest status of every control.

**Status key**

| | Meaning |
| --- | --- |
| 🟢 **FUNCTIONAL** | Operable, changes a simulation variable, verified by an automated test |
| 🟡 **VISUAL ONLY** | Renders or moves, but is not connected to a simulation variable |
| ⚪ **NOT IMPLEMENTED** | Absent. The reason is stated |

---

## 1. Input architecture

```
keyboard ─┐
          ├─> InputManager ──> aircraftControls ──> JSBSim worker (authoritative)
mouse ────┘   (controls/)      (the ONE owner)  └─> useSimStore (render mirror)
                                                       │
                       telemetry <───────────────────── JSBSim
                           │
                           └──> 3D cockpit, instruments, exterior
```

**Mostly single write path.** Almost everything goes through [`src/controls/aircraftControls.js`](../../src/controls/aircraftControls.js); the store is a downstream mirror and is never read back as truth. *(Two known exceptions remain in code: `ControlStrip.jsx:46-49` and `KrControls.jsx:213-217` parking brake still call `setControl` + `simulation.setControls` directly — tracked as [`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](../../KNOWN_ISSUES_AND_TECHNICAL_DEBT.md) `D4`.)*

**The cockpit does not read commands.** It animates from TELEMETRY — what
JSBSim reports back. A command is a request; the cockpit shows the answer. A
rate-limited or refused input is therefore visible rather than hidden.

Mouse clicks call the same `aircraftControls` functions the keyboard calls, so
the two devices cannot disagree.

Gamepad is **not implemented**. The architecture is ready for one: a new device
claims axes through `controls/axisOwnership.js` and writes through
`aircraftControls`, exactly as the keyboard does.

---

## 2. Keyboard — all 🟢 FUNCTIONAL

Configured in [`src/controls/keyBindings.js`](../../src/controls/keyBindings.js).
The in-app reference is generated from that file, so the help and the behaviour
cannot drift apart.

### Continuous — proportional, a tap is a small input and a hold is a large one

| Key | Control | Behaviour |
| --- | --- | --- |
| **W / S** | Elevator — nose down / up | Spring-loaded, returns to neutral |
| **A / D** | Aileron — left / right | Spring-loaded |
| **Q / E** | Rudder — left / right | Spring-loaded |
| **↑ / ↓** | Throttle | Holds position |
| **Shift + ↑ / ↓** | Mixture rich / lean | Holds position |
| **R / F** | Elevator trim nose up / down | Holds position |

All axes work **simultaneously** — verified.

### Momentary — active while held

| Key | Control |
| --- | --- |
| **B** | Toe brakes |
| **I** | Ignition START — cranks while held, springs back on release |

### One-shot — fires once per press

| Key | Action |
| --- | --- |
| **G** | Flaps 0° → 10° → 20° → 30° → 0° |
| **P** | Parking brake |
| **Space** | Pause / resume |
| **M** | Battery master |
| **V** | Avionics master |
| **N** | Fuel selector BOTH → L → R → OFF |
| **O** | Magnetos OFF → R → L → BOTH (`KeyO`, added `2026-12-11`) |
| **C** | Camera view |
| **J** instruments · **H** hide HUD · **T** terrain · **Shift+R** reset · **`** debug | |
| **; / '** | Altimeter baro down / up (`avionicsState.js`) |
| **, / .** | Heading bug left / right |
| **- / =** | Altitude bug down / up 100 ft |
| **K** | Flight director arm / disarm |
| **`[` / `]`** | MFD map range in / out *(Known Issue `D1`: currently collides with `CameraRig.jsx` yaw glance)* |
| **1–3 / 4–6** | COM1 / NAV1 standby tune & transfer |
| **7 / 8 / 9** | XPDR mode / Direct-To nearest / Cancel Direct-To |

### Conflicts resolved

| Key | Was | Now |
| --- | --- | --- |
| F | cycle flaps | trim nose down (flaps moved to G) |
| P | pause | parking brake |
| Space | parking brake | pause |
| Shift / Ctrl | throttle | moved to the arrows, freeing Shift as a modifier |
| `,` `.` | trim | replaced by R / F |
| **T** | terrain | **unchanged** — trim went to R/F precisely so T kept working |

---

## 3. Mouse — single click, no dragging required

Continuous controls are keyboard-driven because a mouse can only do one thing
at a time and flying needs several at once. Every mouse control below is a
discrete click with a hover highlight and a label.

| Control | Status | Effect |
| --- | --- | --- |
| Battery master rocker | 🟢 | Energises the bus; gates the starter and the avionics |
| Alternator rocker | 🟢 | Charges the battery above 1000 RPM |
| Avionics master rocker | 🟢 | Powers the G1000 bus |
| Fuel selector rotary | 🟢 | OFF starves the engine (limits in §4) |
| Magneto rotary & **`O`** key | 🟢 | `propulsion/magneto_cmd` — OFF / R / L / BOTH |
| Parking brake handle | 🟢 | Brake commands |
| Ignition key | 🟢 | Runs the full start sequence |
| HUD throttle / mixture / flaps / brake / engine | 🟢 | The same control state as the keyboard |

The 3D yoke and the quadrant plungers remain draggable from earlier phases, but
dragging is no longer required for anything.

---

## 4. Cockpit control inventory

### Primary flight controls

| Control | Status | Evidence |
| --- | --- | --- |
| Yoke — pitch | 🟢 | Moves 168 mm under keyboard pitch; drives `fcs/elevator-cmd-norm` |
| Yoke — roll | 🟢 | Rotates 0.77 rad under keyboard roll |
| Rudder pedals | 🟢 | Animate from `T.RUDDER_POS` |
| Elevator trim | 🟢 | `fcs/pitch-trim-cmd-norm`, holds position. 3D trim wheel (`Cylinder.158`, `2.5` turns) & indicator (`Cube.116`) animated in Phase D (`KrLive.jsx`) |
| Throttle | 🟢 | Plunger + keyboard + HUD |
| Mixture | 🟢 | Plunger + keyboard + HUD |
| Flap lever | 🟢 | Detents on G and in the HUD; the **surface travels over seconds**, verified not to teleport |
| Parking brake | 🟢 | Click or P |
| Toe brakes | 🟢 | B; brakes the aircraft to a stop in the flight test |
| Propeller lever (blue) | ⚪ | **Not applicable** — fixed-pitch propeller. The asset has one; a real 172S does not |

### Engine start

| Step | Status |
| --- | --- |
| Master on → bus energised | 🟢 |
| Fuel valve open | 🟢 |
| Mixture rich, magnetos BOTH, throttle cracked | 🟢 |
| Crank (hold **I**) | 🟢 |
| Engine catches — **JSBSim decides** | 🟢 |
| Starter released | 🟢 |
| Shutdown via mixture cutoff or fuel OFF | 🟢 |

RPM is never written directly. Verified: with the master OFF, six seconds of
cranking produces **0 RPM**; with it ON, the same crank starts the engine.

### Electrical

| Control | Status |
| --- | --- |
| Battery master | 🟢 Gates the starter and the avionics; bus volts and amps in telemetry |
| Alternator | 🟢 Charges above 1000 RPM |
| Avionics master | 🟢 Powers the G1000 bus |
| Ammeter / voltmeter | 🟢 Drawn live on MFD engine strip (Phase D `glassDisplays.js`) alongside Battery SOC |
| Circuit breakers | ⚪ No per-circuit loads modelled |

### Fuel

| Control | Status |
| --- | --- |
| Fuel selector OFF | 🟢 Starves the engine |
| Fuel quantity per tank | 🟢 `T.FUEL_L` / `T.FUEL_R`, live |
| Fuel consumption and flow | 🟢 On the MFD |
| Selector LEFT / RIGHT | 🟡 **Position is reported but does not change which tank drains** — JSBSim's tank-to-engine feed is fixed in the aircraft XML and is not writable at runtime |
| Auxiliary fuel pump | ⚪ Not fitted to a 172S — gravity feed |

### Not implemented, and why

| Control | Reason |
| --- | --- |
| Landing / taxi / nav / strobe / beacon lights | No electrical loads or light sources modelled |
| Cabin lighting | As above |
| Pitot heat | No pitot-icing model, so nothing to heat |
| Transponder | Phase E (`radioState.js`) implements octal squawk + 4 modes on PFD; **no ATC/radar interrogation** |
| Circuit breakers | No per-circuit loads |
| Cabin heat / vent / defrost | No cabin thermal model |
| Static source | No static-blockage model |

Each of these would be a switch that changes a label and nothing else. The
project rule is that a cockpit control must change a simulation variable.

---

## 5. Instruments

All 🟢 and verified against telemetry by `scripts/verify-instruments.mjs`
(15/15): airspeed, attitude, altitude, vertical speed, heading, slip/skid, RPM,
manifold pressure, fuel quantity and flow, oil pressure, EGT, flap position.

| Exception | Status |
| --- | --- |
| Oil temperature | ⚪ JSBSim's c172 returns a constant 0. The MFD **says so** rather than drawing a plausible needle |
| Bus volts / amps & SOC | 🟢 Drawn live on MFD engine strip (Phase D) |
| Trim position | 🟢 3D wheel & indicator animated in `KrLive.jsx` (travel `0.045` is visual estimate, not POH-calibrated) |

---

## 6. Test results

`scripts/verify-phase2-controls.mjs` — **24/24 passed**. Every check drives real
keyboard events and real mouse clicks; none writes telemetry directly.

```
W/S/A/D/Q/E each drive their axis in the correct direction
Pitch, roll and rudder all respond AT THE SAME TIME
All three return to neutral on release
Input is proportional to hold time — 120 ms -> 0.029, 900 ms -> 0.620
Losing window focus does not leave a control deflected
Throttle moves with ArrowUp and HOLDS position
Shift + ArrowDown leans the MIXTURE, not the throttle
R/F trim, and it holds
G cycles the flaps through all four detents — 0.333 -> 0.667 -> 1 -> 0
Flap SURFACE travels toward the detent (not teleporting)
With the MASTER OFF the starter will not turn the engine — 0 RPM
With the MASTER ON the same crank starts the engine — 843 RPM
Fuel selector OFF starves a running engine — 843 -> 0 RPM
Keyboard pitch moves the 3D yoke — 168 mm
Keyboard roll rotates the 3D yoke — 0.77 rad
Clicking in the cockpit does not move the head-look camera
Keyboard still flies the aircraft after a cockpit click
```

Regression, all unchanged and passing: `verify-instruments` 15/15,
`verify-kr-controls`, `verify-kr-exterior`, `verify-axis-controls`,
`check-kr-cockpit`, and the full `flight-test.mjs` flight.

---

## 7. Known limitations

1. **Fuel LEFT/RIGHT does not select a tank** — §4.
2. **Bracket `[` / `]` collision** — zooms MFD while also turning cockpit glance yaw (`CameraRig.jsx`).
3. **Phase F systems** (lights, pitot heat, breakers, cabin heat/alt static), differential toe brakes, and **Gamepad** not implemented.
4. **Climb is 32% below the POH** — inherited engine power delivery; see
   `docs/research/c172s-phase1c-drag-calibration.md`.
5. *(Closed on `2026-12-11`)* Keyboard magnetos (`KeyO`), Phase D 3D trim wheel & MFD volts/amps, and Phase E XPDR state are now implemented.
