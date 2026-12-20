import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwind from '@tailwindcss/vite';

const server = 'http://localhost:3000';
export default defineConfig({
  plugins: [react(), tailwind()],
  server: {
    port: 5173,
    proxy: {
      '/socket.io': { target: server, ws: true },
      '/cache': server,
      '/api': server,
    },
  },
});
