/**
 * Render the KR cockpit and confirm every registered part actually resolved.
 *
 * The registry in krParts.js names model nodes by measured position. If the
 * asset is replaced, re-exported, or the loader's name sanitising changes,
 * those names stop matching — and the failure mode is silent: a control that
 * simply never moves. This fails loudly instead.
 */
import { chromium } from 'playwright-core';
import { DISPLAYS, MOVING } from '../src/cockpit/krParts.js';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');


const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 1600, height: 900 } });
const errs = [];
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
p.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error' && !/404|tile/i.test(t)) errs.push('CONSOLE ' + t.slice(0, 300));
});

await p.goto(SIM_URL, { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 120000 });
await p.getByText('cockpit', { exact: true }).click();
await p.waitForTimeout(4000);

const got = await p.evaluate(() => {
  const k = window.__krParts;
  if (!k) return null;
  return { displays: Object.keys(k.displays), moving: Object.keys(k.moving) };
});

let fails = 0;
const check = (label, ok, detail = '') => {
  if (!ok) fails++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ' — ' + detail : ''}`);
};

console.log('=== KR COCKPIT PARTS ===\n');
check('Part registry published', got !== null);
if (got) {
  for (const id of Object.keys(DISPLAYS)) check(`display "${id}" resolved`, got.displays.includes(id));
  for (const id of Object.keys(MOVING)) check(`moving part "${id}" resolved`, got.moving.includes(id));
}
check('No console or page errors', errs.length === 0, errs.slice(0, 2).join(' | '));

await p.screenshot({ path: 'docs/implementation/kr-cockpit.png' });
console.log(`\n=== ${fails === 0 ? 'ALL CHECKS PASSED' : fails + ' CHECK(S) FAILED'} ===`);
await b.close();
process.exit(fails === 0 ? 0 : 1);
