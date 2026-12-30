import fs from 'node:fs/promises';
import path from 'node:path';
import { isImage, isSound, type ProjectEntry } from '../src/domain/project';
import { HttpError, MODEL_FILE, PREFAB_SUFFIX, isHomeOrPackage } from './projectFiles';
import type { ProjectFolder } from './projects';
import { SCRIPT_FILE } from './scripts';

/** Files of tools, and the packages a game depends on. */
const isIgnored = (name: string) => name.startsWith('.') || name === 'node_modules' || name === 'dist' || name === 'dist-server' || name.endsWith('.tmp');
const FOLDER_NAME = /^[^<>:"/\\|?*\x00-\x1f]*[^<>:"/\\|?*\x00-\x1f. ]$/;

export const isInside = (parent: string, file: string) => file === parent || file.startsWith(parent.endsWith(path.sep) ? parent : parent + path.sep);

/** Everything in a project's folder, the way the Project panel shows it. */
export class ProjectTree {
  /** Folders by the path that stands for them; the project itself is ''. */
  private readonly roots: ReadonlyMap<string, string>;

  constructor(private readonly folder: ProjectFolder) {
    const { root, scenesDir, prefabsDir, assetsDir, scriptsDir } = folder;
    const roots = new Map([['', root]]);
    // The config may use folders that are somewhere else
    for (const [name, dir] of [['scenes', scenesDir], ['prefabs', prefabsDir], ['models', assetsDir], ['scripts', scriptsDir]] as const) {
      if (dir && ![...roots.values()].some((known) => isInside(known, dir))) roots.set(`${name} (${path.basename(dir)})`, dir);
    }
    this.roots = roots;
  }

  /** Folders come before what is in them. */
  async list(): Promise<ProjectEntry[]> {
    const parts = await Promise.all([...this.roots].map(async ([name, dir]): Promise<ProjectEntry[]> => [
      ...(name ? [{ path: name, kind: 'folder', ref: null, size: 0 } as const] : []),
      ...await this.walk(dir, name),
    ]));
    return parts.flat();
  }

  private async walk(dir: string, shown: string): Promise<ProjectEntry[]> {
    // A folder may disappear while it is read
    const found = (await fs.readdir(dir, { withFileTypes: true }).catch(() => [])).filter((e) => !isIgnored(e.name));
    found.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    return (await Promise.all(found.map(async (entry): Promise<ProjectEntry[]> => {
      const file = path.join(dir, entry.name);
      const relative = shown ? `${shown}/${entry.name}` : entry.name;
      if (entry.isDirectory()) return [{ path: relative, kind: 'folder', ref: null, size: 0 }, ...await this.walk(file, relative)];
      if (!entry.isFile()) return [];
      const stat = await fs.stat(file).catch(() => null);
      return stat ? [{ path: relative, ...this.describe(file), size: stat.size }] : [];
    }))).flat();
  }

  private describe(file: string): Pick<ProjectEntry, 'kind' | 'ref'> {
    const { scenesDir, sceneSuffix, prefabsDir, scriptsDir, assetsDir, assetsUrl } = this.folder;
    const name = path.basename(file);
    const dir = path.dirname(file);
    if (dir === scenesDir && name.endsWith(sceneSuffix)) return { kind: 'scene', ref: name.slice(0, -sceneSuffix.length) };
    if (isHomeOrPackage(prefabsDir, dir) && name.endsWith(PREFAB_SUFFIX)) return { kind: 'prefab', ref: name.slice(0, -PREFAB_SUFFIX.length) };
    const script = scriptsDir && isHomeOrPackage(scriptsDir, dir) && SCRIPT_FILE.exec(name)?.[1];
    if (script) return { kind: 'script', ref: script };
    if ((MODEL_FILE.test(name) || isImage(name) || isSound(name)) && isInside(assetsDir, file)) {
      return { kind: isImage(name) ? 'image' : isSound(name) ? 'sound' : 'model', ref: `${assetsUrl}/${path.relative(assetsDir, file).replaceAll('\\', '/')}` };
    }
    return { kind: 'file', ref: null };
  }

  /** Where a listed path is on disk. */
  locate(shown: string): string {
    const outside = [...this.roots.keys()].find((name) => name && (shown === name || shown.startsWith(`${name}/`))) ?? '';
    const root = this.roots.get(outside)!;
    const relative = outside ? shown.slice(outside.length + 1) : shown;
    const file = path.resolve(root, relative);
    if (shown.includes('\0') || !isInside(root, file) || path.relative(root, file).split(path.sep).some(isIgnored)) {
      throw new HttpError(403, 'Path is outside the project');
    }
    return file;
  }

  async createFolder(parent: string, name: string): Promise<void> {
    if (!FOLDER_NAME.test(name) || isIgnored(name)) throw new HttpError(400, `"${name}" cannot be used as a folder name`);
    try {
      await fs.mkdir(path.join(this.locate(parent), name));
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (code === 'EEXIST') throw new HttpError(400, `${name} already exists`);
      if (code === 'ENOENT') throw new HttpError(404, 'The folder no longer exists');
      throw error;
    }
  }
}
