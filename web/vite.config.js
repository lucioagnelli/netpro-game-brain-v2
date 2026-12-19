import { resolve } from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In sviluppo Vite serve il frontend su :5173 e inoltra /api al server Node su :8080.
export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 5173,
    proxy: { '/api': { target: 'http://127.0.0.1:8080', changeOrigin: false } },
  },
  build: {
    outDir: 'dist',
    chunkSizeWarningLimit: 1500,
    // Due applicazioni: il gestionale (index.html) e il touchscreen (kiosk.html, servito su /kiosk).
    rollupOptions: { input: { main: resolve(import.meta.dirname, 'index.html'), kiosk: resolve(import.meta.dirname, 'kiosk.html') } },
  },
});
