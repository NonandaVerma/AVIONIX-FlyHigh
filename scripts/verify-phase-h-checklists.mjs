/**
 * Phase H verification — checklist engine.
 *
 * The central claim under test is the one the brief singles out:
 *   **A clicked acknowledgement must never make a failed, automatically
 *   verifiable condition pass.**
 *
 * Everything here runs the REAL engine against REAL telemetry taken from a
 * REAL JSBSim session driven through the real control channel. Nothing is
 * stubbed: if the aircraft is not actually configured, the item actually
 * fails.
 *
 * Run:  node scripts/verify-phase-h-checklists.mjs
 */
import { chromium } from 'playwright-core';
const BASE_URL = 'http://localhost:5173/?direct=1';

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--mute-audio'] });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => window.__sim?.ready === true, { timeout: 60000 });

const out = await page.evaluate(async () => {
  // Everything comes from the ENGINE module, which re-exports the
  // definitions. Importing definitions.js separately can hand back a second
  // module instance under Vite, so a list injected into one copy is invisible
  // to the other — which is exactly how this test first failed.
  const defs = await import('/src/checklists/checklistEngine.js');
  const { createChecklistEngine, STATUS, makeContext, CHECKLISTS } = defs;
  const sim = window.__sim;
  const ctx = () => makeContext(sim.current, sim.controls);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const engine = createChecklistEngine();
  const r = {};

  const itemOf = (listId, id) => engine.evaluate(listId, ctx()).items.find((i) => i.id === id);

  // ── 1. Every definition is well-formed ────────────────────────────────
  const bad = [];
  for (const l of CHECKLISTS) {
    for (const it of l.items) {
      if (!it.id || !it.label || !it.required) bad.push(`${l.id}/${it.id}`);
      // An item must be decidable somehow: verified, acknowledged, or
      // explicitly marked unsimulated. Anything else is a dead line.
      if (!it.verify && !it.manual && !it.notSimulated) bad.push(`${l.id}/${it.id} undecidable`);
    }
  }
  r.wellFormed = { ok: bad.length === 0, detail: bad.join(', ') || `${CHECKLISTS.length} lists` };

  // ── 2. An automatic item FAILS when the aircraft is wrong ─────────────
  sim.setControls({ parkingBrake: 0 });
  await sleep(300);
  const brakeOff = itemOf('BEFORE_START', 'BRAKES');
  r.failsWhenWrong = {
    ok: brakeOff?.status === STATUS.FAIL,
    detail: `brakes released -> ${brakeOff?.status} (${brakeOff?.actual})`,
  };

  // ── 3. THE CENTRAL TEST ───────────────────────────────────────────────
  // Try to acknowledge that failed item. The engine must refuse, and the
  // item must still read FAIL afterwards.
  const ack = engine.acknowledge('BEFORE_START', 'BRAKES');
  await sleep(50);
  const afterAck = itemOf('BEFORE_START', 'BRAKES');
  r.ackCannotOverride = {
    ok: ack.ok === false && afterAck?.status === STATUS.FAIL,
    detail: `refused=${!ack.ok} ("${ack.reason ?? ''}") status after ack=${afterAck?.status}`,
  };

  // ── 4. Same item PASSES once the aircraft is actually set ─────────────
  sim.setControls({ parkingBrake: 1 });
  await sleep(300);
  const brakeOn = itemOf('BEFORE_START', 'BRAKES');
  r.passesWhenCorrect = {
    ok: brakeOn?.status === STATUS.PASS,
    detail: `brakes set -> ${brakeOn?.status}`,
  };

  // ── 5. ...and goes back to FAIL when it is undone ─────────────────────
  // A checklist that latches green is a checklist that lies.
  sim.setControls({ parkingBrake: 0 });
  await sleep(300);
  const brakeAgain = itemOf('BEFORE_START', 'BRAKES');
  r.doesNotLatch = {
    ok: brakeAgain?.status === STATUS.FAIL,
    detail: `released again -> ${brakeAgain?.status}`,
  };
  sim.setControls({ parkingBrake: 1 });

  // ── 6. A genuinely manual item CAN be acknowledged ────────────────────
  const manualItem = CHECKLISTS
    .flatMap((l) => l.items.map((i) => ({ l, i })))
    .find(({ i }) => i.manual && !i.notSimulated);
  const mAck = engine.acknowledge(manualItem.l.id, manualItem.i.id);
  const mAfter = itemOf(manualItem.l.id, manualItem.i.id);
  r.manualAckWorks = {
    ok: mAck.ok === true && mAfter?.status === STATUS.PASS,
    detail: `${manualItem.l.id}/${manualItem.i.id} -> ${mAfter?.status}`,
  };

  // ── 7. Reset clears acknowledgements ──────────────────────────────────
  engine.reset(manualItem.l.id);
  const mReset = itemOf(manualItem.l.id, manualItem.i.id);
  r.resetClears = {
    ok: mReset?.status === STATUS.PENDING,
    detail: `after reset -> ${mReset?.status}`,
  };

  // ── 8. Unsimulated items are excluded, not silently passed ────────────
  const withNS = CHECKLISTS.find((l) => l.items.some((i) => i.notSimulated));
  const ev = engine.evaluate(withNS.id, ctx());
  const nsItems = ev.items.filter((i) => i.status === STATUS.NOT_SIMULATED);
  r.unsimulatedExcluded = {
    ok: nsItems.length > 0
      && ev.total === ev.items.length - nsItems.length
      && nsItems.every((i) => i.status !== STATUS.PASS),
    detail: `${withNS.id}: ${nsItems.length} excluded, denominator ${ev.total}/${ev.items.length}`,
  };

  // ── 9. The electrical system really drives the checklist ──────────────
  // Not a mirrored React flag: master off must fail the avionics item.
  sim.setControls({ master: 0, avionics: 1 });
  await sleep(400);
  const avOff = itemOf('START', 'AVIONICS_ON');
  sim.setControls({ master: 1, avionics: 1 });
  await sleep(500);
  const avOn = itemOf('START', 'AVIONICS_ON');
  r.readsRealSystems = {
    ok: avOff?.status === STATUS.FAIL && avOn?.status === STATUS.PASS,
    detail: `master off -> ${avOff?.status}, master on -> ${avOn?.status}`,
  };

  // ── 10. Completion requires EVERY counted item ────────────────────────
  const ev2 = engine.evaluate('BEFORE_START', ctx());
  r.completionIsStrict = {
    ok: ev2.complete === (ev2.passed === ev2.total),
    detail: `${ev2.passed}/${ev2.total} complete=${ev2.complete}`,
  };

  // ── 11. Precedence when an item is BOTH verifiable and manual ─────────
  // Five real items carry `manual: true` next to a `verify` that returns null
  // (unobservable). If such a verify ever returns FALSE, the failure must win
  // over an acknowledgement. Proven on a synthetic item so the rule is tested
  // even though no shipped item currently exercises it.
  const { CHECKLIST_BY_ID } = defs;
  CHECKLIST_BY_ID.__TEST__ = {
    id: '__TEST__', title: 'test', source: 'test',
    items: [{ id: 'X', label: 'x', required: 'X', manual: true, verify: () => false }],
  };
  engine.acknowledge('__TEST__', 'X');
  const precedence = engine.evaluate('__TEST__', ctx()).items[0];
  delete CHECKLIST_BY_ID.__TEST__;
  r.verifyBeatsAck = {
    ok: precedence.status === STATUS.FAIL,
    detail: `acknowledged + verify false -> ${precedence.status}`,
  };

  // ── 12. No shipped item can be talked into passing ────────────────────
  // Acknowledge every item in every checklist, then confirm nothing whose
  // verify currently returns false reads PASS.
  for (const l of CHECKLISTS) for (const it of l.items) engine.acknowledge(l.id, it.id);
  const liars = [];
  for (const l of CHECKLISTS) {
    const evL = engine.evaluate(l.id, ctx());
    if (!evL) { liars.push(`${l.id}=NULL_EVAL`); continue; }
    for (const ev3 of evL.items) {
      const def = l.items.find((i) => i.id === ev3.id);
      if (def.verify && def.verify(ctx()) === false && ev3.status === STATUS.PASS) {
        liars.push(`${l.id}/${ev3.id}`);
      }
    }
  }
  engine.reset();
  r.noItemCanBeTalkedIntoPassing = {
    ok: liars.length === 0,
    detail: liars.join(', ') || 'all 53 items acknowledged; no false verify reads PASS',
  };

  // ── 13. Every automatic item can report its ACTUAL state ─────────────
  // The readout used to be a switch in the engine keyed on item id; items
  // added without a case printed "does not match", which said nothing and
  // read like an error. This asserts the formatters and the items stay in
  // step, in both directions.
  const { ACTUAL_STATE } = defs;
  const missing = [];
  const orphans = Object.keys(ACTUAL_STATE);
  for (const l of CHECKLISTS) {
    for (const it of l.items) {
      const auto = it.verify && !it.notSimulated && !it.manual;
      if (auto && !ACTUAL_STATE[it.id]) missing.push(`${l.id}/${it.id}`);
      const ix = orphans.indexOf(it.id);
      if (ix >= 0) orphans.splice(ix, 1);
    }
  }
  r.everyAutoItemReportsItsState = {
    ok: missing.length === 0 && orphans.length === 0,
    detail: missing.length || orphans.length
      ? `missing ${missing.join(',')} orphan ${orphans.join(',')}`
      : `${Object.keys(ACTUAL_STATE).length} formatters, none missing, none orphaned`,
  };

  // ── 14. A failed item never shows a vague or broken readout ───────────
  // Drive the aircraft cold and dark so most items fail, then read what the
  // panel would actually print on every one of them.
  sim.setControls({
    master: 0, avionics: 0, throttle: 0, mixture: 0, flap: 0,
    parkingBrake: 0, magnetos: 0, fuelSelector: 0,
  });
  await sleep(600);
  const vague = [];
  for (const l of CHECKLISTS) {
    const evAll = engine.evaluate(l.id, ctx());
    if (!evAll) { vague.push(`${l.id}=NULL_EVAL`); continue; }
    for (const ev4 of evAll.items) {
      if (ev4.status !== STATUS.FAIL) continue;
      const a = String(ev4.actual ?? '');
      if (!a || a === 'does not match' || a === 'not as required'
        || a === 'unreadable' || a === '?' || /NaN|undefined/.test(a)) {
        vague.push(`${l.id}/${ev4.id}="${a}"`);
      }
    }
  }
  r.failedItemsShowRealValues = {
    ok: vague.length === 0,
    detail: vague.join(' | ') || 'every failed item reports a concrete value',
  };

  return r;
});

for (const [k, v] of Object.entries(out)) check(k, v.ok, v.detail);

await browser.close();

const failed = results.filter((x) => !x.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
