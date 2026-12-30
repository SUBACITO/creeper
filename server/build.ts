import fs from 'node:fs/promises';
import { builtinModules } from 'node:module';
import path from 'node:path';
import type { Plugin } from 'vite';
import type { BuiltGame } from '../src/domain/project';
import type { GameFiles } from '../net/game';
import { readGame, serverFiles } from '../net/project';
import { DATA_DIR, HttpError, ProjectFiles } from './projectFiles';
import type { ProjectFolder } from './projects';
import { ProjectScripts, readableError, type ScriptModules } from './scripts';

const PLAYER = path.resolve(import.meta.dirname, '../player');
const CREEPER = path.resolve(import.meta.dirname, '..');
/** Says that a folder was made here and may be replaced. */
const MARKER = 'creeper-build.json';
const GAME = 'virtual:creeper-game';
/** Beside the folder of the models, which has any name. */
const APP = '_app';

const TYPES: Readonly<Record<string, string>> = {
  html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', json: 'application/json', wasm: 'application/wasm',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav',
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
};

export const contentType = (file: string): string => TYPES[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream';

export const buildFolder = (folder: ProjectFolder): string => path.join(folder.root, 'dist');

/** Beside the game, not in it: what is uploaded to a website is for everyone to read. */
export const serverFolder = (folder: ProjectFolder): string => path.join(folder.root, 'dist-server');
const SERVER = 'server.mjs';

const quote = (text: string) => JSON.stringify(text.replaceAll('\\', '/'));

/** The module that gives the player this project. */
async function describeGame(folder: ProjectFolder, start: string, modules: ScriptModules): Promise<string> {
  const scripts = await new ProjectScripts(folder, modules).list();
  const { settings, previews, name } = folder.project;
  const config = { name, start, assetsUrl: folder.assetsUrl, sky: settings.sky ?? null };
  return [
    ...scripts.map(({ file }, i) => `import script${i} from ${quote(file)};`),
    `export const config = ${JSON.stringify(config)};`,
    `export const scripts = { ${scripts.map((script, i) => `${script.name}: script${i}`).join(', ')} };`,
    `export const previews = { ${Object.entries(previews).map(([type, { url, export: member }]) => {
      const file = url.replace(/^\/@fs\/([a-z]:)?/i, (_, drive?: string) => drive ?? '/');
      return `${JSON.stringify(type)}: async () => (await import(${quote(file)}))[${JSON.stringify(member)}]()`;
    }).join(', ')} };`,
  ].join('\n');
}

async function sizeOf(dir: string): Promise<number> {
  const entries = await fs.readdir(dir, { recursive: true, withFileTypes: true });
  const sizes = await Promise.all(entries.filter((e) => e.isFile()).map(async (e) => (await fs.stat(path.join(e.parentPath, e.name))).size));
  return sizes.reduce((sum, size) => sum + size, 0);
}

/** A module that is made here, by name. */
const virtual = (name: string, code: string): Plugin => ({
  name: `creeper-made-${name}`,
  resolveId: (wanted) => (wanted === name ? `\0${name}` : null),
  load: (wanted) => (wanted === `\0${name}` ? code : null),
});

/** What every Node.js has. Bun, when it runs this, also has packages such as `ws` built in. */
const NODE = [/^node:/, ...builtinModules.filter((name) => !/^(ws|undici|bun)(:|$)/.test(name))];

const RUNTIME = [{ find: /^creeper$/, replacement: path.join(CREEPER, 'runtime/index.ts') }];

/** Everything the server of the game needs in one file, for a machine that only has Node.js. */
async function buildServer(folder: ProjectFolder, game: GameFiles, staging: string): Promise<string> {
  const target = serverFolder(folder);
  const present = await fs.readdir(target).catch((): string[] => []);
  if (present.length && !present.includes(SERVER)) throw new HttpError(400, `${target} has files that Creeper did not make. Move them away first`);
  const files = await serverFiles(folder.root);
  const entry = 'virtual:creeper-server';
  const settings = 'virtual:creeper-env';
  const code = [
    // First: scripts may read it as soon as they load
    `import ${quote(settings)};`,
    "import path from 'node:path';",
    ...['host', 'game', 'store'].map((name, i) => `import { ${['hostGames', 'makeNetGame', 'fileStore'][i]} } from ${quote(path.join(CREEPER, `net/${name}.ts`))};`),
    ...files.map((file, i) => `import script${i} from ${quote(file)};`),
    `const files = JSON.parse(${JSON.stringify(JSON.stringify(game))});`,
    "const data = process.env.DATA || path.join(import.meta.dirname, 'data');",
    `await hostGames([makeNetGame(files, [${files.map((_, i) => `script${i}`).join(', ')}], fileStore(data))]);`,
  ].join('\n');
  const { build } = await import('vite');
  await build({
    root: CREEPER, configFile: false, envFile: false, publicDir: false, mode: 'production', logLevel: 'error',
    cacheDir: path.join(folder.root, DATA_DIR, 'cache'),
    plugins: [virtual(entry, code), virtual(settings, `import { readEnv } from ${quote(path.join(CREEPER, 'net/env.ts'))};\nreadEnv(import.meta.dirname);`)],
    resolve: { dedupe: ['three'], alias: RUNTIME },
    ssr: { noExternal: true, target: 'node' },
    environments: { ssr: { resolve: { builtins: NODE } } },
    build: {
      ssr: true, outDir: staging, emptyOutDir: true, target: 'node20', minify: false,
      rollupOptions: { input: entry, output: { format: 'es', entryFileNames: SERVER, codeSplitting: false } },
    },
  });
  // Only this file is replaced: the players of a server that ran here are in `data`
  await fs.mkdir(target, { recursive: true });
  await fs.copyFile(path.join(staging, SERVER), path.join(target, SERVER));
  return target;
}

const building = new Set<string>();

/** Write the game to the project's `dist` folder. What was there before stays until everything worked. */
export async function buildGame(folder: ProjectFolder, modules: ScriptModules): Promise<BuiltGame> {
  const { root, id } = folder;
  if (building.has(root)) throw new HttpError(400, 'The game is already being built');
  const target = buildFolder(folder);
  const present = await fs.readdir(target).catch((): string[] => []);
  if (present.length && !present.includes(MARKER)) throw new HttpError(400, `${target} has files that Creeper did not make. Move them away first`);

  const files = new ProjectFiles(folder);
  const [scenes, prefabs] = await Promise.all([files.readAll(), new ProjectFiles(folder, true).readAll()]);
  const names = scenes.map((scene) => scene.name);
  const start = folder.startScene ?? names.find((name) => name === 'main') ?? names[0];
  if (start === undefined) throw new HttpError(400, 'The project has no scene');
  if (!names.includes(start)) throw new HttpError(400, `The start scene "${start}" does not exist`);

  const staging = path.join(root, DATA_DIR, 'build');
  building.add(root);
  try {
    await fs.rm(staging, { recursive: true, force: true });
    const source = await describeGame(folder, start, modules);
    let server: string | null;
    const { build } = await import('vite');
    try {
      await build({
        root: PLAYER, configFile: false, envFile: false, publicDir: false, base: './', mode: 'production', logLevel: 'error',
        cacheDir: path.join(root, DATA_DIR, 'cache'),
        plugins: [virtual(GAME, source)],
        resolve: { dedupe: ['three'], alias: RUNTIME },
        build: { outDir: staging, emptyOutDir: true, assetsDir: APP, chunkSizeWarningLimit: 10_000, target: 'esnext' },
      });
      // It may also be in a prefab that a scene uses
      const online = [...scenes, ...prefabs].some(({ data }) => JSON.stringify(data).includes('"NetworkManager"'));
      server = online ? await buildServer(folder, await readGame(folder), path.join(root, DATA_DIR, 'build-server')) : null;
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(422, readableError(error instanceof Error ? error.message : String(error)));
    }
    const write = async (name: string, data: unknown) => {
      const file = path.join(staging, `${name}.json`);
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, JSON.stringify(data));
    };
    await Promise.all([
      ...scenes.map(({ name, data }) => write(`${APP}/scenes/${name}`, data)),
      write(`${APP}/prefabs`, Object.fromEntries(prefabs.map(({ name, data }) => [name, data]))),
      write(MARKER.replace('.json', ''), { name: folder.project.name, start, built: new Date().toISOString() }),
      fs.cp(folder.assetsDir, path.join(staging, folder.assetsUrl), {
        recursive: true, filter: (file) => !path.basename(file).startsWith('.'),
      }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'ENOENT') throw error; }),
    ]);
    await fs.rm(target, { recursive: true, force: true });
    await fs.cp(staging, target, { recursive: true });
    return { folder: target, url: `/api/projects/${encodeURIComponent(id)}/build/index.html`, size: await sizeOf(target), scene: start, server };
  } finally {
    building.delete(root);
    for (const dir of ['build', 'build-server']) await fs.rm(path.join(root, DATA_DIR, dir), { recursive: true, force: true }).catch(() => {});
  }
}
