# Phase 1c — Drag Investigation

> **Status: Current Root-Cause Reference (`2026-12-09`, reconciled `2026-12-11`).**  
> `c172s` was promoted per this document's recommendation in Phase 1d, while the diagnosed `121.6 / 180 hp` piston power lapse at `2,000 ft` (`-32%` climb deficit) remains an active shipped limitation (`fdm.worker.js:68-72`, [`KNOWN_ISSUES_AND_TECHNICAL_DEBT.md`](../../KNOWN_ISSUES_AND_TECHNICAL_DEBT.md) `P1`).

**Status: investigation complete. Excess drag NOT confirmed. No parameter was changed.**

Date: 2026-12-09
Question: is the candidate's 498 fpm best climb (against a POH 730 fpm) caused
by excessive drag in the inherited aerodynamic tables?

**Answer: no. The drag is correct. The engine is delivering 121.6 hp of its
180 hp rating, and that accounts for the entire shortfall and more.**

---

## 1. What was inspected

### 1.1 The candidate's drag build-up

`public/aircraft-configs/aircraft/c172s/c172s.xml`, `<axis name="DRAG">`:

| Function | Form | Value |
| --- | --- | --- |
| `aero/coefficient/CDo` | constant | **0.026** |
| `aero/coefficient/CDDf` | table vs `fcs/flap-pos-deg` | flap drag increment |
| `aero/coefficient/CDwbh` | 2-D table vs `aero/alpha-rad` × `fcs/flap-pos-deg` | wing-body-horizontal-tail drag |
| `aero/coefficient/CDDe` | constant | 0.0600 (elevator) |
| `aero/coefficient/CDbeta` | constant | 0.1700 (sideslip) |

A parasite drag coefficient of **CDo = 0.026** is entirely typical for a
strut-braced, fixed-gear light single. Nothing here looked anomalous on
inspection — but inspection is not evidence, so it was measured.

### 1.2 The engine's ACTUAL operating condition (task 2)

This is the measurement the brief specifically asked for, and it is where the
answer turned out to be.

New diagnostic: `scripts/flight-test/diagnose-climb-power.mjs`. It reuses the
Phase 1b method unchanged — pitch set by trim only, wings levelled on lateral
axes only, one fresh JSBSim instance — and closes the energy balance at a
steady climb point:

```
shaft power -> propeller -> thrust power
thrust power - drag power = excess power = climb rate x weight / 33000
```

Four of those five terms are directly observable, so the fifth is not a matter
of opinion.

---

## 2. Measurement — candidate at the best-climb point

`node scripts/flight-test/diagnose-climb-power.mjs c172s 2000 75 0.02`

```
=== c172s @ 2000 ft, trim 0.02 ===
  weight                2486 lb
  IAS / climb           80.3 kt / 422 fpm
  alpha                 4.2 deg
  --- engine ---
  RPM                   2338  (rated 2700)
  manifold pressure     22.9 inHg
  SHAFT POWER           121.6 hp   (rated 180)
  --- propeller ---
  thrust                357 lbf
  thrust power          96.8 hp
  efficiency            0.796
  --- airframe ---
  drag                  236 lbf
  drag power            64.1 hp
  LIFT/DRAG RATIO       10.5   (a real 172 is about 10-11 at Vy)
  --- balance ---
  excess power          31.8 hp   (climb x W / 33000)
  thrust - drag power   32.7 hp   (should match)
```

**The energy balance closes**: 96.8 − 64.1 = 32.7 hp against 31.8 hp of excess
power computed independently from the climb rate. A 3% residual over four
separately-derived quantities means the measurement is sound and no term is
missing.

---

## 3. Was excessive drag confirmed? **No.**

Three independent lines of evidence, all pointing the same way.

### 3.1 The lift-to-drag ratio is correct

At the best-climb point the aircraft generates **236 lbf of drag at 2,486 lb**,
giving **L/D = 10.5**. A real Cessna 172 at Vy sits at roughly 10–11.

If drag were the cause of a 32% climb deficit, L/D would have to be far worse
than this. It is not. **The airframe is not draggy.**

### 3.2 Correcting the drag would overshoot the POH, not meet it

Holding the measured propeller efficiency of 0.796, if the engine delivered its
full 180 hp rating at this point:

```
thrust power  = 180 x 0.796        = 143.3 hp
excess power  = 143.3 - 64.1       =  79.2 hp
climb rate    = 79.2 x 33000/2486  = 1051 fpm
```

**1,051 fpm against a POH figure of 730 fpm.** The model would *exceed* the
real aircraft by 44% on rated power alone. That is only possible if the drag is
already **lower** than the real aircraft's, not higher.

Reducing drag to chase 730 fpm would therefore be moving a correct parameter in
the wrong direction to compensate for a different fault. That is precisely the
"arbitrary coefficient tuning to force a POH match" the brief forbids.

### 3.3 The shortfall is fully accounted for by engine power

Working backwards from the POH: 730 fpm at 2,550 lb requires 56.4 hp of excess
power. With ~64 hp of drag power at this speed and 0.796 propeller efficiency,
the real aircraft needs roughly **144 hp of shaft power at Vy** — about 80% of
rated, which is exactly what a fixed-pitch 172S achieves in the climb.

**We deliver 121.6 hp.** The ~22 hp shortfall against that 144 hp is the climb
deficit, and it is an engine-model shortfall, not an airframe one.

---

## 4. Supporting measurements

| Condition | RPM | MAP | Shaft power | % of rating |
| --- | --- | --- | --- | --- |
| Candidate, 2,000 ft climb | 2,338 | 22.9 inHg | **121.6 hp** | 68% |
| Candidate, sea level | 2,437 | 25.8 inHg | **158.5 hp** | 88% |
| Production, 2,000 ft climb | 2,355 | 21.5 inHg | **100.0 hp** | 62% |

Three observations:

1. **The engine recovers most of its rating near sea level** (88%), so the
   model is not simply broken — it is losing more power with altitude than a
   real normally-aspirated engine does. 2,000 ft should cost roughly 6%, not
   the ~20% seen here.
2. **Manifold pressure is low at full throttle.** At 2,000 ft, ambient is about
   27.8 inHg and a real full-throttle MAP would be ~26–27. The model shows
   22.9.
3. **Production is worse on the same measure** (62% of its rating), which is
   consistent with Phase 1b's finding that the candidate outperforms production
   on every axis. This is a property of the shared JSBSim piston-engine model,
   not something the candidate introduced.

---

## 5. Evidence and sources used

| Claim | Basis |
| --- | --- |
| Energy balance at the climb point | Direct measurement, JSBSim properties, balance closes to 3% |
| L/D ≈ 10.5 at Vy | Measured: weight / `forces/fwx-aero-lbs` |
| A real 172's L/D at Vy is ~10–11 | Standard figure for this airframe class |
| POH 730 fpm @ 2,550 lb, Vy 74 KIAS | Cited in Phase 1b §1 |
| Engine rated 180 hp @ 2,700 rpm | `engIO360C.xml`; resolved in Phase 1 §2 |
| CDo = 0.026 | Read from the candidate configuration |

**No authoritative Cessna 172S drag polar was found**, and none was sought
beyond the project's existing research — the brief's instruction was to avoid
broad unrelated research, and the measurements above made further searching
unnecessary: there is nothing to correct.

---

## 6. Parameter changes

**None.**

No aerodynamic coefficient, table, engine parameter or configuration value was
altered in Phase 1c. No calibration copy was created, because no defensible
correction exists to put in one.

Checksums, unchanged from Phase 1b:

```
0d931c5a632aff21ca19e754dffb1ca1  aircraft/c172p/c172p.xml   (production)
63511a2845ad466152570b0a34f5279b  aircraft/c172s/c172s.xml   (candidate)
8c2297fb8dceb7a932fd8011c8ebce72  engine/engIO360C.xml
```

The only files added are `scripts/flight-test/diagnose-climb-power.mjs` and
this report. No cockpit, control, instrument, terrain or unrelated system was
touched.

---

## 7. Before/after and regression

Because nothing was changed, there is no "after" to compare: **the Phase 1b
results stand unaltered.**

| Figure | Phase 1b | Phase 1c | POH |
| --- | --- | --- | --- |
| Best rate of climb | 498 fpm @ 2,486 lb | unchanged | 730 fpm @ 2,550 lb |
| Vy (measured) | 80.1 KIAS | unchanged | 74 KIAS |
| Vs1 | 55.9 KIAS | unchanged | 53 KCAS |
| Vs0 | 49.9 KIAS | unchanged | 48 KCAS |

Regression suite, both configurations, re-run after Phase 1c:

| Suite | `c172p` | `c172s` |
| --- | --- | --- |
| `check-kr-cockpit.mjs` | ✅ | ✅ |
| `verify-kr-controls.mjs` | ✅ | ✅ |
| `verify-kr-exterior.mjs` | ✅ | ✅ |
| `verify-axis-controls.mjs` | ✅ | ✅ |
| `verify-instruments.mjs` | ✅ | ⚠️ 2 FAIL (fuel thresholds, Phase 1 §5.1 — still not worked around) |
| `verify-terrain-alignment.mjs` | ✅ | ✅ |
| `verify-controller-physics.mjs` | ✅ | ✅ |

Stall behaviour could not be invalidated by this phase, since no parameter
changed.

---

## 8. Remaining performance discrepancies

| Figure | Delta vs POH | Root cause |
| --- | --- | --- |
| **Best rate of climb, −32%** | 498 vs 730 fpm | **Engine power delivery** — 121.6 hp of 180 rated. Not drag. |
| Vy speed, +6 kt | 80 vs 74 KIAS | Consistent with a slightly flatter drag polar than the real aircraft |
| Vs1 / Vs0, +4–6% | 55.9 / 49.9 | Within model and IAS-vs-CAS fidelity. Acceptable |
| Cruise at 75% **power** | unverified | Only 75% throttle measured (Phase 1b §4) |
| Max level speed, service ceiling | unverified | Not attempted |

Newly identified and **out of Phase 1c scope**:

- The piston-engine model loses roughly 20% of its power by 2,000 ft where a
  real normally-aspirated engine loses about 6%.
- Full-throttle manifold pressure sits ~4 inHg below ambient-minus-induction.
- Both affect **production as well**, and production more severely.

---

## 9. Decision and recommendation

The brief's condition is explicit: *"If reliable evidence supports a
correction, validate it. If not, stop calibration and recommend promoting the
candidate with its climb-performance limitation explicitly documented."*

**No reliable evidence supports an aerodynamic correction. Calibration stops here.**

### Recommendation: **PROMOTE the candidate**, with the limitation documented.

Reasons:

1. **The drag hypothesis is refuted, not merely unproven.** L/D is correct, and
   at rated power the model would exceed the POH by 44% — so the drag is if
   anything slightly low. Changing it would be tuning a correct parameter to
   mask a different fault.
2. **The candidate is the better aircraft on every measured axis**: 360 in³,
   180 hp, 56 gal, 1,680 lb empty, stalls within 4–6% of the POH, and it
   out-climbs and out-cruises production while carrying 616 lb more.
3. **The remaining deficiency is inherited, not introduced.** The engine power
   model affects production too, and worse. Keeping production to avoid a −32%
   climb error means keeping an aircraft with a larger one plus the wrong
   engine, wrong fuel capacity and wrong weight.

### Conditions that should accompany promotion

1. Re-derive `src/aircraft/geometry.js` gear offsets for the 4.5 cm shift
   (Phase 1 §5.2).
2. Re-baseline `verify-instruments.mjs` fuel thresholds for the 336 lb load —
   **re-baseline, not widen**.
3. Re-baseline `scripts/flight-test.mjs` expectations, which were set against
   production's lighter airframe.
4. Record the −32% climb limitation and its root cause in user-facing docs.

### Suggested future work, outside this phase

Investigate the JSBSim piston-engine power model — specifically full-throttle
manifold pressure and the altitude lapse. That is where the remaining climb
error lives, it affects both configurations, and fixing it would improve
fidelity without touching aerodynamics.

---

## 10. Reproduce

```bash
node scripts/flight-test/diagnose-climb-power.mjs c172s 2000 75 0.02   # candidate climb
node scripts/flight-test/diagnose-climb-power.mjs c172s  500 110 0.02  # near sea level
node scripts/flight-test/diagnose-climb-power.mjs c172p 2000 75 -0.34  # production
```

---

**Status: Phase 1c complete. Excess drag refuted. No parameter changed. Promotion recommended, awaiting approval.**
