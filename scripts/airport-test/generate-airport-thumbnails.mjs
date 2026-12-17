/**
 * Build-time / asset-generation script for Phase C.1 airport thumbnails.
 *
 * Drives `scripts/airport-test/thumbRenderer.mjs` inside real Chromium so every
 * airport image is rendered by the simulator's own `3d-tiles-renderer`
 * (`TerrariumMeshPlugin` + `XYZTilesOverlay`) at the airport's true WGS84
 * coordinates and saved locally as optimised JPEGs under `public/images/airports/`.
 *
 * Usage: node scripts/airport-test/generate-airport-thumbnails.mjs
 */
import { chromium } from 'playwright-core';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ensureDevServer } from '../flight-test/lib/devServer.js';
import { listAirports } from '../../src/environment/airportCatalogue.js';

const outDir = resolve(process.cwd(), 'public/images/airports');
mkdirSync(outDir, { recursive: true });

const server = await ensureDevServer({ cwd: process.cwd() });
const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
});

try {
  const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
  page.on('pageerror', (e) => console.error('PAGEERROR:', e.message));

  const onlyIcaos = process.argv.slice(2).map((s) => s.trim().toUpperCase()).filter(Boolean);
  const targets = onlyIcaos.length
    ? listAirports().filter((a) => onlyIcaos.includes(a.icao))
    : listAirports();

  for (const airport of targets) {
    await page.goto(server.url, { waitUntil: 'domcontentloaded' });
    const res = await page.evaluate(async (ap) => {
      const { renderAirportOverview } = await import('/scripts/airport-test/thumbRenderer.mjs');
      return renderAirportOverview({ airport: ap, width: 800, height: 450 });
    }, airport);

    const base64 = res.dataUrl.split(',')[1];
    const buf = Buffer.from(base64, 'base64');
    const outPath = resolve(outDir, `${airport.icao.toLowerCase()}.jpg`);
    writeFileSync(outPath, buf);
    console.log(
      `[THUMB] ${airport.icao} -> ${outPath} (${(buf.length / 1024).toFixed(1)} KB, ` +
      `loaded=${res.loadedCount}, textured=${res.textured}, errs=${res.errorCount})`,
    );
  }
} finally {
  await browser.close();
  await server.stop();
}
