/**
 * Checklist engine: evaluates procedure items against the real aircraft.
 *
 * ── The one rule that matters ──
 * **An acknowledgement can never satisfy an item that the aircraft can check
 * itself.** If an item has a `verify` function, that function decides, full
 * stop. Acknowledgement applies only to items the simulation genuinely cannot
 * observe — a walkaround, a propeller-clear call — and those items say so.
 *
 * Without that rule this would be a list of checkboxes wearing a checklist's
 * clothes, which is exactly what the brief forbids. It is enforced here, in
 * one place, and tested explicitly.
 *
 * ── State ──
 * The engine holds only acknowledgements and the cursor. Aircraft state is
 * read live from telemetry and the control channel; there is no second copy
 * and nothing is cached between evaluations.
 */
import { CHECKLISTS, CHECKLIST_BY_ID, ACTUAL_STATE } from './definitions.js';

/*
 * Re-exported so every consumer reads the SAME module instance the engine
 * does. A separate `import()` of definitions.js can resolve to a second
 * instance under Vite (it version-suffixes module URLs), and a caller holding
 * that copy sees a different CHECKLIST_BY_ID than the engine checks against.
 */
export { CHECKLISTS, CHECKLIST_BY_ID, ACTUAL_STATE, makeContext } from './definitions.js';

export const STATUS = {
  PASS: 'PASS',
  FAIL: 'FAIL',
  PENDING: 'PENDING',          // manual item, not yet acknowledged
  NOT_SIMULATED: 'NOT_SIMULATED',
};

export function createChecklistEngine() {
  /** `${checklistId}:${itemId}` for every acknowledged manual item. */
  const acknowledged = new Set();
  let activeId = CHECKLISTS[0].id;

  const key = (listId, itemId) => `${listId}:${itemId}`;

  /**
   * Evaluate one item.
   *
   * Order of precedence, deliberately:
   *   1. not simulated          — excluded from pass criteria entirely
   *   2. automatic verification — the aircraft decides
   *   3. acknowledgement        — only reached if there is nothing to verify
   */
  function evaluateItem(list, item, ctx) {
    if (item.notSimulated) {
      return { status: STATUS.NOT_SIMULATED, actual: 'not simulated', automatic: false };
    }

    if (typeof item.verify === 'function') {
      let result = null;
      try {
        result = item.verify(ctx);
      } catch {
        // A verify that throws is a broken check, not a passing item.
        result = false;
      }

      if (result === true) return { status: STATUS.PASS, actual: 'verified', automatic: true };
      if (result === false) {
        return {
          status: STATUS.FAIL,
          actual: describeActual(item, ctx),
          automatic: true,
        };
      }
      // null — the state exists but cannot be judged right now (e.g. an
      // approach-speed check while still on the ground). Falls through to the
      // manual path if the item allows it, otherwise stays pending.
    }

    if (item.manual) {
      return acknowledged.has(key(list.id, item.id))
        ? { status: STATUS.PASS, actual: 'acknowledged by pilot', automatic: false }
        : { status: STATUS.PENDING, actual: 'awaiting acknowledgement', automatic: false };
    }

    return { status: STATUS.PENDING, actual: 'not applicable right now', automatic: true };
  }

  /**
   * What the aeroplane IS right now, for the explanation line under a failed
   * item. The formatters live in `definitions.js` beside the items they
   * describe — this used to be a switch here keyed on item id, and any item
   * without a case printed a useless "does not match".
   */
  function describeActual(item, ctx) {
    const fn = ACTUAL_STATE[item.id];
    if (!fn) return 'not as required';
    try {
      return fn(ctx);
    } catch {
      return 'unreadable';
    }
  }

  const api = {
    get activeId() { return activeId; },
    get lists() { return CHECKLISTS.map((l) => ({ id: l.id, title: l.title })); },

    setActive(id) {
      if (CHECKLIST_BY_ID[id]) activeId = id;
      return activeId;
    },
    next() {
      const i = CHECKLISTS.findIndex((l) => l.id === activeId);
      if (i < CHECKLISTS.length - 1) activeId = CHECKLISTS[i + 1].id;
      return activeId;
    },
    previous() {
      const i = CHECKLISTS.findIndex((l) => l.id === activeId);
      if (i > 0) activeId = CHECKLISTS[i - 1].id;
      return activeId;
    },

    /**
     * Acknowledge a manual item.
     *
     * Refuses, and says why, for any item the aircraft can check itself. This
     * is the guard the brief asks for, and it is a hard refusal rather than a
     * silently ignored call.
     */
    acknowledge(listId, itemId) {
      const list = CHECKLIST_BY_ID[listId];
      const item = list?.items.find((x) => x.id === itemId);
      if (!item) return { ok: false, reason: 'unknown item' };
      if (item.notSimulated) return { ok: false, reason: 'item is not simulated' };
      if (typeof item.verify === 'function' && !item.manual) {
        return {
          ok: false,
          reason: 'this item is verified automatically from aircraft state and '
            + 'cannot be acknowledged — set the aircraft correctly instead',
        };
      }
      acknowledged.add(key(listId, itemId));
      return { ok: true };
    },
    unacknowledge(listId, itemId) {
      acknowledged.delete(key(listId, itemId));
    },

    /** Clear acknowledgements for one checklist, or all of them. */
    reset(listId = null) {
      if (!listId) { acknowledged.clear(); return; }
      for (const k of [...acknowledged]) {
        if (k.startsWith(`${listId}:`)) acknowledged.delete(k);
      }
    },

    /**
     * Evaluate a checklist against the live aircraft.
     * `ctx` is `{ t: telemetry, c: controls }`.
     */
    evaluate(listId, ctx) {
      const list = CHECKLIST_BY_ID[listId];
      if (!list) return null;
      const items = list.items.map((item) => ({
        id: item.id,
        label: item.label,
        required: item.required,
        why: item.why,
        hint: item.hint ?? null,
        note: item.note ?? null,
        manual: Boolean(item.manual),
        ...evaluateItem(list, item, ctx),
      }));

      // NOT_SIMULATED items are excluded from the denominator: a procedure
      // cannot be failed for a system the simulator does not have.
      const counted = items.filter((i) => i.status !== STATUS.NOT_SIMULATED);
      const passed = counted.filter((i) => i.status === STATUS.PASS).length;
      const failed = counted.filter((i) => i.status === STATUS.FAIL).length;

      return {
        id: list.id,
        title: list.title,
        source: list.source,
        items,
        passed,
        failed,
        total: counted.length,
        notSimulated: items.length - counted.length,
        complete: counted.length > 0 && passed === counted.length,
      };
    },
  };

  return api;
}
