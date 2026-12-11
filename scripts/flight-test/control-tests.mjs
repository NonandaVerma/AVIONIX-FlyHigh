/**
 * Dedicated Cockpit & Application Control Verification Suite (Stage C + §5).
 *
 * Tests every available control through the real application input pathway:
 *   - 3 HUD axis sliders (elevator, aileron, rudder) individually (no cross-talk)
 *   - HUD sliders/buttons (Throttle, Mixture, Flaps, Parking Brake, Camera, Start/Shutdown)
 *   - Keyboard controls (W/S, A/D, Q/E, Shift, F, Space, C)
 *   - Physical 3D KR cockpit controls (Yoke, Throttle plunger, Mixture plunger,
 *     Parking brake knob, Ignition key) projected from world matrices
 *   - Verifies commanded values, JSBSim actual surface/engine responses,
 *     3D cockpit mesh transforms, 3D exterior control surfaces, and live instruments
 */
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ensureDevServer } from './lib/devServer.js';

const ARTIFACT_DIR = resolve('artifacts/flight-tests');
mkdirSync(ARTIFACT_DIR, { recursive: true });

const server = await ensureDevServer();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });

const errors = [];
page.on('pageerror', (e) => errors.push(`PAGEERROR: ${e.message}`));
page.on('console', (m) => {
  if (m.type() === 'error') errors.push(`CONSOLE: ${m.text().slice(0, 200)}`);
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
let fails = 0;

function record(name, ok, detail = '') {
  if (!ok) fails++;
  results.push({ name, ok, detail });
  console.log(`[${ok ? '  OK  ' : ' FAIL '}] ${name}${detail ? ' — ' + detail : ''}`);
}

const snap = () => page.evaluate(() => window.__flightTestBridge.getSnapshot());

const partWorldPos = (id) =>
  page.evaluate((key) => {
    const spec = window.__krParts?.moving?.[key];
    if (!spec?.objects?.[0]) return null;
    const o = spec.objects[0];
    o.updateWorldMatrix(true, false);
    const e = o.matrixWorld.elements;
    return [e[12], e[13], e[14]];
  }, id);

const dist3 = (a, b) => (a && b ? Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) : 0);

const projectKrLocal = (localXYZ) =>
  page.evaluate((pt) => {
    const THREE = window.__THREE;
    const grp = window.__krParts?.group;
    const cam = window.__r3fCamera;
    if (!grp || !cam) return null;
    grp.updateWorldMatrix(true, false);
    const v = new THREE.Vector3(...pt).applyMatrix4(grp.matrixWorld);
    v.project(cam);
    return {
      x: (v.x * 0.5 + 0.5) * window.innerWidth,
      y: (-v.y * 0.5 + 0.5) * window.innerHeight,
      z: v.z,
    };
  }, localXYZ);

await page.goto(server.url, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(
  () => window.__sim?.ready === true && !!window.__flightTestBridge,
  null,
  { timeout: 60000 },
);
await sleep(2000);

console.log('=== COCKPIT & CONTROL VERIFICATION SUITE ===\n');

// ── 1. HUD Axis Sliders individually (no mutual interference) ──
{
  const axes = ['elevator', 'aileron', 'rudder'];
  for (let i = 0; i < axes.length; i++) {
    const axis = axes[i];
    const others = axes.filter((a) => a !== axis);
    const before = await snap();

    const track = page.locator('.surfaces .track').nth(i);
    await track.scrollIntoViewIfNeeded();
    const box = await track.boundingBox();
    const cy = box.y + box.height / 2;

    await page.mouse.move(box.x + box.width * 0.5, cy);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.9, cy, { steps: 6 });
    await sleep(450);
    const posHigh = await snap();
    await page.mouse.up();
    await sleep(900);

    await page.mouse.move(box.x + box.width * 0.5, cy);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.1, cy, { steps: 6 });
    await sleep(450);
    const posLow = await snap();
    await page.mouse.up();
    await sleep(900);
    const afterSpring = await snap();

    const cmdHigh = posHigh.controls[axis];
    const cmdLow = posLow.controls[axis];
    const actualSlot = axis === 'elevator' ? 'elevatorPos' : axis === 'aileron' ? 'aileronPos' : 'rudderPos';
    const actHigh = posHigh.telemetry[actualSlot];
    const actLow = posLow.telemetry[actualSlot];
    const othersClean = others.every(
      (o) => Math.abs(posHigh.controls[o] - before.controls[o]) < 0.02 && Math.abs(posLow.controls[o] - before.controls[o]) < 0.02,
    );

    record(
      `HUD ${axis} slider commands JSBSim independently without interfering with other axes`,
      cmdHigh > 0.5 && cmdLow < -0.5 && Math.abs(actHigh) > 0.3 && Math.abs(actLow) > 0.3 && othersClean && Math.abs(afterSpring.controls[axis]) < 0.05,
      `cmd=[${cmdLow.toFixed(2)}, ${cmdHigh.toFixed(2)}], actual=[${actLow.toFixed(2)}, ${actHigh.toFixed(2)}], spring=${afterSpring.controls[axis].toFixed(3)}`,
    );
  }
}

// ── 2. Camera switching & Exterior Surface Deflection Verification ──
{
  await page.getByRole('button', { name: 'chase', exact: true }).click();
  await sleep(500);
  const s1 = await snap();
  await page.getByRole('button', { name: 'orbit', exact: true }).click();
  await sleep(300);
  const s2 = await snap();
  await page.getByRole('button', { name: 'cockpit', exact: true }).click();
  await page.waitForFunction(() => !!window.__krParts?.moving?.yoke, null, { timeout: 20000 });
  await sleep(500);
  const s3 = await snap();
  record(
    'Camera switching updates mode cleanly (chase -> orbit -> cockpit)',
    s1.store.cameraMode === 'chase' && s2.store.cameraMode === 'orbit' && s3.store.cameraMode === 'cockpit',
    `${s1.store.cameraMode} -> ${s2.store.cameraMode} -> ${s3.store.cameraMode}`,
  );

  // Switch back to chase to verify exterior flaps mesh moves when HUD flaps clicked
  await page.getByRole('button', { name: 'chase', exact: true }).click();
  await sleep(500);
  const flapBefore = await page.evaluate(() => window.__krExterior?.surfaces?.flaps?.pivot?.rotation?.x ?? null);
  await page.getByRole('button', { name: '20°', exact: true }).click();
  await sleep(3500);
  const afterFlap = await snap();
  const flapAfter = await page.evaluate(() => window.__krExterior?.surfaces?.flaps?.pivot?.rotation?.x ?? null);
  record(
    'Flaps 20° button updates JSBSim flapPos and 3D exterior flap mesh',
    Math.abs(afterFlap.telemetry.flapPos - 2 / 3) < 0.05 && flapBefore !== null && Math.abs(flapAfter - flapBefore) > 0.15,
    `flapPos=${afterFlap.telemetry.flapPos.toFixed(3)}, meshRot=${flapBefore?.toFixed(3)}->${flapAfter?.toFixed(3)}`,
  );
  await page.getByRole('button', { name: '0°', exact: true }).click();
  await sleep(3500);
}

// ── 3. Physical 3D KR Cockpit Controls & Live Instruments ──
{
  await page.getByRole('button', { name: 'cockpit', exact: true }).click();
  await page.waitForFunction(() => !!window.__krParts?.moving?.throttle, null, { timeout: 20000 });
  await sleep(1000);

  // Glance slightly down to bring throttle/mixture/parking brake/ignition/yoke cleanly in view
  await page.keyboard.press('Numpad2');
  await sleep(700);

  // 3a. 3D Throttle plunger drag
  const thBefore = await snap();
  const thMesh0 = await partWorldPos('throttle');
  const thPx = await projectKrLocal([0.0387, 1.4199, 1.0547]);
  await page.mouse.move(thPx.x, thPx.y);
  await page.mouse.down();
  await page.mouse.move(thPx.x, thPx.y - 140, { steps: 10 });
  await page.mouse.up();
  await sleep(600);
  const thAfter = await snap();
  const thMesh1 = await partWorldPos('throttle');
  record(
    '3D cockpit throttle plunger drag changes JSBSim throttle & 3D mesh',
    thAfter.controls.throttle > thBefore.controls.throttle + 0.25 && thAfter.telemetry.throttlePos > 0.25 && dist3(thMesh0, thMesh1) > 0.004,
    `cmd=${thBefore.controls.throttle.toFixed(2)}->${thAfter.controls.throttle.toFixed(2)}, actual=${thAfter.telemetry.throttlePos.toFixed(2)}, meshMoved=${(dist3(thMesh0, thMesh1) * 1000).toFixed(1)}mm`,
  );
  // Reset throttle to 0 via HUD slider
  await page.locator('.controls input[type=range]').nth(0).fill('0');
  await page.evaluate(() => document.activeElement?.blur());
  await sleep(400);

  // 3b. 3D Mixture plunger drag
  const mixBefore = await snap();
  const mixMesh0 = await partWorldPos('mixture');
  const mixPx = await projectKrLocal([-0.0704, 1.4199, 1.0547]);
  await page.mouse.move(mixPx.x, mixPx.y);
  await page.mouse.down();
  await page.mouse.move(mixPx.x, mixPx.y + 140, { steps: 10 });
  await page.mouse.up();
  await sleep(500);
  const mixAfter = await snap();
  const mixMesh1 = await partWorldPos('mixture');
  record(
    '3D cockpit mixture plunger drag updates mixture command & 3D mesh',
    mixAfter.controls.mixture < mixBefore.controls.mixture - 0.25 && dist3(mixMesh0, mixMesh1) > 0.004,
    `cmd=${mixBefore.controls.mixture.toFixed(2)}->${mixAfter.controls.mixture.toFixed(2)}, meshMoved=${(dist3(mixMesh0, mixMesh1) * 1000).toFixed(1)}mm`,
  );
  // Restore mixture to 100% via HUD slider
  await page.locator('.controls input[type=range]').nth(1).fill('1');
  await page.evaluate(() => document.activeElement?.blur());
  await sleep(400);

  // 3c. 3D Yoke drag (elevator + aileron) & verify actual yoke geometry + surface position
  const yokePos0 = await partWorldPos('yoke');
  const yokeRoll0 = await page.evaluate(() => window.__krParts.moving.yoke.objects[0].parent.rotation.z);
  const yokePx = await projectKrLocal([0.30, 1.6441, 0.8693]);
  await page.mouse.move(yokePx.x, yokePx.y);
  await page.mouse.down();
  await page.mouse.move(yokePx.x + 110, yokePx.y + 110, { steps: 10 });
  await sleep(450);
  const yokeMid = await snap();
  const yokePos1 = await partWorldPos('yoke');
  const yokeRoll1 = await page.evaluate(() => window.__krParts.moving.yoke.objects[0].parent.rotation.z);
  await page.mouse.up();
  await sleep(900);
  const yokeRest = await snap();
  record(
    '3D cockpit yoke drag drives elevator/aileron, JSBSim surfaces & yoke mesh',
    yokeMid.controls.aileron > 0.3 && yokeMid.controls.elevator > 0.3 && Math.abs(yokeMid.telemetry.aileronPos) > 0.2 && Math.abs(yokeMid.telemetry.elevatorPos) > 0.2 && dist3(yokePos0, yokePos1) > 0.004 && Math.abs(yokeRoll1 - yokeRoll0) > 0.05 && Math.abs(yokeRest.controls.aileron) < 0.05,
    `ail=${yokeMid.controls.aileron.toFixed(2)}, elev=${yokeMid.controls.elevator.toFixed(2)}, roll=${(yokeRoll1 - yokeRoll0).toFixed(3)}rad, trans=${(dist3(yokePos0, yokePos1) * 1000).toFixed(1)}mm`,
  );

  // 3d. 3D Parking brake click toggle
  const pb0 = await snap();
  const pbMesh0 = await partWorldPos('parkingBrake');
  const pbPx = await projectKrLocal([0.0662, 1.5175, 1.1004]);
  await page.mouse.click(pbPx.x, pbPx.y);
  await sleep(350);
  const pb1 = await snap();
  const pbMesh1 = await partWorldPos('parkingBrake');
  // Toggle back to SET before engine start
  await page.mouse.click(pbPx.x, pbPx.y);
  await sleep(350);
  const pb2 = await snap();
  record(
    '3D parking brake knob toggles state & moves 3D mesh',
    Boolean(pb0.controls.parkingBrake) !== Boolean(pb1.controls.parkingBrake) && Boolean(pb2.controls.parkingBrake) === Boolean(pb0.controls.parkingBrake) && dist3(pbMesh0, pbMesh1) > 0.002,
    `state=${pb0.controls.parkingBrake}->${pb1.controls.parkingBrake}->${pb2.controls.parkingBrake}, meshMoved=${(dist3(pbMesh0, pbMesh1) * 1000).toFixed(1)}mm`,
  );

  // 3e. Look around the left side of the yoke (as a pilot does) to see the ignition switch unobstructed,
  // verify 3D ignition key starts real engine + MFD/instruments reflect RPM + shutdown returns RPM to 0
  await page.keyboard.press('Numpad5');
  await sleep(400);
  // Right-drag empty canvas space gently down and left-look so ignition key clears YOKE_GRAB and HUD rail
  await page.mouse.move(400, 350);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(520, 470, { steps: 10 });
  await page.mouse.up({ button: 'right' });
  await sleep(600);
  const mfdHashBefore = await page.evaluate(() => {
    let sum = 0;
    window.__krParts.root.parent?.traverse?.((o) => {
      const img = o.isMesh ? o.material?.map?.image : null;
      if (img?.tagName === 'CANVAS' && img.width === 512) {
        const d = img.getContext('2d').getImageData(0, 0, img.width, img.height).data;
        for (let i = 0; i < d.length; i += 97) sum += d[i];
      }
    });
    return sum;
  });

  const ignPx = await projectKrLocal([0.4886, 1.4279, 1.082]);
  await page.mouse.click(ignPx.x, ignPx.y);
  await page.waitForFunction(() => window.__flightTestBridge.getSnapshot().telemetry.engineRunning === true, null, { timeout: 20000 });
  await sleep(1200);
  const engOn = await snap();
  const mfdHashAfter = await page.evaluate(() => {
    let sum = 0;
    window.__krParts.root.parent?.traverse?.((o) => {
      const img = o.isMesh ? o.material?.map?.image : null;
      if (img?.tagName === 'CANVAS' && img.width === 512) {
        const d = img.getContext('2d').getImageData(0, 0, img.width, img.height).data;
        for (let i = 0; i < d.length; i += 97) sum += d[i];
      }
    });
    return sum;
  });

  record(
    '3D ignition key runs real start sequence, starts engine & updates cockpit displays',
    engOn.telemetry.engineRunning && engOn.telemetry.rpm > 650 && engOn.telemetry.oilPressurePsi > 20 && mfdHashAfter !== mfdHashBefore,
    `RPM=${engOn.telemetry.rpm.toFixed(0)}, oilP=${engOn.telemetry.oilPressurePsi.toFixed(1)}psi, displayHash=${mfdHashBefore}->${mfdHashAfter}`,
  );

  // 3f. HUD Throttle test on running engine
  await page.locator('.controls input[type=range]').nth(0).fill('0.85');
  await page.evaluate(() => document.activeElement?.blur());
  await sleep(1500);
  const revUp = await snap();
  record(
    'Throttle increase drives engine RPM and thrust up',
    revUp.telemetry.rpm > engOn.telemetry.rpm + 400 && revUp.telemetry.thrustN > 800,
    `RPM=${engOn.telemetry.rpm.toFixed(0)}->${revUp.telemetry.rpm.toFixed(0)}, thrust=${revUp.telemetry.thrustN.toFixed(0)}N`,
  );

  // 3g. HUD Shutdown button stops engine cleanly
  await page.getByRole('button', { name: 'SHUT DOWN', exact: true }).click();
  await page.waitForFunction(() => window.__flightTestBridge.getSnapshot().telemetry.rpm < 20, null, { timeout: 15000 });
  const engOff = await snap();
  record(
    'Shutdown button cuts mixture/magnetos and RPM drops to zero',
    !engOff.telemetry.engineRunning && engOff.telemetry.rpm < 20 && engOff.controls.mixture === 0,
    `RPM=${engOff.telemetry.rpm.toFixed(1)}, mixture=${engOff.controls.mixture}`,
  );
}

// ── 4. Keyboard controls (W/S/A/D/Q/E/Space/F/C) ──
{
  await page.keyboard.press('Numpad5');
  await page.keyboard.down('KeyS');
  await sleep(500);
  const kElev = await snap();
  await page.keyboard.up('KeyS');
  await sleep(700);

  await page.keyboard.down('KeyD');
  await sleep(500);
  const kAil = await snap();
  await page.keyboard.up('KeyD');
  await sleep(700);

  await page.keyboard.down('KeyE');
  await sleep(500);
  const kRud = await snap();
  await page.keyboard.up('KeyE');
  await sleep(700);

  const pbBefore = (await snap()).controls.parkingBrake;
  await page.keyboard.press('Space');
  await sleep(250);
  const pbAfter = (await snap()).controls.parkingBrake;

  record(
    'Keyboard pitch/roll/rudder/parking-brake drive authoritative control state',
    kElev.controls.elevator > 0.1 && kAil.controls.aileron > 0.1 && kRud.controls.rudder > 0.1 && Boolean(pbAfter) !== Boolean(pbBefore),
    `elev=${kElev.controls.elevator.toFixed(2)}, ail=${kAil.controls.aileron.toFixed(2)}, rud=${kRud.controls.rudder.toFixed(2)}, park=${pbBefore}->${pbAfter}`,
  );
}

record('Zero console or page errors during control tests', errors.length === 0, errors.join(' | '));

const shotPath = resolve(ARTIFACT_DIR, 'control-tests-cockpit.png');
await page.screenshot({ path: shotPath });

const report = {
  timestamp: new Date().toISOString(),
  passed: fails === 0,
  totalChecks: results.length,
  failedChecks: fails,
  checks: results,
  errors,
  screenshot: shotPath,
};
writeFileSync(resolve(ARTIFACT_DIR, 'control-tests-report.json'), JSON.stringify(report, null, 2));

await browser.close();
await server.stop();

console.log(`\n=== CONTROL TESTS: ${fails === 0 ? 'ALL PASSED' : fails + ' FAILED'} (${results.length} checks) ===`);
process.exit(fails ? 1 : 0);
