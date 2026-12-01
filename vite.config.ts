import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// `base: './'` keeps the bundle portable when Capacitor serves it from a local
// origin on Android. Routing is state based (no history API), so no rewrites are
// needed for the packaged app.
export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
  server: {
    port: 5173,
    strictPort: true,
  },
});
