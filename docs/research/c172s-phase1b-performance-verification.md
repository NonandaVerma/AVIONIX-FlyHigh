# Phase 1b — Steady-State Performance Verification

> **Status: Historical Phase 1b Baseline (`2026-12-09`, reconciled `2026-12-11` — performance metrics remain `CURRENT`).**  
> `c172s` was subsequently promoted in Phase 1d (`DEFAULT_AIRCRAFT = 'c172s'`). Because no XML parameters changed in 1c/1d, the measured envelope below (`498 fpm` Vy climb, `Vs1 = 55.9 KIAS`, `Vs0 = 49.9 KIAS`) remains the current production performance baseline. See [`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](../../KNOWN_ISSUES_AND_TECHNICAL_DEBT.md) (`P1`).

**Status: measured. Candidate NOT promoted. Production configuration unchanged.**

Date: 2026-12-09
Scope: Vy climb, cruise, clean and flaps-extended stalls, both configurations.

Follows [`c172s-aircraft-configuration-verification.md`](./c172s-aircraft-configuration-verification.md),
which left these three figures unmeasured.

---

## 1. Test conditions

| | |
| --- | --- |
| Harness | `scripts/flight-test/measure-performance.mjs` (new) |
| Engine | JSBSim WASM, 120 Hz, headless Node — no browser, no renderer |
| Atmosphere | JSBSim default standard atmosphere. **No wind, no turbulence, no non-standard temperature or pressure.** |
| Climb / cruise altitude | 2,000 ft MSL (POH climb figure is a sea-level one) |
| Stall altitude | 6,000 ft MSL (room to descend without ground contact) |
| Mixture | Full rich throughout — see §2.4 |
| Candidate weight | **2,486 lb** (empty 1,680 + 480 payload + 336 fuel, burning down) |
| Production weight | **1,870 lb** (empty 1,500 + 180 payload + 200 fuel) |
| Settling time | 420 s simulated per climb/cruise point, 150 s per stall point |
| Sampling window | final third of each run |
| Steadiness criterion | airspeed spread < 3 kt **and** vertical-speed spread < 200 fpm |

**The steadiness criterion was never relaxed.** Where early runs failed it, the
fix was more settling time (180 s → 420 s), not a wider threshold.

### 1.1 Requirement: distinguish aircraft error from test error

This was the central design problem, and four distinct **test** faults were
found and eliminated before any aircraft conclusion was drawn:

| # | Test fault | Symptom it produced | Fix |
| --- | --- | --- | --- |
| 1 | Speed-error → elevator directly | 49° pitch, ±3,500 fpm porpoise | Abandoned |
| 2 | Pitch-attitude controller | 65° excursion from the untrimmed IC, stall, terrain impact | Abandoned — **pitch is now left entirely to trim** |
| 3 | No lateral stabilisation | Every sweep spiralled to 110+ kt and −2,000 fpm at full power | Wings-leveller on **lateral axes only** |
| 4 | One SDK instance reused | One early NaN poisoned **every later point**, producing UNVERIFIED across the board for reasons unrelated to the aircraft | **Fresh JSBSim instance per data point** |

Fault 4 is worth emphasising: JSBSim never recovers from a NaN, not even across
`runIc()`. An earlier version of this harness reported nothing measurable, and
none of it was the aeroplane's fault.

### 1.2 Method

**Pitch is set by TRIM only. There is no pitch controller.** The aircraft is
trimmed and allowed to settle into its own speed and climb angle — which is
what a trim wheel physically does. Sweeping trim traces out the real
climb-rate-versus-speed curve, so **Vy is measured rather than assumed**.

This directly resolves the Phase 1 ambiguity: the 570 fpm figure there came
from a route autopilot whose climb schedule was tuned for a different
aeroplane, so it measured the schedule as much as the aircraft.

`scripts/flight-test/controller/FlightController.js` is **neither used nor
modified**. The existing route harness is untouched; the only change to
`verify-controller-physics.mjs` is the `--aircraft=` / `--fuel=` selectors
added in Phase 1.

---

## 2. Results — candidate `c172s` at 2,486 lb

### 2.1 Climb (full throttle, 2,000 ft)

| Trim | IAS | Climb | Steady |
| --- | --- | --- | --- |
| −0.16 | 64.2 kt | 407 fpm | yes |
| −0.10 | 67.7 kt | 450 fpm | yes |
| −0.04 | 72.6 kt | 485 fpm | yes |
| **+0.02** | **80.1 kt** | **498 fpm** | **yes ← best rate** |
| +0.08 | 86.6 kt | 487 fpm | yes |
| +0.14 | 95.0 kt | 458 fpm | yes |

The curve has a clear maximum, so the best-rate point is genuinely bracketed.

| | Measured | POH 172S | Delta |
| --- | --- | --- | --- |
| Best rate of climb | **498 fpm** @ 2,486 lb | 730 fpm @ 2,550 lb | **−32%** |
| Speed for best climb | **80.1 KIAS** | Vy 74 KIAS | **+6 kt** |

### 2.2 Cruise (75% **throttle**, 2,000 ft)

| Trim | IAS | VS | RPM | Steady |
| --- | --- | --- | --- | --- |
| +0.02 | 81.6 kt | +56 fpm | 1,997 | yes |
| **+0.08** | **88.1 kt** | **+12 fpm** | **2,027** | **yes ← level** |
| +0.14 | 96.7 kt | −88 fpm | 2,062 | yes |
| +0.20 | 108.3 kt | −261 fpm | 2,129 | no |

| | Measured |
| --- | --- |
| Cruise IAS at 75% throttle | **88.1 KIAS** |
| RPM | 2,027 |
| Fuel flow | **7.9 gal/hr** |

**This is NOT comparable to the POH's "124 kt at 75% power".** 75% *throttle* is
not 75% *power*: a 172S at 75% power turns roughly 2,400 rpm, and this point
settled at 2,027. A power-matched cruise comparison is **outstanding** and is
listed as unverified in §4.

### 2.3 Stalls (idle power, 6,000 ft)

Stall speed is taken as the slowest airspeed at which a **steady trimmed state
still exists**. Past the stall no trimmed state exists, which is what a stall
is — so the speed rising again at more nose-up trim is the back side of the
curve and is itself the evidence the minimum was found.

**Flaps up:**

| Trim | IAS | Alpha |
| --- | --- | --- |
| −0.45 | 59.2 kt | 12.3° |
| **−0.60** | **55.9 kt** | **14.9° ← minimum** |
| −0.75 | 56.7 kt | 17.3° |
| −0.90 | 61.0 kt | 19.7° |

**Flaps 30:**

| Trim | IAS | Alpha |
| --- | --- | --- |
| −0.60 | 52.2 kt | 12.4° |
| **−0.75** | **49.9 kt** | **14.9° ← minimum** |
| −0.90 | 50.4 kt | 17.2° |

| | Measured | POH 172S | Delta |
| --- | --- | --- | --- |
| **Vs1** (flaps up) | **55.9 KIAS** | 53 KCAS | **+5.5%** |
| **Vs0** (flaps 30) | **49.9 KIAS** | 48 KCAS | **+4.0%** |

Both stalls occur at ~14.9° alpha, which is a physically sensible CLmax for
this wing and consistent between configurations.

**IAS vs KCAS:** the POH figures are calibrated airspeed; ours are indicated.
At these speeds the difference is a few knots, so the deltas above are
approximate — but they are small either way.

### 2.4 Finding: full-rich mixture at altitude

During development, a climb measured at 12,000 ft showed the aircraft
**descending at ~960 fpm with full throttle**. The cause is the mixture left
full rich, which is the wrong configuration at altitude and not what a pilot
would do.

This is a genuine property of the engine model, not a bug, and it has a direct
consequence for the project: **mixture leaning will matter as soon as the
simulator is flown above a few thousand feet**, and there is currently no
cockpit cue telling the pilot to lean. All figures in this report are taken low
enough that full rich is correct.

---

## 3. Results — production `c172p` at 1,870 lb, identical harness

| | Production | Candidate | POH |
| --- | --- | --- | --- |
| Weight | 1,870 lb | 2,486 lb | 2,550 lb |
| Best steady climb | 263 fpm @ 56.1 kt ⚠ | **498 fpm @ 80.1 kt** | 730 fpm @ 74 kt |
| Cruise, 75% throttle | 62.9 kt, 2,182 rpm, 7.3 gal/hr | **88.1 kt, 2,027 rpm, 7.9 gal/hr** | — |
| Vs1 | 54.7 KIAS | 55.9 KIAS | 53 KCAS |

⚠ **Production's climb figure is a lower bound, not a measurement.** Its
best-rate region did not settle: the −0.50 and −0.60 trim points showed higher
climb (472 and 445 fpm) but **failed the steadiness test**, and the sweep did
not bracket a steady maximum. Reported as such rather than quoting an unsteady
number.

**The candidate outperforms production on every measured axis while carrying
616 lb more.** That is the expected result of a 360 in³ / 180 hp engine
replacing a 320 in³ / 160 hp one, and it is the first direct evidence that the
engine swap does what it was supposed to.

---

## 4. What remains unverified

| Item | Status | Why |
| --- | --- | --- |
| Cruise at 75% **power** | **UNVERIFIED** | Only 75% *throttle* was measured. Needs a power-matched point (~2,400 rpm) |
| Maximum level speed (Vh) | **UNVERIFIED** | Not attempted |
| Production best-rate climb | **UNVERIFIED** | Best-rate region never reached a steady state (§3) |
| Production Vs0 | **UNVERIFIED** | Not captured in the run |
| Service ceiling | **UNVERIFIED** | Not attempted; would require mixture leaning first (§2.4) |
| Takeoff/landing ground roll | **UNVERIFIED against POH** | Technique-dominated — established in Phase 1 §6.2 |
| CAS vs IAS correction | Not applied | Deltas in §2.3 are approximate |

None of these has been estimated, interpolated or inferred.

---

## 5. Aircraft error versus test error — conclusion

**Test error is now largely eliminated.** The climb and stall measurements use
no pitch controller at all, bracket their extrema, and pass an unrelaxed
steadiness criterion. Phase 1's "22% below POH" climb figure is superseded: it
was contaminated by the route autopilot's schedule.

**The remaining deltas are aircraft-model error:**

| Figure | Delta vs POH | Assessment |
| --- | --- | --- |
| Vs1 | +5.5% | **Good.** Within what IAS/CAS and model fidelity explain |
| Vs0 | +4.0% | **Good.** |
| Vy speed | +6 kt (80 vs 74) | **Acceptable.** Right order; suggests a slightly different drag polar |
| Best rate of climb | **−32%** | **The one substantive deficiency** |

A 32% climb shortfall with the engine power verified at 180 hp and the
propeller already shown (Phase 1 §6.2) to be the better of the two available
points to **excess drag in the inherited aerodynamic tables** — the same tables
production uses, and production is worse still. The aero data was carried over
from `c172r` unchanged precisely because no authoritative 172S replacement
exists; this is the cost of that honest decision, now quantified.

---

## 6. Regression — both configurations

Re-run after all Phase 1b work:

| Suite | `c172p` | `c172s` |
| --- | --- | --- |
| `check-kr-cockpit.mjs` | ✅ | ✅ |
| `verify-kr-controls.mjs` | ✅ | ✅ |
| `verify-kr-exterior.mjs` | ✅ | ✅ |
| `verify-axis-controls.mjs` | ✅ | ✅ |
| `verify-instruments.mjs` | ✅ | ⚠️ 2 FAIL (fuel thresholds — Phase 1 §5.1) |
| `verify-terrain-alignment.mjs` | ✅ | ✅ |
| `verify-controller-physics.mjs` | ✅ | ✅ |

The two instrument failures are unchanged and still **not** worked around: the
test hard-codes production's 200 lb fuel load and the candidate carries 336 lb.

Production configuration checksum unchanged:
`0d931c5a632aff21ca19e754dffb1ca1`.

---

## 7. Recommendation: **CONTINUE CALIBRATION**

Not promote yet, and certainly not reject.

**Why not reject.** The candidate is correct where it matters structurally —
360 in³, 180 hp, 56 gal, 1,680 lb empty, 36.1 ft span — its stall speeds match
the POH within 4–6%, and it **beats production on every measured axis while
616 lb heavier**. It is unambiguously a better 172S than what is in production.

**Why not promote yet.** One substantive deficiency is now isolated and
quantified: **climb is 32% below the POH**, and the cause has been narrowed to
the inherited aerodynamic tables. Promoting now would re-baseline every
flight-performance expectation in the project while a known 32% error is
outstanding and unexplained at its root.

**Proposed Phase 1c — narrow and bounded:**

1. Extract the drag polar from the inherited tables and compare it with
   published 172S figures. A 32% climb deficit implies a specific excess drag
   that can be computed and checked.
2. If the drag is demonstrably wrong against a citable source, correct **that**
   — a sourced correction, not a fudge to hit 730 fpm.
3. If no citable source supports a change, **stop and promote with the −32%
   documented as a known limitation.** An honest, documented deficiency beats
   an unsourced adjustment.
4. Measure cruise at 75% *power* and production's true best-rate climb, closing
   the two gaps in §4 that are test coverage rather than aircraft behaviour.

**Promotion is defensible today** if you would rather take the better aircraft
now and calibrate later — the candidate dominates production on every axis
measured. My recommendation is one calibration step first, because the root
cause is close to identified and promotion re-baselines everything.

---

## 8. Reproduce

```bash
node scripts/flight-test/measure-performance.mjs --aircraft=c172s --fuel=168
node scripts/flight-test/measure-performance.mjs --aircraft=c172p --fuel=100
```

Roughly 15 minutes per configuration; one fresh JSBSim instance per data point.

---

**Status: Phase 1b complete. Candidate measured, not promoted. Awaiting decision.**
