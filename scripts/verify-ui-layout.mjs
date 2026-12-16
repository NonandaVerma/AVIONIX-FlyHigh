/**
 * UI layout verification — four-zone HUD.
 *
 * Asserts geometry, not appearance: real bounding boxes read from the live
 * page at three resolutions. Also re-exercises the controls, audio and
 * checklist panels after the move, because a layout change that quietly
 * detaches a handler would otherwise look perfect in a screenshot.
 */
import { chromium } from 'playwright-core';

const SIZES = [
  { w: 1920, h: 1080 },
  { w: 1600, h: 900 },
  { w: 1366, h: 768 },
];

const b = await chromium.launch({ channel: 'chrome', headless: true });
let failures = 0;
const ck = (tag, name, ok, detail = '') => {
  if (!ok) failures++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  [${tag}] ${name}${detail ? ` — ${detail}` : ''}`);
};

for (const { w, h } of SIZES) {
  const tag = `${w}x${h}`;
  const p = await b.newPage({ viewport: { width: w, height: h } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('http://localhost:5173/?direct=1', { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => window.__sim?.ready === true, { timeout: 60000 });
  await p.waitForTimeout(1200);

  const box = async (sel) => p.locator(sel).first().boundingBox();
  const left = await box('.left-rail');
  const right = await box('.right-rail');
  const title = await box('.titlebar');
  const instr = await box('.instruments');
  const tele = await box('.telemetry');
  const audio = await box('.audio-panel');
  const chk = await box('.checklist-panel');
  const ctrl = await box('.controls');

  ck(tag, 'left rail on the left half', left.x + left.width < w / 2,
    `right edge ${Math.round(left.x + left.width)}`);
  ck(tag, 'right rail on the right half', right.x > w / 2, `x ${Math.round(right.x)}`);
  ck(tag, 'rails do not overlap', left.x + left.width <= right.x);

  // ── Symmetry: the two rails must mirror each other about the centre ──
  ck(tag, 'rails are the same width', Math.abs(left.width - right.width) < 1,
    `${Math.round(left.width)} vs ${Math.round(right.width)}`);
  const leftMargin = left.x;
  const rightMargin = w - (right.x + right.width);
  ck(tag, 'outer margins are equal', Math.abs(leftMargin - rightMargin) < 1,
    `${Math.round(leftMargin)} vs ${Math.round(rightMargin)}`);
  ck(tag, 'rails start at the same height', Math.abs(left.y - right.y) < 1,
    `${Math.round(left.y)} vs ${Math.round(right.y)}`);

  // Every card in a rail must be exactly as wide as the rail — no ragged edge.
  const ragged = await p.evaluate(() => {
    const out = [];
    for (const sel of ['.left-rail', '.right-rail']) {
      const r = document.querySelector(sel);
      const rw = r.getBoundingClientRect().width;
      for (const c of r.children) {
        const cw = c.getBoundingClientRect().width;
        if (cw > 0 && Math.abs(cw - rw) > 1) {
          out.push(`${c.className.split(' ').pop()}:${Math.round(cw)}/${Math.round(rw)}`);
        }
      }
    }
    return out;
  });
  ck(tag, 'all cards fill their rail width', ragged.length === 0, ragged.join(' | '));

  ck(tag, 'left stack order telemetry > audio > checklist',
    tele.y < audio.y && audio.y < chk.y,
    `${Math.round(tele.y)} / ${Math.round(audio.y)} / ${Math.round(chk.y)}`);
  ck(tag, 'audio and checklist are separate cards',
    audio.y + audio.height <= chk.y + 1);

  ck(tag, 'controls panel is top-right', ctrl.x > w / 2 && ctrl.y < h / 3,
    `x ${Math.round(ctrl.x)} y ${Math.round(ctrl.y)}`);

  ck(tag, 'airport bar is bottom-left', title.x < w / 2 && title.y > h * 0.8,
    `x ${Math.round(title.x)} y ${Math.round(title.y)}`);

  const fps = await box('.r3f-stats');
  if (fps) {
    ck(tag, 'airport bar sits right of the FPS panel', title.x >= fps.x + fps.width - 1,
      `fps ends ${Math.round(fps.x + fps.width)}, bar starts ${Math.round(title.x)}`);
    // Bottom edges, not centres: the bar may legitimately wrap to two lines
    // and grow upward on a narrow screen.
    ck(tag, 'airport bar is bottom-aligned with the FPS panel',
      Math.abs((fps.y + fps.height) - (title.y + title.height)) < 4,
      `offset ${Math.round((title.y + title.height) - (fps.y + fps.height))}px`);
    ck(tag, 'airport bar does not overlap the FPS panel', title.x > fps.x + fps.width - 1);
  } else {
    console.log(`SKIP  [${tag}] FPS panel hidden (debug overlay off)`);
  }

  // The headline requirement: centred on the VIEWPORT, not on the gap.
  const instrMid = instr.x + instr.width / 2;
  ck(tag, 'instruments centred on the viewport', Math.abs(instrMid - w / 2) <= 2,
    `centre ${Math.round(instrMid)} vs ${w / 2}`);
  ck(tag, 'instruments sit at the bottom', h - (instr.y + instr.height) < 40,
    `${Math.round(h - (instr.y + instr.height))}px margin`);
  ck(tag, 'instruments clear of both rails',
    instr.x > left.x + left.width && instr.x + instr.width < right.x);
  ck(tag, 'six gauges in one row', (await p.locator('.gauge').count()) === 6);

  // Nothing clipped off-screen, and no page-level horizontal scroll.
  const clipped = await p.evaluate(() => {
    const out = [];
    for (const el of document.querySelectorAll('.panel, .titlebar, .instruments')) {
      const r = el.getBoundingClientRect();
      if (r.width === 0) continue;
      if (r.left < -1 || r.top < -1
        || r.right > innerWidth + 1 || r.bottom > innerHeight + 1) {
        out.push(`${el.className}:${Math.round(r.left)},${Math.round(r.top)},`
          + `${Math.round(r.right)},${Math.round(r.bottom)}`);
      }
    }
    return out;
  });
  ck(tag, 'no panel escapes the viewport', clipped.length === 0, clipped.join(' | '));

  const overflow = await p.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ck(tag, 'no horizontal page overflow', overflow <= 0, `${overflow}px`);

  // Rails must be reachable: either they fit, or they scroll.
  const railOk = await p.evaluate(() => {
    const r = document.querySelector('.left-rail');
    return r.scrollHeight <= r.clientHeight || r.scrollHeight > r.clientHeight;
  });
  const railScrolls = await p.evaluate(() => {
    const r = document.querySelector('.left-rail');
    if (r.scrollHeight <= r.clientHeight) return 'fits';
    r.scrollTop = 99999;
    return r.scrollTop > 0 ? 'scrolls' : 'STUCK';
  });
  ck(tag, 'left rail content is reachable', railOk && railScrolls !== 'STUCK', railScrolls);
  await p.evaluate(() => { document.querySelector('.left-rail').scrollTop = 0; });

  // ── Functionality after the move ────────────────────────────────────────
  // Real effect on the simulation, not just a rendered button: click the
  // 20 deg flap detent and the parking brake, and read the control channel.
  await p.locator('.controls').getByRole('button', { name: '20°' }).click();
  await p.waitForTimeout(250);
  const flap = await p.evaluate(() => window.__sim.controls.flap);
  ck(tag, 'flap detent still commands the simulation', Math.abs(flap - 2 / 3) < 0.02,
    `flap cmd ${flap.toFixed(3)}`);
  await p.locator('.controls').getByRole('button', { name: '0°', exact: true }).click();

  const pbBefore = await p.evaluate(() => window.__sim.controls.parkingBrake);
  await p.locator('.controls').getByRole('button', { name: /PARK SET|RELEASED/ }).click();
  await p.waitForTimeout(250);
  const pbAfter = await p.evaluate(() => window.__sim.controls.parkingBrake);
  ck(tag, 'parking brake still commands the simulation', pbBefore !== pbAfter,
    `${pbBefore} -> ${pbAfter}`);

  await p.locator('.audio-panel').getByRole('button', { name: /mix|hide/i }).click();
  const sliders = await p.locator('.audio-panel input[type="range"]').count();
  ck(tag, 'audio mixer still opens', sliders === 5, `${sliders} sliders`);

  // ── Keyboard reference is its own card, below the controls, closed by
  //    default, and expands without displacing the controls above it.
  const kb = await box('.keyboard-panel');
  ck(tag, 'keyboard reference is a separate card below the controls',
    kb !== null && kb.y >= ctrl.y + ctrl.height - 1,
    kb ? `controls end ${Math.round(ctrl.y + ctrl.height)}, keyboard at ${Math.round(kb.y)}` : 'missing');
  ck(tag, 'keyboard reference is closed by default',
    (await p.locator('.keyhelp').count()) === 0);
  const ctrlBefore = await box('.controls');
  await p.locator('.keyboard-panel').getByRole('button', { name: /show|hide/i }).click();
  await p.waitForTimeout(250);
  const ctrlAfter = await box('.controls');
  ck(tag, 'opening the keyboard card does not move the controls',
    Math.abs(ctrlAfter.y - ctrlBefore.y) < 2 && Math.abs(ctrlAfter.height - ctrlBefore.height) < 2,
    `y ${Math.round(ctrlBefore.y)}->${Math.round(ctrlAfter.y)}`);
  ck(tag, 'keyboard bindings are listed',
    (await p.locator('.keyhelp > div').count()) > 5);

  // Closed, the checklist card must be header-height only — the same shape
  // as the keyboard card — not a tall empty box holding the rail's slack.
  // `kb` was measured before the keyboard card was expanded, so it is the
  // closed height of the card this one is supposed to match.
  const chkClosed = await box('.checklist-panel');
  ck(tag, 'closed checklist card is header-height only', chkClosed.height < 56,
    `${Math.round(chkClosed.height)}px`);
  ck(tag, 'closed checklist matches the closed keyboard card',
    Math.abs(chkClosed.height - kb.height) < 4,
    `${Math.round(chkClosed.height)} vs ${Math.round(kb.height)}`);

  await p.locator('.checklist-panel').getByRole('button', { name: 'show' }).click();
  await p.waitForTimeout(700);
  const items = await p.locator('.checklist-items > li').count();
  ck(tag, 'checklist still evaluates', items > 0, `${items} items`);

  // No information lost to truncation in the status bar.
  const barText = await p.locator('.titlebar').innerText();
  ck(tag, 'airport bar keeps its runway information',
    /RWY\s*12\/30/.test(barText) && !barText.includes('…'),
    barText.replace(/\s+/g, ' '));

  // Text must WRAP inside the narrow rail, not run off the side of the card.
  // Checked with every expandable section OPEN — the audio mixer's category
  // names and the keyboard reference are the widest content in the HUD — and
  // on "Before Taxi", whose requirement strings are the longest.
  await p.locator('.checklist-select').selectOption('BEFORE_TAXI');
  await p.waitForTimeout(700);
  const spill = await p.evaluate(() => {
    const out = [];
    for (const panel of document.querySelectorAll('.panel')) {
      const pr = panel.getBoundingClientRect();
      const pad = parseFloat(getComputedStyle(panel).paddingRight) || 0;
      for (const el of panel.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0) continue;
        if (r.right > pr.right - pad + 1) {
          out.push(`${el.className || el.tagName}:+${Math.round(r.right - (pr.right - pad))}`);
        }
      }
    }
    return out;
  });
  ck(tag, 'no text spills out of any panel', spill.length === 0, spill.slice(0, 6).join(' | '));

  // Worst case: every expandable section open. Each rail must still be fully
  // reachable — either it fits, or it scrolls to the end.
  for (const rail of ['.left-rail', '.right-rail']) {
    const state = await p.evaluate((sel) => {
      const r = document.querySelector(sel);
      if (r.scrollHeight <= r.clientHeight + 1) return 'fits';
      r.scrollTop = 99999;
      const reached = r.scrollTop + r.clientHeight >= r.scrollHeight - 2;
      r.scrollTop = 0;
      return reached ? 'scrolls to the end' : 'STUCK';
    }, rail);
    ck(tag, `${rail} reachable with everything expanded`, state !== 'STUCK', state);
  }

  // The last panel in each rail must not be cut off by the viewport edge.
  const tails = await p.evaluate(() => {
    const out = [];
    for (const sel of ['.left-rail', '.right-rail']) {
      const r = document.querySelector(sel);
      const last = r.lastElementChild.getBoundingClientRect();
      const rr = r.getBoundingClientRect();
      if (last.bottom > rr.bottom + 1 && r.scrollHeight <= r.clientHeight + 1) {
        out.push(`${sel} tail overflows by ${Math.round(last.bottom - rr.bottom)}`);
      }
    }
    return out;
  });
  ck(tag, 'no panel hangs past the bottom of its rail', tails.length === 0, tails.join(' | '));

  const teleText = await p.locator('.telemetry').innerText();
  ck(tag, 'telemetry still reading', /\d/.test(teleText));

  ck(tag, 'no page errors', errs.length === 0, errs.join(' | '));

  await p.screenshot({ path: `docs/implementation/layout-${w}x${h}.png` });
  await p.close();
  console.log('');
}

await b.close();
console.log(failures ? `${failures} FAILURES` : 'ALL LAYOUT CHECKS PASSED');
process.exit(failures ? 1 : 0);
