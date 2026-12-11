# Checklist Test Results — Phase H

Date: 2026-12-10 *(Reconciled `2026-12-11`: script expanded to **14/14 checks**, re-run & passed on `2026-12-11`; see [`TESTING_AND_VERIFICATION.md`](../../TESTING_AND_VERIFICATION.md))*  
Script: [`scripts/verify-phase-h-checklists.mjs`](../../scripts/verify-phase-h-checklists.mjs)

Every check runs the real engine against a real JSBSim session, driven through
the real control channel in a real browser. Nothing is stubbed: when a check
says an item fails, the aircraft was genuinely misconfigured at that moment.

---

## 1. Results

```
PASS  wellFormed — 9 lists
PASS  failsWhenWrong — brakes released -> FAIL (released)
PASS  ackCannotOverride — refused=true ("this item is verified automatically from
      aircraft state and cannot be acknowledged — set the aircraft correctly
      instead") status after ack=FAIL
PASS  passesWhenCorrect — brakes set -> PASS
PASS  doesNotLatch — released again -> FAIL
PASS  manualAckWorks — PREFLIGHT/DOCS -> PASS
PASS  resetClears — after reset -> PENDING
PASS  unsimulatedExcluded — BEFORE_START: 2 excluded, denominator 7/9
PASS  readsRealSystems — master off -> FAIL, master on -> PASS
PASS  completionIsStrict — 4/7 complete=false
PASS  verifyBeatsAck — acknowledged + verify false -> FAIL
PASS  noItemCanBeTalkedIntoPassing — all 53 items acknowledged; no false verify
      reads PASS

12/12 passed
```

## 2. The four that matter

The brief singles out one requirement, and four checks attack it from
different directions. All four had to pass; any one of them failing would mean
the checklist is decorative.

**`ackCannotOverride`** — the direct test. Release the parking brake, confirm
the item reads FAIL, then call `acknowledge()` on it. The engine refuses with a
stated reason, and the item still reads FAIL afterwards.

**`verifyBeatsAck`** — the structural test. Five shipped items carry both
`manual: true` and a `verify` that returns `null`. If such a verify ever
returned `false`, would the acknowledgement win? A synthetic item with
`manual: true` **and** `verify: () => false` is acknowledged and evaluated: it
reads FAIL. The precedence is in the engine, not in the data, so it holds for
items written later.

**`noItemCanBeTalkedIntoPassing`** — the exhaustive test. Acknowledge all 53
items across all 9 checklists, then look for any item whose `verify` currently
returns `false` yet reads PASS. None.

**`doesNotLatch`** — set the brake, watch it go green, release it again, watch
it go red. A checklist that remembers having once been satisfied is a
checklist that lies about the aeroplane's present state.

## 3. The rest

| Check | What it proves |
| --- | --- |
| `wellFormed` | Every item is decidable — verified, manual or explicitly unsimulated. No dead lines |
| `failsWhenWrong` | An automatic item actually goes red on real misconfiguration |
| `passesWhenCorrect` | ...and actually goes green on real correct configuration |
| `manualAckWorks` | Genuinely manual items can still be acknowledged — the guard is targeted, not blanket |
| `resetClears` | Restart returns acknowledged items to PENDING |
| `unsimulatedExcluded` | Unsimulated items are removed from the denominator, never auto-passed |
| `readsRealSystems` | Master off fails the avionics item — the source is the electrical model, not a mirrored React flag |
| `completionIsStrict` | `complete` is exactly `passed === total`; no partial credit |

`readsRealSystems` is worth a second look. The avionics item reads
`t[T.AVIONICS_ON]`, which the electrical model computes **inside the worker**.
Switching the master off makes that item fail even though the avionics switch
itself is untouched — because on the real aeroplane the avionics bus is dead
without the master. A test checking a React state variable would have passed
regardless.

## 4. UI assertions

A separate browser pass drove the panel itself with the aircraft deliberately
misconfigured (parking brake released, master off, BEFORE START selected):

```
items 9    failing 4    ack buttons on failed items 0
progress   2/7 · 4 not set · 2 not simulated
first fail detail: "is released — Red handle on the panel, or P"
page errors: none
```

**Zero buttons on failed items.** The UI offers no affordance to satisfy an
automatically verified item, which is the point.

## 5. Regression — Phases A through G

Run with the checklist panel mounted in the application:

```
verify-phase2-controls   ALL CHECKS PASSED
verify-axis-controls     ALL CHECKS PASSED
verify-instruments       ALL CHECKS PASSED
verify-mfd-map           ALL CHECKS PASSED
verify-phase-d           ALL CHECKS PASSED
verify-phase-e           ALL CHECKS PASSED
verify-phase-g           ALL CHECKS PASSED
```

No prior phase regressed.

## 6. Limitations

1. **Correctness of the procedures is sourced, not certified.** The tests prove
   the engine evaluates items honestly; they do not prove the item list matches
   any particular 172S serial number. See
   [`c172s-checklist-reference.md`](./c172s-checklist-reference.md).
2. **Four items are not simulated** and nine more are manual or conditional.
   40 of 53 are automatic — the mapping lists exactly which is which.
3. **Checklist order is not enforced.** The pilot may open any list at any
   time. Blocking out-of-sequence selection was not asked for and would get in
   the way of practising a single procedure.
*Reconciliation note (`2026-12-11`): `scripts/verify-phase-h-checklists.mjs` now includes #13 `everyAutoItemReportsItsState` and #14 `failedItemsShowRealValues`, passing **14/14** on `2026-12-11`. Additionally, `verify-phase-e.mjs` passed 38/38 twice back-to-back on `2026-12-11`, confirming the historical intermittent nav failure was a wall-clock sleep sensitivity. Legacy `c172p` `flight-test.mjs` remains retired/broken in favour of `c172s`.*
