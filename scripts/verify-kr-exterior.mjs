/**
 * EXTERIOR SWAP VERIFICATION.
 *
 * Two independent things have to be true and neither is visible in a
 * screenshot at the accuracy that matters:
 *
 *   1. ALIGNMENT — the tyres touch the runway where JSBSim says the wheels
 *      are. A model floating 10 cm or sunk 10 cm looks fine from a chase
 *      camera and is wrong.
 *   2. ANIMATION — every control surface the asset models separately actually
 *      deflects from telemetry. The previous asset passed a visual inspection
 *      while its ailerons and flaps were incapable of moving at all.
 *
 * Measured in WORLD space off the live scene, with the aircraft parked, so
 * body-frame and world-frame agree to within the parked attitude.
 */
import { chromium } from 'playwright-core';
import { KR_SURFACES, KR_SCALE, KR_OFFSET, KR_PROPELLER } from '../src/aircraft/krExteriorConfig.js';
import { readFileSync } from 'node:fs';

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
  if (m.type() === 'error' && !/404|tile/i.test(t)) errs.push('CONSOLE ' + t.slice(0, 200));
});

await p.goto(SIM_URL, { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 120000 });
await p.getByText('chase', { exact: true }).click();
await p.waitForTimeout(4000);

let fails = 0;
const check = (label, ok, detail = '') => {
  if (!ok) fails++;
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${label}${detail ? ' — ' + detail : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Lowest world y of a mesh, found by name within the exterior model.
 *
 * The runway surface is y = 0 in the local ENU frame, so a tyre's lowest world
 * point IS its height above the runway — positive floats, negative sinks.
 * Every one of the geometry's 8 box corners is transformed, because a rotated
 * box's world extent is not its transformed min/max.
 */
const lowestY = (needle) => p.evaluate((want) => {
  const key = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  let best = null;
  window.__krExterior?.model?.traverse?.((o) => {
    if (!o.isMesh || !key(o.name).includes(key(want))) return;
    o.updateWorldMatrix(true, false);
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    const bb = o.geometry.boundingBox;
    const e = o.matrixWorld.elements;
    for (let c = 0; c < 8; c++) {
      const x = c & 1 ? bb.max.x : bb.min.x;
      const y = c & 2 ? bb.max.y : bb.min.y;
      const z = c & 4 ? bb.max.z : bb.min.z;
      const wy = e[1] * x + e[5] * y + e[9] * z + e[13];
      if (best === null || wy < best) best = wy;
    }
  });
  return best;
}, needle);

/** Deflection of a surface's hinge group — the thing the animation writes. */
const hingeRot = (id, axis) => p.evaluate(([key2, ax]) => {
  const s2 = window.__krExterior?.surfaces?.[key2];
  return s2 ? s2.pivot.rotation[ax] : null;
}, [id, axis]);

console.log('=== KR EXTERIOR ===\n');

/* ── 1. The aircraft sits on the runway ── */
{
  const mains = await lowestY('Torus003');
  const nose = await lowestY('Torus002');
  check('Main tyres touch the runway', mains !== null && Math.abs(mains) < 0.05,
    mains === null ? 'main wheel mesh not found' : `lowest main tyre point at y = ${(mains * 100).toFixed(1)} cm`);
  // Tightened in Phase 1d: the promoted c172s sits almost level, so the nose
  // float dropped from 7.5 cm to 1.3 cm. The bound follows the measurement
  // down rather than being left slack.
  check('Nose tyre float matches the documented 0.013 m',
    nose !== null && nose > -0.02 && nose < 0.05,
    nose === null ? 'nose wheel mesh not found' : `nose tyre at y = ${(nose * 100).toFixed(1)} cm`);
}

/* ── 2. Hinging a part must not MOVE it ──
   Inserting a pivot group offsets the child by the pivot and the group by the
   same amount, so at zero deflection the part must end up exactly where the
   asset put it. When the two offsets are expressed in different spaces they do
   not cancel, and the part is flung somewhere else — which is how a propeller
   blade ended up sweeping around the wingtip. Measured, because a displaced
   part is easy to miss until it passes through the camera. */
{
  const measured = JSON.parse(readFileSync('docs/implementation/kr-parts.json', 'utf8'));
  const centreOf = (nodeName) => {
    const k = (x) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
    const hits = measured.parts.filter((q) => k(q.name).startsWith(k(nodeName)));
    if (!hits.length) return null;
    // Bounding-box centre over all the node's meshes — the SAME definition the
    // browser side uses. Averaging mesh centres instead gives a different point
    // whenever the meshes differ in size (the propeller's blade and hub do),
    // and the mismatch looks like a 200 mm displacement that is not real.
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const q of hits) {
      for (let i = 0; i < 3; i++) {
        lo[i] = Math.min(lo[i], q.centre[i] - q.size[i] / 2);
        hi[i] = Math.max(hi[i], q.centre[i] + q.size[i] / 2);
      }
    }
    return [0, 1, 2].map((i) => (lo[i] + hi[i]) / 2);
  };

  /**
   * Centre of a part in the AIRCRAFT BODY frame.
   *
   * World coordinates are no use here: the aircraft is parked at its ENU
   * position with a 2.7 deg deck angle, so a correctly-placed part is still
   * metres from the origin. Mapping back through the aircraft root's world
   * matrix removes the pose and leaves the body-frame position the config
   * actually predicts.
   */
  const worldCentre = (id) => p.evaluate((key2) => {
    const obj = key2 === 'prop'
      ? window.__krExterior?.prop?.[0]?.children?.[0]
      : window.__krExterior?.surfaces?.[key2]?.pivot?.children?.[0];
    if (!obj) return null;
    obj.updateWorldMatrix(true, true);

    // model -> scale group -> offset group -> aircraft root (carries the pose)
    const model = window.__krExterior.model;
    const aircraftRoot = model.parent?.parent?.parent;
    if (!aircraftRoot) return null;
    aircraftRoot.updateWorldMatrix(true, false);
    const toBody = aircraftRoot.matrixWorld.clone().invert();

    let lo = null, hi = null;
    obj.traverse((o) => {
      if (!o.isMesh) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const bb = o.geometry.boundingBox;
      const m4 = toBody.clone().multiply(o.matrixWorld);
      const e = m4.elements;
      for (let c = 0; c < 8; c++) {
        const x = c & 1 ? bb.max.x : bb.min.x;
        const y = c & 2 ? bb.max.y : bb.min.y;
        const z = c & 4 ? bb.max.z : bb.min.z;
        const w = [
          e[0] * x + e[4] * y + e[8] * z + e[12],
          e[1] * x + e[5] * y + e[9] * z + e[13],
          e[2] * x + e[6] * y + e[10] * z + e[14],
        ];
        if (!lo) { lo = [...w]; hi = [...w]; }
        for (let i = 0; i < 3; i++) { lo[i] = Math.min(lo[i], w[i]); hi[i] = Math.max(hi[i], w[i]); }
      }
    });
    return lo ? [0, 1, 2].map((i) => (lo[i] + hi[i]) / 2) : null;
  }, id);

  const targets = [
    ...Object.entries(KR_SURFACES).map(([id, spec]) => [id, spec.node]),
    ['prop', KR_PROPELLER.nodes[0]],
  ];
  for (const [id, node] of targets) {
    const m = centreOf(node);
    const got = await worldCentre(id);
    // Model space -> body: 180 deg yaw about Y, then scale, then offset.
    const want = m && [
      KR_OFFSET.x - KR_SCALE * m[0],
      KR_OFFSET.y + KR_SCALE * m[1],
      KR_OFFSET.z - KR_SCALE * m[2],
    ];
    const err = m && got ? Math.hypot(...[0, 1, 2].map((i) => got[i] - want[i])) : null;
    check(`${id} is not displaced by its hinge group`, err !== null && err < 0.03,
      err === null ? `could not locate ${node}` : `off by ${(err * 1000).toFixed(0)} mm`);
  }
}

/* ── 3. Every modelled surface deflects ── */
const AXIS = { aileronLeft: 'x', aileronRight: 'x', flaps: 'x', elevator: 'x', rudder: 'y' };
const DRIVE = {
  aileronLeft: { aileron: 1 },
  aileronRight: { aileron: 1 },
  elevator: { elevator: 1 },
  rudder: { rudder: 1 },
};

for (const [id, spec] of Object.entries(KR_SURFACES)) {
  const before = await hingeRot(id, AXIS[id]);
  if (id === 'flaps') {
    await p.getByText('30°', { exact: true }).click();
    await sleep(6000); // flaps are slow on a 172, and deliberately so
  } else {
    await p.evaluate((patch) => window.__sim.setControls(patch), DRIVE[id]);
    await sleep(1400);
  }
  const after = await hingeRot(id, AXIS[id]);
  check(`${id} deflects`, before !== null && after !== null && Math.abs(after - before) > 0.02,
    before === null ? `hinge group for ${spec.node} not found`
      : `${before.toFixed(3)} -> ${after.toFixed(3)} rad`);
  if (id === 'flaps') {
    await p.getByText('0°', { exact: true }).click();
    await sleep(5000);
  } else {
    await p.evaluate(() => window.__sim.setControls({ aileron: 0, elevator: 0, rudder: 0 }));
    await sleep(1200);
  }
}

/* ── 4. Ailerons oppose each other, as ailerons must ── */
{
  await p.evaluate(() => window.__sim.setControls({ aileron: 1 }));
  await sleep(1400);
  const l = await hingeRot('aileronLeft', 'x');
  const r = await hingeRot('aileronRight', 'x');
  check('Ailerons deflect in opposite directions',
    l !== null && r !== null && Math.sign(l) === -Math.sign(r) && Math.abs(l) > 0.02,
    `left ${l?.toFixed(3)}, right ${r?.toFixed(3)} rad`);
  await p.evaluate(() => window.__sim.setControls({ aileron: 0 }));
}

check('No console or page errors', errs.length === 0, errs.slice(0, 2).join(' | '));

await p.screenshot({ path: 'docs/implementation/kr-exterior.png' });
console.log(`\n=== ${fails === 0 ? 'ALL CHECKS PASSED' : fails + ' CHECK(S) FAILED'} ===`);
await b.close();
process.exit(fails === 0 ? 0 : 1);
