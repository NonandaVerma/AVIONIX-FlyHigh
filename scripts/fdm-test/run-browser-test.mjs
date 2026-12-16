/**
 * MILESTONE 1b RUNNER — serves public/ and drives the POC in real Chrome.
 *
 * Uses the locally installed Chrome via playwright-core (no browser download,
 * no paid service). Fails the process if any in-page check fails.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { chromium } from 'playwright-core';

// Static fixture for this POC only (its own index.html, sdk and wasm copies).
// Named `browser-fixture` rather than `public` so it is never confused with
// the application's own `public/` directory.
const ROOT = join(import.meta.dirname, 'browser-fixture');
const PORT = 5173;
const TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.wasm': 'application/wasm', '.xml': 'application/xml', '.json': 'application/json',
};

const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(req.url.split('?')[0]);
    const file = join(ROOT, path === '/' ? 'index.html' : path);
    if (!file.startsWith(ROOT)) { res.writeHead(403).end(); return; }
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('not found');
  }
});
await new Promise((r) => server.listen(PORT, r));
console.log(`serving ${ROOT} on http://localhost:${PORT}\n`);

const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
page.on('pageerror', (e) => console.log('PAGE ERROR:', e.message));
page.on('console', (m) => {
  const t = m.text();
  if (/error|fail|warn/i.test(t) && !/BETA release|development purposes|not fly as expected/i.test(t)) {
    console.log('console:', t.slice(0, 200));
  }
});

await page.goto(`http://localhost:${PORT}/`);
console.log('page loaded, running scenario (about 65 s of real time)...\n');

await page.waitForFunction('window.__done !== undefined', null, { timeout: 180000 });

const logText = await page.textContent('#log');
console.log(logText.trim());

const { failures } = await page.evaluate(() => window.__done);
const steps = await page.evaluate(() => window.__steps);
const worst = await page.evaluate(() => window.__worstStepMs);
console.log(`\nsteps executed: ${steps}   worst mean step: ${worst.toFixed(4)} ms`);

await browser.close();
server.close();
process.exit(failures === 0 ? 0 : 1);
