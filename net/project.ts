// Reads a game from the folder of its project.
import { readdir } from 'node:fs/promises';
import path from 'node:path';
import type { SceneData } from '../runtime/game';
import type { ServerClass } from '../runtime/server';
import { DATA_DIR, ProjectFiles } from '../server/projectFiles';
import { loadProject, type ProjectFolder } from '../server/projects';
import { readEnv } from './env';
import { makeNetGame, type GameFiles, type NetGame } from './game';
import { fileStore } from './store';

/** Imports a TypeScript file. */
type Load = (file: string) => Promise<Record<string, unknown>>;

/** Files start with a capital; others are helpers they can import. */
const SCRIPT = /^[A-Z][A-Za-z0-9_]*\.(ts|js)$/;

/** The files of the `server` folder that have a script. */
export async function serverFiles(root: string): Promise<string[]> {
  const dir = path.join(root, 'server');
  return (await readdir(dir).catch(() => [])).filter((name) => SCRIPT.test(name)).sort().map((name) => path.join(dir, name));
}

async function serverScripts(root: string, load: Load): Promise<ServerClass[]> {
  const classes = await Promise.all((await serverFiles(root)).map(async (file) => {
    const name = path.basename(file);
    try {
      const made = (await load(file)).default;
      if (typeof made === 'function') return made as ServerClass;
      console.error(`[server] ${name} has no default export class`);
    } catch (error) {
      console.error(`[server] ${name} did not load: ${error instanceof Error ? error.message : String(error)}`);
    }
    return null;
  }));
  return classes.filter((made) => made !== null);
}

export async function readGame(folder: ProjectFolder): Promise<GameFiles> {
  const [scenes, prefabs] = await Promise.all([new ProjectFiles(folder).readAll(), new ProjectFiles(folder, true).readAll()]);
  const names = scenes.map((scene) => scene.name);
  const byName = (files: readonly { name: string; data: unknown }[]) => Object.fromEntries(files.map(({ name, data }) => [name, data as SceneData]));
  // The same choice as in the build
  return { name: folder.project.name, start: folder.startScene ?? names.find((name) => name === 'main') ?? names[0] ?? '', scenes: byName(scenes), prefabs: byName(prefabs) };
}

export async function loadNetGame(root: string, load: Load): Promise<NetGame> {
  // Scripts may read it as soon as they load
  readEnv(root);
  const folder = await loadProject('', root);
  const [files, scripts] = await Promise.all([readGame(folder), serverScripts(root, load)]);
  return makeNetGame(files, scripts, fileStore(path.join(root, DATA_DIR, 'data')));
}
