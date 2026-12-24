import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isImage, type Asset } from '../src/domain/project';
import type { ProjectFolder } from './projects';

export class HttpError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

const SCENE_NAME = /^[a-z0-9][a-z0-9_-]*$/i;
export const MODEL_FILE = /\.(glb|gltf)$/i;

const revisionOf = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** Files scenes can use. */
const isAsset = (file: string) => MODEL_FILE.test(file) || isImage(file);

/** Whether the contents are what the name says. */
function isGenuine(name: string, body: Buffer): boolean {
  const start = body.toString('latin1', 0, 12);
  if (/\.glb$/i.test(name)) return body.length >= 12 && start.startsWith('glTF');
  if (/\.png$/i.test(name)) return start.startsWith('\x89PNG');
  if (/\.webp$/i.test(name)) return start.startsWith('RIFF') && start.endsWith('WEBP');
  return start.startsWith('\xff\xd8\xff');
}

/** Folder inside a project for files that belong to this machine; not part of the game. */
export const DATA_DIR = '.creeper';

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

/** Reads and writes the scene and model files of one game. */
export class ProjectFiles {
  constructor(private readonly folder: ProjectFolder) {}

  private scenePath(name: string): string {
    if (!SCENE_NAME.test(name)) throw new HttpError(400, 'Scene names may only use letters, digits, - and _');
    return path.join(this.folder.scenesDir, `${name}${this.folder.sceneSuffix}`);
  }

  async listScenes(): Promise<string[]> {
    const { sceneSuffix, scenesDir } = this.folder;
    const files = await readdirIfExists(scenesDir);
    return files.filter((f) => f.endsWith(sceneSuffix)).map((f) => f.slice(0, -sceneSuffix.length)).sort();
  }

  async readScene(name: string): Promise<{ data: unknown; revision: string }> {
    const text = await readIfExists(this.scenePath(name));
    if (text === null) throw new HttpError(404, `Scene "${name}" does not exist`);
    try {
      return { data: JSON.parse(text), revision: revisionOf(text) };
    } catch {
      throw new HttpError(422, `Scene "${name}" is not valid JSON`);
    }
  }

  async writeScene(name: string, data: unknown, revision: string | null): Promise<string> {
    const file = this.scenePath(name);
    const current = await readIfExists(file);
    if (revision !== null && (current === null || revisionOf(current) !== revision)) {
      throw new HttpError(409, `Scene "${name}" was changed outside the editor`);
    }
    let text = `${JSON.stringify(data, null, 2)}\n`;
    if (current?.includes('\r\n')) text = text.replaceAll('\n', '\r\n'); // keep the file's line endings
    await writeAtomic(file, text);
    return revisionOf(text);
  }

  async createScene(name: string): Promise<void> {
    const file = this.scenePath(name);
    await fs.mkdir(this.folder.scenesDir, { recursive: true });
    try {
      await fs.writeFile(file, `${JSON.stringify({ version: 1, name, objects: [] }, null, 2)}\n`, { flag: 'wx' });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new HttpError(409, `Scene "${name}" already exists`);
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
    const files = entries.filter((e) => e.isFile() && isAsset(e.name)).map((e) => path.join(e.parentPath, e.name));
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
    if (!url.startsWith(prefix) || !isAsset(url)) throw new HttpError(400, 'Not a model or picture of this project');
    return this.assetPath(url.slice(prefix.length));
  }

  /** Goes into `target` when that is a folder of models, else into the folder for imports. */
  async importAsset(fileName: string, body: Buffer, target: string | null = null): Promise<Asset> {
    const safe = path.basename(fileName).replace(/[^a-z0-9._-]/gi, '_');
    if (!/\.glb$/i.test(safe) && !isImage(safe)) throw new HttpError(400, 'Only .glb models and .png, .jpg or .webp pictures can be imported');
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
