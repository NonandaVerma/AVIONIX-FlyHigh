# C172S Checklist Reference — Phase H

Generated from [`src/checklists/definitions.js`](../../src/checklists/definitions.js)
by `scripts/gen-checklist-docs.mjs`. Do not edit by hand — edit the definitions.

---

## Sources

Items and required settings are taken from the Cessna 172S POH Section 4
(Normal Procedures) as reproduced in publicly available C172S checklists:

- Cessna 172S POH — <https://www.befa.org/wp-content/uploads/2019/12/POH-Cessna-172S.pdf>
- C172S checklist breakdown with POH section references —
  <https://www.aviator.nyc/blog/cessna-172-start-checklist-explained/>

## Applicability — stated plainly

The 172S has been built across many years with different avionics fits. The
reference above describes a G1000 NXi aeroplane with a standby battery, an
auxiliary fuel pump and separate avionics buses. **We cannot confirm which
serial numbers or configuration our simulated aircraft corresponds to**, and
several of those systems are not simulated at all.

Where an item depends on a system we do not model it is marked **not
simulated** and excluded from the pass criteria rather than faked. Nothing in
these lists was invented: every item traces to the sources above.

## Safety

**NOT A CERTIFIED TRAINING DEVICE.** This is a familiarisation aid. It does
not replace the POH/AFM for the actual aircraft, and it does not replace an
instructor. Do not use it as an authority for operating a real aeroplane.

---

## Preflight Inspection

*POH Section 4, Preflight Inspection*

| # | Item | Required | Why |
| --- | --- | --- | --- |
| 1 | Aircraft documents | **ON BOARD** | Airworthiness, registration, operating handbook and weight & balance must be aboard. |
| 2 | Exterior walkaround | **COMPLETE** | Control surfaces, fuel quantity and quality, oil, tyres, pitot and static ports. |
| 3 | Fuel quantity | **CHECKED** | Both tanks must contain usable fuel before flight. |
| 4 | Flight controls | **FREE AND CORRECT** | Full and free travel in the correct sense, confirmed visually against the surfaces. |

Notes:

- **Aircraft documents** — Not simulated — the application cannot inspect paperwork.
- **Exterior walkaround** — Not simulated — there is no exterior inspection model.
- **Flight controls** — Acknowledged manually. The Before Taxi list checks control movement automatically.

## Before Starting Engine

*POH Section 4, p. 4-12*

| # | Item | Required | Why |
| --- | --- | --- | --- |
| 1 | Parking brake | **SET** | The aeroplane must not move when the engine starts. |
| 2 | Propeller area | **CLEAR** | People and equipment clear of the propeller arc before cranking. |
| 3 | Fuel selector | **BOTH** | BOTH feeds the engine from both tanks and keeps them balanced. |
| 4 | Throttle | **OPEN 1/4 INCH** | A cracked throttle gives enough airflow to start without surging. |
| 5 | Mixture | **RICH** | Full rich for starting at sea level. |
| 6 | Master switch | **ON** | Without the master the starter has no power and will not turn. |
| 7 | Bus voltage | **24 V MINIMUM** | A low battery will not turn the starter. |
| 8 | Standby battery *(not simulated)* | **TEST, ARM** | The NXi standby battery is tested before each flight. |
| 9 | Beacon light *(not simulated)* | **ON** | The beacon warns bystanders the engine is about to turn. |

Notes:

- **Propeller area** — Not simulated — the application cannot see outside the aircraft.
- **Mixture** — The real IO-360-L2A procedure primes with the fuel pump and starts from IDLE CUTOFF. We model no auxiliary fuel pump, so the simulation starts rich. APPROXIMATION.
- **Standby battery** — NOT SIMULATED — no standby battery is modelled.
- **Beacon light** — NOT SIMULATED — no lighting system (Phase F).

## Starting Engine

*POH Section 4, pp. 4-12 to 4-13*

| # | Item | Required | Why |
| --- | --- | --- | --- |
| 1 | Magnetos | **BOTH, then START** | Both magnetos are selected for starting and normal operation. |
| 2 | Engine | **RUNNING** | The engine must actually be running — not merely cranking. |
| 3 | Starter | **RELEASED** | Holding the starter after a start damages it. |
| 4 | Oil pressure | **RISING, IN GREEN** | If oil pressure does not rise within 30 seconds, shut down immediately. |
| 5 | Ammeter | **SHOWING CHARGE** | The alternator should be carrying the load and charging the battery. |
| 6 | LOW VOLTS annunciator | **NOT DISPLAYED** | A standing low-volts indication means the alternator is not online. |
| 7 | Avionics switch | **ON** | Avionics are powered after the start so they miss the bus transient. |

## Before Taxi

*POH Section 4 and standard C172S pre-taxi flow*

| # | Item | Required | Why |
| --- | --- | --- | --- |
| 1 | Flight controls | **FREE AND CORRECT** | Confirms the surfaces actually move. Checked by watching the ACTUAL surface positions reach a meaningful deflection, not the commanded ones. |
| 2 | Elevator trim | **SET FOR TAKEOFF** | Takeoff trim is near neutral; a badly mistrimmed aeroplane is hard to rotate. |
| 3 | Flaps | **UP** | Normal takeoff is flaps up in a 172S. |
| 4 | Altimeter | **SET** | Set the local altimeter setting so indicated altitude is correct. |
| 5 | Brakes | **CHECKED** | Brakes are checked as the aeroplane first rolls. |

Notes:

- **Altimeter** — Acknowledged manually: there is no weather model, so no correct QNH exists to check against.
- **Brakes** — Acknowledged manually — requires motion and pilot judgement.

## Before Takeoff

*POH Section 4, Before Takeoff*

| # | Item | Required | Why |
| --- | --- | --- | --- |
| 1 | Parking brake | **SET** | Hold position for the run-up. |
| 2 | Mixture | **RICH** | Full rich for takeoff below 3000 ft density altitude. |
| 3 | Fuel selector | **BOTH** | BOTH for takeoff and landing. |
| 4 | Throttle for run-up | **1800 RPM** | Magneto and engine checks are done at 1800 RPM. |
| 5 | Magneto check | **R, L, BOTH** | Each magneto is checked for RPM drop and a maximum differential. |
| 6 | Engine indications | **IN GREEN** | Oil pressure and CHT within limits before committing to a takeoff. |
| 7 | Flaps | **UP (0 to 10 deg)** | Normal takeoff flaps up; 10 degrees for a short field. |
| 8 | Elevator trim | **TAKEOFF** | Set for takeoff so rotation needs normal control force. |
| 9 | Annunciator panel | **CLEAR** | No outstanding warnings or cautions before takeoff. |
| 10 | Landing and strobe lights *(not simulated)* | **ON** | Lights on for conspicuity on departure. |

Notes:

- **Magneto check** — Acknowledged manually. The magneto positions are selectable and JSBSim models an RPM drop, but no per-magneto drop limit is checked.
- **Landing and strobe lights** — NOT SIMULATED — no lighting system (Phase F).

## Climb and Cruise

*POH Section 4, Climb and Cruise*

| # | Item | Required | Why |
| --- | --- | --- | --- |
| 1 | Power | **SET** | Cruise power set after levelling off. |
| 2 | Mixture | **LEAN AS REQUIRED** | Lean above 3000 ft density altitude for economy and plug health. |
| 3 | Engine indications | **MONITORED** | Oil pressure and CHT in range throughout the cruise. |
| 4 | Fuel quantity | **MONITORED** | At least one tank above the 5 gallon low-fuel annunciation. |

Notes:

- **Mixture** — Acknowledged manually — correct leaning depends on EGT technique and altitude. Our engine model does lose power at altitude with full rich, so leaning matters.

## Descent and Before Landing

*POH Section 4, Before Landing*

| # | Item | Required | Why |
| --- | --- | --- | --- |
| 1 | Fuel selector | **BOTH** | BOTH for landing. |
| 2 | Mixture | **RICH** | Rich for a possible go-around. |
| 3 | Flaps | **AS REQUIRED (0 to 30 deg)** | Flaps as required; full flap below 85 KIAS. |
| 4 | Approach speed | **65 TO 75 KIAS** | Normal approach 65-75 KIAS with flaps down. |
| 5 | Landing light *(not simulated)* | **ON** | Landing light on for the approach. |

Notes:

- **Landing light** — NOT SIMULATED — no lighting system (Phase F).

## After Landing

*POH Section 4, After Landing*

| # | Item | Required | Why |
| --- | --- | --- | --- |
| 1 | Flaps | **UP** | Flaps retracted clear of the runway. |
| 2 | Aircraft | **ON THE GROUND** | The after-landing flow begins once clear of the runway. |

## Securing Aircraft

*POH Section 4, Securing Airplane*

| # | Item | Required | Why |
| --- | --- | --- | --- |
| 1 | Parking brake | **SET** | Brake set before shutting down. |
| 2 | Avionics switch | **OFF** | Avionics off before the master, to avoid a shutdown transient. |
| 3 | Mixture | **IDLE CUTOFF** | The engine is shut down by starving it of fuel, not by the magnetos. |
| 4 | Engine | **STOPPED** | The propeller must be stopped before the magnetos are switched off. |
| 5 | Magnetos | **OFF** | Magnetos off makes the propeller safe to handle. |
| 6 | Master switch | **OFF** | Master off last, so nothing is left drawing from the battery. |
| 7 | Fuel selector | **AS REQUIRED** | Normally left on BOTH unless the aircraft is being stored. |

Notes:

- **Fuel selector** — Acknowledged manually — the correct position depends on local procedure.
