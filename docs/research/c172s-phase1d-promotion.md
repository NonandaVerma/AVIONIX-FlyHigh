# Phase 1d — C172S Promoted to Production

> **Status: Current FDM & Exterior Alignment Baseline (`2026-12-09`, reconciled `2026-12-11`).**  
> `c172s` remains production default (`c172p` legacy `?aircraft=c172p`). Phases 2, D, E, G, H, four-zone HUD, and `InstructorPanel` have since been implemented on top of this baseline; see [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md).

**Status: promoted. One outstanding failure on the LEGACY configuration, reported below — not worked around.**

Date: 2026-12-09

The Cessna 172S candidate verified in Phases 1, 1b and 1c is now the
simulator's default aircraft. The original C172P is retained and selectable.

---

## 1. Aircraft loading behaviour

`src/simulation/workers/fdm.worker.js`:

```js
const DEFAULT_AIRCRAFT = 'c172s';
```

| Configuration | Role | How to load |
| --- | --- | --- |
| **`c172s`** | **PRODUCTION** | Default. `http://localhost:5173/` |
| `c172p` | **LEGACY** regression baseline | `?aircraft=c172p`, or `AIRCRAFT=c172p node scripts/<suite>.mjs`, or `--aircraft=c172p` for headless harnesses |

The legacy configuration is **retained, not deleted**: every pre-Phase-1d test
result was measured against it, so removing it would destroy the ability to
reproduce them.

**Rollback** is a one-word change to `DEFAULT_AIRCRAFT`. No configuration file
was modified in either direction, so rolling back restores the previous
behaviour exactly — with the caveat in §3 about gear offsets.

Unknown ids still throw rather than silently falling back, so a test cannot
believe it measured one aircraft while measuring another.

---

## 2. Production specification

| | C172S (production) | Real 172S | C172P (legacy) |
| --- | --- | --- | --- |
| Engine | Lycoming IO-360, 360 in³ | IO-360-L2A | IO-320, 320 in³ |
| Rated power | 180 hp @ 2,700 rpm | 180 hp @ 2,700 | 160 hp |
| Propeller | 75 in, 2-blade fixed | 76 in McCauley | 75 in, 2-blade fixed |
| Fuel capacity | **56 US gal** (2 × 168 lb) | 56 gal (53 usable) | 61.7 gal |
| Empty weight | **1,680 lb** | 1,680 lb | 1,500 lb |
| Gross at start | 2,496 lb | MTOW 2,550 lb | 1,880 lb |
| Wingspan | 36.1 ft | 36 ft 1 in | 35.8 ft |

### 2.1 Known limitation — shipped deliberately

| | Measured | POH 172S |
| --- | --- | --- |
| **Best rate of climb** | **498 fpm** @ 2,486 lb | **730 fpm** @ 2,550 lb |
| Measured Vy | 80.1 KIAS | 74 KIAS |
| Vs1 (flaps up) | 55.9 KIAS | 53 KCAS |
| Vs0 (flaps 30) | 49.9 KIAS | 48 KCAS |

**Root cause (Phase 1c): the inherited JSBSim piston-engine power delivery, not
drag.** At the best-climb point the engine produces **121.6 hp of its 180 hp
rating** (2,338 rpm, 22.9 inHg). The airframe's lift-to-drag ratio measures
**10.5**, which is correct for a 172; at rated power the model would climb
1,051 fpm and *exceed* the POH.

**This simulator is not POH-accurate in climb performance.** Stall speeds are
within 4–6%; climb is 32% low. The same fault affects the legacy configuration
more severely (100 hp of 160 rated). Not addressed in this phase, by
instruction.

---

## 3. Gear alignment re-derived

Rest-state gear compression was re-measured at the new weight, since the
contact points are identical between configurations but the struts squash
differently.

| | Legacy c172p @ 1,880 lb | **Production c172s @ 2,496 lb** |
| --- | --- | --- |
| Nose compression | 0.2191 ft | **0.3312 ft** |
| Main compression | 0.1430 / 0.1315 ft | **0.1757 / 0.1757 ft** |
| CG height AGL | 1.3279 m | **1.3469 m** |
| Pitch at rest | 2.66° | **0.21°** |

`src/aircraft/geometry.js` `GEAR[].restCompressionM` updated to the production
values. `src/aircraft/krExteriorConfig.js` `KR_OFFSET.y` re-derived.

### 3.1 Measured visual alignment

| | Before Phase 1d | **After** |
| --- | --- | --- |
| Main tyres | +3.5 cm floating | **0.0 cm** |
| Nose tyre | +7.5 cm floating | **+1.3 cm** |

The nose float largely disappeared because the promoted aircraft sits almost
level at rest (0.21° versus 2.66°). `KR_NOSE_FLOAT_M` updated 0.084 → 0.013,
and the test bound was **tightened** from `< 0.15` to `< 0.05` to follow the
measurement down rather than leave slack.

**Honest note on `KR_OFFSET.y`:** it carries two terms — a derived −1.2987
(uncompressed contact plus strut compression) and a **measured residual of
−0.0460**. The derivation assumes the asset's tyre touches ground at its
bounding-box minimum, which it does not exactly. The residual is written as a
separate term with its own comment so the derivation stays checkable and the
correction stays visible rather than being folded in and hidden.

**Legacy side effect:** with production gear offsets, the legacy configuration
renders its mains **4.5 cm below** the runway surface and its nose 4.0 cm above.
Both still pass the suite's tolerances. Accepted: `c172p` is a physics
regression baseline, not a configuration anyone flies for its appearance.

---

## 4. Test changes

### 4.1 `scripts/verify-instruments.mjs` — fuel assertions corrected

The two failures carried since Phase 1 are fixed, by making the test measure
rather than assume:

```js
// before — baked in the c172p's 200 lb load
check('Fuel gauge has a real quantity', res.FUEL > 0 && res.FUEL < 95, ...);
check('Fuel has actually been burned', res.FUEL < 90.7, ...);

// after — captures the aircraft's own starting fuel
check('Fuel gauge has a real quantity', res.FUEL > 0 && res.FUEL <= res.FUEL_START + 0.1, ...);
check('Fuel has actually been burned', res.FUEL < res.FUEL_START, ...);
```

**This strengthens the assertion.** The old version would pass on any aircraft
whose fuel happened to sit below a hard-coded 90.7 kg, including one that
burned nothing. The new one proves fuel went **down from wherever it started**,
on any configuration. Results:

```
PRODUCTION  Fuel gauge has a real quantity — 151.8 kg of 152.4 kg at start   OK
            Fuel has actually been burned — 0.57 kg used                     OK
LEGACY      Fuel gauge has a real quantity — 90.1 kg of 90.7 kg at start     OK
            Fuel has actually been burned — 0.58 kg used                     OK
```

No unrelated assertion was touched. 15/15 on both configurations.

### 4.2 `scripts/flight-test.mjs` — no re-baselining was needed

The brief anticipated threshold changes. **None were made, because none were
required.** The existing thresholds are meaningful ranges rather than
point values, and the heavier aircraft satisfies them:

| Check | Threshold | Legacy result | Production result |
| --- | --- | --- | --- |
| Rotation speed | 45–75 kt | 66.9 kt | **73.1 kt** |
| Climb rate | 300–1500 fpm | 1108 fpm | **667 fpm** |
| Touchdown sink | < 500 fpm | −285 fpm | **−205 fpm** |
| Braked to a stop | — | 4.9 kt | **5.0 kt** |
| No stall at any point | — | 8.9° max alpha | **7.7° max alpha** |

Changing thresholds that the aircraft already passes would have weakened the
suite for no reason.

### 4.3 Harness defaults

`verify-controller-physics.mjs` and `measure-performance.mjs` now default to
`c172s`, with `--aircraft=c172p` for the legacy baseline. Thirty-two browser
suites already honoured `AIRCRAFT=`; their header comments were corrected to
say `c172p` is now the alternative.

---

## 5. Regression results

### 5.1 Browser suites — both configurations

| Suite | PRODUCTION `c172s` | LEGACY `c172p` |
| --- | --- | --- |
| `check-kr-cockpit.mjs` | ✅ PASSED | ✅ PASSED |
| `verify-kr-controls.mjs` | ✅ PASSED | ✅ PASSED |
| `verify-kr-exterior.mjs` | ✅ PASSED | ✅ PASSED |
| `verify-instruments.mjs` | ✅ **15/15** | ✅ **15/15** |
| `verify-axis-controls.mjs` | ✅ PASSED | ✅ PASSED |
| `verify-terrain-alignment.mjs` | ✅ VERIFIED | ✅ VERIFIED |

### 5.2 Flight

| Suite | PRODUCTION `c172s` | LEGACY `c172p` |
| --- | --- | --- |
| `verify-controller-physics.mjs` | ✅ COMPLETED | ✅ COMPLETED |
| `flight-test.mjs` | ✅ **ALL CHECKS PASSED** | ❌ **1 CHECK FAILED** |

---

## 6. ⚠️ Outstanding failure — legacy configuration

```
AIRCRAFT=c172p node scripts/flight-test.mjs
[ FAIL ] Arrived on the commanded heading — target 203°, actual 165°, error 38°
         max bank 13.0°
```

**Reproducible**, not intermittent: identical to the degree across repeated
runs. The production configuration passes the same check comfortably (4° error,
21.6° bank).

What is known:

- The legacy aircraft is **banking only 13°** where it previously reached 31.4°,
  so the turn is under-flown and the heading capture falls short.
- **No aerodynamic, engine or configuration parameter was changed** for
  `c172p`. Its XML checksum is unchanged from before Phase 0.
- The failing check is a **test-pilot performance** assertion, not a safety
  assertion. "Stayed upright", "no stall", "touchdown survivable" and "braked
  to a stop" all pass.

What is **not** known: whether this is a genuine behavioural regression or an
artefact of the real-time browser test's pacing under load. This phase's
instruction was not to investigate unrelated systems, so it was not chased.

**This is recorded as an open failure. Phase 1d is not claimed complete on the
legacy configuration.** Production is green on every suite.

---

## 7. Files changed

| File | Change |
| --- | --- |
| `src/simulation/workers/fdm.worker.js` | `DEFAULT_AIRCRAFT` → `'c172s'`; documentation of roles and rollback |
| `src/aircraft/geometry.js` | `GEAR[].restCompressionM` re-derived; verification block rewritten with both configurations' measured rest states |
| `src/aircraft/krExteriorConfig.js` | `KR_OFFSET.y` re-derived with a separately-stated measured residual; `KR_NOSE_FLOAT_M` 0.084 → 0.013 |
| `scripts/verify-instruments.mjs` | Fuel assertions now measure the aircraft's own starting load |
| `scripts/verify-kr-exterior.mjs` | Nose-float bound **tightened** 0.15 → 0.05 |
| `scripts/flight-test/verify-controller-physics.mjs` | Default aircraft → `c172s` |
| `scripts/flight-test/measure-performance.mjs` | Default aircraft → `c172s` |
| 32 × `scripts/*.mjs` | Header comments corrected (`AIRCRAFT=c172p` is now the alternative) |

**Not changed:** any aircraft or engine XML, any aerodynamic or engine
parameter, any cockpit, control, instrument, terrain or camera code.

### Final checksums

```
63511a2845ad466152570b0a34f5279b  aircraft/c172s/c172s.xml      PRODUCTION
0d931c5a632aff21ca19e754dffb1ca1  aircraft/c172p/c172p.xml      LEGACY (unchanged since Phase 0)
8c2297fb8dceb7a932fd8011c8ebce72  engine/engIO360C.xml
316b229b403f6ce92da495abe06715ef  engine/prop_Clark_Y7570.xml
```

---

## 8. Remaining limitations

1. **Climb 32% below POH** — §2.1. Root cause identified, deliberately not fixed.
2. **Legacy `flight-test.mjs` heading-capture failure** — §6. Open.
3. **Cruise at 75% *power*, max level speed, service ceiling** — unverified (Phase 1b §4).
4. **Legacy visual gear offset of 4.5 cm** — §3.1. Accepted.
5. **Inertias and aerodynamics inherited**, not 172S-specific (Phase 1 §8).
6. **Full-rich mixture at altitude loses excessive power**, with no cockpit cue to lean (Phase 1b §2.4).

---

## 9. Verify

```bash
# Production (default)
node scripts/flight-test.mjs
node scripts/verify-instruments.mjs
node scripts/verify-kr-exterior.mjs

# Legacy baseline
AIRCRAFT=c172p node scripts/verify-instruments.mjs
node scripts/flight-test/verify-controller-physics.mjs --aircraft=c172p --fuel=100

# Performance figures
node scripts/flight-test/measure-performance.mjs --fuel=168
node scripts/flight-test/diagnose-climb-power.mjs c172s 2000 75 0.02
```

---

**Status: C172S promoted to production. Production regression fully green. One legacy-configuration failure open and unresolved.**
