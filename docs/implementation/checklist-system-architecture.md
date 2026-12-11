# Checklist System Architecture — Phase H

Date: 2026-12-10 *(Reconciled `2026-12-11` — hosted in `.left-rail`, expanded to 14/14 checks in `verify-phase-h-checklists.mjs`)*  
Source: [`src/checklists/definitions.js`](../../src/checklists/definitions.js),
[`src/checklists/checklistEngine.js`](../../src/checklists/checklistEngine.js),
[`src/app/ChecklistPanel.jsx`](../../src/app/ChecklistPanel.jsx)
> Authoritative status: [`PROJECT_STATUS.md`](../../PROJECT_STATUS.md) · [`TESTING_AND_VERIFICATION.md`](../../TESTING_AND_VERIFICATION.md)

---

## 1. The rule the whole design exists to enforce

> **A clicked checkbox must never override an incorrect aircraft state.**

Everything else here is structure around that one sentence. A checklist that
can be clicked green teaches the pilot to click, not to fly — which is the
precise failure mode this project is meant to avoid.

It is enforced in a single function, `evaluateItem`, in a fixed order:

1. `notSimulated` — the system does not exist here; excluded entirely
2. `verify(ctx)` — **the aircraft decides**
3. `manual` — acknowledgement, reached only when there was nothing to verify

Because step 2 returns before step 3 can run, an acknowledgement on a failing
item is inert even if it is somehow recorded. And it normally cannot be
recorded at all: `acknowledge()` **refuses**, returning a reason that the UI
displays, for any item that carries a `verify`. Two independent barriers, one
of them structural.

---

## 2. Three files, three jobs

| File | Job | Knows about |
| --- | --- | --- |
| `definitions.js` | **What** the procedure is | nothing but telemetry slot names |
| `checklistEngine.js` | **Whether** each item is satisfied | definitions + a context object |
| `ChecklistPanel.jsx` | **Showing** it | the engine's output only |

Definitions are data. They contain no React, no DOM, no styling and no
engine logic, so the procedure can be read, reviewed and corrected against a
POH without reading any code. The brief asked for this separation explicitly.

---

## 3. There is no second aircraft state

The engine stores exactly two things: a `Set` of acknowledged manual items and
which checklist is on screen. Nothing else.

Every judgement is made against a context built fresh at evaluation time:

```js
makeContext(simulation.current, simulation.controls)   // { t, c }
```

- `t` — the live packed telemetry `Float64Array`, same buffer the instruments read
- `c` — the live control channel, the same object `setControls()` writes

Nothing is cached between evaluations, nothing is mirrored into React state,
and no value is copied anywhere it could drift. If the parking brake is
released, the item goes red on the next 350 ms tick, whether or not it was
green a moment ago. **A checklist that latches green is a checklist that
lies**, and there is a regression test for exactly that.

Telemetry still never enters React state: `setView` stores only the evaluated
result — strings and enum statuses.

---

## 4. Item contract

```js
{
  id, label, required,          // "Parking brake" — "SET"
  verify(ctx),                  // true | false | null  (null = unobservable now)
  manual,                       // needs pilot acknowledgement
  notSimulated,                 // the system is not modelled at all
  hint,                         // which control to use when it fails
  why,                          // why the real procedure has this step
  note,                         // caveat, shown for unsimulated items
}
```

`verify` returning **`null`** is the honest third answer: the step is real, but
no observable in this simulation can judge it right now. Five items use it —
altimeter setting, brake check during taxi, the magneto drop check, leaning,
and the shutdown fuel-selector position — and each carries a `note` saying why.
They fall through to acknowledgement, and the acknowledgement is labelled as
such rather than dressed up as verification.

---

## 5. Statuses

| Status | Meaning |
| --- | --- |
| `PASS` | Verified from aircraft state, or a genuinely manual item acknowledged |
| `FAIL` | The aircraft is observably not in the required configuration |
| `PENDING` | A manual item awaiting acknowledgement |
| `NOT_SIMULATED` | The system is not modelled; **excluded from the denominator** |

`NOT_SIMULATED` items are excluded rather than auto-passed. A procedure must
not be reported complete on the strength of a system the simulator does not
have, and it must not be reported incomplete for one either. They are struck
through in the panel with the reason beside them.

`complete` requires `passed === total` across every counted item. There is no
partial credit and no override.

---

## 6. What the panel offers, and what it deliberately does not

For a failed item the panel shows the required state, the **actual** state, and
the control that changes it — "is **released** — Red handle on the panel, or P".
That is the training content: it tells you what to do, in the aircraft.

There is no "mark complete" button on a verified item anywhere in the UI, and
no code path that would honour one. The acknowledge button is rendered only
for `PENDING` manual items. A verification script asserts that failed items
expose zero buttons.

`why` text is behind a toggle so the list stays readable in flight; `restart`
clears acknowledgements for the current checklist only.

---

## 7. Safety statement

Shown in the panel itself, not buried in a document:

> Familiarisation aid only. Not a certified flight training device, and not a
> substitute for the aircraft POH/AFM or an instructor.

Each checklist additionally carries its own `source` line naming where its
items came from, displayed under the list. Applicability caveats — we cannot
confirm which 172S serial number or equipment configuration our simulated
aircraft corresponds to — are recorded in
[`c172s-checklist-reference.md`](./c172s-checklist-reference.md).

---

## 8. Verification

12 checks, all passing, in
[`scripts/verify-phase-h-checklists.mjs`](../../scripts/verify-phase-h-checklists.mjs).
Results and the reasoning behind each check:
[`checklist-test-results.md`](./checklist-test-results.md).
