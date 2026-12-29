import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

// @tev/shared is bundled from TypeScript source (not externalised) in every target.
const shared = { '@tev/shared': resolve(__dirname, '../../packages/shared/src/index.ts') };

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['@tev/shared'] })],
    resolve: { alias: shared },
  },
  preload: {
    plugins: [externalizeDepsPlugin({ exclude: ['@tev/shared'] })],
    resolve: { alias: shared },
  },
  renderer: {
    resolve: { alias: shared },
    plugins: [react()],
  },
});
