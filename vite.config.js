import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // research/ holds cloned upstream repos (OpenSkyFlight, JSBSim, …) kept for
    // reference. They are not part of the build and must not be scanned or
    // watched — OpenSkyFlight imports vendored packages we deliberately do not
    // install, which otherwise breaks the dependency scan.
    watch: { ignored: ['**/research/**', '**/experiments/**'] },

    /**
     * ── WEATHER PROXY ──
     *
     * aviationweather.gov returns no `Access-Control-Allow-Origin` header, so
     * a browser cannot fetch METAR/TAF/SIGMET from it directly. This proxy
     * makes those endpoints same-origin. It is NOT an optional convenience:
     * without it the AviationWeatherProvider has no transport at all.
     *
     * KNOWN LIMITATION: this exists in `vite dev` and `vite preview` only. A
     * static production deploy must provide the same path itself, or the
     * weather engine runs on the global model alone — which it detects and
     * reports rather than failing.
     *
     * Open-Meteo is deliberately NOT proxied: it serves permissive CORS
     * headers, so proxying it would add a hop and a failure mode for nothing.
     */
    proxy: {
      '/api/awc': {
        target: 'https://aviationweather.gov',
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/api\/awc/, '/api/data'),
      },
    },
  },
  worker: { format: 'es' },
  optimizeDeps: {
    entries: ['index.html', 'src/**/*.{js,jsx}'],
    // The JSBSim glue is loaded at runtime from /wasm/, not bundled, so the
    // .wasm stays a separate swappable file — which is also what keeps us on
    // the right side of LGPL-2.1 (docs/research/licensing-review.md §2).
    exclude: ['@0x62/jsbsim-wasm'],
  },
});
