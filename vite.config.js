import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'client',
  plugins: [react()],
  server: { port: 5193, strictPort: true, host: '127.0.0.1', proxy: { '/api': 'http://127.0.0.1:' + (process.env.API_PORT || 3021) } },
  build: { outDir: '../dist', emptyOutDir: true },
});
