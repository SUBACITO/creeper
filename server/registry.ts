import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { ProjectList } from '../src/domain/project';
import { DATA_DIR, HttpError, writeAtomic } from './projectFiles';
import { CONFIG_FILE, loadProject, type ProjectFolder } from './projects';

const listSchema = z.array(z.object({ id: z.string(), path: z.string(), lastOpened: z.number() }));
type Entry = z.infer<typeof listSchema>[number];

/** Names of requests in the API. */
const RESERVED_IDS = ['new', 'add', 'folders'];
/** What Windows does not accept as a folder name. */
const BAD_NAME = /[<>:"/\\|?*\x00-\x1f]|[. ]$|^\.|^(con|prn|aux|nul|com\d|lpt\d)$/i;

export interface RegistryOptions {
  /** File that remembers the projects. */
  readonly file: string;
  /** Folder copied for a new project. */
  readonly template: string;
  /** Creeper's own folder, which has the types scripts use. */
  readonly creeper: string;
}

const slashes = (file: string) => file.replaceAll('\\', '/');
const samePath = (a: string, b: string) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);

/** The projects this machine knows. A project itself is any folder with a `creeper.json`. */
export class ProjectRegistry {
  private readonly loaded = new Map<string, ProjectFolder>();
  private writing: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: RegistryOptions) {}

  async list(): Promise<ProjectList> {
    const entries = (await this.read()).sort((a, b) => b.lastOpened - a.lastOpened);
    const projects = await Promise.all(entries.map(async ({ id, path: root, lastOpened }) => {
      const base = { id, path: root, lastOpened };
      try {
        return { ...base, name: (await loadProject(id, root)).project.name, error: null };
      } catch (error) {
        return { ...base, name: path.basename(root), error: (error as Error).message };
      }
    }));
    return { projects, location: path.dirname(entries[0]?.path ?? this.options.creeper) };
  }

  /** Read the config again and get the folder ready for scripts. */
  async open(id: string): Promise<ProjectFolder> {
    const entry = (await this.read()).find((e) => e.id === id);
    if (!entry) throw new HttpError(404, 'This project is not in the list');
    const folder = await loadProject(id, entry.path);
    await this.writeTypes(folder.root);
    await this.change((entries) => entries.map((e) => (e.id === id ? { ...e, lastOpened: Date.now() } : e)));
    this.loaded.set(id, folder);
    return folder;
  }

  /** A project opened since the server started. */
  opened(id: string): ProjectFolder | null {
    return this.loaded.get(id) ?? null;
  }

  /** Put an existing project in the list. */
  async add(folder: string): Promise<string> {
    const root = path.resolve(folder);
    await loadProject('', root); // refuses a folder that is not a project
    let id = '';
    await this.change((entries) => {
      const known = entries.find((e) => samePath(e.path, root));
      if (known) {
        id = known.id;
        return entries;
      }
      const base = path.basename(root).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project';
      const taken = [...RESERVED_IDS, ...entries.map((e) => e.id)];
      id = base;
      for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
      return [...entries, { id, path: root, lastOpened: Date.now() }];
    });
    return id;
  }

  /** Create a folder with an empty project. Never touches a folder that has something in it. */
  async create(name: string, location: string): Promise<string> {
    if (BAD_NAME.test(name)) throw new HttpError(400, 'The name must also work as a folder name');
    const parent = path.resolve(location);
    if (!(await fs.stat(parent).catch(() => null))?.isDirectory()) throw new HttpError(400, `Folder not found: ${parent}`);
    const root = path.join(parent, name);
    try {
      await fs.mkdir(root);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      const content = await fs.readdir(root).catch(() => ['a file']);
      if (content.length) throw new HttpError(400, `${root} already exists and is not empty`);
    }
    await fs.cp(this.options.template, root, { recursive: true });
    const config = path.join(root, CONFIG_FILE);
    await writeAtomic(config, `${JSON.stringify({ ...JSON.parse(await fs.readFile(config, 'utf8')), name }, null, 2)}\n`);
    return this.add(root);
  }

  /** Take a project out of the list. Its folder stays. */
  async forget(id: string): Promise<void> {
    this.loaded.delete(id);
    await this.change((entries) => entries.filter((e) => e.id !== id));
  }

  /** Lets code editors find the types of `creeper` and `three`, wherever both folders are. */
  private async writeTypes(root: string): Promise<void> {
    const creeper = slashes(this.options.creeper);
    const three = `${creeper}/node_modules/@types/three`;
    const text = `${JSON.stringify({
      compilerOptions: {
        target: 'ES2023', lib: ['ES2023', 'DOM', 'DOM.Iterable'], module: 'ESNext', moduleResolution: 'bundler',
        strict: true, skipLibCheck: true, noEmit: true, allowImportingTsExtensions: true, types: [],
        paths: { creeper: [`${creeper}/runtime/index.ts`], three: [three], 'three/addons/*': [`${three}/examples/jsm/*`], 'three/*': [`${three}/*`] },
      },
    }, null, 2)}\n`;
    const file = path.join(root, DATA_DIR, 'tsconfig.json');
    // Vite reloads the page when this file changes
    if (await fs.readFile(file, 'utf8').catch(() => null) === text) return;
    await fs.mkdir(path.dirname(file), { recursive: true });
    await writeAtomic(file, text);
  }

  private async read(): Promise<Entry[]> {
    const text = await fs.readFile(this.options.file, 'utf8').catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return '[]';
      throw error;
    });
    try {
      return listSchema.parse(JSON.parse(text));
    } catch {
      throw new HttpError(500, `The project list is damaged. Fix or delete ${this.options.file}`);
    }
  }

  /** One change at a time, so two requests do not lose each other's. */
  private change(update: (entries: Entry[]) => Entry[]): Promise<void> {
    const run = async () => {
      const entries = update(await this.read());
      await fs.mkdir(path.dirname(this.options.file), { recursive: true });
      await writeAtomic(this.options.file, `${JSON.stringify(entries, null, 2)}\n`);
    };
    const result = this.writing.then(run);
    this.writing = result.catch(() => {});
    return result;
  }
}
