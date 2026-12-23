/**
 * THE AUTOPILOT, FLYING THE REAL AEROPLANE.
 *
 * The unit tests fly the control laws against a toy aircraft model, which
 * proves they are stable and settle. This proves the other half: that the
 * autopilot is actually mounted, that it is reading real JSBSim telemetry,
 * that it moves real control surfaces — and above all that it gets along with
 * every other input in the simulator.
 *
 * ── THE PAYOFF THIS WAS BUILT FOR ──
 * The Velxio KY-040 rotary encoder already moves the PFD heading bug. With HDG
 * mode engaged, turning that virtual knob should steer the Cessna hands-off.
 * That path is tested end to end here, over the REAL broker:
 *
 *     encoder detent -> MQTT/TCP -> Mosquitto -> MQTT/WebSocket -> mapper
 *       -> avionics.adjustHeadingBug -> autopilot HDG -> aileron -> JSBSim
 *
 * Nothing in that chain is stubbed except the virtual ESP32 itself, whose
 * potentiometers can only be turned by hand in a browser.
 *
 * ── AND THE THING THAT MUST NOT HAPPEN ──
 * A connected hardware panel sitting centred must NOT disengage the autopilot,
 * while actually moving its stick MUST. Those two are one line apart in
 * `hardwareMapper.js` — a centred axis is released rather than claimed — and
 * getting it wrong either makes the autopilot unusable with hardware
 * connected, or makes the override fail silently.
 *
 *   node scripts/autopilot-test/verify-autopilot-flight.mjs
 *
 * Exits 2 (skipped) if Mosquitto is unreachable; the broker-free checks still
 * matter, so those run first.
 */
import mqtt from 'mqtt';
import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';

const BROKER_TCP = process.env.MQ_TCP ?? 'mqtt://192.168.2.214:1883';
const BROKER_WS = process.env.MQ_WS ?? 'ws://127.0.0.1:9001';
const TOPIC = process.env.MQ_TOPIC ?? 'flight-simulator/controls/autopilot-test';
const PASS = process.env.MQ_PASS ?? 'admin@123';

const FT = 0.3048;
const KT = 0.514444;
const DEG = Math.PI / 180;

let pass = 0; let fail = 0;
const check = (label, ok, detail = '') => {
  if (ok) pass++; else fail++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ` — ${detail}` : ''}`);
};

const wrap = (d) => ((d % 360) + 540) % 360 - 180;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// ── broker (optional) ────────────────────────────────────────────────────────
const pub = mqtt.connect(BROKER_TCP, {
  username: 'flight_simulator_esp32', password: PASS, reconnectPeriod: 0, connectTimeout: 6000,
});
const brokerUp = await new Promise((resolve) => {
  pub.once('connect', () => resolve(true));
  pub.once('error', () => resolve(false));
  setTimeout(() => resolve(false), 7000);
});

const hw = {
  roll: 0, pitch: 0, throttle: 0, rudder: 0, mixture: 0, elevatorTrim: 0,
  brake: 0, flapsButton: 0, parkingBrake: 0, masterSwitch: 1, avionicsSwitch: 1,
  magnetosButton: 0, starterButton: 0, fuelSelectorButton: 0,
  encoderPosition: 0, encoderButton: 0,
};
const publish = () => pub.publish(TOPIC, JSON.stringify(hw));

// ── browser ──────────────────────────────────────────────────────────────────
const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));

await page.addInitScript(({ url, topic, password }) => {
  localStorage.setItem('flightsim.hardware.mqtt', JSON.stringify({
    url, topic, username: 'flight_simulator_browser', password,
  }));
}, { url: BROKER_WS, topic: TOPIC, password: PASS });

const read = () => page.evaluate(() => {
  const T = window.__T; const t = window.__sim.current;
  return {
    aglFt: t[T.ALT_AGL] / 0.3048, altFt: t[T.ALT_MSL] / 0.3048,
    headingDeg: ((t[T.HEADING] * 180 / Math.PI) % 360 + 360) % 360,
    bankDeg: t[T.BANK] * 180 / Math.PI, pitchDeg: t[T.PITCH] * 180 / Math.PI,
    iasKt: t[T.IAS] / 0.514444, vsFpm: (t[T.VERTICAL_SPEED] / 0.3048) * 60,
    rpm: t[T.RPM], onGround: !!t[T.ON_GROUND],
    ap: window.__autopilot.snapshot(),
    bug: window.__avionics?.headingBug ?? null,
    owners: window.__axisOwners(),
  };
});

/** Write a control directly, WITHOUT claiming an axis (test harness only). */
const fly = (patch) => page.evaluate((p) => window.__sim.setControls(p), patch);

/** Wait until `done(state)`, running `step(state)` each poll. */
async function until(done, step, timeoutMs, label, pollMs = 200) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  while (Date.now() < deadline) {
    last = await read();
    if (done(last)) return { ok: true, t: last };
    if (step) await step(last);
    await page.waitForTimeout(pollMs);
  }
  return { ok: false, t: last, label };
}

try {
  console.log('=== AUTOPILOT, FLYING THE REAL AEROPLANE ===');
  console.log(brokerUp ? `broker up — encoder path will be tested on ${TOPIC}\n`
    : 'broker DOWN — the MQTT encoder checks will be skipped\n');

  await page.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.querySelector('.pill')?.textContent?.trim() === 'ready',
    null, { timeout: 90000 },
  );
  await page.waitForTimeout(1500);

  check('the autopilot is mounted in the real application',
    await page.evaluate(() => typeof window.__autopilot?.engage === 'function'));

  // ── it must refuse to engage on the ground ────────────────────────────────
  console.log('\n--- on the ground ---');
  const refused = await page.evaluate(() => {
    const ok = window.__autopilot.engage();
    return { ok, state: window.__autopilot.snapshot(), owners: window.__axisOwners() };
  });
  check('it refuses to engage on the ground, and claims nothing',
    refused.ok === false && refused.owners.aileron !== 'autopilot',
    `engage returned ${refused.ok}, reason ${refused.state.lastDisengage}`);

  // ── get airborne (hand-flown by the harness, not the autopilot) ───────────
  console.log('\n--- climbing to a working altitude ---');
  await fly({
    master: 1, avionics: 1, fuelSelector: 3, magnetos: 3, mixture: 1,
    parkingBrake: 0, throttle: 1, starter: 1,
  });
  await until((t) => t.rpm > 600, null, 20000, 'engine');
  await fly({ starter: 0 });
  const startHdg = (await read()).headingDeg;

  await until((t) => t.iasKt > 58, async (t) => {
    await fly({ rudder: clamp(-wrap(t.headingDeg - startHdg) * 0.03, -0.4, 0.4), elevator: 0.05 });
  }, 90000, 'rotation speed');

  const climb = await until((t) => t.aglFt > 2200, async (t) => {
    // Simple speed-on-pitch climb, written directly so no axis is claimed.
    const pitchCmd = clamp(7 + (t.iasKt - 75) * 0.25, -5, 12);
    await fly({
      elevator: clamp((pitchCmd - t.pitchDeg) * 0.06 , -0.6, 0.6),
      aileron: clamp(-t.bankDeg * 0.03, -0.4, 0.4),
      rudder: 0,
    });
  }, 240000, "climb to 2200 ft");
  check('airborne and established in the climb',
    climb.ok, `${climb.t.aglFt.toFixed(0)} ft AGL, ${climb.t.iasKt.toFixed(0)} kt`);

  await fly({ throttle: 0.7 });

  // ── engage ────────────────────────────────────────────────────────────────
  console.log('\n--- engaging ---');
  const engaged = await page.evaluate(() => ({
    ok: window.__autopilot.engage(),
    state: window.__autopilot.snapshot(),
    owners: window.__axisOwners(),
  }));
  check('it engages in flight and claims the roll and pitch axes',
    engaged.ok === true
    && engaged.owners.aileron === 'autopilot' && engaged.owners.elevator === 'autopilot',
    `aileron ${engaged.owners.aileron}, elevator ${engaged.owners.elevator}`);
  check('and leaves the rudder to the pilot',
    engaged.owners.rudder !== 'autopilot', `rudder ${engaged.owners.rudder}`);

  const altAtEngage = engaged.state.targetAltFt;
  const wingsLevel = await until((t) => Math.abs(t.bankDeg) < 2, null, 30000, 'wings level');
  check('ROL rolls the wings level by itself',
    wingsLevel.ok, `bank ${wingsLevel.t.bankDeg.toFixed(1)} deg`);

  // ── ALT hold ──────────────────────────────────────────────────────────────
  console.log('\n--- altitude hold ---');
  await page.waitForTimeout(25000);
  const held = await read();
  check('ALT holds the altitude it captured on engagement',
    Math.abs(held.altFt - altAtEngage) < 120,
    `captured ${altAtEngage?.toFixed(0)} ft, now ${held.altFt.toFixed(0)} ft`);

  // ── HDG, driven from the browser ──────────────────────────────────────────
  console.log('\n--- heading mode ---');
  const target = (held.headingDeg + 70) % 360;
  await page.evaluate((h) => {
    window.__avionics.syncHeadingBug(h);
    window.__autopilot.setLateral('HDG');
  }, target);

  const turned = await until(
    (t) => Math.abs(wrap(t.headingDeg - target)) < 6, null, 120000, 'HDG capture',
  );
  check('HDG turns onto the bug hands-off',
    turned.ok,
    `heading ${turned.t.headingDeg.toFixed(0)}, bug ${target.toFixed(0)}`);
  check('and it stayed within the servo bank limit getting there',
    Math.abs(turned.t.bankDeg) < 28, `bank ${turned.t.bankDeg.toFixed(1)} deg`);

  const stillEngaged = await read();
  check('the autopilot is still flying after the capture',
    stillEngaged.ap.engaged === true);

  // ── NAV, against the REAL navigation database ─────────────────────────────
  /*
    This phase exists because its absence let the worst bug in this project
    reach the user.

    NAV was covered by a unit test that INJECTED a guidance object, so the
    control law was proven and the WIRING was not. The live `getGuidance`
    passed `{lat, lon}` in radians to a `geo.js` that reads `{latDeg, lonDeg}`
    — every distance and bearing came back NaN, the NaN went out through the
    roll servo into JSBSim, and the flight model does not recover from that.
    The aeroplane vanished and every instrument read NaN.

    A mode is not tested until it has been flown against the real database.
  */
  console.log('\n--- NAV, against the real navigation database ---');
  await page.keyboard.press('Digit8');            // Direct-To nearest airport
  await page.waitForTimeout(800);

  const navOk = await page.evaluate(() => window.__autopilot.setLateral('NAV'));
  check('NAV engages against a real Direct-To leg', navOk === true);

  await page.waitForTimeout(4000);
  const nav = await read();
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);
  check('every commanded value is FINITE — no NaN reaches the aircraft',
    finite(nav.ap.command.bankDeg) && finite(nav.ap.command.aileron)
    && finite(nav.ap.command.elevator),
    `bank ${nav.ap.command.bankDeg}, aileron ${nav.ap.command.aileron}`);
  check('and the flight model is still healthy',
    finite(nav.headingDeg) && finite(nav.bankDeg) && finite(nav.altFt),
    `heading ${nav.headingDeg?.toFixed(0)}, bank ${nav.bankDeg?.toFixed(1)}, `
    + `alt ${nav.altFt?.toFixed(0)} ft`);
  check('NAV is actually steering toward the waypoint',
    nav.ap.engaged === true && Math.abs(nav.ap.command.bankDeg) > 1,
    `bank commanded ${nav.ap.command.bankDeg?.toFixed(0)} deg`);

  await page.evaluate(() => {
    window.__autopilot.setLateral('ROL');
    document.body.focus();
  });
  await page.keyboard.press('Digit9');            // cancel Direct-To
  await page.waitForTimeout(1500);

  // ── THE PAYOFF: the Velxio rotary knob steers the aeroplane ───────────────
  if (brokerUp) {
    console.log('\n--- the rotary encoder, over the real broker ---');
    // Back into HDG: the NAV phase above left the lateral channel in ROL, and
    // the knob steers the aeroplane only by way of the heading bug.
    await page.evaluate(() => window.__autopilot.setLateral('HDG'));
    await page.evaluate(() => window.__hardwareLink.connect());
    for (let i = 0; i < 12; i++) { publish(); await page.waitForTimeout(100); }

    const linked = await page.evaluate(() => window.__hardwareLink.snapshot().state);
    check('the hardware link is live alongside the engaged autopilot',
      linked === 'CONNECTED', `link ${linked}`);

    /*
      THE assertion this whole phase exists for. A centred hardware stick must
      NOT disengage the autopilot: `driveAxis` RELEASES a centred axis rather
      than claiming it, so the servos keep their claim. Get this wrong and the
      autopilot is unusable whenever the panel is plugged in.
    */
    const coexist = await read();
    check('a connected but CENTRED hardware stick does not disengage it',
      coexist.ap.engaged === true && coexist.owners.aileron === 'autopilot',
      `engaged ${coexist.ap.engaged}, aileron owner ${coexist.owners.aileron}`);

    const bugBefore = (await read()).bug;
    const hdgBefore = (await read()).headingDeg;

    // Turn the knob: six detents right, five degrees each.
    for (let i = 0; i < 6; i++) {
      hw.encoderPosition += 1;
      publish(); await page.waitForTimeout(150);
      publish(); await page.waitForTimeout(150);
    }
    const bugAfter = (await read()).bug;
    check('six detents of the knob moved the heading bug 30 degrees',
      Math.abs(wrap(bugAfter - bugBefore) - 30) < 2,
      `bug ${bugBefore} -> ${bugAfter}`);

    // Keep the link alive — the watchdog releases the axes if it goes quiet,
    // which would look exactly like a failure of the autopilot.
    const steered = await until(
      (t) => Math.abs(wrap(t.headingDeg - bugAfter)) < 6,
      async () => { publish(); },
      120000, 'knob-commanded turn', 150,
    );
    check('TURNING THE VELXIO KNOB STEERED THE AEROPLANE, HANDS-OFF',
      steered.ok,
      `heading ${hdgBefore.toFixed(0)} -> ${steered.t.headingDeg.toFixed(0)}, `
      + `bug ${bugAfter}`);
    check('and the autopilot was still flying it at the end',
      steered.t.ap.engaged === true && steered.t.owners.aileron === 'autopilot');

    // ── the override, from the hardware stick ───────────────────────────────
    console.log('\n--- pushing through the servos, from the panel ---');
    hw.roll = 0.5;
    for (let i = 0; i < 8; i++) { publish(); await page.waitForTimeout(120); }
    const overridden = await read();
    check('moving the hardware stick disengages the autopilot',
      overridden.ap.engaged === false
      && overridden.ap.lastDisengage === 'PILOT',
      `engaged ${overridden.ap.engaged}, reason ${overridden.ap.lastDisengage}`);
    check('and the hardware now has the axis',
      overridden.owners.aileron === 'velxio-mqtt',
      `aileron owner ${overridden.owners.aileron}`);

    hw.roll = 0;
    for (let i = 0; i < 6; i++) { publish(); await page.waitForTimeout(120); }
    await page.evaluate(() => window.__hardwareLink.disconnect());
  } else {
    console.log('\n--- the rotary encoder path SKIPPED (no broker) ---');
  }

  // ── the override, from the keyboard ───────────────────────────────────────
  console.log('\n--- pushing through the servos, from the keyboard ---');
  await page.waitForTimeout(800);
  const re = await page.evaluate(() => window.__autopilot.engage());
  check('it re-engages after an override', re === true);
  await page.waitForTimeout(1500);

  await page.keyboard.down('KeyD');
  await page.waitForTimeout(600);
  const kbd = await read();
  await page.keyboard.up('KeyD');
  check('the keyboard disengages it too, with no special-case code',
    kbd.ap.engaged === false && kbd.ap.lastDisengage === 'PILOT',
    `reason ${kbd.ap.lastDisengage}, aileron owner ${kbd.owners.aileron}`);

  await page.waitForTimeout(1200);
  const handedBack = await read();
  check('and every axis was handed back',
    handedBack.owners.aileron !== 'autopilot' && handedBack.owners.elevator !== 'autopilot',
    `aileron ${handedBack.owners.aileron}, elevator ${handedBack.owners.elevator}`);

  // ── VS mode ───────────────────────────────────────────────────────────────
  console.log('\n--- vertical speed mode ---');
  await page.waitForTimeout(500);
  await page.evaluate(() => {
    window.__autopilot.engage();
    window.__autopilot.setVertical('VS');
    window.__autopilot.adjustVs(-4);              // 400 fpm down
  });
  const descending = await until(
    (t) => t.vsFpm < -250, null, 60000, 'VS capture',
  );
  check('VS establishes a commanded descent',
    descending.ok, `${descending.t.vsFpm.toFixed(0)} fpm initially`);

  // Let it SETTLE before judging how well it holds. The first reading below
  // the threshold is a transient on the way down, not the held rate — and
  // asserting on it would pass a channel that overshot badly and stayed there.
  await page.waitForTimeout(20000);
  const settledVs = await read();
  check('and settles near the selected rate rather than overshooting',
    Math.abs(settledVs.vsFpm - (-400)) < 180,
    `holding ${settledVs.vsFpm.toFixed(0)} fpm against -400 selected`);

  // ── the annunciator ───────────────────────────────────────────────────────
  console.log('\n--- the annunciator ---');
  const panel = await page.evaluate(() => {
    const q = (id) => document.querySelector(`[data-testid="${id}"]`)?.textContent?.trim();
    return { status: q('ap-status'), lateral: q('ap-lateral'), vertical: q('ap-vertical') };
  });
  check('the panel annunciates the engaged state and both channel modes',
    panel.status === 'ENGAGED' && !!panel.lateral && panel.vertical === 'VS',
    `${panel.status} / ${panel.lateral} / ${panel.vertical}`);

  await page.evaluate(() => window.__autopilot.disengage());
  await page.waitForTimeout(400);
  const offPanel = await page.evaluate(() =>
    document.querySelector('[data-testid="ap-status"]')?.textContent?.trim());
  check('and reverts to OFF when disengaged', offPanel === 'OFF', offPanel);

  check('no page errors', errors.length === 0, errors.slice(0, 2).join(' | ') || 'none');
} catch (err) {
  fail++;
  console.error('\nFATAL:', err.message);
  console.error(err.stack?.split('\n').slice(1, 4).join('\n'));
} finally {
  try { pub.end(true); } catch { /* already gone */ }
  await browser.close();
  await server.stop();
}

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail > 0 ? 1 : 0);
