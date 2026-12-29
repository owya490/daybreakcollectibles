import { inventoryServer } from "./inventory-server.js";
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

// `npm run build` produces a normal multi-file build for Vercel/Netlify.
// `npm run build:single` inlines everything into one index.html (used for the shareable preview).
export default defineConfig(({ mode }) => ({
  plugins: mode === 'single' ? [react(), viteSingleFile()] : [react(), inventoryServer(mode)],
  server: {
    host: true,
  },
  preview: {
    host: true,
  },
  build: {
    outDir: mode === 'single' ? 'dist-single' : 'dist',
    chunkSizeWarningLimit: 2000,
  },
}));
