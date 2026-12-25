import path from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { createApi } from './server/api';
import { ProjectRegistry } from './server/registry';
import { ViteScripts } from './server/scripts';

const root = import.meta.dirname;
const registry = new ProjectRegistry({
  file: path.resolve(root, process.env.CREEPER_PROJECTS ?? '.data/projects.json'),
  template: path.join(root, 'template'),
  creeper: root,
});
const scripts = new ViteScripts();

const projectApi: Plugin = {
  name: 'creeper-project-api',
  configureServer(server) {
    server.middlewares.use('/api/projects', createApi(registry, scripts));
  },
};

/** The server games connect to while they are made, for the projects in the list. */
const netServer: Plugin = {
  name: 'creeper-net-server',
  async configureServer(server) {
    // Loaded by Vite, so a change in a script counts for the next room
    const game = async (name: string) => {
      const found = (await registry.list()).projects.find((project) => project.name === name && !project.error);
      if (!found) return null;
      const { loadNetGame } = await import('./net/project');
      return loadNetGame(found.path, (file) => server.ssrLoadModule(`/@fs/${file.replaceAll('\\', '/').replace(/^\//, '')}`));
    };
    const shared = globalThis as { creeperNet?: Promise<unknown> };
    // Vite restarts when this file changes; the server keeps running
    shared.creeperNet ??= import('./net/server')
      .then(({ NET_PORT, startNetServer }) => startNetServer(Number(process.env.CREEPER_NET_PORT) || NET_PORT, '127.0.0.1', { game, developing: true }))
      .catch((error: unknown) => console.warn(`Playing together is off: ${error instanceof Error ? error.message : error}`));
  },
};

export default defineConfig({
  plugins: [react(), scripts.plugin, projectApi, netServer],
  // Scripts and preview modules of a game must share the editor's copy of three.js
  resolve: { dedupe: ['three'], alias: [{ find: /^creeper$/, replacement: path.join(root, 'runtime/index.ts') }] },
  // Found while a game starts, Vite would reload the page to add it, and unsaved work would be lost
  optimizeDeps: { include: ['@dimforge/rapier3d-compat'] },
  server: {
    host: '127.0.0.1',
    port: 5180,
    hmr: { overlay: false }, // a mistake in a game script must not cover the editor; it shows in the Console panel
    fs: { allow: [root] }, // the folder of a project is added when it is opened
  },
});
