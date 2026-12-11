# Phase 1 — Cessna 172S Candidate Configuration Verification

> **Status: Historical Phase 1 Milestone (`2026-12-09`, reconciled `2026-12-11`).**  
> The "NOT promoted" status below applied only to Phase 1 before Phases 1b–1d: `c172s` was **promoted to production default** in [`c172s-phase1d-promotion.md`](./c172s-phase1d-promotion.md), and the `verify-instruments.mjs` fuel checks were fixed (`15/15`). See [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md).

**Status: candidate built, measured, and NOT promoted. Production is unchanged.**

Date: 2026-12-09
Candidate: `public/aircraft-configs/aircraft/c172s/c172s.xml`
Production (untouched): `public/aircraft-configs/aircraft/c172p/c172p.xml`

---

## 1. Reference data

Target: **Cessna 172S Skyhawk SP, Nav III / G1000**, Lycoming **IO-360-L2A**.

| Figure | Value | Source |
| --- | --- | --- |
| Engine | Lycoming IO-360-L2A, fuel-injected, 4-cyl | [AOPA aircraft guide](https://www.aopa.org/go-fly/aircraft-and-ownership/aircraft-guide/aircraft/cessna-172) |
| Rated power | **180 hp @ 2,700 rpm** | AOPA; [Lycoming O-360 family](https://en.wikipedia.org/wiki/Lycoming_O-360) |
| Propeller | McCauley, 2-blade metal, fixed pitch | AOPA |
| Fuel capacity | **56 US gal total, 53 usable** | AOPA |
| Standard empty weight | **1,680 lb** | AOPA |
| Max takeoff weight | **2,550 lb** (2,558 ramp) | AOPA |
| Wingspan / wing area | 36 ft 1 in / 174 ft² | AOPA |
| Takeoff ground roll @ 2,550 lb, SL | **960 ft** (1,630 ft over 50 ft) | [172S POH](https://www.befa.org/wp-content/uploads/2019/12/POH-Cessna-172S.pdf) |
| Rate of climb, SL | **730 fpm** | 172S POH |
| Cruise, 75% power | 124 kt | AOPA |
| Stall Vs1 (flaps up) / Vs0 (flaps down) | 53 / 48 KCAS | 172S POH |
| Vx / Vy | 62 / 74 KIAS | 172S POH |
| Landing ground roll | 575 ft (1,335 ft over 50 ft) | 172S POH |
| Service ceiling | 14,000 ft | 172S POH |

The full POH PDF exceeded the fetch size limit; the figures above were taken
from the POH-derived summaries cited. **They have not been read off the POH
tables directly, and are recorded here as "reference", not "authoritative".**

---

## 2. Requirement 3 — the 160 hp / 180 hp discrepancy, resolved

`research/JSBSim/aircraft/c172r/README.c172r` opens with:

> *"Here are some performance figures for a Cessna 172R with one 160HP engine.
> Could someone with access to a POH check these?"*

while `research/JSBSim/engine/engIO360C.xml` declares:

```xml
<piston_engine name="IO360C">
  <displacement unit="IN3"> 360.0  </displacement>
  <maxhp>                   180.0  </maxhp>
  <maxrpm>                 2700.0  </maxrpm>
```

**Determination: the JSBSim model implements 180 hp.**

- JSBSim's `FGPiston` derives brake horsepower from the `<maxhp>` element.
  Nothing in `c172r.xml` overrides, scales or derates it.
- Confirmed from JSBSim's own startup dump. Loading **production** prints
  `MaxHP: 160.0000`; the candidate loads `engIO360C` instead.
- The README's "160 HP" describes the **real** Cessna 172R, which uses the
  same IO-360-L2A derated to 160 hp by limiting it to 2,400 rpm. The XML
  declares 2,700 rpm and 180 hp — i.e. it implements the **172S rating**, not
  the R rating.

**This is why the `c172r` config is a usable 172S base despite its name: its
engine is already specified at 172S power.**

Caveat recorded: the README's own authors asked for POH verification and never
received it. This configuration is **not POH-validated upstream.**

---

## 3. Requirement 4 — every configuration difference

### 3.1 Changes made (three, all documented in the file itself)

| Element | From (`c172r`) | To (candidate) | Justification |
| --- | --- | --- | --- |
| `fdm_config name` | `c172` | `c172s` | JSBSim loads by name; must be distinct from production |
| `description` | `Cessna C-172r` | `Cessna 172S Skyhawk (candidate)` | Honest labelling, including the word "candidate" |
| `emptywt` | 1,620 lb | **1,680 lb** | 172S standard empty weight (AOPA) |

### 3.2 Deliberately NOT changed, and why

| Element | Value | Why left alone |
| --- | --- | --- |
| Engine | `engIO360C` — 360 in³, 180 hp, 2,700 rpm | Already the 172S rating (§2) |
| Fuel | 2 × 168 lb = **56 US gal** | Exactly the 172S capacity |
| Wingspan | 36.1 ft | Matches 172S (36 ft 1 in) |
| Wing area | 174 ft² | Matches |
| Propeller | `prop_Clark_Y7570`, 75 in, 2-blade fixed, 21.6° | Real 172S uses a 76 in McCauley. Substituting was **tested and made things worse** — see §6. The 1-inch difference is left documented rather than "corrected" |
| Inertias `ixx/iyy/izz` | 948 / 1346 / 1967 | **No authoritative 172S inertia figures were found.** Inventing them would violate "do not invent missing specifications" |
| Aerodynamics | 33 functions, unchanged | No verified 172S-specific aero data available |
| Gear contacts | NOSE −6.8, MAINS 58.2 ±43 | Identical to production — what `src/aircraft/geometry.js` was derived from |
| Point masses | 180 + 180 + 120 = **480 lb** | Carried from `c172r`. **Differs materially from production's 180 lb** — see §5.1 |
| MTOW | not declared | JSBSim does not enforce a gross-weight limit; declaring one would be cosmetic |

### 3.3 Supporting files copied (unmodified)

- `public/aircraft-configs/engine/engIO360C.xml`
- `public/aircraft-configs/engine/prop_Clark_Y7570.xml`
- `public/aircraft-configs/aircraft/c172s/reset00.xml`, `reset01.xml`

---

## 4. Requirement 5 & 6 — isolation

**Production is byte-identical.** Verified by checksum before and after:

```
md5  0d931c5a632aff21ca19e754dffb1ca1  public/aircraft-configs/aircraft/c172p/c172p.xml
```

The candidate is reachable **only** by explicit request:

| Path | Mechanism |
| --- | --- |
| Browser | `?aircraft=c172s` → `SimulationClient` → worker `init` message |
| Headless physics | `--aircraft=c172s` |
| Any test script | `AIRCRAFT=c172s node scripts/<name>.mjs` |

`fdm.worker.js` holds `DEFAULT_AIRCRAFT = 'c172p'` and throws on an unknown id
rather than silently falling back — a test that believed it measured the
candidate but measured production would be worse than no test.

The worker reports which configuration actually loaded (`simulation.aircraft`),
so a run can **prove** what it measured instead of trusting a URL.

---

## 5. Requirement 7 — regression suite, both configurations

| Suite | `c172p` (production) | `c172s` (candidate) |
| --- | --- | --- |
| `check-kr-cockpit.mjs` | ✅ 15/15 | ✅ 15/15 |
| `verify-kr-controls.mjs` | ✅ 9/9 | ✅ 9/9 |
| `verify-kr-exterior.mjs` | ✅ 15/15 | ✅ 15/15 |
| `verify-axis-controls.mjs` | ✅ 11/11 | ✅ 11/11 |
| `verify-terrain-alignment.mjs` | ✅ VERIFIED | ✅ VERIFIED |
| `verify-instruments.mjs` | ✅ 15/15 | ⚠️ **2 FAILED** |
| `verify-controller-physics.mjs` | ✅ COMPLETED | ✅ COMPLETED |

### 5.1 The two instrument failures are the TEST, not the candidate

```
[ FAIL ] Fuel gauge has a real quantity — 151.8 kg
[ FAIL ] Fuel has actually been burned — -61.15 kg used
```

`scripts/verify-instruments.mjs` hard-codes production's fuel load:

```js
check('Fuel gauge has a real quantity', res.FUEL > 0 && res.FUEL < 95, ...);
check('Fuel has actually been burned', res.FUEL < 90.7, ...);
```

90.7 kg = 200 lb, production's starting fuel. The candidate starts with full
56-gallon tanks (336 lb = 152 kg), so it trips a ceiling written for a
different aeroplane. **The fuel system is working** — it reported a real
quantity and a real burn rate.

**This test has been left failing rather than relaxed.** It is config-specific
and must be re-baselined as part of any promotion, not quietly widened.

### 5.2 Requirement 9 — existing functionality under the candidate

| Item | Result |
| --- | --- |
| Exterior model + all 5 control surfaces | ✅ deflect correctly; hinge displacement 0 mm |
| **Landing gear alignment** | ✅ passes, but **shifted**: mains **+3.5 cm** (production −1.0 cm), nose **+4.8 cm** (production +7.5 cm) |
| Cockpit eyepoint | ✅ unchanged — both configs declare EYEPOINT 37/0/48 in |
| Terrain + airport | ✅ 1.91 m alignment unaffected |
| Cockpit controls, instruments, axis ownership | ✅ unchanged |
| Flight-test automation | ✅ completes a full flight on both |

**The 4.5 cm gear shift is within tolerance but is a real change**, caused by
different weight on the same strut model. If the candidate is promoted,
`src/aircraft/geometry.js` offsets and the `verify-kr-exterior` baselines
should be re-derived rather than left to absorb the difference.

---

## 6. Requirement 8 — performance measurement

All runs use the **same verified closed-loop controller**
(`scripts/flight-test/controller/FlightController.js`), the same route, the
same gains, from the same runway. Any difference is the configuration.

### 6.1 Results

| Run | Start weight | Ground roll | Climb rate | Touchdown | Centreline |
| --- | --- | --- | --- | --- | --- |
| **POH 172S reference** | 2,550 lb | **960 ft** | **730 fpm** | — | — |
| `c172p` production, as shipped | 1,880 lb | 1,123 ft | 1,017 fpm | −164 fpm | −13.7 m |
| `c172s` candidate, fuel matched to production | 2,360 lb | 1,261 ft | 648 fpm | −121 fpm | +5.6 m |
| **`c172s` candidate, full fuel (nearest POH weight)** | **2,496 lb** | **1,341 ft** | **570 fpm** | −108 fpm | +5.9 m |
| `c172s-p75` diagnostic: candidate + production propeller | 2,496 lb | 1,764 ft | 360 fpm | — | — |

### 6.2 What the numbers mean

**Climb rate — the cleanest measurement.** At 2,496 lb (within 2% of the POH's
2,550 lb reference) the candidate climbs **570 fpm against a POH 730 fpm**:
**−22%**.

Production's apparently better 1,017 fpm is **not comparable** — it is flying
at 1,880 lb, 25% below the POH reference weight. Weight is the dominant term
in climb performance.

**Ground roll is NOT POH-comparable, for either configuration.** Production at
1,880 lb (well below gross) takes 1,123 ft, where the POH quotes 960 ft at the
much heavier 2,550 lb. A lighter aeroplane cannot genuinely need a longer roll.
The discrepancy is the **measurement**, not the aircraft: the autopilot rotates
at 53 kt on a schedule tuned for cruise handling, not the POH short-field
technique, and "ground roll" here is measured to 10 ft AGL. Roughly 40–50% of
the quoted figure is technique. Only the *relative* comparison between runs is
meaningful.

**The propeller is correct.** Swapping the candidate's `prop_Clark_Y7570` for
production's `prop_75in2f` — a one-variable experiment at identical weight —
made it clearly worse: climb **570 → 360 fpm**, ground roll **1,341 → 1,764 ft**.
The candidate's own propeller is better matched to the IO-360. **The climb
shortfall is not the propeller.**

### 6.3 Measurements not obtained

Cruise speed, stall speeds (Vs0/Vs1) and fuel consumption were **not
successfully measured** and are not reported.

A purpose-built measurement harness (`scripts/compare-aircraft-config.mjs`) was
written for them and produced unusable results: an airspeed-only proportional
pilot drove the elevator to its clamp, pitched the aircraft to 49° and
porpoised between +3,200 and −3,800 fpm. Replacing it with a pitch-attitude
controller with rate damping improved stability but still failed to establish a
steady climb. Rather than report numbers from an unstable test, the work was
moved to the existing verified controller, which does not currently expose
cruise/stall manoeuvres.

**Obtaining these figures requires adding cruise and stall manoeuvres to the
verified controller.** That is Phase 1 follow-up work, not something to fake.

The script is retained, with its failure documented in its header, because the
negative result is itself useful: it is a worked example of why this project
flies closed-loop tests rather than open-loop ones.

---

## 7. A production bug found and fixed during this milestone

`src/devtools/FlightTestBridge.jsx` — `releaseOwnedAxes()` wrote
`{elevator: 0, aileron: 0, rudder: 0, brake: 0}` **unconditionally**, and was
called from the effect's cleanup. React re-runs that cleanup whenever `scene`
changes identity, and twice at mount under StrictMode. So **merely re-rendering
zeroed the flight controls**, stomping whatever the pilot, the keyboard or a
test had commanded.

Symptom: an aircraft that pitched up, abruptly pitched over and descended, with
`simulation.controls.elevator` reading `0` immediately after being set to 0.30.

Found by monkey-patching `setControls` and printing the stack of whoever wrote
the zero. Fixed so that it neutralises **only when the bridge was actually
flying**; unmount releases ownership without writing values.

This is dev-only code (verified absent from `dist/`), but it affected manual
flying in development and may explain some of the handling difficulty reported
earlier.

---

## 8. Limitations

1. Reference figures are from POH-derived summaries, **not read off POH tables
   directly**. Treat as reference, not authoritative.
2. The upstream `c172r` config is **not POH-validated by its own authors**.
3. **Inertias are inherited, not 172S-specific.** No authoritative data found.
4. **Aerodynamic coefficients are inherited.** The candidate is a 172S in
   engine, fuel, weight and dimensions — not in verified aerodynamics.
5. **Payload differs from production**: 480 lb of point masses vs 180 lb. The
   candidate is a fully-loaded aeroplane; production is a light one. This is
   arguably *more* realistic for training, but it is a change in what is being
   simulated, not only in the aircraft type.
6. Ground-roll figures are technique-dominated and not POH-comparable.
7. Cruise, stall and fuel-burn remain unmeasured (§6.3).
8. The 4.5 cm gear-alignment shift would need re-derivation on promotion.
9. `verify-instruments.mjs` thresholds are production-specific.

---

## 9. Recommendation

**Do not promote yet.** The candidate is structurally the right aircraft and
the wrong promotion would silently re-baseline every flight-performance
expectation in the project.

**What the candidate gets right** — and it is most of what matters:

| | Production | Candidate | 172S |
| --- | --- | --- | --- |
| Engine displacement | 320 in³ ❌ | **360 in³** ✅ | 360 in³ |
| Rated power | 160 hp ❌ | **180 hp** ✅ | 180 hp |
| Fuel capacity | 61.7 gal ❌ | **56 gal** ✅ | 56 gal |
| Empty weight | 1,500 lb ❌ | **1,680 lb** ✅ | 1,680 lb |
| Wingspan | 35.8 ft ⚠ | **36.1 ft** ✅ | 36.1 ft |

**What blocks promotion:**

1. **Climb is 22% below the POH** at comparable weight, and we do not yet know
   why. The propeller has been eliminated. Remaining suspects: inherited
   aerodynamics, or the controller climbing at a speed that is not Vy for this
   weight — a *measurement* fault, not an aircraft one.
2. **Cruise, stall and fuel burn are unmeasured.** Promoting an aircraft whose
   stall speed has never been checked would be unwise in a training emulator.

**Proposed next step (Phase 1b), small and bounded:**

1. Add steady-state **cruise**, **stall** and **Vy climb** manoeuvres to the
   verified controller, so all three missing figures can be measured properly.
2. Re-measure the candidate against the POH on those.
3. If the climb delta persists at true Vy, investigate the inherited aero;
   if it closes, the delta was the test.

Only then make the promotion decision, which should also include re-deriving
`geometry.js` offsets and re-baselining `verify-instruments.mjs`.

---

## 10. How to reproduce

```bash
# Production (default) and candidate, full closed-loop flight:
node scripts/flight-test/verify-controller-physics.mjs
node scripts/flight-test/verify-controller-physics.mjs --aircraft=c172s --fuel=168

# Weight-matched comparison:
node scripts/flight-test/verify-controller-physics.mjs --aircraft=c172p --fuel=100
node scripts/flight-test/verify-controller-physics.mjs --aircraft=c172s --fuel=100

# Propeller isolation experiment:
node scripts/flight-test/verify-controller-physics.mjs --aircraft=c172s-p75 --fuel=168

# Any browser suite, against either configuration:
node scripts/verify-kr-exterior.mjs
AIRCRAFT=c172s node scripts/verify-kr-exterior.mjs

# In the app:  http://localhost:5173/?aircraft=c172s
```

---

**Status: Phase 1 complete. Candidate built, isolated, regression-tested and
measured. NOT promoted. Awaiting review.**
