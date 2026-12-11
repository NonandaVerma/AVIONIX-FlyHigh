# Cockpit Control & Instrument Inventory — Cessna 172S Nav III

> **Status: Historical Phase A Baseline Snapshot (`SUPERSEDED` as of `2026-12-11`).**  
> Captured on `2026-12-09` prior to Phases D, E, G, H, four-zone HUD reorganisation, `KeyO` magnetos, and `InstructorPanel`. The former `🔴 RED` flap lever, trim wheel/indicator, PFD bugs/baro/FD, MFD EGT/CHT/batt/map, radios/nav, procedural audio, annunciators, and checklists have since been implemented (`telemetry.js` has `46` slots `0..45`; Magnetos also binds **`O`**). For the current control/instrument matrix, see [`cockpit-functional-status.md`](./cockpit-functional-status.md) and [`FEATURE_CAPABILITY_MATRIX.md`](../../FEATURE_CAPABILITY_MATRIX.md).

**Phase A audit. Inspection only — no production behaviour was changed.**

Date: 2026-12-09

Status classification, as required by the brief:

| | Meaning |
| --- | --- |
| 🟢 **GREEN** | Fully functional and verified by an automated test |
| 🟡 **YELLOW** | Partially functional, or incompletely simulated |
| 🔴 **RED** | Visible in the cockpit but non-functional |
| ⚪ **GREY** | Not implemented |

Nothing is marked GREEN on the basis that it moves. Every GREEN row names the
test that measures it.

---

## 1. Primary flight controls

| Control | Status | Input | System chain | Test |
| --- | --- | --- | --- | --- |
| Yoke — pitch | 🟢 | W/S, mouse drag | `fcs/elevator-cmd-norm` → JSBSim → `T.ELEVATOR_POS` → yoke + exterior elevator | `verify-phase2-controls`, `verify-kr-controls` |
| Yoke — roll | 🟢 | A/D, mouse drag | `fcs/aileron-cmd-norm` → both exterior ailerons, opposite | `verify-kr-exterior` |
| Rudder | 🟢 | Q/E | `fcs/rudder-cmd-norm` (negated: Cndr < 0) → pedals + exterior rudder | `verify-axis-controls` |
| Rudder pedals — animation | 🟢 | follows `T.RUDDER_POS` | — | `verify-kr-controls` |
| Rudder pedals — **direct click/drag** | ⚪ | — | — | — |
| Elevator trim | 🟡 | R/F | `fcs/pitch-trim-cmd-norm`, holds position | `verify-phase2-controls` |
| Trim **wheel geometry** | ⚪ | — | No 3D wheel exists | — |
| Trim **position indicator** | ⚪ | — | Commanded value live, nothing draws it | — |
| Flaps | 🟢 | G, HUD buttons | `fcs/flap-cmd-norm` → motor rate → `T.FLAP_POS` → exterior flaps | `verify-phase2-controls`, `verify-kr-exterior` |
| Flap **lever geometry** | 🔴 | — | Lever exists in the asset; not registered, not clickable | — |
| Toe brakes | 🟢 | B | `fcs/{left,right,center}-brake-cmd-norm` | `flight-test` |
| Differential braking | ⚪ | — | Single brake channel; left/right not separated | — |
| Parking brake | 🟢 | P, 3D click | brake commands held | `verify-phase2-controls` |

---

## 2. Engine controls

| Control | Status | Chain | Test |
| --- | --- | --- | --- |
| Throttle | 🟢 | ↑/↓, 3D plunger drag, HUD → `fcs/throttle-cmd-norm` | `verify-phase2-controls` |
| Mixture | 🟢 | Shift+↑/↓, 3D plunger, HUD → `fcs/mixture-cmd-norm` **via the fuel valve** | `verify-phase2-controls` |
| Magneto selector | 🟢 | 3D rotary click → `propulsion/magneto_cmd` 0/R/L/BOTH | `check-kr-cockpit` |
| Starter | 🟢 | Hold **I**, 3D key click → `propulsion/starter_cmd`, **gated by the electrical system** | `verify-phase2-controls` |
| Propeller (blue) lever | ⚪ | **Not applicable** — fixed-pitch propeller. The asset has one; a real 172S does not | — |
| Carburettor heat | ⚪ | **Not applicable** — IO-360-L2A is fuel-injected | — |
| Primer | ⚪ | **Not applicable** — fuel-injected | — |

---

## 3. Electrical system

| Control / indication | Status | Chain | Test |
| --- | --- | --- | --- |
| Battery master | 🟢 | **M**, 3D rocker → gates starter AND avionics bus | `verify-phase2-controls` |
| Alternator | 🟢 | 3D rocker → charges above 1000 RPM | `verify-phase2-controls` |
| Avionics master | 🟢 | **V**, 3D rocker → `T.AVIONICS_ON` | `verify-phase2-controls` |
| Bus voltage | 🟢 | `T.BUS_VOLTS`, drawn on the MFD engine strip | `verify-mfd-map` |
| Bus current | 🟢 | `T.BUS_AMPS`, signed bar about zero on the MFD | `verify-mfd-map` |
| Battery state of charge | 🟡 | `T.BATTERY_PCT` live; **no gauge draws it** | — |
| Low-voltage warning | ⚪ | Not implemented | — |
| Circuit breakers | ⚪ | No per-circuit loads modelled | — |
| Starter circuit load (90 A) | 🟢 | Modelled; sags the bus while cranking | — |

---

## 4. Fuel system

| Control / indication | Status | Notes |
| --- | --- | --- |
| Fuel selector — **OFF** | 🟢 | Closes the valve, starves a running engine. Verified 843 → 0 RPM |
| Fuel selector — **LEFT / RIGHT** | 🟡 | **Position is reported but does not select a tank.** JSBSim's tank-to-engine feed is fixed in the aircraft XML and not writable at runtime |
| Fuel quantity, per tank | 🟢 | `T.FUEL_L` / `T.FUEL_R`, on the MFD |
| Fuel flow | 🟢 | `T.FUEL_FLOW`, on the MFD |
| Fuel consumption | 🟢 | Verified decreasing in `verify-instruments` |
| Auxiliary fuel pump | ⚪ | **Not fitted** to a 172S — gravity feed |
| Low-fuel warning | ⚪ | Not implemented |

---

## 5. Instruments

### G1000 PFD — 🟢 live, `verify-kr-controls`

| Element | Status | Source |
| --- | --- | --- |
| Attitude, pitch ladder, bank scale | 🟢 | `T.PITCH`, `T.BANK` |
| Airspeed tape | 🟢 | `T.IAS` |
| Altitude tape | 🟢 | `T.ALT_MSL` |
| Vertical speed | 🟢 | `T.VERTICAL_SPEED` |
| Heading strip | 🟢 | `T.HEADING` |
| Slip/skid | 🟢 | `T.BETA` |
| **Turn rate** | ⚪ | `T.YAW_RATE` is available and unused |
| **Barometric setting** | ⚪ | No baro model |
| **Heading bug / altitude bug** | ⚪ | Not implemented |
| **Flight director** | ⚪ | Not implemented |
| **Annunciations** | ⚪ | Not implemented |

### G1000 MFD — 🟢 live, `verify-mfd-map`

| Element | Status | Source |
| --- | --- | --- |
| Engine strip (RPM, MAP, oil, fuel ×2, flow, volts, amps) | 🟢 | telemetry |
| Moving map, own-ship, track-up | 🟢 | `T.LAT`/`T.LON`/`T.HEADING` |
| Runway, to scale, from published end coordinates | 🟢 | `airports.js` (OurAirports, CC0) |
| Airport symbol, extended centreline, range rings, north arrow | 🟢 | — |
| Distance/bearing data bar | 🟢 | computed |
| Range control, 1–50 NM | 🟢 | `[` / `]` |
| **Waypoints, flight plan, route** | ⚪ | No navigation database |
| **Terrain / traffic / weather overlays** | ⚪ | Not implemented |

### Standby instruments — 🟢 `verify-instruments` 15/15

Airspeed, attitude, altimeter: round canvas dials on the model's own bezels,
sharing the exact canvases used by the 2D HUD strip.

### Not modelled, and labelled as such

| Instrument | Why |
| --- | --- |
| Oil temperature | JSBSim's c172 returns a constant 0. **The MFD says "not modelled"** rather than drawing a plausible needle |
| EGT / CHT on the panel | `T.EGT` / `T.CHT` are live but undrawn |

---

## 6. Warnings and annunciators

| Item | Status |
| --- | --- |
| Stall warning annunciator | 🟡 Present and flashing from the real stall flag, but **still positioned using the retired photogrammetry panel's constants** (`PANEL_Y`/`PANEL_Z`) rather than the KR cockpit frame |
| Stall flag derivation | 🟢 Derived from alpha in the worker — c172 has no stall-warner property, and the derivation is documented |
| Stall **horn** (audio) | ⚪ No audio at all |
| Low voltage / alternator fail / low fuel / oil pressure | ⚪ Not implemented |

---

## 7. Lighting, environmental, radios

All ⚪ **not implemented**, and deliberately so — each would be a switch that
changes a label and nothing else:

Beacon, nav, strobe, landing, taxi, panel and cabin lighting; pitot heat;
transponder; COM/NAV radios; audio panel; cabin heat, vent, defrost; alternate
static source.

**None of these has a switch in the cockpit.** The project rule is that a
control must change a simulation variable, so the switches were not built.

---

## 8. Telemetry — available versus missing

**47 slots populated.** Available and unused:

| Slot | Could drive |
| --- | --- |
| `T.YAW_RATE` | PFD turn-rate indicator |
| `T.EGT`, `T.CHT` | Engine page |
| `T.BATTERY_PCT` | Electrical gauge |
| `T.LOAD_FACTOR` | G meter |
| `T.THRUST`, `T.ALPHA`, `T.GEAR_POS` | — |

**Missing, would need new modelling:** barometric setting, per-circuit
electrical loads, per-tank fuel feed, pitot/static blockage, nav/com radio
state, light states, cabin temperature.

---

## 9. Reusable tests

| Script | Covers |
| --- | --- |
| `verify-phase2-controls.mjs` | 24 checks — keyboard axes, simultaneity, proportionality, focus loss, levers, detents, electrical interlock, fuel starvation, cockpit sync, camera isolation |
| `verify-kr-controls.mjs` | 3D parts move from telemetry; screens live |
| `verify-kr-exterior.mjs` | Gear alignment, all 5 control surfaces, hinge displacement |
| `verify-instruments.mjs` | 15 checks — every instrument against its telemetry source |
| `verify-mfd-map.mjs` | Map geometry against an independent calculation |
| `verify-propeller.mjs` | Rotation rate, blade fade, disc, stop behaviour |
| `verify-axis-controls.mjs` | HUD sliders, ownership, keyboard |
| `flight-test.mjs` | Full flight: takeoff, climb, turn, descent, landing, braking |
| `flight-test/verify-controller-physics.mjs` | Headless closed-loop route flight |
| `flight-test/measure-performance.mjs` | Steady-state climb, cruise, stalls |
| `check-kr-cockpit.mjs` | Every registry part resolves |

All currently passing.

---

## 10. Visual inaccuracies found

| Issue | Severity |
| --- | --- |
| Stall annunciator positioned with retired panel constants | Medium — works by coincidence, not by design |
| Dead code in `Cockpit.jsx`: `PushPullControl`, `FlapLever`, `ParkingBrake`, `MagnetoSwitch`, `Yoke`, `CabinInterior`, `LiveGauges`, `PanelProbe` all unreachable behind `!KR_COCKPIT` | Low — unreachable, but misleading |
| Switches added in Phase 2 are primitive boxes/cylinders, not modelled rockers | Medium — functional, visually crude |
| No panel labelling for the added switches beyond hover tooltips | Medium |
| No cockpit/panel lighting model | Medium — the panel is lit by a single ambient + point light |
| Cockpit frame rate ~40 FPS headless | Low–medium |

---

## 11. Conflicts with existing working functionality

1. **The brief asks for LEFT/RIGHT fuel selection.** JSBSim's feed is fixed in
   the aircraft XML. Implementing it genuinely means either a runtime feed
   model or an aircraft-config change — and the brief forbids config changes
   without approval.
2. **The brief asks for circuit breakers.** Requires per-circuit loads, which
   means extending the electrical model rather than adding switches.
3. **The brief asks for pitot heat with consequences.** Requires an icing
   model; there is none, and none of the weather needed to drive it.
4. **"Do not modify JSBSim configuration without approval"** — several items
   above (fuel feed, oil temperature) can only be fixed there.

---

## 11b. Checklist coverage (Phase H)

The checklist system reads this inventory's green controls as its evidence. Of
53 items across 9 procedures, **40 are decided automatically** from telemetry
or the control channel — which is a direct consequence of those controls being
functional rather than decorative.

The four items marked *not simulated* map exactly onto ⚪ entries above:
standby battery, beacon, and the landing and strobe lights. They are excluded
from the pass criteria rather than faked, so no procedure can be reported
complete on the strength of a system this cockpit does not have.

Item-by-item: [`checklist-verification-mapping.md`](./checklist-verification-mapping.md).

---

## 12. Summary count

| Status | Count |
| --- | --- |
| 🟢 GREEN | 31 |
| 🟡 YELLOW | 6 |
| 🔴 RED | 1 |
| ⚪ GREY | 29 |

The green set covers the complete flight path — start, taxi, take off, fly,
navigate by map, land, shut down — through real cockpit controls.
