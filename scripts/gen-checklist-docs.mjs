/**
 * Generates the two checklist reference documents straight from
 * `src/checklists/definitions.js`, so neither can drift from the code.
 *
 * Run:  node scripts/gen-checklist-docs.mjs
 */
import { writeFileSync } from 'node:fs';
import { CHECKLISTS } from '../src/checklists/definitions.js';

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');

// ── c172s-checklist-reference.md ──────────────────────────────────────────
let ref = `# C172S Checklist Reference — Phase H

Generated from [\`src/checklists/definitions.js\`](../../src/checklists/definitions.js)
by \`scripts/gen-checklist-docs.mjs\`. Do not edit by hand — edit the definitions.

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
`;

for (const l of CHECKLISTS) {
  ref += `\n## ${l.title}\n\n*${l.source}*\n\n`;
  ref += '| # | Item | Required | Why |\n| --- | --- | --- | --- |\n';
  l.items.forEach((it, n) => {
    const flag = it.notSimulated ? ' *(not simulated)*' : '';
    ref += `| ${n + 1} | ${esc(it.label)}${flag} | **${esc(it.required)}** | ${esc(it.why)} |\n`;
  });
  const notes = l.items.filter((i) => i.note);
  if (notes.length) {
    ref += '\nNotes:\n\n';
    for (const it of notes) ref += `- **${esc(it.label)}** — ${esc(it.note)}\n`;
  }
}

writeFileSync('docs/implementation/c172s-checklist-reference.md', ref);

// ── checklist-verification-mapping.md ─────────────────────────────────────
let map = `# Checklist Verification Mapping — Phase H

Generated from [\`src/checklists/definitions.js\`](../../src/checklists/definitions.js)
by \`scripts/gen-checklist-docs.mjs\`. Do not edit by hand.

How each checklist item is decided, and by what. This is the document to read
when asking "could this item be satisfied without actually configuring the
aircraft?" — the answer is no for everything in the **automatic** column.

| Method | Meaning |
| --- | --- |
| **automatic** | Decided by \`verify()\` from live telemetry or the control channel. Acknowledgement is refused and would be inert anyway |
| **manual** | The simulation cannot observe this at all. Pilot acknowledges; the panel labels it as a manual check |
| **conditional** | Has a \`verify\` that returns \`null\` when unobservable. Falls through to acknowledgement, and a \`false\` result still wins |
| **not simulated** | The system is not modelled. Excluded from the pass criteria — never auto-passed |

---
`;

const counts = { automatic: 0, manual: 0, conditional: 0, 'not simulated': 0 };

for (const l of CHECKLISTS) {
  map += `\n## ${l.title}\n\n`;
  map += '| Item | Required | Method | Decided by |\n| --- | --- | --- | --- |\n';
  for (const it of l.items) {
    let method;
    let by;
    if (it.notSimulated) {
      method = 'not simulated';
      by = esc(it.note) || '—';
    } else if (it.verify && it.manual) {
      method = 'conditional';
      by = esc(it.note) || 'verify returns null — unobservable';
    } else if (it.verify) {
      method = 'automatic';
      by = `\`${esc(it.verify.toString().replace(/^.*?=>\s*/, '').slice(0, 110))}\``;
    } else {
      method = 'manual';
      by = esc(it.note) || 'no observable in the simulation';
    }
    counts[method]++;
    map += `| ${esc(it.label)} | ${esc(it.required)} | ${method} | ${by} |\n`;
  }
}

const total = Object.values(counts).reduce((a, b) => a + b, 0);
map += `\n---\n\n## Totals\n\n`;
for (const [k, v] of Object.entries(counts)) map += `- **${k}** — ${v}\n`;
map += `- **total items** — ${total}\n`;
map += `\n${counts.automatic} of ${total} items — `
  + `${Math.round((counts.automatic / total) * 100)}% — are decided by the aircraft `
  + `itself and cannot be clicked green.\n`;

writeFileSync('docs/implementation/checklist-verification-mapping.md', map);

console.log('wrote both documents', counts);
