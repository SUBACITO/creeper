import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { assetKind, type Asset } from '../src/domain/project';
import type { ProjectFolder } from './projects';

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const SCENE_NAME = /^[a-z0-9][a-z0-9_-]*$/i;

const revisionOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** Whether the contents are what the name says. */
function isGenuine(name: string, body: Buffer): boolean {
  const start = body.toString('latin1', 0, 12);
  if (/\.glb$/i.test(name)) return body.length >= 12 && start.startsWith('glTF');
  if (/\.png$/i.test(name)) return start.startsWith('\x89PNG');
  if (/\.webp$/i.test(name)) return start.startsWith('RIFF') && start.endsWith('WEBP');
  if (/\.wav$/i.test(name)) return start.startsWith('RIFF') && start.endsWith('WAVE');
  if (/\.woff2?$/i.test(name)) return start.startsWith(/2$/.test(name) ? 'wOF2' : 'wOFF');
  if (/\.(ttf|otf)$/i.test(name)) return ['\0\x01\0\0', 'OTTO', 'true'].some((sign) => start.startsWith(sign));
  if (/\.ogg$/i.test(name)) return start.startsWith('OggS');
  // An MP3 begins with its title, or with sound at once
  if (/\.mp3$/i.test(name)) return start.startsWith('ID3') || (body[0] === 0xff && (body[1]! & 0xe0) === 0xe0);
  return start.startsWith('\xff\xd8\xff');
}

/** Folder inside a project for files that belong to this machine; not part of the game. */
export const DATA_DIR = '.creeper';

/** Folder inside those for models, prefabs and scripts, with a folder for each installed package. */
export const PACKAGES_DIR = 'packages';

/** A folder of prefabs or scripts, and those that packages have inside it. */
export async function withPackages(dir: string): Promise<string[]> {
  const home = path.join(dir, PACKAGES_DIR);
  const entries = await fs.readdir(home, { withFileTypes: true }).catch(emptyIfMissing);
  return [dir, ...entries.filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => path.join(home, e.name)).sort()];
}

/** Whether files right inside `dir` count as those of `home`. */
export const isHomeOrPackage = (home: string, dir: string): boolean => dir === home || path.dirname(dir) === path.join(home, PACKAGES_DIR);

function emptyIfMissing(error: NodeJS.ErrnoException): [] {
  if (error.code === 'ENOENT') return [];
  throw error;
}

const readdirIfExists = (dir: string) => fs.readdir(dir).catch(emptyIfMissing);

async function readIfExists(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

/** Write next to the target, then swap, so a crash never leaves half a scene. */
export async function writeAtomic(file: string, text: string): Promise<void> {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temp, text, 'utf8');
    await fs.rename(temp, file);
  } catch (error) {
    await fs.rm(temp, { force: true });
    throw error;
  }
}

/** Whether a field of a component holds the URL. */
function mentions(components: unknown, url: string): boolean {
  return Object.values(components ?? {}).some((data) => Object.values(data ?? {}).includes(url));
}

export const PREFAB_SUFFIX = '.prefab.json';

/** Reads and writes the scene and model files of one game. */
export class ProjectFiles {
  private readonly dir: string;
  private readonly suffix: string;
  /** For messages. */
  private readonly what: string;

  /** Prefabs are the same kind of file as scenes, in another folder. */
  constructor(private readonly folder: ProjectFolder, private readonly prefabs = false) {
    this.dir = prefabs ? folder.prefabsDir : folder.scenesDir;
    this.suffix = prefabs ? PREFAB_SUFFIX : folder.sceneSuffix;
    this.what = prefabs ? 'Prefab' : 'Scene';
  }

  /** Where a scene of the project itself is, or would be. */
  private scenePath(name: string): string {
    if (!SCENE_NAME.test(name)) throw new HttpError(400, `${this.what} names may only use letters, digits, - and _`);
    return path.join(this.dir, `${name}${this.suffix}`);
  }

  /** Packages bring prefabs, but no scenes. When two have the same name, the one of the project counts. */
  async locateAll(): Promise<{ name: string; file: string }[]> {
    const found = new Map<string, string>();
    for (const dir of this.prefabs ? await withPackages(this.dir) : [this.dir]) {
      for (const file of await readdirIfExists(dir)) {
        const name = file.slice(0, -this.suffix.length);
        if (file.endsWith(this.suffix) && !found.has(name)) found.set(name, path.join(dir, file));
      }
    }
    return [...found].map(([name, file]) => ({ name, file })).sort((a, b) => (a.name < b.name ? -1 : 1));
  }

  private async locate(name: string): Promise<string> {
    const own = this.scenePath(name);
    return (await this.locateAll()).find((found) => found.name === name)?.file ?? own;
  }

  async listScenes(): Promise<string[]> {
    return (await this.locateAll()).map(({ name }) => name);
  }

  async readAll(): Promise<{ name: string; data: unknown; revision: string }[]> {
    return Promise.all((await this.listScenes()).filter((name) => SCENE_NAME.test(name)).map(async (name) => ({ name, ...await this.readScene(name) })));
  }

  async readScene(name: string): Promise<{ data: unknown; revision: string }> {
    const text = await readIfExists(await this.locate(name));
    if (text === null) throw new HttpError(404, `${this.what} "${name}" does not exist`);
    try {
      return { data: JSON.parse(text), revision: revisionOf(text) };
    } catch {
      throw new HttpError(422, `${this.what} "${name}" is not valid JSON`);
    }
  }

  async writeScene(name: string, data: unknown, revision: string | null): Promise<string> {
    const file = this.scenePath(name);
    if (await this.locate(name) !== file) throw new HttpError(403, `"${name}" belongs to a package, and an update would undo the change. Unpack an instance and make a prefab of your own`);
    const current = await readIfExists(file);
    if (revision !== null && (current === null || revisionOf(current) !== revision)) {
      throw new HttpError(409, `${this.what} "${name}" was changed outside the editor`);
    }
    let text = `${JSON.stringify(data, null, 2)}\n`;
    if (current?.includes('\r\n')) text = text.replaceAll('\n', '\r\n'); // keep the file's line endings
    await writeAtomic(file, text);
    return revisionOf(text);
  }

  async createScene(name: string, data: unknown = { version: 1, name, objects: [] }): Promise<void> {
    const file = this.scenePath(name);
    if (await this.locate(name) !== file) throw new HttpError(409, `${this.what} "${name}" already exists in a package`);
    await fs.mkdir(this.dir, { recursive: true });
    try {
      await fs.writeFile(file, `${JSON.stringify(data, null, 2)}\n`, { flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new HttpError(409, `${this.what} "${name}" already exists`);
      throw error;
    }
  }

  private async describeAsset(file: string): Promise<Asset> {
    const relative = path.relative(this.folder.assetsDir, file).replaceAll('\\', '/');
    const { size } = await fs.stat(file);
    return {
      url: `${this.folder.assetsUrl}/${relative}`,
      name: path.parse(file).name,
      folder: path.posix.dirname(relative).replace(/^\.$/, ''),
      size,
    };
  }

  async listAssets(): Promise<Asset[]> {
    const entries = await fs.readdir(this.folder.assetsDir, { recursive: true, withFileTypes: true }).catch(emptyIfMissing);
    const files = entries.filter((e) => e.isFile() && assetKind(e.name)).map((e) => path.join(e.parentPath, e.name));
    return (await Promise.all(files.map((file) => this.describeAsset(file)))).sort((a, b) => a.url.localeCompare(b.url));
  }

  /** Absolute path of a file below the assets folder. */
  assetPath(relative: string): string {
    const file = path.resolve(this.folder.assetsDir, relative);
    if (relative.includes('\0') || !file.startsWith(this.folder.assetsDir + path.sep)) throw new HttpError(403, 'Path is outside the assets folder');
    return file;
  }

  private modelPath(url: string): string {
    const prefix = `${this.folder.assetsUrl}/`;
    if (!url.startsWith(prefix) || !assetKind(url)) throw new HttpError(400, 'Not a model, picture, sound or font of this project');
    return this.assetPath(url.slice(prefix.length));
  }

  /** Goes into `target` when that is a folder of models, else into the folder for imports. */
  async importAsset(fileName: string, body: Buffer, target: string | null = null): Promise<Asset> {
    const safe = path.basename(fileName).replace(/[^a-z0-9._-]/gi, '_');
    if (!assetKind(safe) || /\.gltf$/i.test(safe)) throw new HttpError(400, 'Only .glb models, .png, .jpg or .webp pictures, .mp3, .ogg or .wav sounds and .ttf, .otf or .woff2 fonts can be imported');
    if (!isGenuine(safe, body)) throw new HttpError(400, `The file is not a valid ${path.extname(safe).slice(1).toUpperCase()}`);
    const within = target === null ? '..' : path.relative(this.folder.assetsDir, target);
    const usable = within !== '..' && !within.startsWith(`..${path.sep}`) && !path.isAbsolute(within);
    const file = this.assetPath(path.join(usable ? within : this.folder.importDir, safe));
    await fs.mkdir(path.dirname(file), { recursive: true });
    try {
      await fs.writeFile(file, body, { flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new HttpError(409, `${safe} already exists`);
      throw error;
    }
    return this.describeAsset(file);
  }

  /** Deleted files are kept in the project's trash folder. */
  async deleteAsset(url: string): Promise<void> {
    const file = this.modelPath(url);
    const target = path.join(this.folder.root, DATA_DIR, 'trash', `${Date.now()}-${path.basename(file)}`);
    await fs.mkdir(path.dirname(target), { recursive: true });
    try {
      await fs.copyFile(file, target); // the models may be on another drive, where rename fails
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new HttpError(404, 'The file no longer exists');
      throw error;
    }
    await fs.rm(file);
  }

  async findAssetUsage(url: string): Promise<string[]> {
    const names = await this.listScenes();
    const used = await Promise.all(names.map(async (name) => {
      const { data } = await this.readScene(name);
      const objects = (data as { objects?: { assetUrl?: unknown; components?: unknown }[] }).objects;
      return Array.isArray(objects) && objects.some((o) => o?.assetUrl === url || mentions(o?.components, url));
    }));
    return names.filter((_, i) => used[i]);
  }
}
