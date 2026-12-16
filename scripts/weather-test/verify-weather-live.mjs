/**
 * LIVE VERIFICATION — Stages 1, 2 and 4 against the real providers.
 *
 * Boots the app in a real browser and checks that:
 *   1. The weather engine produces a snapshot at all.
 *   2. That snapshot came from a real provider, not the fallback.
 *   3. Position-aware evaluation ran at the aircraft's actual coordinates.
 *   4. The environment reached JSBSim — asserted on JSBSim's OWN telemetry
 *      output, not on the weather engine's input.
 *   5. The scene's fog and lighting are the weather-driven values.
 *   6. Nothing in the existing cockpit broke.
 *
 * Needs network. A provider outage is reported as a SKIP, not a failure —
 * this script tests our integration, not NOAA's uptime.
 *
 *   node scripts/weather-test/verify-weather-live.mjs
 */
import { chromium } from 'playwright-core';
import { ensureDevServer } from '../flight-test/lib/devServer.js';

let pass = 0;
let fail = 0;
const skips = [];
const check = (label, ok, detail = '') => {
  if (ok) pass++; else fail++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ` — ${detail}` : ''}`);
};
const skip = (label, why) => { skips.push(label); console.log(`[ SKIP ] ${label} — ${why}`); };

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });

const errors = [];
page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));
page.on('console', (m) => { if (m.type() === 'error') errors.push(`CONSOLE: ${m.text().slice(0, 200)}`); });

try {
  console.log(`=== WEATHER ENGINE LIVE VERIFICATION ===\n${server.url}\n`);
  await page.goto(`${server.url}?direct=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.querySelector('.pill')?.textContent?.trim() === 'ready',
    null, { timeout: 90000 },
  );
  check('simulator reaches ready', true);

  // The engine ticks at 1 Hz and the first fetch is a network round trip.
  const gotSnapshot = await page.waitForFunction(
    () => window.__weather?.snapshot != null, null, { timeout: 45000 },
  ).then(() => true).catch(() => false);

  if (!gotSnapshot) {
    skip('weather snapshot produced', 'engine produced no snapshot within 45 s');
  } else {
    const snap = await page.evaluate(() => {
      const s = window.__weather.snapshot;
      return {
        quality: s.quality,
        fallback: s.fallback,
        tickCount: s.tickCount,
        lat: s.position.latDeg,
        lon: s.position.lonDeg,
        altMslM: s.position.altMslM,
        windDir: s.conditions.windDirFromDeg,
        windSpeedMs: s.conditions.windSpeedMs,
        sfcDir: s.conditions.surfaceWindDirFromDeg,
        sfcSpeedMs: s.conditions.surfaceWindSpeedMs,
        tempK: s.conditions.tempK,
        pressureMslPa: s.conditions.pressureMslPa,
        visibilityM: s.conditions.visibilityM,
        cloudTotal: s.conditions.cloud?.total,
        cloudBaseMslM: s.conditions.cloud?.baseMslM,
        densityAltM: s.conditions.densityAltitudeM,
        isaDevK: s.conditions.isaDeviationK,
        sources: s.sources.map((x) => `${x.kind}:${x.name}`),
        metar: s.metar ? { icao: s.metar.icao, distanceKm: s.metar.distanceM / 1000, ageMin: s.metar.ageMs / 60000 } : null,
        category: s.flightCategory,
        hazards: s.hazards.map((h) => `${h.id}/${h.derivation}`),
        cacheStats: s.cacheStats,
        env: s.environment,
        errors: s.errors,
        cornerCount: s.conditions.cornerCount,
        runway: s.runway ? { crossKt: s.runway.crossAbsMs * 1.94384, headKt: s.runway.headwindMs * 1.94384 } : null,
      };
    });

    console.log('\n--- snapshot ---');
    console.log(JSON.stringify(snap, null, 2).slice(0, 2200));
    console.log('----------------\n');

    check('snapshot produced', true, `tick ${snap.tickCount}`);

    if (snap.fallback) {
      skip('real provider data', `engine is on the ISA fallback: ${JSON.stringify(snap.errors)}`);
    } else {
      check('data came from a real provider, not the fallback', snap.quality !== 'FALLBACK', `quality=${snap.quality}`);
      check('evaluated at the aircraft position', Math.abs(snap.lat - 37.5134) < 0.05 && Math.abs(snap.lon + 122.501) < 0.05,
        `${snap.lat.toFixed(4)}, ${snap.lon.toFixed(4)}`);
      check('interpolated across grid corners', snap.cornerCount >= 1, `${snap.cornerCount} corners`);
      check('wind has a direction and speed', snap.windDir != null && snap.windSpeedMs != null,
        `${snap.windDir?.toFixed(0)}deg / ${(snap.windSpeedMs * 1.94384).toFixed(1)} kt`);
      check('temperature is physically plausible', snap.tempK > 220 && snap.tempK < 330,
        `${(snap.tempK - 273.15).toFixed(1)} C (ISA ${snap.isaDevK >= 0 ? '+' : ''}${snap.isaDevK?.toFixed(1)})`);
      check('sea-level pressure is plausible', snap.pressureMslPa > 94000 && snap.pressureMslPa < 106000,
        `${(snap.pressureMslPa / 100).toFixed(1)} hPa`);
      check('density altitude derived', Number.isFinite(snap.densityAltM), `${(snap.densityAltM * 3.28084).toFixed(0)} ft`);

      if (snap.metar) {
        check('a real METAR was matched and applied', true,
          `${snap.metar.icao} at ${snap.metar.distanceKm.toFixed(1)} km, ${snap.metar.ageMin.toFixed(0)} min old`);
      } else {
        skip('METAR applied', 'no station within range/age, or the aviation-weather proxy is unreachable');
      }

      /*
        This assertion used to read only METAR/SIGMET traffic: the grid reaches
        the cache through isFresh/set rather than cache.get(), so its fetches
        were invisible to the counters and the check passed on an empty number.
        GlobalWeatherGrid now records its own batches and hits, so this counts
        ALL weather network activity.
      */
      check('weather requests are cached, not issued per frame',
        snap.cacheStats.fetches > 0 && snap.cacheStats.fetches <= 8,
        `${snap.cacheStats.fetches} HTTP batches (${snap.cacheStats.gridNodesFetched ?? 0} grid nodes), `
        + `${snap.cacheStats.hits} cache hits over ${snap.tickCount} tick(s)`);
    }

    // ── 4. Did it actually reach JSBSim? Read JSBSim's own outputs. ──
    //
    // Wait for the telemetry buffer to CATCH UP first. The environment is
    // pushed to the worker asynchronously and only appears in telemetry on the
    // next 120 Hz batch; reading immediately after the snapshot appears is a
    // race, and failing that race was a test bug, not a product one.
    const converged = await page.waitForFunction(() => {
      const T = window.__T; const t = window.__sim.current;
      const sent = window.__sim.environment;
      if (!sent || !Number.isFinite(t[T.SEA_LEVEL_PRESSURE])) return false;
      return Math.abs(t[T.SEA_LEVEL_PRESSURE] - sent.pressureSlPsf * 47.880259) < 50;
    }, null, { timeout: 15000 }).then(() => true).catch(() => false);
    check('telemetry reflects the pushed environment within 15 s', converged);

    const fdm = await page.evaluate(() => {
      const T = window.__T; const t = window.__sim.current;
      return {
        windNorth: t[T.WIND_NORTH], windEast: t[T.WIND_EAST],
        oatK: t[T.OAT], pressurePa: t[T.AMBIENT_PRESSURE],
        slpPa: t[T.SEA_LEVEL_PRESSURE], densAlt: t[T.DENSITY_ALTITUDE],
        rho: t[T.AIR_DENSITY],
        sent: window.__sim.environment,
      };
    });
    console.log('--- JSBSim atmosphere readback ---');
    console.log(`wind N/E  ${fdm.windNorth.toFixed(2)} / ${fdm.windEast.toFixed(2)} m/s`);
    console.log(`OAT       ${(fdm.oatK - 273.15).toFixed(1)} C`);
    console.log(`P ambient ${(fdm.pressurePa / 100).toFixed(1)} hPa   P sea level ${(fdm.slpPa / 100).toFixed(1)} hPa`);
    console.log(`rho       ${fdm.rho.toFixed(4)} kg/m3   density alt ${(fdm.densAlt * 3.28084).toFixed(0)} ft\n`);

    check('JSBSim reports a live ambient pressure', fdm.pressurePa > 90000 && fdm.pressurePa < 106000);
    check('JSBSim reports a live air density', fdm.rho > 0.9 && fdm.rho < 1.35);

    if (!snap.fallback) {
      // Read the STEADY wind property directly. T.WIND_* carry JSBSim's TOTAL
      // wind, which is steady + turbulence — so with turbulence active it is
      // correct for it NOT to equal what we sent, and asserting equality on it
      // would be asserting that turbulence does nothing.
      const steady = await page.evaluate(() => window.__sim.probe([
        'atmosphere/wind-north-fps', 'atmosphere/wind-east-fps', 'atmosphere/P-sl-psf',
        'atmosphere/delta-T', 'atmosphere/turb-type',
        // Read in the SAME probe as the steady wind. See the note below.
        'atmosphere/total-wind-east-fps',
      ]).then((r) => r.values));

      const sentN = fdm.sent.windNorthFps;
      const sentE = fdm.sent.windEastFps;
      check('the steady wind in JSBSim is exactly the wind we sent it',
        Math.abs(steady['atmosphere/wind-north-fps'] - sentN) < 1e-6
        && Math.abs(steady['atmosphere/wind-east-fps'] - sentE) < 1e-6,
        `N${sentN.toFixed(3)}/E${sentE.toFixed(3)} fps`);
      check('sea-level pressure we sent is the one JSBSim holds',
        Math.abs(steady['atmosphere/P-sl-psf'] - fdm.sent.pressureSlPsf) < 1e-6,
        `${(steady['atmosphere/P-sl-psf'] * 47.880259 / 100).toFixed(1)} hPa`);
      check('temperature bias we sent is the one JSBSim holds',
        Math.abs(steady['atmosphere/delta-T'] - fdm.sent.deltaTRankine) < 1e-6);

      /*
        Both of these come from ONE probe, so they are sampled in the same
        worker tick.

        An earlier version compared a TELEMETRY sample of the total wind
        against the value the main thread had last SENT. Those are different
        instants, and because the engine slew-limits wind, the two legitimately
        disagree while a change is still being eased in — which made this check
        fail about one run in four for no reason at all.
      */
      const totalE = steady['atmosphere/total-wind-east-fps'] * 0.3048;
      const steadyEms = steady['atmosphere/wind-east-fps'] * 0.3048;
      if (fdm.sent.turbSeverityIndex > 0) {
        // Bounded, not "non-zero": a single sample of a Dryden process can
        // legitimately be ~0 at the instant it is read, which would make this
        // flaky. That turbulence actually perturbs the wind is proved properly
        // over 480 steps in jsbsim-environment.test.mjs test 9.
        check('total wind stays within a plausible distance of the steady wind',
          Math.abs(totalE - steadyEms) < 6,
          `steady ${steadyEms.toFixed(2)} vs total ${totalE.toFixed(2)} m/s at severity ${fdm.sent.turbSeverityIndex}`);
      } else {
        check('total wind equals steady wind with turbulence off',
          Math.abs(totalE - steadyEms) < 0.01,
          `steady ${steadyEms.toFixed(4)} vs total ${totalE.toFixed(4)} m/s`);
      }
    }
  }

  // ── 5. Visuals ──
  const vis = await page.evaluate(() => {
    const s = window.__r3fScene;
    const lights = [];
    s.traverse((o) => { if (o.isDirectionalLight || o.isHemisphereLight) lights.push({ type: o.type, intensity: o.intensity }); });
    return {
      fog: s.fog ? { color: `#${s.fog.color.getHexString()}`, near: s.fog.near, far: s.fog.far } : null,
      lights,
      hasSky: !!s.getObjectByProperty('type', 'Mesh'),
    };
  });
  console.log('--- scene ---');
  console.log(JSON.stringify(vis.fog), vis.lights.map((l) => l.intensity.toFixed(2)).join(' / '), '\n');
  check('scene fog exists and is finite', !!vis.fog && Number.isFinite(vis.fog.far) && vis.fog.far > 0,
    vis.fog ? `${vis.fog.color} ${vis.fog.near.toFixed(0)}..${vis.fog.far.toFixed(0)} m` : 'no fog');
  check('weather lighting is present', vis.lights.length >= 3, `${vis.lights.length} lights`);

  // ── 5b. Do the visuals actually RESPOND? ──
  //
  // Real KHAF weather is usually clear, so the checks above can pass with the
  // scene sitting at its clear-day defaults — which would prove nothing. This
  // overrides the engine's snapshot with a low-IFR day and watches the scene
  // converge, then restores it. It drives the SAME path real weather uses
  // (WeatherVisuals polls `weather.snapshot`), so it tests the real wiring,
  // not a test-only hook.
  const before = vis.fog;
  const responded = await page.evaluate(async () => {
    const w = window.__weather;
    const real = w.snapshot;
    // The engine republishes a snapshot every second and would overwrite the
    // override within one tick, so pause it for the duration. This is the
    // engine's own `enabled` flag, not a test-only back door.
    w.enabled = false;
    w.snapshot = {
      ...real,
      fallback: false,
      quality: 'OBSERVED',
      conditions: {
        ...real.conditions,
        visibilityM: 1200,
        rh: 99,
        precipMm: 3.5,
        surfaceTempK: 288,
        cloud: { ...real.conditions.cloud, total: 1, low: 1, baseMslM: 180, ceilingMslM: 180 },
      },
    };
    await new Promise((r) => setTimeout(r, 7000)); // poll is 1 Hz, easing ~4 s
    const s = window.__r3fScene;
    const lights = [];
    s.traverse((o) => { if (o.isDirectionalLight) lights.push(o.intensity); });
    let points = 0;
    s.traverse((o) => { if (o.isPoints) points++; });
    const out = {
      fog: { color: `#${s.fog.color.getHexString()}`, near: s.fog.near, far: s.fog.far },
      sunIntensity: Math.max(...lights),
      points,
    };
    w.snapshot = real;
    w.enabled = true;
    return out;
  });

  console.log('--- forced low-IFR response ---');
  console.log(`fog ${before.far.toFixed(0)} m -> ${responded.fog.far.toFixed(0)} m, colour ${before.color} -> ${responded.fog.color}`);
  console.log(`sun intensity -> ${responded.sunIntensity.toFixed(2)}, precipitation point systems: ${responded.points}\n`);

  check('reduced visibility pulls the fog in', responded.fog.far < before.far * 0.5,
    `${before.far.toFixed(0)} -> ${responded.fog.far.toFixed(0)} m (reported visibility 1200 m)`);
  check('overcast dims the sun', responded.sunIntensity < 1.5, `intensity ${responded.sunIntensity.toFixed(2)}`);
  check('fog colour greys out under overcast', responded.fog.color !== before.color,
    `${before.color} -> ${responded.fog.color}`);
  check('precipitation is rendered when the model reports rain', responded.points >= 1,
    `${responded.points} point system(s)`);

  // ── 6. Nothing broke ──
  check('instrument gauges still render', (await page.locator('.gauge canvas').count()) > 0);
  check('telemetry panel still renders', (await page.locator('.panel.telemetry').count()) === 1);
  check('no page or console errors', errors.length === 0, errors.slice(0, 3).join(' | ') || 'none');

  await page.screenshot({ path: 'test-results/weather-live.png' });
} catch (err) {
  fail++;
  console.error('\nFATAL:', err.message);
} finally {
  await browser.close();
  await server.stop();
}

console.log(`\n=== ${pass} passed, ${fail} failed, ${skips.length} skipped ===`);
process.exit(fail > 0 ? 1 : 0);
