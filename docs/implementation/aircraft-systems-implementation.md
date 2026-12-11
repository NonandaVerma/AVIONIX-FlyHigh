# Aircraft Systems Implementation

> **Reconciled:** `2026-12-11` — Updated for **C172S (`c172s`)** production default, Phase D MFD gauges, Phase E transponder state, `KeyO` magnetos, and links to [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md) & [`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](../../KNOWN_ISSUES_AND_TECHNICAL_DEBT.md).

What is simulated beyond JSBSim's flight dynamics, how, and what is not.

---

## 1. Why this exists

JSBSim's `c172` configuration declares exactly four flight-control channels —
Pitch, Roll, Yaw and Flaps. It models **no electrical system, no bus, no
alternator and no fuel valve**. A master switch, an alternator switch, an
avionics switch or a fuel selector therefore has nothing in the FDM to act on.

The project rule is that a cockpit control must change a simulation variable
rather than merely animate. That left two honest options: leave the switches
out, or model the systems. The systems below are modelled. The ones in §4 are
left out.

---

## 2. Electrical and fuel-valve model

[`src/simulation/systems/electricalFuel.js`](../../src/simulation/systems/electricalFuel.js)

It runs **inside the FDM worker, at the simulation step rate**, so it can gate
what JSBSim receives. That is what makes it a system rather than UI state:
turning the master off does not grey out a button, it makes the starter
inoperative.

### State

| Variable | Meaning |
| --- | --- |
| `batteryCharge` | 0..1 state of charge, 24 Ah |

### Inputs

`master`, `alternator`, `avionics`, `fuelSelector`, `starter`, `mixture`,
engine RPM, and the timestep.

### Outputs

| Output | Consumed by |
| --- | --- |
| `starterAllowed` | Gates `propulsion/starter_cmd` in the worker |
| `mixture` | Replaces the commanded mixture in `fcs/mixture-cmd-norm` |
| `busVolts`, `busAmps`, `batteryCharge` | Telemetry `T.BUS_VOLTS`, `T.BUS_AMPS`, `T.BATTERY_PCT` |
| `avionicsPowered` | Telemetry `T.AVIONICS_ON` |

### Modelled behaviour

- **Battery**: 24 V nominal, 24 Ah. Voltage sags with state of charge and sags
  a further 4 V while cranking.
- **Alternator**: cuts in above 1000 RPM with the master and alternator
  switches on; regulates the bus to 28 V and charges at up to 20 A, tapering
  as the battery fills.
- **Loads**: 4 A base with the master on, 10 A for the avionics bus, 90 A while
  cranking.
- **Master switch**: nothing downstream is energised without it. This is the
  single most important dependency in the model — it is what makes the master a
  system rather than a label.
- **Starter interlock**: refuses to turn below 18 V bus, so a flat battery
  cannot start the engine.
- **Fuel valve**: OFF closes the valve, modelled as idle cutoff, which is what
  a closed fuel valve does to a running engine.

### Verified

```
With the MASTER OFF the starter will not turn the engine — 0 RPM after 6 s of cranking
Master switch energises the bus — 24.0 V
With the MASTER ON the same crank starts the engine — 843 RPM
Fuel selector OFF starves a running engine — 843 -> 0 RPM
V toggles the avionics bus — 0 -> 1
```

`scripts/verify-phase2-controls.mjs`.

---

## 3. What this model does NOT do

**LEFT / RIGHT tank selection is not simulated.** JSBSim's tank-to-engine feed
is fixed in the aircraft XML and is not writable at runtime, so selecting LEFT
does not actually drain the left tank. The selector is modelled as a fuel
**valve** — open or closed — and its position is reported honestly in
telemetry, but per-tank feed is not implemented.

This is documented rather than faked. The alternative was a selector that
changes a label while the fuel system ignores it.

---

## 4. Systems deliberately not implemented

Each would require a simulation model that does not exist. Building the switch
first would produce exactly the decorative cockpit the brief forbids.

| System | What would be needed first |
| --- | --- |
| Lighting (landing, taxi, nav, strobe, beacon, cabin) | Per-circuit electrical loads and actual light sources in the scene |
| Pitot heat | A pitot-icing model — there is nothing to heat |
| Transponder | Phase E (`radioState.js`) implements octal squawk + 4 modes on PFD; **no ATC/radar interrogation yet** |
| Circuit breakers | Per-circuit loads and fault modelling |
| Cabin heat / vent / defrost | A cabin thermal model |
| Alternate static source | A static-blockage model |
| Auxiliary fuel pump | Not fitted to a 172S — gravity feed |

No switches exist for any of these.

---

## 5. Telemetry added

| Slot | Meaning |
| --- | --- |
| `T.BUS_VOLTS` | Bus voltage, V |
| `T.BUS_AMPS` | Bus current, A (positive = discharging) |
| `T.BATTERY_PCT` | State of charge, 0..1 |
| `T.MASTER_ON` | 0/1 |
| `T.ALTERNATOR_ON` | 0/1 |
| `T.AVIONICS_ON` | 0/1 |
| `T.FUEL_SELECTOR` | 0 OFF, 1 LEFT, 2 RIGHT, 3 BOTH |
| `T.MAGNETOS_POS` | 0 OFF, 1 R, 2 L, 3 BOTH |

These are not from JSBSim — it models none of them — but they are just as
authoritative for these values, and crucially they are what gates the FDM
inputs.

**Display status (reconciled post-Phase D):** Bus volts, bus amps, and battery state of charge are drawn live on the MFD engine strip ([`src/instruments/glassDisplays.js`](../../src/instruments/glassDisplays.js)).

*Pure-keyboard magnetos:* Pressing **`O`** (`KeyO`) cycles Magnetos `OFF → R → L → BOTH` alongside 3D rotary clicks.

---

## 6. Consequence for start-up

The aircraft now starts **cold and dark**: master off, bus at 0 V. That is
realistic, and it is enforced — so every script that starts the engine must
switch the master on and open the fuel valve first.

Ten verification scripts were updated to perform the real sequence rather than
bypass it. `runStartSequence()` — behind the HUD **START** button and the 3D
ignition key — now performs all six steps in order, and still never writes RPM
or `set-running`: the engine only catches if JSBSim decides it does.


---

## 7. Warning system (Phase G)

[`src/simulation/systems/warnings.js`](../../src/simulation/systems/warnings.js)

Eight conditions, every one evaluated from live telemetry, every one with
separate SET and CLEAR thresholds so a quantity sitting on the limit cannot
flicker the annunciator.

Conditions marked `requiresPower` go dark with the master off — an unpowered
annunciator panel, not a cleared warning.

Thresholds and their provenance are tabulated in
[`cockpit-functional-status.md`](./cockpit-functional-status.md) §9. Two are
labelled **APPROXIMATION** in both the code and the documentation because no
verified 172S figure was found: the low-volts threshold and the battery
state-of-charge caution.

The existing stall warning is consumed unchanged — Phase G neither modified the
derivation in the worker nor the 3D glareshield light.

## 8. Audio subsystem (Phase G)

See [`audio-architecture.md`](./audio-architecture.md). Entirely procedural
Web Audio synthesis: no assets, no licences, and explicitly an approximation
rather than authentic 172S sound.
