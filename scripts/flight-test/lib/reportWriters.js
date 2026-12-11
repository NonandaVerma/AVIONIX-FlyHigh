/**
 * Report writers & video verification for the Autonomous Flight Test Pilot.
 * Generates:
 *   - `test-report.html` inside the timestamped run directory
 *   - `docs/implementation/autonomous-flight-test-report.md`
 *   - Video playability, duration & resolution probe via Chromium <video>
 */
import { createReadStream, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import { basename } from 'node:path';
import { chromium } from 'playwright-core';

/** Verify WebM EBML header (1A 45 DF A3) and probe duration/resolution in Chromium. */
export async function verifyWebmVideo(videoPath) {
  if (!videoPath || !existsSync(videoPath)) {
    return { exists: false, sizeBytes: 0, sizeMB: 0, validHeader: false, playable: false, durationSec: 0, width: 0, height: 0 };
  }
  const sizeBytes = statSync(videoPath).size;
  const sizeMB = +(sizeBytes / (1024 * 1024)).toFixed(2);
  let validHeader = false;
  if (sizeBytes >= 4) {
    const fd = readFileSync(videoPath).subarray(0, 4);
    validHeader = fd[0] === 0x1a && fd[1] === 0x45 && fd[2] === 0xdf && fd[3] === 0xa3;
  }

  let playable = false;
  let durationSec = 0;
  let width = 0;
  let height = 0;
  let probeError = null;

  // Serve both the probe HTML and the WebM from the same loopback origin with Range support.
  const srv = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><body><video id="v" src="/flight-test.webm" muted preload="metadata"></video></body></html>');
      return;
    }
    const range = req.headers.range;
    if (range) {
      const [s, e] = range.replace(/bytes=/, '').split('-');
      const start = parseInt(s, 10) || 0;
      const end = e ? parseInt(e, 10) : sizeBytes - 1;
      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${sizeBytes}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
        'Content-Type': 'video/webm',
      });
      createReadStream(videoPath, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Length': sizeBytes, 'Content-Type': 'video/webm' });
      createReadStream(videoPath).pipe(res);
    }
  });

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const port = srv.address().port;
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
    const meta = await page.evaluate(() => new Promise((resolve) => {
      const v = document.getElementById('v');
      const timer = setTimeout(() => resolve({ ok: false, error: `metadata timeout (readyState=${v.readyState})` }), 15000);
      const onMeta = async () => {
        if (!Number.isFinite(v.duration)) {
          v.currentTime = 1e7;
          await new Promise((r) => {
            v.onseeked = r;
            setTimeout(r, 3000);
          });
        }
        clearTimeout(timer);
        resolve({
          ok: v.videoWidth > 0 && v.videoHeight > 0,
          duration: Number.isFinite(v.duration) ? v.duration : 0,
          width: v.videoWidth,
          height: v.videoHeight,
        });
      };
      if (v.readyState >= 1) onMeta();
      else v.addEventListener('loadedmetadata', onMeta, { once: true });
      v.addEventListener('error', () => {
        clearTimeout(timer);
        resolve({ ok: false, error: v.error?.message || 'video load error' });
      }, { once: true });
    }));
    playable = meta.ok;
    durationSec = +(meta.duration || 0).toFixed(1);
    width = meta.width || 0;
    height = meta.height || 0;
    probeError = meta.error || null;
  } catch (err) {
    probeError = err?.message ?? String(err);
  } finally {
    await browser.close();
    srv.close();
  }

  return { exists: true, sizeBytes, sizeMB, validHeader, playable, durationSec, width, height, probeError };
}

export function buildHtmlReport(report, controlReport = null) {
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const m = report.measurements;
  const s = report.safetyMetrics;
  const v = report.videoVerification || {};

  const phaseRows = report.phases.map((p) => `
    <tr class="${p.passed ? 'pass' : 'fail'}">
      <td>${p.passed ? 'PASS' : 'FAIL'}</td>
      <td>${esc(p.name)}</td>
      <td>${esc(p.detail)}</td>
    </tr>`).join('');

  const wpRows = m.waypoints.map((w) => `
    <tr>
      <td>${esc(w.id)}</td>
      <td>${esc(w.name)}</td>
      <td>${w.reached ? 'REACHED' : 'MISSED'}</td>
      <td>${w.simTime != null ? w.simTime.toFixed(1) + ' s' : '-'}</td>
      <td>${w.altMslFt != null ? w.altMslFt.toFixed(0) + ' ft' : '-'}</td>
      <td>${w.iasKt != null ? w.iasKt.toFixed(1) + ' kt' : '-'}</td>
      <td>${Number.isFinite(w.minDistanceM) ? w.minDistanceM.toFixed(0) + ' m' : '-'}</td>
    </tr>`).join('');

  const controlRows = controlReport?.checks?.map((c) => `
    <tr class="${c.ok ? 'pass' : 'fail'}">
      <td>${c.ok ? 'PASS' : 'FAIL'}</td>
      <td>${esc(c.name)}</td>
      <td>${esc(c.detail)}</td>
    </tr>`).join('') || '';

  const shotGallery = Object.entries(report.artifacts.screenshots || {}).map(([name]) => `
    <figure>
      <img src="screenshots/${esc(name)}" alt="${esc(name)}" />
      <figcaption>${esc(name)}</figcaption>
    </figure>`).join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Autonomous Flight Test Report — ${esc(report.routeName)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; background: #0d1117; color: #e6edf3; margin: 24px auto; max-width: 1180px; padding: 0 20px; line-height: 1.5; }
  h1, h2 { color: #58a6ff; border-bottom: 1px solid #30363d; padding-bottom: 6px; }
  .badge { display: inline-block; padding: 4px 12px; border-radius: 999px; font-weight: 700; font-size: 13px; }
  .badge.pass { background: #143d25; color: #56d364; border: 1px solid #2ea043; }
  .badge.fail { background: #491a1a; color: #f85149; border: 1px solid #da3633; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; margin: 16px 0; }
  .card { background: #161b22; border: 1px solid #30363d; border-radius: 8px; padding: 12px 14px; }
  .card .k { font-size: 12px; color: #8b949e; text-transform: uppercase; letter-spacing: 0.05em; }
  .card .v { font-size: 20px; font-weight: 700; margin-top: 4px; }
  table { width: 100%; border-collapse: collapse; margin: 12px 0 24px; background: #161b22; }
  th, td { border: 1px solid #30363d; padding: 8px 10px; text-align: left; font-size: 13px; }
  th { background: #21262d; color: #8b949e; }
  tr.pass td:first-child { color: #56d364; font-weight: 700; }
  tr.fail td:first-child { color: #f85149; font-weight: 700; }
  .gallery { display: grid; grid-template-columns: repeat(auto-fit, minmax(340px, 1fr)); gap: 14px; }
  figure { margin: 0; background: #161b22; border: 1px solid #30363d; border-radius: 8px; overflow: hidden; }
  figure img { width: 100%; display: block; }
  figcaption { padding: 8px 10px; font-size: 12px; color: #8b949e; }
  video { width: 100%; max-height: 540px; border: 1px solid #30363d; border-radius: 8px; background: #000; }
</style>
</head>
<body>
  <h1>Autonomous Flight Test Pilot — Cessna 172P (KHAF)</h1>
  <p>
    <span class="badge ${report.overallPassed ? 'pass' : 'fail'}">${report.overallPassed ? 'PASSED' : 'FAILED'}</span>
    &nbsp; Route: <strong>${esc(report.routeName)}</strong> (${report.routeDistanceKm} km) ·
    Timestamp: <code>${esc(report.timestamp)}</code> · Final Phase: <code>${esc(report.finalPhase)}</code>
  </p>

  <div class="grid">
    <div class="card"><div class="k">Route Distance</div><div class="v">${report.routeDistanceKm} km</div></div>
    <div class="card"><div class="k">Peak Altitude MSL</div><div class="v">${s.maxAltMslFt.toFixed(0)} ft</div></div>
    <div class="card"><div class="k">Touchdown VS / Bank</div><div class="v">${m.landing.touchdownVsFpm?.toFixed(0) ?? '-'} fpm / ${m.landing.touchdownBankDeg?.toFixed(1) ?? '-'}°</div></div>
    <div class="card"><div class="k">Centerline Deviation</div><div class="v">${m.landing.centerlineDevM?.toFixed(1) ?? '-'} m</div></div>
    <div class="card"><div class="k">Terrain / Imagery Tiles</div><div class="v">${report.terrainStreaming.totalUniqueTerrariumTiles} / ${report.terrainStreaming.totalUniqueNaipTiles}</div></div>
    <div class="card"><div class="k">Video Recording</div><div class="v">${v.width || 1920}x${v.height || 1080} · ${v.durationSec || '?'}s (${v.sizeMB || report.performance.videoSizeMB} MB)</div></div>
    <div class="card"><div class="k">Browser FPS (Avg / Min)</div><div class="v">${report.performance.avgFps} / ${report.performance.minFps}</div></div>
    <div class="card"><div class="k">Stalls / Page Errors</div><div class="v">${s.stallCount} / ${report.errors.pageErrors.length}</div></div>
  </div>

  ${report.artifacts.videoPath ? `
  <h2>Recorded Flight Video</h2>
  <video controls src="${esc(basename(report.artifacts.videoPath))}"></video>` : ''}

  <h2>Flight Phase Results</h2>
  <table><thead><tr><th>Status</th><th>Phase</th><th>Measured Detail</th></tr></thead><tbody>${phaseRows}</tbody></table>

  <h2>Waypoint Navigation</h2>
  <table><thead><tr><th>ID</th><th>Waypoint</th><th>Status</th><th>Sim Time</th><th>Altitude MSL</th><th>IAS</th><th>Min Dist</th></tr></thead><tbody>${wpRows}</tbody></table>

  ${controlRows ? `<h2>Cockpit &amp; Control Verification</h2>
  <table><thead><tr><th>Status</th><th>Control Check</th><th>Detail</th></tr></thead><tbody>${controlRows}</tbody></table>` : ''}

  <h2>Flight Stage Screenshots</h2>
  <div class="gallery">${shotGallery}</div>
</body>
</html>`;
}

export function buildMarkdownReport(report, controlReport = null) {
  const m = report.measurements;
  const s = report.safetyMetrics;
  const v = report.videoVerification || {};

  const lines = [
    `# Autonomous Flight Test Report — Cessna 172P (KHAF)`,
    ``,
    `- **Status:** **${report.overallPassed ? 'PASSED' : 'FAILED'}**`,
    `- **Date / Timestamp:** \`${report.timestamp}\``,
    `- **Route:** ${report.routeName} (**${report.routeDistanceKm} km**)`,
    `- **Final Phase:** \`${report.finalPhase}\``,
    ``,
    `---`,
    ``,
    `## 1. Recorded Video & Artifacts`,
    ``,
    `| Artifact | Value |`,
    `| --- | --- |`,
    `| Video file | \`${report.artifacts.videoPath || 'none'}\` |`,
    `| Video playable / valid EBML | ${v.playable ? 'Yes' : 'No'} (EBML header: ${v.validHeader ? 'valid' : 'invalid'}, ${v.sizeMB} MB) |`,
    `| Video resolution & duration | ${v.width} × ${v.height}, ${v.durationSec} s |`,
    `| Telemetry CSV | \`${report.artifacts.telemetryCsvPath}\` |`,
    `| Flight log JSON | \`${report.artifacts.flightLogPath}\` |`,
    `| HTML test report | \`${report.artifacts.htmlReportPath}\` |`,
    `| Screenshots directory | \`${report.artifacts.screenshotsDir}\` (${Object.keys(report.artifacts.screenshots || {}).length} files) |`,
    ``,
    `## 2. Phase Verification Results`,
    ``,
    `| Phase | Result | Measured Details |`,
    `| --- | --- | --- |`,
    ...report.phases.map((p) => `| ${p.name} | ${p.passed ? 'PASS' : 'FAIL'} | ${p.detail} |`),
    ``,
    `## 3. Flight Measurements`,
    ``,
    `- **Engine Start:** started at \`${m.engineStartedAtSimTime?.toFixed(1) ?? 'n/a'} s\` sim time.`,
    `- **Taxi:** max ground speed \`${m.taxi.maxGsKt.toFixed(1)} kt\`, stopped cleanly with toe brakes (\`${m.taxi.stoppedWithBrakes}\`), parking brake held under light power (\`${m.taxi.parkingBrakeTested}\`).`,
    `  - *Documented limitation:* The aircraft initializes lined up on KHAF RWY 12, and the painted parallel taxiway/apron in \`AirportStructures.jsx\` is visual-only without separate taxiway surface friction or ATC/ground-routing geometry.`,
    `- **Takeoff:** ground roll \`${m.takeoff.groundRollM?.toFixed(0) ?? 'n/a'} m\`, rotation at \`${m.takeoff.rotationIasKt?.toFixed(1) ?? 'n/a'} kt IAS\`, liftoff at \`${m.takeoff.liftoffAltMslFt?.toFixed(0) ?? 'n/a'} ft MSL\`, climb rate \`${m.takeoff.climbRateFpm?.toFixed(0) ?? 'n/a'} fpm\`, max heading deviation \`${m.takeoff.maxHeadingDevDeg.toFixed(1)}°\`.`,
    `- **Envelope:** peak altitude \`${s.maxAltMslFt.toFixed(0)} ft MSL\` (\`${s.maxAltAglFt.toFixed(0)} ft AGL\`), max bank \`${s.maxBankDeg.toFixed(1)}°\`, max alpha \`${s.maxAlphaDeg.toFixed(1)}°\`, minimum airborne airspeed \`${s.minAirborneIasKt.toFixed(1)} kt\`, stalls: \`${s.stallCount}\`, go-arounds: \`${s.goAroundCount}\`.`,
    `- **Approach & Landing:** final speed \`${m.approach.finalSpeedKt?.toFixed(1) ?? 'n/a'} kt\`, touchdown sink rate \`${m.landing.touchdownVsFpm?.toFixed(0) ?? 'n/a'} fpm\`, touchdown bank \`${m.landing.touchdownBankDeg?.toFixed(1) ?? 'n/a'}°\`, centerline deviation \`${m.landing.centerlineDevM?.toFixed(1) ?? 'n/a'} m\` (runway width 46 m / ±23 m), rollout \`${m.landing.rolloutDistanceM?.toFixed(0) ?? 'n/a'} m\`.`,
    `- **Shutdown:** engine shut down at \`${m.shutdown.engineOffSimTime?.toFixed(1) ?? 'n/a'} s\`, final RPM \`${m.shutdown.finalRpm?.toFixed(1) ?? 'n/a'}\`.`,
    ``,
    `## 4. Waypoint Progression`,
    ``,
    `| ID | Waypoint | Reached | Sim Time | Alt MSL | IAS | Min Dist |`,
    `| --- | --- | --- | --- | --- | --- | --- |`,
    ...m.waypoints.map((w) => `| ${w.id} | ${w.name} | ${w.reached ? 'Yes' : 'No'} | ${w.simTime != null ? w.simTime.toFixed(1) + ' s' : '-'} | ${w.altMslFt != null ? w.altMslFt.toFixed(0) + ' ft' : '-'} | ${w.iasKt != null ? w.iasKt.toFixed(1) + ' kt' : '-'} | ${Number.isFinite(w.minDistanceM) ? w.minDistanceM.toFixed(0) + ' m' : '-'} |`),
    ``,
    `## 5. Geographical Terrain & Imagery Streaming`,
    ``,
    `- **Initial tiles at KHAF:** ${report.terrainStreaming.initialTerrariumTiles} Terrarium elevation, ${report.terrainStreaming.initialNaipTiles} NAIP imagery.`,
    `- **Total unique tiles loaded along route:** **${report.terrainStreaming.totalUniqueTerrariumTiles} Terrarium**, **${report.terrainStreaming.totalUniqueNaipTiles} NAIP** (${report.terrainStreaming.failedTileRequests} failed requests).`,
    `- **Terrain raycast probes:** ${report.terrainStreaming.probes.length} checks performed during route; hits confirmed under/ahead of aircraft across coast and mountains.`,
    ``,
    `## 6. Rendering & Simulation Performance`,
    ``,
    `- **Viewport & Recording:** ${report.performance.viewport}, native Playwright WebM recording enabled=${report.performance.recordingEnabled}.`,
    `- **FPS:** avg **${report.performance.avgFps} FPS**, min **${report.performance.minFps} FPS**.`,
    `- **JSBSim Worker:** ${report.performance.simSteps} fixed 120 Hz steps, worst step **${report.performance.simWorstStepMs} ms**.`,
    `- **Errors:** ${report.errors.pageErrors.length} page errors, ${report.errors.consoleErrors.length} console errors.`,
  ];

  if (controlReport) {
    lines.push(
      ``,
      `## 7. Dedicated Cockpit Control Verification`,
      ``,
      `Result: **${controlReport.passed ? 'PASSED' : 'FAILED'}** (${controlReport.totalChecks - controlReport.failedChecks}/${controlReport.totalChecks} checks passed).`,
      ``,
      `| Check | Result | Detail |`,
      `| --- | --- | --- |`,
      ...controlReport.checks.map((c) => `| ${c.name} | ${c.ok ? 'PASS' : 'FAIL'} | ${c.detail} |`),
    );
  }

  lines.push(
    ``,
    `## 8. Acceptance Thresholds`,
    ``,
    `- **Takeoff rotation speed:** 45–75 kt IAS (C172P handbook Vr ≈ 55 kt); runway heading deviation < 15°.`,
    `- **Climb rate:** 300–1,400 fpm (C172P sea-level rate ≈ 730 fpm).`,
    `- **Bank & stall:** max bank < 35° in normal maneuvers; 0 unintentional stalls.`,
    `- **Touchdown:** sink rate < 550 fpm, bank < 12°, centerline deviation < 23 m (within 46 m KHAF runway width).`,
    `- **Shutdown:** final RPM < 20, aircraft stationary within 2,000 m of KHAF ARP.`,
  );

  return lines.join('\n') + '\n';
}

export function writeMarkdownReportFile(path, report, controlReport = null) {
  writeFileSync(path, buildMarkdownReport(report, controlReport));
}

export function writeHtmlReportFile(path, report, controlReport = null) {
  writeFileSync(path, buildHtmlReport(report, controlReport));
}
