import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { InstalledPackage } from '../src/domain/project';
import { DATA_DIR, HttpError, PACKAGES_DIR, ProjectFiles, writeAtomic } from './projectFiles';
import { CONFIG_FILE, loadProject, type ProjectFolder } from './projects';
import { isInside } from './projectTree';
import { ProjectScripts } from './scripts';

const run = promisify(execFile);
const TIMEOUT = 5 * 60_000;

/** `https://github.com/someone/fluffy-tree.git#v1`: the part after # is a branch or tag. */
function parseLink(link: string): { url: string; ref: string | null; name: string } {
  const [url = '', ref = null] = link.trim().split(/#(.*)/s);
  if (!URL.canParse(url) || new URL(url).protocol !== 'https:') throw new HttpError(400, 'Enter the https:// link of a git repository');
  // It would end up in creeper.json, for everyone to read
  if (new URL(url).username || new URL(url).password) throw new HttpError(400, 'The link must not have a user name or password in it');
  if (ref !== null && !/^[\w][\w./-]*$/.test(ref)) throw new HttpError(400, `"${ref}" is not a branch or tag`);
  const base = decodeURIComponent(new URL(url).pathname).replace(/\/+$/, '').replace(/\.git$/, '').split('/').at(-1)!;
  const name = base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (!name) throw new HttpError(400, 'The link does not name a repository');
  return { url, ref, name };
}

const repositoryOf = (link: string) => link.split('#')[0]!.replace(/\/+$/, '').replace(/\.git$/, '').toLowerCase();

/** Download the newest files of a repository. Resolves to the commit. */
async function download(url: string, ref: string | null, target: string): Promise<string> {
  const options = {
    timeout: TIMEOUT,
    // Never ask for a password, and never use the kinds of links that run a program
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: process.env.GIT_ALLOW_PROTOCOL ?? 'https' },
  };
  try {
    // A symbolic link could point at any file of this computer
    await run('git', ['-c', 'core.symlinks=false', 'clone', '--quiet', '--depth', '1', ...(ref ? ['--branch', ref] : []), '--', url, target], options);
    return (await run('git', ['-C', target, 'rev-parse', 'HEAD'], options)).stdout.trim();
  } catch (error) {
    const { code, killed, stderr } = error as { code?: unknown; killed?: boolean; stderr?: string };
    if (code === 'ENOENT') throw new HttpError(500, 'Git is not installed on this computer');
    if (killed) throw new HttpError(504, 'The download took too long');
    const reason = stderr?.split('\n').find((line) => /^(fatal|error|remote):/.test(line))?.replace(/\.$/, '');
    throw new HttpError(502, `Could not download ${url}: ${reason ?? 'git failed'}. Is the repository public?`);
  }
}

/** The files of a package refer to its own models; in the project those are in a folder of the package. */
function moveUrls(value: unknown, from: string, to: string): unknown {
  if (typeof value === 'string') return value.startsWith(`${from}/`) ? to + value.slice(from.length) : value;
  if (Array.isArray(value)) return value.map((item) => moveUrls(item, from, to));
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, moveUrls(item, from, to)]));
}

const exists = (file: string) => fs.stat(file).then(() => true, () => false);
const busy = new Set<string>();

/**
 * Packages from git. A package is itself a project: its models, prefabs and scripts are copied into a folder
 * `packages/<name>` inside those of the project, so everything else finds them where it looks anyway.
 */
export class ProjectPackages {
  constructor(private readonly folder: ProjectFolder, private readonly scripts: ProjectScripts) {}

  /** Also updates, when the package is there already. */
  install(wanted: string): Promise<void> {
    return this.alone(async () => {
      const { url, ref, name } = parseLink(wanted);
      const { packages } = this.folder.project;
      const present = Object.hasOwn(packages, name) ? packages[name]! : null;
      if (present && repositoryOf(present.url) !== repositoryOf(url)) {
        throw new HttpError(409, `Another package is called ${name}: ${present.url}. Remove it first`);
      }
      const clone = path.join(this.folder.root, DATA_DIR, 'package');
      const staged: { from: string; to: string }[] = [];
      try {
        await fs.rm(clone, { recursive: true, force: true });
        await fs.mkdir(path.dirname(clone), { recursive: true });
        const commit = await download(url, ref, clone);
        const link = ref ? `${url}#${ref}` : url;
        if (present?.commit === commit && present.url === link) return;
        const source = await this.open(clone);
        await this.refuseTaken(source, name);
        for (const [from, home] of [
          [source.assetsDir, this.folder.assetsDir], [source.prefabsDir, this.folder.prefabsDir], [source.scriptsDir, this.folder.scriptsDir],
        ] as const) {
          if (!from || !home || !await exists(from)) continue;
          const to = path.join(home, PACKAGES_DIR, name);
          const next = path.join(home, PACKAGES_DIR, `.${name}.tmp`);
          staged.push({ from: next, to });
          await fs.rm(next, { recursive: true, force: true });
          await fs.cp(from, next, { recursive: true, filter: (file) => file === from || !path.basename(file).startsWith('.') });
          if (from === source.prefabsDir) await this.rewrite(next, source.assetsUrl, `${this.folder.assetsUrl}/${PACKAGES_DIR}/${name}`);
        }
        // Everything is here and fits: only now what was there goes
        await this.discard(name);
        for (const { from, to } of staged) await fs.rename(from, to);
        await this.record({ ...packages, [name]: { url: link, commit } });
      } finally {
        for (const { from } of staged) await fs.rm(from, { recursive: true, force: true });
        await fs.rm(clone, { recursive: true, force: true });
      }
    });
  }

  remove(name: string): Promise<void> {
    return this.alone(async () => {
      const { [name]: found, ...others } = this.folder.project.packages;
      if (!found) throw new HttpError(404, `The package ${name} is not installed`);
      await this.discard(name);
      await this.record(others);
    });
  }

  private async alone(action: () => Promise<void>): Promise<void> {
    const { root } = this.folder;
    if (busy.has(root)) throw new HttpError(409, 'Another package is being installed');
    busy.add(root);
    try {
      await action();
    } finally {
      busy.delete(root);
    }
  }

  private async open(clone: string): Promise<ProjectFolder> {
    if (!await exists(path.join(clone, CONFIG_FILE))) throw new HttpError(422, `The repository is not a package: it has no ${CONFIG_FILE}`);
    const source = await loadProject('', clone);
    // Its config is not to be trusted
    for (const dir of [source.assetsDir, source.prefabsDir, source.scriptsDir]) {
      if (dir && (dir === clone || !isInside(clone, dir))) throw new HttpError(422, `The ${CONFIG_FILE} of the package uses a folder outside it`);
    }
    if (Object.keys(source.project.packages).length) throw new HttpError(422, 'The package uses other packages, which is not possible yet');
    return source;
  }

  /** Scripts and prefabs are found by name alone, so two cannot share one. */
  private async refuseTaken(source: ProjectFolder, name: string): Promise<void> {
    const scripts = await new ProjectScripts(source, { add: () => {}, urlOf: (file) => file, check: async () => null }).list();
    const prefabs = await new ProjectFiles(source, true).listScenes();
    if (scripts.length && !this.folder.scriptsDir) throw new HttpError(400, `The package has scripts: add "scripts": "scripts" to ${CONFIG_FILE} first`);
    const own = (file: string) => path.basename(path.dirname(file)) === name && path.basename(path.dirname(path.dirname(file))) === PACKAGES_DIR;
    const files = new ProjectFiles(this.folder, true);
    const taken = new Set([
      ...(await this.scripts.list()).filter(({ file }) => !own(file)).map((script) => `script ${script.name}`.toLowerCase()),
      ...(await files.locateAll()).filter(({ file }) => !own(file)).map((prefab) => `prefab ${prefab.name}`.toLowerCase()),
      ...Object.keys(this.folder.project.components).map((type) => `script ${type}`.toLowerCase()),
    ]);
    const clashes = [...scripts.map((script) => `script ${script.name}`), ...prefabs.map((prefab) => `prefab ${prefab}`)].filter((item) => taken.has(item.toLowerCase()));
    if (clashes.length) throw new HttpError(409, `The project already has: ${clashes.join(', ')}. Rename yours first`);
  }

  private async rewrite(dir: string, from: string, to: string): Promise<void> {
    const files = new ProjectFiles({ ...this.folder, prefabsDir: dir }, true);
    for (const { name, data } of await files.readAll()) await files.writeScene(name, moveUrls(data, from, to), null);
  }

  /** Someone may have changed the files, so they are kept in the project's trash folder. */
  private async discard(name: string): Promise<void> {
    const { root, assetsDir, prefabsDir, scriptsDir } = this.folder;
    const trash = path.join(root, DATA_DIR, 'trash', `${Date.now()}-${name}`);
    for (const [kind, home] of [['models', assetsDir], ['prefabs', prefabsDir], ['scripts', scriptsDir]] as const) {
      const dir = home && path.join(home, PACKAGES_DIR, name);
      if (!dir || !await exists(dir)) continue;
      await fs.cp(dir, path.join(trash, kind), { recursive: true });
      await fs.rm(dir, { recursive: true });
      await fs.rmdir(path.dirname(dir)).catch(() => {}); // stays while other packages are in it
    }
  }

  private async record(packages: Readonly<Record<string, InstalledPackage>>): Promise<void> {
    const file = path.join(this.folder.root, CONFIG_FILE);
    const { packages: _, ...config } = JSON.parse(await fs.readFile(file, 'utf8')) as Record<string, unknown>;
    await writeAtomic(file, `${JSON.stringify(Object.keys(packages).length ? { ...config, packages } : config, null, 2)}\n`);
  }
}
