# Checklist Verification Mapping — Phase H

Generated from [`src/checklists/definitions.js`](../../src/checklists/definitions.js)
by `scripts/gen-checklist-docs.mjs`. Do not edit by hand.

How each checklist item is decided, and by what. This is the document to read
when asking "could this item be satisfied without actually configuring the
aircraft?" — the answer is no for everything in the **automatic** column.

| Method | Meaning |
| --- | --- |
| **automatic** | Decided by `verify()` from live telemetry or the control channel. Acknowledgement is refused and would be inert anyway |
| **manual** | The simulation cannot observe this at all. Pilot acknowledges; the panel labels it as a manual check |
| **conditional** | Has a `verify` that returns `null` when unobservable. Falls through to acknowledgement, and a `false` result still wins |
| **not simulated** | The system is not modelled. Excluded from the pass criteria — never auto-passed |

---

## Preflight Inspection

| Item | Required | Method | Decided by |
| --- | --- | --- | --- |
| Aircraft documents | ON BOARD | manual | Not simulated — the application cannot inspect paperwork. |
| Exterior walkaround | COMPLETE | manual | Not simulated — there is no exterior inspection model. |
| Fuel quantity | CHECKED | automatic | `t[T.FUEL_L] > 0 && t[T.FUEL_R] > 0` |
| Flight controls | FREE AND CORRECT | manual | Acknowledged manually. The Before Taxi list checks control movement automatically. |

## Before Starting Engine

| Item | Required | Method | Decided by |
| --- | --- | --- | --- |
| Parking brake | SET | automatic | `c.parkingBrake > 0.5` |
| Propeller area | CLEAR | manual | Not simulated — the application cannot see outside the aircraft. |
| Fuel selector | BOTH | automatic | `Math.round(c.fuelSelector) === FUEL_SELECTOR.BOTH` |
| Throttle | OPEN 1/4 INCH | automatic | `c.throttle > 0.05 && c.throttle < 0.4` |
| Mixture | RICH | automatic | `c.mixture > 0.9` |
| Master switch | ON | automatic | `t[T.MASTER_ON] > 0.5` |
| Bus voltage | 24 V MINIMUM | automatic | `t[T.BUS_VOLTS] >= 24` |
| Standby battery | TEST, ARM | not simulated | NOT SIMULATED — no standby battery is modelled. |
| Beacon light | ON | not simulated | NOT SIMULATED — no lighting system (Phase F). |

## Starting Engine

| Item | Required | Method | Decided by |
| --- | --- | --- | --- |
| Magnetos | BOTH, then START | automatic | `Math.round(c.magnetos) === 3` |
| Engine | RUNNING | automatic | `t[T.ENGINE_RUNNING] > 0.5 && t[T.RPM] > 500` |
| Starter | RELEASED | automatic | `c.starter < 0.5` |
| Oil pressure | RISING, IN GREEN | automatic | `t[T.RPM] > 500 && t[T.OIL_PRESSURE] * PA_TO_PSI > 25` |
| Ammeter | SHOWING CHARGE | automatic | `t[T.BUS_AMPS] <= 0` |
| LOW VOLTS annunciator | NOT DISPLAYED | automatic | `!(t[T.MASTER_ON] > 0.5 && t[T.BUS_VOLTS] < 24.5)` |
| Avionics switch | ON | automatic | `t[T.AVIONICS_ON] > 0.5` |

## Before Taxi

| Item | Required | Method | Decided by |
| --- | --- | --- | --- |
| Flight controls | FREE AND CORRECT | automatic | `Math.abs(t[T.ELEVATOR_POS]) > 0.25 \|\| Math.abs(t[T.AILERON_POS]) > 0.25` |
| Elevator trim | SET FOR TAKEOFF | automatic | `Math.abs(c.elevatorTrim) < 0.25` |
| Flaps | UP | automatic | `t[T.FLAP_POS] < 0.05` |
| Altimeter | SET | conditional | Acknowledged manually: there is no weather model, so no correct QNH exists to check against. |
| Brakes | CHECKED | conditional | Acknowledged manually — requires motion and pilot judgement. |

## Before Takeoff

| Item | Required | Method | Decided by |
| --- | --- | --- | --- |
| Parking brake | SET | automatic | `c.parkingBrake > 0.5` |
| Mixture | RICH | automatic | `c.mixture > 0.9` |
| Fuel selector | BOTH | automatic | `Math.round(c.fuelSelector) === FUEL_SELECTOR.BOTH` |
| Throttle for run-up | 1800 RPM | automatic | `t[T.RPM] > 1600 && t[T.RPM] < 2100` |
| Magneto check | R, L, BOTH | conditional | Acknowledged manually. The magneto positions are selectable and JSBSim models an RPM drop, but no per-magneto drop limit is checked. |
| Engine indications | IN GREEN | automatic | `t[T.OIL_PRESSURE] * PA_TO_PSI > 25 && (t[T.CHT] - 273.15) < 260` |
| Flaps | UP (0 to 10 deg) | automatic | `t[T.FLAP_POS] <= 0.4` |
| Elevator trim | TAKEOFF | automatic | `Math.abs(c.elevatorTrim) < 0.25` |
| Annunciator panel | CLEAR | automatic | `(window.__activeWarnings ?? []).length === 0` |
| Landing and strobe lights | ON | not simulated | NOT SIMULATED — no lighting system (Phase F). |

## Climb and Cruise

| Item | Required | Method | Decided by |
| --- | --- | --- | --- |
| Power | SET | automatic | `t[T.RPM] > 2000` |
| Mixture | LEAN AS REQUIRED | conditional | Acknowledged manually — correct leaning depends on EGT technique and altitude. Our engine model does lose power at altitude with full rich, so leaning matters. |
| Engine indications | MONITORED | automatic | `t[T.OIL_PRESSURE] * PA_TO_PSI > 25 && (t[T.CHT] - 273.15) < 260` |
| Fuel quantity | MONITORED | automatic | `t[T.FUEL_L] > 13.6 \|\| t[T.FUEL_R] > 13.6` |

## Descent and Before Landing

| Item | Required | Method | Decided by |
| --- | --- | --- | --- |
| Fuel selector | BOTH | automatic | `Math.round(c.fuelSelector) === FUEL_SELECTOR.BOTH` |
| Mixture | RICH | automatic | `c.mixture > 0.9` |
| Flaps | AS REQUIRED (0 to 30 deg) | automatic | `t[T.FLAP_POS] >= 0` |
| Approach speed | 65 TO 75 KIAS | automatic | `{           const kt = t[T.IAS] * 1.94384;           return t[T.ON_GROUND] > 0.5 ? null : kt > 60 && kt < 85; ` |
| Landing light | ON | not simulated | NOT SIMULATED — no lighting system (Phase F). |

## After Landing

| Item | Required | Method | Decided by |
| --- | --- | --- | --- |
| Flaps | UP | automatic | `t[T.FLAP_POS] < 0.05` |
| Aircraft | ON THE GROUND | automatic | `t[T.ON_GROUND] > 0.5` |

## Securing Aircraft

| Item | Required | Method | Decided by |
| --- | --- | --- | --- |
| Parking brake | SET | automatic | `c.parkingBrake > 0.5` |
| Avionics switch | OFF | automatic | `t[T.AVIONICS_ON] < 0.5` |
| Mixture | IDLE CUTOFF | automatic | `c.mixture < 0.05` |
| Engine | STOPPED | automatic | `t[T.RPM] < 50` |
| Magnetos | OFF | automatic | `Math.round(c.magnetos) === 0` |
| Master switch | OFF | automatic | `t[T.MASTER_ON] < 0.5` |
| Fuel selector | AS REQUIRED | conditional | Acknowledged manually — the correct position depends on local procedure. |

---

## Totals

- **automatic** — 40
- **manual** — 4
- **conditional** — 5
- **not simulated** — 4
- **total items** — 53

40 of 53 items — 75% — are decided by the aircraft itself and cannot be clicked green.
