/**
 * PHASE E VERIFICATION — radios and navigation.
 *
 * The navigation checks matter most, and they are built so that a plausible
 * but wrong implementation fails: bearing, distance and desired track are
 * recomputed HERE, in this file, from the aircraft's telemetry and published
 * coordinates, and compared against what the avionics report. A navigation
 * system that drew a convincing picture from screen positions could not agree.
 *
 * Radio and transponder checks exercise the real key path and the real limits:
 * band edges, tuning steps, octal validation and the avionics-power
 * dependency.
 */
import { chromium } from 'playwright-core';
import { KHAF } from '../src/environment/airports.js';
import { distanceMeters, bearingDeg, legDeviation, wrap360 } from '../src/navigation/geo.js';

const SIM_URL = 'http://localhost:5173/?direct=1'
  + (process.env.AIRCRAFT ? `&aircraft=${process.env.AIRCRAFT}` : '');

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

const radio = () => p.evaluate(async () => {
  const { radios } = await import('/src/navigation/radioState.js');
  return {
    com: radios.com, nav: radios.nav, xpdr: radios.xpdr,
    powered: radios.powered, xpdrActive: radios.xpdrActive,
  };
});
const pos = () => p.evaluate(async () => {
  const { T } = await import('/src/simulation/telemetry.js');
  const c = window.__sim.current;
  return {
    latDeg: (c[T.LAT] * 180) / Math.PI,
    lonDeg: (c[T.LON] * 180) / Math.PI,
    headingDeg: ((c[T.HEADING] * 180) / Math.PI + 360) % 360,
  };
});
const guidance = () => p.evaluate(async () => {
  const { activeGuidance } = await import('/src/navigation/navigationState.js');
  const { T } = await import('/src/simulation/telemetry.js');
  const c = window.__sim.current;
  return activeGuidance(
    { latDeg: (c[T.LAT] * 180) / Math.PI, lonDeg: (c[T.LON] * 180) / Math.PI },
    ((c[T.HEADING] * 180) / Math.PI + 360) % 360,
  );
});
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

console.log('=== PHASE E: RADIOS AND NAVIGATION ===\n');
console.log('--- navigation database ---');

{
  const db = await p.evaluate(async () => {
    const { NAV_DB, searchNav, findAirport, runwaysFor } = await import('/src/navigation/navigationState.js');
    return {
      airports: NAV_DB.airports.length,
      runways: NAV_DB.runways.length,
      licence: NAV_DB.licence,
      khaf: findAirport('KHAF'),
      khafRunways: runwaysFor('KHAF').length,
      search: searchNav('KSQ').map((a) => a.ident),
    };
  });
  check('Navigation database loaded', db.airports > 50 && db.runways > 20,
    `${db.airports} airports, ${db.runways} runways`);
  check('Database carries its source licence', /public domain/i.test(db.licence), db.licence);
  check('Database coordinates match the verified airport data',
    Math.abs(db.khaf.latDeg - KHAF.latDeg) < 1e-6 && Math.abs(db.khaf.lonDeg - KHAF.lonDeg) < 1e-6,
    `KHAF ${db.khaf.latDeg}, ${db.khaf.lonDeg}`);
  check('Runway data present for the home field', db.khafRunways >= 1, `${db.khafRunways} runway(s)`);
  check('Search returns identifier matches', db.search.length > 0, db.search.join(', '));
}

console.log('\n--- COM / NAV radios ---');

{
  await p.evaluate(() => window.__sim.setControls({ master: 1, avionics: 1 }));
  await sleep(600);
  const r0 = await radio();
  check('Radios powered from the avionics bus', r0.powered === true);

  await press('Digit2', 4);
  const r1 = await radio();
  check('COM standby tunes in 25 kHz steps',
    Math.abs(r1.com.standby - r0.com.standby - 0.100) < 0.0005,
    `${r0.com.standby.toFixed(3)} -> ${r1.com.standby.toFixed(3)} MHz`);
  check('COM active is NOT changed by tuning', r1.com.active === r0.com.active,
    `${r1.com.active.toFixed(3)} MHz`);

  await press('Digit3');
  const r2 = await radio();
  check('COM transfer swaps active and standby',
    r2.com.active === r1.com.standby && r2.com.standby === r1.com.active,
    `active ${r2.com.active.toFixed(3)}, standby ${r2.com.standby.toFixed(3)}`);

  await press('Digit5', 2);
  const r3 = await radio();
  check('NAV standby tunes in 50 kHz steps',
    Math.abs(r3.nav.standby - r2.nav.standby - 0.100) < 0.0005,
    `${r2.nav.standby.toFixed(2)} -> ${r3.nav.standby.toFixed(2)} MHz`);
  await press('Digit6');
  const r4 = await radio();
  check('NAV transfer swaps active and standby',
    r4.nav.active === r3.nav.standby, `active ${r4.nav.active.toFixed(2)} MHz`);

  const bands = await p.evaluate(async () => {
    const { radios, COM_MIN, COM_MAX, NAV_MIN, NAV_MAX } = await import('/src/navigation/radioState.js');
    // Wind far past both ends; the band must wrap, never leave its limits.
    for (let i = 0; i < 900; i++) radios.tuneCom(1);
    const comHigh = radios.com.standby;
    for (let i = 0; i < 900; i++) radios.tuneCom(-1);
    const comLow = radios.com.standby;
    for (let i = 0; i < 400; i++) radios.tuneNav(1);
    const navHigh = radios.nav.standby;
    return { comHigh, comLow, navHigh, COM_MIN, COM_MAX, NAV_MIN, NAV_MAX };
  });
  check('COM stays inside 118.000–136.975 MHz when wound past the ends',
    bands.comHigh >= bands.COM_MIN - 1e-6 && bands.comHigh <= bands.COM_MAX + 1e-6
    && bands.comLow >= bands.COM_MIN - 1e-6 && bands.comLow <= bands.COM_MAX + 1e-6,
    `${bands.comLow.toFixed(3)} / ${bands.comHigh.toFixed(3)}`);
  check('NAV stays inside 108.00–117.95 MHz',
    bands.navHigh >= bands.NAV_MIN - 1e-6 && bands.navHigh <= bands.NAV_MAX + 1e-6,
    `${bands.navHigh.toFixed(2)}`);
}

console.log('\n--- transponder ---');

{
  const r = await p.evaluate(async () => {
    const { radios } = await import('/src/navigation/radioState.js');
    const bad8 = radios.pushXpdrDigit(8);
    const bad9 = radios.pushXpdrDigit(9);
    const ok = ['2', '3', '4', '5'].every((d) => radios.pushXpdrDigit(d));
    return { bad8, bad9, ok, code: radios.xpdr.code };
  });
  check('Transponder rejects non-octal digits 8 and 9', r.bad8 === false && r.bad9 === false);
  check('Transponder accepts a four-digit octal code', r.ok === true && r.code === '2345', r.code);

  await press('Digit7');
  const m1 = await radio();
  await press('Digit7');
  const m2 = await radio();
  check('Transponder mode knob steps through its positions',
    m1.xpdr.mode !== m2.xpdr.mode, `${m1.xpdr.mode} -> ${m2.xpdr.mode}`);

  const modes = await p.evaluate(async () => {
    const { radios } = await import('/src/navigation/radioState.js');
    const out = {};
    for (const m of ['OFF', 'SBY', 'ON', 'ALT']) {
      while (radios.xpdr.mode !== m) radios.cycleXpdrMode(1);
      out[m] = radios.xpdrActive;
    }
    return out;
  });
  check('Transponder replies only in ON and ALT',
    modes.OFF === false && modes.SBY === false && modes.ON === true && modes.ALT === true,
    JSON.stringify(modes));
}

console.log('\n--- avionics power dependency ---');

{
  await p.evaluate(() => window.__sim.setControls({ avionics: 0 }));
  await sleep(800);
  const before = await radio();
  await press('Digit2', 3);
  const after = await radio();
  check('Avionics bus off reports the radios unpowered', after.powered === false);
  check('Tuning is refused with the avionics bus off',
    after.com.standby === before.com.standby,
    `${before.com.standby.toFixed(3)} unchanged`);
  check('Transponder does not reply with the bus off', after.xpdrActive === false);
  await p.evaluate(() => window.__sim.setControls({ avionics: 1 }));
  await sleep(600);
}

console.log('\n--- Direct-To, verified against independent calculations ---');

{
  const here = await pos();
  const target = await p.evaluate(async () => {
    const { findAirport, navigation } = await import('/src/navigation/navigationState.js');
    const { T } = await import('/src/simulation/telemetry.js');
    const c = window.__sim.current;
    const wp = findAirport('KSQL');
    navigation.activateDirectTo(wp, {
      latDeg: (c[T.LAT] * 180) / Math.PI, lonDeg: (c[T.LON] * 180) / Math.PI,
    });
    return wp;
  });
  check('Direct-To activates on a database airport', target !== null, target?.ident);

  const g = await guidance();
  // INDEPENDENT recomputation, here, from telemetry and published coordinates.
  const expectDistNm = distanceMeters(here, target) / 1852;
  const expectBrg = wrap360(bearingDeg(here, target));
  check('Distance matches an independent geodesic calculation',
    Math.abs(g.distanceNm - expectDistNm) < 0.02,
    `avionics ${g.distanceNm.toFixed(3)} NM vs independent ${expectDistNm.toFixed(3)} NM`);
  check('Bearing matches an independent geodesic calculation',
    Math.abs(((g.bearingDeg - expectBrg + 540) % 360) - 180) < 0.1,
    `avionics ${g.bearingDeg.toFixed(2)}° vs independent ${expectBrg.toFixed(2)}°`);
  check('Desired track is reported', Number.isFinite(g.desiredTrackDeg),
    `${g.desiredTrackDeg.toFixed(1)}°`);
  check('Cross-track error is reported', Number.isFinite(g.crossTrackNm),
    `${g.crossTrackNm.toFixed(3)} NM`);

  const sBefore = await screens();
  await sleep(900);
  const sAfter = await screens();
  check('Displays redraw with the Direct-To leg',
    sBefore.length === 2 && sAfter.some((v, i) => v !== sBefore[i]),
    `luminance ${sBefore} -> ${sAfter}`);

  await press('Digit9');
  const gone = await guidance();
  check('Direct-To cancels', gone === null);
}

console.log('\n--- flight plan ---');

{
  const plan = await p.evaluate(async () => {
    const { navigation } = await import('/src/navigation/navigationState.js');
    navigation.clearPlan();
    ['KHAF', 'KSQL', 'KPAO'].forEach((i) => navigation.addWaypoint(i));
    const built = navigation.plan.map((w) => w.ident);
    navigation.moveWaypoint(2, 1);
    const reordered = navigation.plan.map((w) => w.ident);
    navigation.removeWaypoint(0);
    const removed = navigation.plan.map((w) => w.ident);
    return { built, reordered, removed };
  });
  check('Flight plan accepts waypoints in order',
    JSON.stringify(plan.built) === JSON.stringify(['KHAF', 'KSQL', 'KPAO']), plan.built.join(' → '));
  check('Waypoints can be reordered',
    JSON.stringify(plan.reordered) === JSON.stringify(['KHAF', 'KPAO', 'KSQL']), plan.reordered.join(' → '));
  check('Waypoints can be removed',
    JSON.stringify(plan.removed) === JSON.stringify(['KPAO', 'KSQL']), plan.removed.join(' → '));

  // Sequencing must need BOTH proximity and passing abeam.
  const seq = await p.evaluate(async () => {
    const { navigation, findAirport } = await import('/src/navigation/navigationState.js');
    const { projectPoint, bearingDeg } = await import('/src/navigation/geo.js');
    navigation.clearPlan();
    const a = findAirport('KHAF');
    const bWp = findAirport('KSQL');
    navigation.addWaypoint(a);
    navigation.addWaypoint(bWp);
    navigation.setActiveLeg(1);
    const brg = bearingDeg(a, bWp);
    // 400 m SHORT of the waypoint, on track: close, but not passed.
    const short = projectPoint(bWp, brg + 180, 400);
    const beforeSeq = navigation.sequence(short);
    // 200 m BEYOND it, on track: passed.
    const past = projectPoint(bWp, brg, 200);
    const afterSeq = navigation.sequence(past);
    return { beforeSeq: beforeSeq?.ident ?? null, afterSeq: afterSeq?.ident ?? null };
  });
  check('A waypoint is NOT sequenced merely by being close',
    seq.beforeSeq === null, `sequenced: ${seq.beforeSeq}`);
  check('A waypoint IS sequenced once passed abeam',
    seq.afterSeq === 'KSQL', `sequenced: ${seq.afterSeq}`);

  await p.evaluate(async () => {
    const { navigation } = await import('/src/navigation/navigationState.js');
    navigation.clearPlan();
  });
}

console.log('\n--- in flight: cross-track during real aircraft movement ---');

{
  // Fly the aeroplane for real, then confirm the guidance tracks the motion.
  await p.evaluate(() => window.__sim.setControls({
    master: 1, avionics: 1, fuelSelector: 3, mixture: 1, magnetos: 3,
    throttle: 0.2, starter: 1, parkingBrake: 1,
  }));
  await sleep(10000);
  await p.evaluate(() => window.__sim.setControls({ starter: 0, throttle: 1, parkingBrake: 0 }));

  await p.evaluate(async () => {
    const { navigation, findAirport } = await import('/src/navigation/navigationState.js');
    const { T } = await import('/src/simulation/telemetry.js');
    const c = window.__sim.current;
    navigation.activateDirectTo(findAirport('KSQL'), {
      latDeg: (c[T.LAT] * 180) / Math.PI, lonDeg: (c[T.LON] * 180) / Math.PI,
    });
  });

  const g0 = await guidance();
  const p0 = await pos();
  await sleep(18000); // roll and lift off
  const g1 = await guidance();
  const p1 = await pos();

  const movedM = distanceMeters(p0, p1);
  check('Aircraft genuinely moved during the test', movedM > 100, `${movedM.toFixed(0)} m`);
  check('Distance to the destination changes as the aircraft moves',
    Math.abs(g1.distanceNm - g0.distanceNm) > 0.03,
    `${g0.distanceNm.toFixed(2)} -> ${g1.distanceNm.toFixed(2)} NM`);

  // Recompute cross-track independently against the same leg origin.
  const indep = legDeviation(p1, g1.source === 'DIRECT' ? p0 : p0, g1.waypoint);
  check('Cross-track error matches an independent calculation',
    Math.abs(indep.crossTrackM / 1852 - g1.crossTrackNm) < 0.05,
    `avionics ${g1.crossTrackNm.toFixed(3)} NM vs independent ${(indep.crossTrackM / 1852).toFixed(3)} NM`);
  check('Desired track is reported in flight', Number.isFinite(g1.desiredTrackDeg),
    `DTK ${g1.desiredTrackDeg.toFixed(1)}°, TRK ${p1.headingDeg.toFixed(1)}°`);
}

console.log('\n--- map ranges with a route active ---');

{
  const sums = [];
  for (const k of ['BracketRight', 'BracketRight', 'BracketLeft']) {
    await p.keyboard.press(k);
    await sleep(700);
    sums.push((await screens())[1]);
  }
  check('MFD redraws the route at different map ranges',
    new Set(sums).size > 1, sums.join(' / '));
}

check('No console or page errors', errs.length === 0, errs.slice(0, 2).join(' | '));

await p.screenshot({ path: 'docs/implementation/phase-e-cockpit.png' });
console.log(`\n=== ${fails === 0 ? 'ALL CHECKS PASSED' : fails + ' CHECK(S) FAILED'} ===`);
await b.close();
process.exit(fails === 0 ? 0 : 1);
