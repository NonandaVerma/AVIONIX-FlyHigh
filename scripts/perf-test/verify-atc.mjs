/**
 * HEADLESS VERIFICATION — virtual ATC, stop bars and the tower light gun.
 *
 * The unit tests prove the controller decides correctly. This proves it is
 * WIRED: that the stop bar is in the scene and responds to clearances, that
 * the light gun appears when the radio dies at a towered field and stays
 * away at an uncontrolled one, and that every instruction reaches the
 * transcript whether or not anyone can hear it.
 *
 * KHAF is non-towered and OMDB is towered, so both are exercised — the
 * difference between them is the thing most easily got wrong.
 *
 *   node scripts/perf-test/verify-atc.mjs
 */
import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  process.stdout.write(`[${ok ? 'PASS' : 'FAIL'}] ${name}${detail ? ` — ${detail}` : ''}\n`);
};

async function load(page, server, icao) {
  await page.goto(server.url, { waitUntil: 'domcontentloaded' });
  const enter = page.locator('[data-testid="play-in-browser"]');
  if (await enter.count()) await enter.click();
  await page.locator(`[data-testid="airport-card-${icao}"]`).click({ timeout: 30_000 });
  await page.locator('[data-testid="continue-to-simulator"]').click();
  await page.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 90_000 });
  await page.waitForTimeout(6000);
}

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl',
    '--ignore-gpu-blocklist', '--mute-audio'],
});

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  // ── TOWERED: OMDB ──────────────────────────────────────────────────────
  await load(page, server, 'OMDB');

  const towered = await page.evaluate(() => {
    const rt = window.__atcRuntime;
    if (!rt) return { error: 'no atc runtime handle' };
    return {
      towered: rt.towered,
      service: rt.service?.service ?? null,
      towerMHz: rt.service?.towerMHz ?? null,
    };
  });
  check('OMDB is a towered field', towered.towered === true,
    `${towered.service} on ${towered.towerMHz}`);

  const sceneHas = await page.evaluate(() => {
    const s = window.__sceneHandle;
    let bar = false;
    let gun = false;
    s.traverse((o) => {
      if (o.name === 'stop-bar') bar = true;
      if (o.name === 'light-gun') gun = true;
    });
    return { bar, gun };
  });
  check('the stop bar is in the scene', sceneHas.bar);
  check('the light gun is in the scene', sceneHas.gun);

  // Radio up, on the tower frequency: a clearance should extinguish the bar.
  const clearanceFlow = await page.evaluate(async () => {
    const rt = window.__atcRuntime;
    const radios = window.__radios;
    const out = {};

    rt.reset();

    /*
      TUNE THE RADIO FOR REAL.

      A first version set `radioUp` by calling `tick()` with the tower
      frequency — and the running app immediately overwrote it from the
      ACTUAL radio, which sits on 122.800 by default. The transcript filled
      with "No radio contact" and the test blamed the controller.

      The app was right. You cannot fake state the simulation owns, so the
      test tunes COM1 the way a pilot would: set standby, then transfer.
    */
    /*
      POWER THE BUS FIRST.

      `tuneCom` begins `if (!powered) return` — you cannot tune a dead
      radio, which is correct and which the test had not noticed. Master and
      avionics on, then tune.
    */
    window.__flightTestBridge.setControls({ master: 1, avionics: 1 });
    await new Promise((res) => setTimeout(res, 1200));

    const target = rt.service.towerMHz;
    // Tune in whole MHz first, then 25 kHz steps — as the knob works.
    for (let i = 0; i < 40 && Math.floor(radios.com.standby) !== Math.floor(target); i++) {
      radios.tuneCom(radios.com.standby < target ? 1 : -1, { whole: true });
    }
    for (let i = 0; i < 80 && Math.abs(radios.com.standby - target) > 0.002; i++) {
      radios.tuneCom(radios.com.standby < target ? 1 : -1);
    }
    radios.transferCom();
    out.tunedTo = radios.com.active;

    await new Promise((res) => setTimeout(res, 1500));
    out.radioUp = rt.radioUp;
    out.barBefore = rt.stopBarLit;

    /*
      WAIT FOR A CLEAR RUNWAY.

      There are three AI aircraft flying circuits here, so a crossing
      request at an arbitrary instant is quite properly REFUSED — the first
      version of this test read that correct refusal as a failure.

      So it asks repeatedly until the controller says yes, which is also
      what a pilot does. Never being cleared inside a minute would itself be
      the finding.
    */
    /*
      Park the AI first, so this is deterministic.

      Polling alone was flaky: whether a crossing is cleared inside a minute
      depends on where three circuit aircraft happen to be, and a test that
      fails one run in four teaches people to re-run rather than to look.
      `reset()` puts every AI back at the holding position, off the pavement.

      The polling stays as a backstop — an aeroplane may still be rolling out
      at the instant of the reset.
    */
    window.__trafficRuntime?.reset();
    await new Promise((res) => setTimeout(res, 1500));

    out.attempts = 0;
    let granted = null;
    for (let i = 0; i < 90; i++) {
      out.attempts += 1;
      const r = rt.request('CROSS', {});
      granted = r?.granted ?? null;
      if (granted === true) break;
      await new Promise((res) => setTimeout(res, 1000));
    }
    out.granted = granted;
    out.barAfter = rt.stopBarLit;
    out.occupancy = window.__trafficRuntime?.occupancy?.state ?? null;
    out.transcript = rt.transcript.map((e) => `${e.from}: ${e.text}`);
    return out;
  });

  check('the radio reaches the tower when tuned', clearanceFlow.radioUp === true,
    `COM1 on ${clearanceFlow.tunedTo}`);
  check('the stop bar is LIT by default', clearanceFlow.barBefore === true);
  check('the controller eventually clears the crossing', clearanceFlow.granted === true,
    `after ${clearanceFlow.attempts} attempts, runway ${clearanceFlow.occupancy}`);
  check('and the clearance extinguishes the stop bar', clearanceFlow.barAfter === false);
  check('the exchange is transcribed, both sides',
    clearanceFlow.transcript.some((l) => l.startsWith('PILOT'))
    && clearanceFlow.transcript.some((l) => l.startsWith('ATC')),
    clearanceFlow.transcript.slice(0, 2).join(' | '));

  // Radio down: the controller should reach for the lamp.
  const gunFlow = await page.evaluate(async () => {
    const rt = window.__atcRuntime;
    rt.reset();
    rt.tick({ comMHz: rt.service.towerMHz, avionicsOn: false, onGround: true, onRunway: false });
    const first = { signal: rt.lightGun, radioUp: rt.radioUp };

    // Tuned away, avionics on — also no contact.
    rt.tick({ comMHz: 121.500, avionicsOn: true, onGround: true, onRunway: false });
    const second = { signal: rt.lightGun, radioUp: rt.radioUp };

    return {
      first,
      second,
      logged: rt.transcript.filter((e) => e.from === 'LIGHT_GUN').map((e) => e.text),
    };
  });

  check('a dead avionics bus loses the radio', gunFlow.first.radioUp === false);
  check('the tower shows a light signal instead', Boolean(gunFlow.first.signal),
    gunFlow.first.signal);
  check('a mistuned radio also loses contact', gunFlow.second.radioUp === false);
  check('every signal is TEXT-LOGGED with its meaning', gunFlow.logged.length > 0,
    gunFlow.logged[0]);

  // ── NON-TOWERED: KHAF ──────────────────────────────────────────────────
  await load(page, server, 'KHAF');

  const ctaf = await page.evaluate(async () => {
    const rt = window.__atcRuntime;
    rt.reset();
    rt.tick({ comMHz: 122.800, avionicsOn: true, onGround: true });
    const r = rt.request('TAKEOFF', { altAglFt: 0 });

    rt.tick({ comMHz: 122.800, avionicsOn: false, onGround: true });
    return {
      towered: rt.towered,
      /*
        `in`, not `??`. The value under test IS null — "nobody has the
        authority to grant or refuse" — and `?? 'missing'` swallowed exactly
        the answer the test was looking for.
      */
      granted: r && 'granted' in r ? r.granted : 'missing',
      stopBar: rt.stopBarLit,
      lightGunWithRadioDead: rt.lightGun,
      pilotCall: rt.transcript.find((e) => e.from === 'PILOT')?.text ?? null,
      anyAtc: rt.transcript.some((e) => e.from === 'ATC'),
    };
  });

  check('KHAF is NOT towered', ctaf.towered === false);
  check('an uncontrolled field grants nothing', ctaf.granted === null,
    `granted=${JSON.stringify(ctaf.granted)}`);
  check('no controller ever speaks there', ctaf.anyAtc === false);
  check('the pilot self-announces instead', Boolean(ctaf.pilotCall), ctaf.pilotCall);
  check('there is NO stop bar at an uncontrolled field', ctaf.stopBar === false);
  check('and NO light gun — there is no tower holding one',
    ctaf.lightGunWithRadioDead === null);

  check('no page errors', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));

  const passed = results.filter((r) => r.ok).length;
  process.stdout.write(`\n[AtcVerify] ${passed}/${results.length} passed\n`);
  if (passed !== results.length) process.exitCode = 1;
} finally {
  await browser.close();
  await server.stop();
}
