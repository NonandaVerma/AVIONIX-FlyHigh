import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * ── WEATHER PROXY ──
 *
 * aviationweather.gov returns no `Access-Control-Allow-Origin` header, so a
 * browser cannot fetch METAR/TAF/SIGMET from it directly. This proxy makes
 * those endpoints same-origin. It is NOT an optional convenience: without it
 * the AviationWeatherProvider has no transport at all, and the weather engine
 * silently degrades to model-only data.
 *
 * ── WHY THIS IS DECLARED ONCE AND USED TWICE ──
 * Vite's `server.proxy` applies to the DEV SERVER ONLY. `vite preview` has its
 * own `preview.proxy` and does not inherit it.
 *
 * That cost us a real misdiagnosis: an earlier revision configured the proxy
 * under `server` alone while its own comment claimed it covered preview too.
 * Anyone running a built app therefore lost every observation without being
 * told, and the cloud ceiling fell back to a crude estimate that was wrong by
 * roughly 3x. The shared constant below exists so the two can never drift
 * apart again.
 *
 * STILL A KNOWN LIMITATION: a STATIC deploy (plain file host, `dist/` opened
 * directly, any server that is not Vite) has no proxy and no METAR. The engine
 * detects this and reports it rather than pretending.
 *
 * Open-Meteo is deliberately NOT proxied: it serves permissive CORS headers,
 * so proxying it would add a hop and a failure mode for nothing.
 *  ── WHY THE PREFIX IS `/wx` INSTEAD OF `/api/awc` ──
 * Ad-blockers and privacy extensions match common heuristics such as
 * `/api/...` paths and heavy query strings, intercepting them with client-side
 * HTTP 403 or network errors. Using `/wx` (rewritten server-side to
 * `/api/data`) avoids the generic `/api/` trigger while preserving the same
 * same-origin proxy contract in both dev and preview.
 */
const WEATHER_PROXY = {
  '/wx': {
    target: 'https://aviationweather.gov',
    changeOrigin: true,
    secure: true,
    rewrite: (path) => path.replace(/^\/wx/, '/api/data'),
    /**
     * ── WHY A CUSTOM USER-AGENT IS NOT OPTIONAL ──
     * NOAA's API documentation asks explicitly: "Set a custom user agent to
     * prevent automated filtering inadvertently blocking valid traffic", and
     * documents HTTP 403 as "the endpoint is restricted or the request is
     * blocked by firewall".
     *
     * Without this header the proxy forwarded the BROWSER's Chrome UA, so to
     * NOAA every request looked like a generic browser hitting an API
     * endpoint — precisely the pattern their filtering targets. We saw
     * intermittent 403s as a result (2026-12-15).
     *
     * This has to be set HERE rather than in the fetch call: `User-Agent` is
     * a forbidden header name in the browser, so `fetch()` cannot set it. The
     * proxy is the only place in this architecture that can.
     *
     * NOTE: the 403s were NOT rate limiting. NOAA allows 100 requests per
     * minute and answers 429 when that is exceeded; this engine makes roughly
     * one request per TEN minutes per grid cell.
     */
    headers: {
      'User-Agent': 'Aircraft-Simulator-3D/0.1 (non-commercial browser flight simulator; '
        + 'C172S familiarisation; low-volume: ~1 request per 10 min)',
    },
  },
  // Live ADS-B proxies — avoid `/api/` prefix so ad-blockers don't block them,
  // and bypass browser CORS on `api.adsb.lol` / `opensky-network.org`.
  '/adsb': {
    target: 'https://api.adsb.lol',
    changeOrigin: true,
    secure: true,
    rewrite: (path) => path.replace(/^\/adsb/, '/v2'),
    headers: {
      'User-Agent': 'AvionixFlightSimulator/0.1 (non-commercial browser flight simulator)',
    },
  },
  '/osky': {
    target: 'https://opensky-network.org',
    changeOrigin: true,
    secure: true,
    rewrite: (path) => path.replace(/^\/osky/, '/api'),
    headers: {
      'User-Agent': 'AvionixFlightSimulator/0.1 (non-commercial browser flight simulator)',
    },
  },
};

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // research/ holds cloned upstream repos (OpenSkyFlight, JSBSim, …) kept for
    // reference. They are not part of the build and must not be scanned or
    // watched — OpenSkyFlight imports vendored packages we deliberately do not
    // install, which otherwise breaks the dependency scan.
    watch: { ignored: ['**/research/**', '**/experiments/**'] },

    proxy: WEATHER_PROXY,
  },
  // `vite preview` serves the built app and needs the proxy declared
  // separately — it does not inherit `server.proxy`.
  preview: { proxy: WEATHER_PROXY },
  worker: { format: 'es' },
  optimizeDeps: {
    entries: ['index.html', 'src/**/*.{js,jsx}'],
    // The JSBSim glue is loaded at runtime from /wasm/, not bundled, so the
    // .wasm stays a separate swappable file — which is also what keeps us on
    // the right side of LGPL-2.1 (docs/research/licensing-review.md §2).
    exclude: ['@0x62/jsbsim-wasm'],
  },
});
