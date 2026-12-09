import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      'participant-tools': fileURLToPath(new URL('./shared/participants.cjs', import.meta.url)),
    },
  },
  // The renderer also uses this CommonJS helper from Electron. Prebundle it
  // into a browser module in development as well as in production builds.
  optimizeDeps: {
    include: ['participant-tools'],
  },
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
  },
});
