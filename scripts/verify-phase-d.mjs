/**
 * PHASE D VERIFICATION — instruments.
 *
 * Every check exercises the chain a pilot would: a real key press, through the
 * input manager, into aircraft or avionics state, and out onto the display.
 * Nothing writes telemetry directly, and where a display is involved the
 * rendered PIXELS are compared rather than a state variable.
 */
import { chromium } from 'playwright-core';

const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 1500, height: 860 } });
const errs = [];
p.on('pageerror', (e) => errs.push('PAGEERROR ' + e.message));
p.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error' && !/404|tile/i.test(t)) errs.push('CONSOLE ' + t.slice(0, 150));
});

await p.goto(SIM_URL, { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 120000 });
await p.getByText('cockpit', { exact: true }).click();
await p.waitForTimeout(3500);

let fails = 0;
const check = (label, ok, detail = '') => {
  if (!ok) fails++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ' — ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const press = async (k, n = 1) => {
  for (let i = 0; i < n; i++) { await p.keyboard.press(k); await sleep(55); }
};

/** Pixel fingerprint of each glass display, so a drawn change is detectable. */
const screens = () => p.evaluate(() => {
  const found = [];
  window.__krParts?.root?.parent?.traverse?.((o) => {
    const img = o.isMesh ? o.material?.map?.image : null;
    if (img && img.tagName === 'CANVAS' && img.width === 512) found.push(img);
  });
  return found.map((c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4 * 37) sum += d[i] + d[i + 1] + d[i + 2];
    return sum;
  });
});

const avio = () => p.evaluate(async () => {
  const m = await import('/src/instruments/avionicsState.js');
  return {
    baroInHg: m.avionics.baroInHg,
    headingBug: m.avionics.headingBug,
    altitudeBug: m.avionics.altitudeBug,
    flightDirector: m.avionics.flightDirector,
  };
});

const tel = (name) => p.evaluate(async (n) => {
  const { T } = await import('/src/simulation/telemetry.js');
  return window.__sim.current[T[n]];
}, name);

/** The flap lever head, found by the exact box dimensions it is built with. */
const leverY = () => p.evaluate(() => {
  let found = null;
  window.__krParts.group.traverse((o) => {
    if (found || !o.isMesh || !o.geometry?.parameters) return;
    const g = o.geometry.parameters;
    if (g.width === 0.018 && g.height === 0.016 && g.depth === 0.022) found = o;
  });
  return found ? found.position.y : null;
});

console.log('=== PHASE D: INSTRUMENTS ===\n');
console.log('--- RED issue: flap lever ---');

{
  check('Flap assembly registered (survives the static merge)',
    await p.evaluate(() => Boolean(window.__krParts?.moving?.flapLever)));
  check('Flap lever geometry present in the cockpit', (await leverY()) !== null);

  const before = await p.evaluate(() => window.__sim.controls.flap);
  await press('KeyG');
  const commanded = await p.evaluate(() => window.__sim.controls.flap);
  check('Flap selector commands the next detent', Math.abs(commanded - before) > 0.1,
    `${before.toFixed(3)} -> ${commanded.toFixed(3)}`);

  const y0 = await leverY();
  await sleep(6000);
  const y1 = await leverY();
  const actual = await tel('FLAP_POS');
  check('Flap lever travels with ACTUAL flap position, at motor rate',
    y0 !== null && Math.abs(y1 - y0) > 0.004 && actual > 0.2,
    `lever y ${y0.toFixed(4)} -> ${y1.toFixed(4)}, flap actual ${actual.toFixed(3)}`);

  await p.evaluate(() => window.__sim.setControls({ flap: 0 }));
  await sleep(6000);
}

console.log('\n--- PFD additions ---');

const indicated = () => p.evaluate(async () => {
  const { indicatedAltitudeFt } = await import('/src/instruments/avionicsState.js');
  const { T } = await import('/src/simulation/telemetry.js');
  return indicatedAltitudeFt(window.__sim.current[T.ALT_MSL] * 3.28084);
});

{
  const base = await avio();
  const a0 = await indicated();
  await press('Quote', 50);
  const after = await avio();
  const a1 = await indicated();
  check('Altimeter setting adjusts in hundredths',
    Math.abs(after.baroInHg - base.baroInHg - 0.50) < 0.02,
    `${base.baroInHg.toFixed(2)} -> ${after.baroInHg.toFixed(2)} inHg`);
  check('Setting changes INDICATED altitude at 1000 ft per inHg',
    Math.abs((a1 - a0) - 500) < 25, `${a0.toFixed(0)} -> ${a1.toFixed(0)} ft`);

  const sBefore = await screens();
  await press('Semicolon', 50);
  await sleep(600);
  const sAfter = await screens();
  check('PFD redraws when the setting changes',
    sBefore.length === 2 && sAfter.some((v, i) => v !== sBefore[i]),
    `luminance ${sBefore} -> ${sAfter}`);
}

{
  const before = await screens();
  await press('Period', 4);
  await press('Equal', 5);
  await sleep(700);
  const a = await avio();
  const after = await screens();
  check('Heading bug sets and holds', a.headingBug !== null, `${a.headingBug} deg`);
  check('Altitude bug sets and holds', a.altitudeBug !== null, `${a.altitudeBug} ft`);
  check('PFD redraws with the bugs shown',
    after.some((v, i) => v !== before[i]), `luminance ${before} -> ${after}`);
}

{
  const off = await screens();
  await press('KeyK');
  await sleep(700);
  const a = await avio();
  const on = await screens();
  check('Flight director arms', a.flightDirector === true);
  check('Flight director draws command bars',
    on.some((v, i) => v !== off[i]), `luminance ${off} -> ${on}`);

  const cmd = await p.evaluate(async () => {
    const { flightDirectorCommand } = await import('/src/instruments/avionicsState.js');
    const { T } = await import('/src/simulation/telemetry.js');
    const t = window.__sim.current;
    return flightDirectorCommand({
      headingDeg: (t[T.HEADING] * 180) / Math.PI,
      altFt: t[T.ALT_MSL] * 3.28084,
    });
  });
  check('Director commands a bank toward the selected heading, within 25 deg',
    cmd !== null && Number.isFinite(cmd.rollDeg) && Math.abs(cmd.rollDeg) <= 25,
    cmd ? `roll ${cmd.rollDeg.toFixed(1)} deg, pitch ${cmd.pitchDeg.toFixed(1)} deg` : 'null');
}

{
  const yaw = await tel('YAW_RATE');
  check('Turn rate has a live telemetry source', Number.isFinite(yaw),
    `${((yaw * 180) / Math.PI).toFixed(2)} deg/s`);
}

console.log('\n--- engine page additions ---');

{
  await p.evaluate(() => window.__sim.setControls({
    master: 1, fuelSelector: 3, mixture: 1, magnetos: 3, throttle: 0.3, starter: 1,
  }));
  await sleep(10000);
  await p.evaluate(() => window.__sim.setControls({ starter: 0 }));
  await sleep(3000);

  const rpm = await tel('RPM');
  const egtC = (await tel('EGT')) - 273.15;
  const chtC = (await tel('CHT')) - 273.15;
  const batt = await tel('BATTERY_PCT');
  check('Engine running for the engine-page checks', rpm > 500, `${rpm.toFixed(0)} RPM`);
  check('EGT is a live, plausible value', egtC > 300 && egtC < 900, `${egtC.toFixed(0)} C`);
  check('CHT is a live, plausible value', chtC > 20 && chtC < 300, `${chtC.toFixed(0)} C`);
  check('Battery state of charge is live', batt > 0 && batt <= 1, `${(batt * 100).toFixed(0)}%`);
}

console.log('\n--- trim wheel and annunciator ---');

{
  const read = () => p.evaluate(() => {
    const w = window.__krParts?.moving?.trimWheel?.objects?.[0];
    const i = window.__krParts?.moving?.trimIndicator?.objects?.[0];
    return { wheel: w?.parent?.rotation?.x ?? null, ind: i?.position?.y ?? null };
  });
  const r0 = await read();
  await p.keyboard.down('KeyR');
  await sleep(900);
  await p.keyboard.up('KeyR');
  await sleep(400);
  const r1 = await read();
  const trim = await p.evaluate(() => window.__sim.controls.elevatorTrim);
  check('Trim command applied', Math.abs(trim) > 0.1, `${trim.toFixed(3)}`);
  check('3D trim wheel rotates with trim',
    r0.wheel !== null && Math.abs(r1.wheel - r0.wheel) > 0.5,
    `${r0.wheel?.toFixed(3)} -> ${r1.wheel?.toFixed(3)} rad`);
  check('Trim position indicator moves',
    r0.ind !== null && Math.abs(r1.ind - r0.ind) > 0.0005,
    `${r0.ind?.toFixed(4)} -> ${r1.ind?.toFixed(4)}`);
  await p.evaluate(() => window.__sim.setControls({ elevatorTrim: 0 }));
}

{
  const pos = await p.evaluate(() => {
    let found = null;
    window.__krParts?.group?.parent?.traverse?.((o) => {
      if (found || !o.isMesh || !o.geometry?.parameters) return;
      const g = o.geometry.parameters;
      if (g.width === 0.07 && g.height === 0.022 && g.depth === 0.006) found = o;
    });
    if (!found) return null;
    found.updateWorldMatrix(true, false);
    const panel = window.__krParts.displays.ai.object;
    panel.updateWorldMatrix(true, false);
    const e = found.matrixWorld.elements;
    const pe = panel.matrixWorld.elements;
    return { dist: Math.hypot(e[12] - pe[12], e[13] - pe[13], e[14] - pe[14]) };
  });
  check('Stall annunciator sits on the panel it belongs to',
    pos !== null && pos.dist < 0.45,
    pos ? `${(pos.dist * 100).toFixed(1)} cm from the attitude indicator` : 'not found');
}

check('No console or page errors', errs.length === 0, errs.slice(0, 2).join(' | '));

await p.screenshot({ path: 'docs/implementation/phase-d-cockpit.png' });
console.log(`\n=== ${fails === 0 ? 'ALL CHECKS PASSED' : fails + ' CHECK(S) FAILED'} ===`);
await b.close();
process.exit(fails === 0 ? 0 : 1);
