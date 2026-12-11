/**
 * Reproduces and diagnoses the white-screen problem.
 *
 * Flies a profile while sampling the mean brightness of the WebGL drawing
 * buffer alongside the full camera / aircraft / renderer state, so a white
 * frame can be tied to what the scene was actually doing. Diagnosis before fix.
 */
import { chromium } from 'playwright-core';

// Which aircraft configuration to test. Defaults to PRODUCTION (c172s); set
// AIRCRAFT=c172p to run this same suite against the legacy regression baseline.
const SIM_URL = 'http://localhost:5173/'
  + (process.env.AIRCRAFT ? `?aircraft=${process.env.AIRCRAFT}` : '');

const b = await chromium.launch({ channel: 'chrome', headless: true });
const p = await b.newPage({ viewport: { width: 900, height: 560 } });
const errs = [];
p.on('pageerror', e => errs.push('PAGEERROR ' + e.message));
p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text().slice(0, 160)); });
await p.goto(SIM_URL, { waitUntil: 'domcontentloaded' });
await p.waitForFunction(() => window.__sim?.ready === true, null, { timeout: 120000 });
await p.waitForFunction(() => { let f = false; window.__r3fScene?.traverse(o => { if (o.name === 'propelting') f = true; }); return f; }, null, { timeout: 180000 });
await p.waitForTimeout(2500);

const T = await p.evaluate(() => window.__T);

const state = () => p.evaluate(() => {
  const THREE = window.__THREE, T = window.__T;
  const cam = window.__r3fCamera, sc = window.__r3fScene, r = window.__r3fRenderer;
  const t = window.__sim.current;
  let plane = null; sc.traverse(o => { if (o.name === 'Sketchfab_model') plane = o; });
  const pw = new THREE.Vector3(); plane?.getWorldPosition(pw);
  const dir = new THREE.Vector3(); cam.getWorldDirection(dir);
  // Mean luminance. readPixels on the default framebuffer returns zeros
  // because the drawing buffer is not preserved, so render one extra frame
  // into a small render target and read THAT instead.
  if (!window.__lumaRT) window.__lumaRT = new THREE.WebGLRenderTarget(64, 40);
  const rt = window.__lumaRT;
  const prev = r.getRenderTarget();
  r.setRenderTarget(rt);
  r.render(sc, cam);
  const px = new Uint8Array(64 * 40 * 4);
  r.readRenderTargetPixels(rt, 0, 0, 64, 40, px);
  r.setRenderTarget(prev);
  let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
  const fin = v => Number.isFinite(v);
  return {
    luma: +(s / (64 * 40)).toFixed(1),
    camY: +cam.position.y.toFixed(1),
    camDirY: +dir.y.toFixed(3),
    fov: cam.fov, near: cam.near, far: cam.far,
    planeY: +pw.y.toFixed(1),
    aglFt: +(t[T.ALT_AGL] * 3.28084).toFixed(0),
    pitch: +(t[T.PITCH] * 57.2958).toFixed(1),
    bank: +(t[T.BANK] * 57.2958).toFixed(1),
    tone: r.toneMapping, exposure: r.toneMappingExposure,
    bg: sc.background ? (sc.background.isColor ? '#' + sc.background.getHexString() : sc.background.type) : 'null',
    fogNear: sc.fog?.near, fogFar: sc.fog?.far, fogCol: sc.fog ? '#' + sc.fog.color.getHexString() : null,
    bad: !(fin(cam.position.x) && fin(cam.position.y) && fin(pw.y)),
  };
});

const set = c => p.evaluate(x => window.__sim.setControls(x), c);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const cl = (v, a, z) => v < a ? a : v > z ? z : v;
const samples = [];

console.log('=== WHITE SCREEN DIAGNOSIS ===\n');
for (const mode of ['chase', 'cockpit', 'orbit', 'free']) {
  await p.getByText(mode, { exact: true }).click();
  await sleep(1000);
  const s = await state(); samples.push({ phase: 'ground/' + mode, ...s });
  console.log(`ground/${mode.padEnd(8)} luma=${String(s.luma).padStart(6)}  camY=${s.camY}  dirY=${s.camDirY}  fov=${s.fov}`);
}
await p.getByText('chase', { exact: true }).click(); await sleep(600);

await set({ master: 1, fuelSelector: 3, mixture: 1, magnetos: 3, throttle: 0.2, starter: 1 }); await sleep(5000); await set({ starter: 0 });
await set({ parkingBrake: 0, throttle: 1 });
console.log('\nclimbing...');
const t0 = Date.now();
let n = 0;
while (Date.now() - t0 < 230000) {
  const s = await p.evaluate(T => { const t = window.__sim.current; return {
    ias: t[T.IAS] * 1.94384, agl: t[T.ALT_AGL] * 3.28084, pitch: t[T.PITCH] * 57.2958,
    bank: t[T.BANK] * 57.2958, rr: t[T.ROLL_RATE] * 57.2958 }; }, T);
  const tgt = s.ias < 55 ? 0 : s.agl < 60 ? 8 : 9;
  await set({ elevator: cl(0.055 * (tgt - s.pitch), -0.6, 0.6), aileron: cl(0.026 * (0 - s.bank) - 0.05 * s.rr, -0.4, 0.4) });
  if (++n % 20 === 0) {
    const st = await state(); samples.push({ phase: `climb ${st.aglFt}ft`, ...st });
    console.log(`  ${String(st.aglFt).padStart(5)} ft  luma=${String(st.luma).padStart(6)}  camY=${String(st.camY).padStart(7)}  pitch=${st.pitch}`);
  }
  await sleep(110);
}
const white = samples.filter(s => s.luma > 200);
console.log(`\nsamples ${samples.length}; frames with luma>200: ${white.length}`);
console.log('luma range:', Math.min(...samples.map(s => s.luma)), '..', Math.max(...samples.map(s => s.luma)));
for (const s of white.slice(0, 8)) console.log('  WHITE', JSON.stringify(s));
const l = samples[samples.length - 1];
console.log('\nrenderer:', JSON.stringify({ tone: l.tone, exposure: l.exposure, bg: l.bg, fogNear: l.fogNear, fogFar: l.fogFar, fogCol: l.fogCol }));
console.log('non-finite seen:', samples.some(s => s.bad));
console.log('errors:', errs.length ? errs.slice(0, 4).join(' | ') : 'none');
await p.screenshot({ path: 'docs/implementation/diag-climb.png' });
await b.close();
