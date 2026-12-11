/**
 * Ensures a Vite dev server is reachable for the automated flight suite.
 * If `SIM_URL` (or default http://localhost:5173/) is already reachable, reuses it.
 * Otherwise spawns an isolated Vite instance on an available port (`--port 0 --bypass-lock`)
 * so it never collides with an external dev server running on 5173.
 */
import { spawn } from 'node:child_process';
import { resolve } from 'node:path';

const DEFAULT_URL = process.env.SIM_URL || 'http://localhost:5173/';

async function isReachable(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(1000) });
    return res.ok;
  } catch {
    return false;
  }
}

export async function ensureDevServer({ url = DEFAULT_URL, cwd = process.cwd(), timeoutMs = 30000 } = {}) {
  if (await isReachable(url)) {
    return { url, owned: false, stop: async () => {} };
  }

  const viteBin = resolve(cwd, 'node_modules/vite/bin/vite.js');
  const child = spawn(process.execPath, [viteBin, '--port', '0', '--bypass-lock'], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  let logs = '';
  let resolvedUrl = null;
  const ansiRe = /\x1b\[[0-9;]*m/g;

  const parseLogs = (chunk) => {
    logs += chunk.toString().replace(ansiRe, '');
    const m = logs.match(/Local:\s+(https?:\/\/[^\s/]+:\d+\/?)/i);
    if (m) resolvedUrl = m[1].endsWith('/') ? m[1] : m[1] + '/';
  };

  child.stdout.on('data', parseLogs);
  child.stderr.on('data', (d) => { logs += d.toString().replace(ansiRe, ''); });

  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    if (child.exitCode !== null) {
      throw new Error(`Vite exited early with code ${child.exitCode}:\n${logs}`);
    }
    if (resolvedUrl && await isReachable(resolvedUrl)) {
      const stop = async () => {
        if (child.exitCode === null) {
          child.kill('SIGTERM');
          await new Promise((r) => setTimeout(r, 300));
          if (child.exitCode === null) child.kill('SIGKILL');
        }
      };
      return { url: resolvedUrl, owned: true, stop };
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  child.kill('SIGKILL');
  throw new Error(`Timed out waiting for Vite:\n${logs}`);
}
