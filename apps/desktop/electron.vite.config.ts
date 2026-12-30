import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';

// @tev/shared is bundled from TypeScript source in every target.
// The main process keeps its runtime packages ("dependencies": socket.io-client and
// electron-updater) external — they ship in the installer's node_modules. Bundling
// socket.io-client breaks its Node WebSocket transport (it never connects).
// Everything the renderer uses is a devDependency and bundled by Vite.
const shared = { '@tev/shared': resolve(__dirname, '../../packages/shared/src/index.ts') };

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: shared },
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: { alias: shared },
  },
  renderer: {
    resolve: { alias: shared },
    plugins: [react()],
  },
});
