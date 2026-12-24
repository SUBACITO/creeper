import { Script, type ScriptClass } from 'creeper';
import type { ScriptCatalog, ScriptInfo } from '../../application/ports';
import { describeScript } from '../../domain/scriptSchema';
import { openInCodeEditor, request } from '../http/httpProjectGateway';

interface ScriptFile {
  readonly name: string;
  readonly file: string;
  readonly url: string;
}

const enc = encodeURIComponent;
const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Loads scripts through Vite, which compiles a file the moment it is asked for. */
export class ViteScriptCatalog implements ScriptCatalog {
  /** Classes of the scripts that loaded, by component name. */
  classes: Readonly<Record<string, ScriptClass>> = {};
  private loads = 0;

  async load(projectId: string): Promise<ScriptInfo[]> {
    const load = ++this.loads;
    const files = await request<ScriptFile[]>(`/${enc(projectId)}/scripts`);
    const classes: Record<string, ScriptClass> = {};
    const infos = await Promise.all(files.map(async ({ name, url }): Promise<ScriptInfo> => {
      try {
        const Class = await this.import(projectId, name, url);
        const schema = describeScript(name, new Class(), Class.fields);
        classes[name] = Class;
        return { name, schema, error: null };
      } catch (error) {
        return { name, schema: null, error: messageOf(error) };
      }
    }));
    if (load === this.loads) this.classes = classes;
    return infos;
  }

  async create(projectId: string, name: string): Promise<void> {
    await request(`/${enc(projectId)}/scripts/${enc(name)}`, { method: 'POST' });
  }

  async open(projectId: string, name: string): Promise<void> {
    const files = await request<ScriptFile[]>(`/${enc(projectId)}/scripts`);
    const script = files.find((s) => s.name === name);
    if (!script) throw new Error('the file no longer exists');
    await openInCodeEditor(script.file);
  }

  watch(listener: () => void): void {
    // Editors save several files, or one file several times, at once
    let timer: ReturnType<typeof setTimeout> | undefined;
    import.meta.hot?.on('creeper:scripts', () => {
      clearTimeout(timer);
      timer = setTimeout(listener, 100);
    });
  }

  private async import(projectId: string, name: string, url: string): Promise<ScriptClass> {
    let module: { default?: unknown };
    try {
      module = await import(/* @vite-ignore */ url) as typeof module;
    } catch (error) {
      // The browser only says that the import failed; the compiler knows why
      const { error: reason } = await request<{ error: string | null }>(`/${enc(projectId)}/scripts/${enc(name)}`);
      throw reason === null ? error : new Error(reason);
    }
    const Class = module.default;
    if (typeof Class !== 'function' || !(Class.prototype instanceof Script)) {
      throw new Error(`expected "export default class ${name} extends Script"`);
    }
    return Class as ScriptClass;
  }
}
