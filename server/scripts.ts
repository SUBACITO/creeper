import fs from 'node:fs/promises';
import path from 'node:path';
import type { EnvironmentModuleNode, Plugin, ViteDevServer } from 'vite';
import { HttpError, withPackages } from './projectFiles';
import type { ProjectFolder } from './projects';

/** Script files start with a capital; other files are helpers they can import. */
export const SCRIPT_FILE = /^([A-Z][A-Za-z0-9_]*)\.(ts|js)$/;
const SCRIPT_NAME = /^[A-Z][A-Za-z0-9_]*$/;

export interface ScriptFile {
  readonly name: string;
  readonly file: string;
  /** Address the browser imports. */
  readonly url: string;
}

/** What is needed from the bundler. */
export interface ScriptModules {
  /** Allow the files of a project and follow its changes. */
  add(folder: ProjectFolder): void;
  urlOf(file: string): string;
  /** Message of the first compile error, or null. */
  check(file: string): Promise<string | null>;
}

const template = (name: string) => `import { Script } from 'creeper';

export default class ${name} extends Script {
  // Fields with a value show in the Inspector. Start a name with # to hide it.
  speed = 1;

  start() {}

  update(dt: number) {
    // Runs every frame. dt is in seconds.
  }
}
`;

export class ProjectScripts {
  constructor(private readonly folder: ProjectFolder, private readonly modules: ScriptModules) {}

  async list(): Promise<ScriptFile[]> {
    const { scriptsDir } = this.folder;
    const found = new Map<string, ScriptFile>();
    for (const dir of scriptsDir ? await withPackages(scriptsDir) : []) {
      const names = await fs.readdir(dir).catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return [];
        throw error;
      });
      for (const fileName of names.sort()) {
        const name = SCRIPT_FILE.exec(fileName)?.[1];
        const file = path.join(dir, fileName);
        // The project's own come first, and count
        if (name && !found.has(name)) found.set(name, { name, file, url: this.modules.urlOf(file) });
      }
    }
    return [...found.values()];
  }

  async create(name: string): Promise<void> {
    const dir = this.folder.scriptsDir;
    if (!dir) throw new HttpError(400, 'This project has no "scripts" folder in its config');
    if (!SCRIPT_NAME.test(name)) throw new HttpError(400, 'Script names start with a capital and use letters, digits and _');
    if (name === 'Script') throw new HttpError(400, 'The name "Script" is taken');
    if ((await this.list()).some((s) => s.name.toLowerCase() === name.toLowerCase())) throw new HttpError(400, `${name} already exists`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, `${name}.ts`), template(name), { flag: 'wx' });
  }

  async check(name: string): Promise<{ error: string | null }> {
    const script = (await this.list()).find((s) => s.name === name);
    if (!script) throw new HttpError(404, 'The script no longer exists');
    return { error: await this.modules.check(script.file) };
  }
}

/** `speeds.ts:1: Unexpected token` out of the compiler's drawing of the source. */
export function readableError(message: string): string {
  const text = message.replace(/\x1b\[[0-9;]*m/g, '').trim();
  const reason = /^\s*\[[A-Z_]+\]\s*(.+)$/m.exec(text)?.[1];
  const place = /\[ (?:[^\]]*[\\/])?([^\]\\/]+:\d+):\d+ \]/.exec(text)?.[1];
  return reason && place ? `${place}: ${reason}` : text;
}

const slashes = (file: string) => file.replaceAll('\\', '/');

/** Compiles scripts with Vite, and tells the editor about changes instead of reloading the page. */
export class ViteScripts implements ScriptModules {
  private server: ViteDevServer | null = null;
  /** Projects opened since the server started, by id. */
  private readonly projects = new Map<string, ProjectFolder>();

  private get folders(): ProjectFolder[] {
    return [...this.projects.values()];
  }

  add(folder: ProjectFolder): void {
    this.projects.set(folder.id, folder);
    const { allow } = this.server!.config.server.fs;
    const root = slashes(folder.root);
    if (!allow.includes(root)) allow.push(root);
    if (folder.scriptsDir) this.server!.watcher.add(folder.scriptsDir);
  }

  readonly plugin: Plugin = (() => {
    const scripts = this;
    return {
      name: 'creeper-scripts',
      configureServer(server) {
        scripts.server = server;
      },
      hotUpdate({ file, modules, timestamp }) {
        if (this.environment.name !== 'client') return;
        if (!scripts.isScript(file) && !(modules.length && modules.every((m) => scripts.onlyUsedByScripts(m)))) return;
        const seen = new Set<EnvironmentModuleNode>();
        for (const module of modules) this.environment.moduleGraph.invalidateModule(module, seen, timestamp, true);
        this.environment.hot.send('creeper:scripts');
        return [];
      },
    };
  })();

  /** The same address Vite writes for an import, so a script imported by another one is loaded once. */
  urlOf(file: string): string {
    const root = `${slashes(this.server?.config.root ?? '')}/`;
    const id = slashes(file);
    const url = id.startsWith(root) ? `/${id.slice(root.length)}` : `/@fs/${id.replace(/^\//, '')}`;
    const changed = Math.max(0, ...[...this.graph?.getModulesByFile(id) ?? []].map((m) => m.lastHMRTimestamp));
    return changed ? `${url}?t=${changed}` : url;
  }

  async check(file: string): Promise<string | null> {
    const client = this.server!.environments.client;
    const seen = new Set<string>();
    const visit = async (url: string): Promise<void> => {
      if (seen.has(url)) return;
      seen.add(url);
      await client.transformRequest(url);
      const module = await client.moduleGraph.getModuleByUrl(url);
      for (const imported of module?.importedModules ?? []) {
        if (imported.file && this.folders.some((f) => slashes(imported.file!).startsWith(`${slashes(f.root)}/`))) await visit(imported.url);
      }
    };
    try {
      await visit(this.urlOf(file).replace(/\?t=\d+$/, ''));
      return null;
    } catch (error) {
      return readableError(error instanceof Error ? error.message : String(error));
    }
  }

  private get graph() {
    return this.server?.environments.client.moduleGraph;
  }

  private isScript(file: string): boolean {
    return this.folders.some(({ scriptsDir }) => scriptsDir && slashes(file).startsWith(`${slashes(scriptsDir)}/`));
  }

  private onlyUsedByScripts(module: EnvironmentModuleNode, seen = new Set<EnvironmentModuleNode>()): boolean {
    if (seen.has(module)) return true;
    seen.add(module);
    if (module.file && this.isScript(module.file)) return true;
    return module.importers.size > 0 && [...module.importers].every((m) => this.onlyUsedByScripts(m, seen));
  }
}
