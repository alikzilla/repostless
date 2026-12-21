import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

// В разработке сайт (wrangler dev) на :8787, клиент — здесь, на :5173.
const site = 'http://localhost:8787';
export default defineConfig({
  plugins: [react(), tailwind()],
  server: {
    port: 5173,
    proxy: {
      '/ws': { target: site, ws: true },
      '/agent': { target: site, ws: true },
      '/cache': site,
      '/api': site,
    },
  },
});
