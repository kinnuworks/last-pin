// Design-only dev server: serves src/client with hot reload and sends /api and
// /harness to the local harness (npm run harness). Not used by the build.
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  root: fileURLToPath(new URL('../src/client', import.meta.url)),
  plugins: [react(), tailwind()],
  server: {
    port: 5179,
    strictPort: true,
    host: '127.0.0.1',
    proxy: {
      '/api': 'http://127.0.0.1:5188',
      '/harness': 'http://127.0.0.1:5188',
    },
  },
});
