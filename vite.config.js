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
