# Cockpit Functional Status — after Phases D–H, UI Reorg & Instructor

**Reconciled:** `2026-12-11` *(originally `2026-12-09`, Phase D–H progression)*  
Supersedes the status columns in `cockpit-control-inventory.md`. For the complete project ledger & bug list, see [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md) and [`FEATURE_CAPABILITY_MATRIX.md`](../../FEATURE_CAPABILITY_MATRIX.md).

| | Meaning |
| --- | --- |
| 🟢 | Functional, test-backed |
| 🟡 | Partially functional |
| 🔴 | Visible, non-functional |
| ⚪ | Not implemented |

---

## 1. The RED issue — flap lever — now 🟢

**Finding:** the lever was not merely unregistered. `mergeStatic` welds any
unregistered mesh into the static cabin batch at load, so by the time anything
looked for a flap control it no longer existed as a separate object. That is
why it was unreachable.

**Second finding:** the asset has **no flap lever at all**. `Cube.090` carries
the `flap_panel` material but is the centre console structure — confirmed by
tinting the candidates and looking at the cockpit, not by reading the name.

**Implemented:** a new flap selector ([`KrFlapLever.jsx`](../../src/cockpit/KrFlapLever.jsx))
on the lower right of the panel, modelled on the 172S arrangement — a detented
head on a gate with four marks, the active detent lit.

- Click steps to the next detent, writing the **command**.
- The lever is drawn from `T.FLAP_POS`, the **actual** position, so it creeps
  down the gate at the electric motor's own rate instead of snapping.

```
Flap assembly registered (survives the static merge)                 OK
Flap lever geometry present in the cockpit                           OK
Flap selector commands the next detent — 0.000 -> 0.333              OK
Flap lever travels with ACTUAL flap position, at motor rate
    lever y -0.0005 -> -0.0250, flap actual 0.333                    OK
```

The existing flap system and flight model were not modified.

---

## 2. Phase D items

| # | Item | Status | Implementation | Evidence |
| --- | --- | --- | --- | --- |
| 1 | PFD turn-rate indicator | 🟢 | Scale under the heading strip, standard-rate marks at ±3°/s, pointer from `T.YAW_RATE` | live source confirmed |
| 2 | Barometric setting | 🟢 | Kollsman box under the altitude tape; `;` / `'` in hundredths, 28.10–31.00 inHg | setting 29.92 → 30.42; **indicated altitude 70 → 570 ft** |
| 3 | Heading bug | 🟢 | Cyan bug on the heading strip, `,` / `.` in 5° steps, starts at current heading | set to 157°, PFD redrew |
| 4 | Altitude bug | 🟢 | Cyan bug on the altitude tape, `-` / `=` in 100 ft steps | set to 600 ft, PFD redrew |
| 5 | Flight director | 🟢 | Magenta command bars, `K` to arm | roll 24.0°, pitch 5.3° commanded |
| 6 | EGT | 🟢 | Engine strip bar, `T.EGT` converted K → °C, green band 600–850 | 774 °C running |
| 7 | CHT | 🟢 | Engine strip bar, green band 60–230, red above 260 °C | 39 °C |
| 8 | Battery state of charge | 🟢 | Engine strip bar from `T.BATTERY_PCT`, caution below 20% | 99% |
| 9 | 3D trim wheel | 🟢 | `Cylinder.158`, identified visually; 2.5 turns stop-to-stop | 0.000 → 5.035 rad |
| 10 | Trim position indicator | 🟢 | `Cube.116`, slides with trim | 0.0788 → 0.0932 |
| 11 | Stall annunciator position | 🟢 | Derived from the KR cockpit frame, not the retired panel constants | 17.0 cm from the attitude indicator |

**22/22 checks pass** — `scripts/verify-phase-d.mjs`.

---

## 3. Barometric setting — what it does and does not do

Winding the Kollsman knob changes **indicated** altitude at the standard
1,000 ft per inHg. Set 30.92 and the altimeter over-reads by 1,000 ft, exactly
as it would in the aeroplane. Measured: +0.50 inHg moved the indication by
+500 ft.

It is a **display conversion**, applied where the instrument is drawn. The
aircraft's true altitude in telemetry is untouched, and JSBSim is unchanged.
That is correct: an altimeter measures static pressure and converts it using
the pilot's setting — it does not move the aeroplane.

**Limitation:** the simulated atmosphere is standard, so true altitude equals
pressure altitude and the setting is the only term that moves the needle.
There is no weather, so there is no QNH to be right or wrong about.

---

## 4. Flight director — our own law, documented

No Garmin logic, software or artwork is reproduced. The law is deliberately
simple and written down in [`avionicsState.js`](../../src/instruments/avionicsState.js):

- **roll** — proportional toward the selected heading, limited to 25° bank
- **pitch** — proportional toward the selected altitude, limited to ±10°,
  flattening as the target approaches

The bars show what the aeroplane **should** be doing. Nothing in the director
moves a control; the pilot flies the symbol onto the bars.

Returns nothing when the director is off or no bug is set, so it draws nothing
rather than a meaningless zero.

---

## 5. Why avionics selections are not aircraft controls

A heading bug, an altitude bug, a baro setting and the flight director do not
move the aeroplane. Routing them through `aircraftControls` would imply they
reach JSBSim. They live in `instruments/avionicsState.js` instead — one place,
plain module (read every repaint, never triggers a re-render), with the effect
of each documented.

No second control store was introduced, and `simulation.controls` remains the
single owner of everything that is an aircraft control.

---

## 6. Regression after Phase D

| Suite | Result |
| --- | --- |
| `verify-phase-d.mjs` | ✅ 22/22 |
| `verify-phase2-controls.mjs` | ✅ 24/24 |
| `verify-instruments.mjs` | ✅ 15/15 |
| `verify-kr-controls.mjs` | ✅ |
| `verify-kr-exterior.mjs` | ✅ |
| `verify-mfd-map.mjs` | ✅ |
| `verify-propeller.mjs` | ✅ |
| `check-kr-cockpit.mjs` | ✅ |
| `verify-axis-controls.mjs` | ✅ |
| `flight-test.mjs` | ✅ full flight |

No JSBSim configuration or flight-physics change was made.

---

## 7. Still outstanding

### Partially functional (🟡)

| Item | Gap |
| --- | --- |
| Fuel selector LEFT/RIGHT | Position reported; does not select a tank. JSBSim's feed is fixed in the aircraft XML |
| Trim indicator calibration | Slides with trim, but the travel (0.045 model units) was chosen to look right, not measured against a real gate |

## 8. Phase E — radios and navigation (added 2026-12-09)

| Item | Status | Evidence |
| --- | --- | --- |
| Navigation database (128 airports, 98 runways, CC0, 42 kB) | 🟢 | KHAF coordinates match `airports.js` exactly |
| COM active/standby, 25 kHz tuning, transfer, band limits | 🟢 | 118.600 → 118.700; wrap verified over 900 clicks |
| NAV active/standby, 50 kHz tuning, transfer, band limits | 🟢 | 110.00 → 110.10 |
| NAV **reception** (VOR/ILS/DME) | ⚪ | No receiver modelled |
| Transponder code, octal validation, 4 modes | 🟢 | 8 and 9 rejected; replies only in ON/ALT |
| Audio panel source select + volume | 🟡 | State exists (`radioState.js`), procedural audio exists (`Phase G`), **COM/NAV stream routing not yet wired** |
| Avionics power dependency | 🟢 | Tuning refused with the bus off |
| Direct-To | 🟢 | Distance 11.914 vs **independent** 11.914 NM; bearing 90.00 vs 90.00° |
| Flight plan: add, reorder, remove, set leg | 🟢 | KHAF→KSQL→KPAO reordered and pruned |
| Waypoint sequencing | 🟢 | **Not** sequenced 400 m short; sequenced 200 m past |
| Cross-track in real flight | 🟢 | 0.090 vs **independent** 0.090 NM after 232 m of genuine movement |
| MFD route, waypoints, nearby airports, active-target data bar | 🟢 | Redraws across map ranges |
| PFD CDI, source, DTK vs TRK, radio bar | 🟢 | Draws nothing with no source selected |
| 3D bezel knobs for radio tuning | ⚪ | Keyboard only |
| ATC / traffic | ⚪ | Out of scope |

**38/38 checks pass** — `scripts/verify-phase-e.mjs`.

See [`navigation-system-architecture.md`](./navigation-system-architecture.md)
and [`radio-system-implementation.md`](./radio-system-implementation.md).

## 9. Phase G — warnings and audio (added 2026-12-09)

### Warnings — all driven by live telemetry

| Annunciator | Severity | Source | Threshold & basis | Status |
| --- | --- | --- | --- | --- |
| STALL | WARNING | `T.STALL_WARN` | Existing verified model, alpha > 0.227 rad airborne. **Unchanged** | 🟢 |
| OIL PRESSURE | WARNING | `T.OIL_PRESSURE` | < 20 psi, IO-360 minimum. Suppressed below 100 RPM | 🟢 |
| LOW VOLTS | WARNING | `T.BUS_VOLTS` | Set 24.5 V / clear 25.5 V. **APPROXIMATION** — not a published 172S figure | 🟢 |
| ALTERNATOR | CAUTION | `T.ALTERNATOR_ON`, `T.BUS_AMPS`, `T.RPM` | Discharging above 1100 RPM. Cut-in matches the electrical model | 🟢 |
| BATTERY | CAUTION | `T.BATTERY_PCT` | Set 20% / clear 30%. **APPROXIMATION** — our model exposes SOC, a real 172S does not | 🟢 |
| LOW FUEL L / R | CAUTION | `T.FUEL_L`, `T.FUEL_R` | Set 5 gal / clear 6 gal per tank | 🟢 |
| FUEL OFF | WARNING | `T.FUEL_SELECTOR` | Valve closed — genuinely starves the engine | 🟢 |
| CHT | CAUTION | `T.CHT` | Set 260 °C / clear 245 °C, IO-360 limit 500 °F | 🟢 |

Every condition has **separate set and clear thresholds**. Verified: LOW VOLTS
stays latched at 25.0 V, inside the 24.5–25.5 band, instead of flickering.

Annunciators that need the bus go **dark with the master off** — unpowered, not
cleared.

**Deliberately absent:** oil temperature (JSBSim returns a constant 0), EGT
limit (the IO-360 has no published red line), vacuum/gyro, pitot/static, door,
park-brake and trim — no sensors or models exist for them.

### Audio — procedural, no assets

| Voice | Source | Status |
| --- | --- | --- |
| Engine | `T.RPM`, at the four-cylinder firing rate | 🟢 70.7 Hz vs expected 70.7 Hz |
| Stall horn | Same condition as the annunciator | 🟢 0.500 active, 0.000 clear |
| Wind | `T.IAS` | 🟢 0.000 at 0 kt → 0.340 at 100 kt |
| Flap motor | `T.FLAP_POS` rate | 🟢 only while travelling |
| Switch clicks | State transitions, not mouse events | 🟢 |
| Mixer: master, 4 categories, mute | — | 🟢 each affects only its own bus |
| Audio-panel routing (Phase E selections) | — | 🟡 state exists, audio does not consume it |

**39/39 checks pass** — `scripts/verify-phase-g.mjs`.

See [`audio-architecture.md`](./audio-architecture.md) — including the explicit
statement that this is **procedural approximation, not authentic 172S sound**.

## Checklists (Phase H)

Nine POH-sourced procedures, 53 items, evaluated against live aircraft state.

| | |
| --- | --- |
| Automatic — decided by the aircraft, cannot be clicked green | 🟢 40 of 53 |
| Manual acknowledgement — nothing in the simulation can observe it | 🟡 4 |
| Conditional — `verify` returns null when unobservable; a `false` still wins | 🟡 5 |
| Not simulated — excluded from the pass criteria, never auto-passed | ⚪ 4 |

**14/14 checks pass** — `scripts/verify-phase-h-checklists.mjs` *(re-run green `2026-12-11`; earlier Phase H log had 12 checks prior to #13/#14 formatter coverage checks)*. Plus **Four-zone HUD & Instructor updates (`2026-12-11`):**
- `scripts/verify-ui-layout.mjs`: **114/114 passed** (38 checks × `1920x1080`, `1600x900`, `1366x768`) confirming symmetric 252px rails, bottom-center gauges, bottom-left titlebar/FPS, and live controls.
- `scripts/verify-instructor.mjs`: **14/14 passed** confirming `KeyO` pure-keyboard magnetos startup, 150 ms banner-only cues (TTS removed), chime toggle, and MFD pattern route.
- `scripts/verify-phase-e.mjs`: **38/38 passed twice back-to-back** on `2026-12-11`.

See [`checklist-system-architecture.md`](./checklist-system-architecture.md),
[`checklist-verification-mapping.md`](./checklist-verification-mapping.md),
[`c172s-checklist-reference.md`](./c172s-checklist-reference.md),
[`checklist-test-results.md`](./checklist-test-results.md).

### Not implemented (⚪), by phase
- **F** — lighting, pitot heat, cabin heat/vent/defrost, alternate static
- **G leftovers** — G1000-style annunciations on the PFD itself (currently in `.left-rail` HUD), audio-panel COM/NAV routing
- **Phase E UI leftovers** — MFD bezel search/flight-plan editor UI & 3D bezel tuning knobs (nav DB, Direct-To & FPL engine already `🟢`)
- **Known bugs (see [`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](../../KNOWN_ISSUES_AND_TECHNICAL_DEBT.md)):** `sixPack.js` standby/2D altimeter ignores `baroInHg` & uses C172P ASI/fuel constants; `BracketLeft`/`BracketRight` key collision with `CameraRig.jsx`
- Circuit breakers; per-circuit electrical loads
- Oil temperature (JSBSim returns a constant 0; the MFD says so)

### Known cosmetic debt

- The Phase 2 switches and the new flap lever are primitive boxes and
  cylinders rather than modelled hardware. Functional, visually crude.
- Dead code remains in `Cockpit.jsx` behind an always-false branch.
- Cockpit frame rate ~27 FPS headless with the engine page now drawing ten
  bars; worth re-measuring on real hardware.
