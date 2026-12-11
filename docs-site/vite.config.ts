import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Served at jbards-iot.web.app/docs: the build goes into the web app's public/docs folder,
// so every web app build (ng build) includes it.
export default defineConfig({
  plugins: [react()],
  base: '/docs/',
  build: { outDir: '../jbards-iot/public/docs', emptyOutDir: true },
});
