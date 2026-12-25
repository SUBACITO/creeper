// What a server keeps when everybody has left: one small file per key.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ServerStore } from '../runtime/server';

/** Characters of one value, as JSON. */
const MAX_VALUE = 1_000_000;

/** Reads and writes of one key happen in the order they are asked for. */
export abstract class Store implements ServerStore {
  private readonly queues = new Map<string, Promise<unknown>>();

  protected abstract read(key: string): Promise<string | null>;
  protected abstract write(key: string, json: string | null): Promise<void>;

  get(key: string): Promise<any> {
    return this.queue(key, () => this.load(key));
  }

  async set(key: string, value: unknown): Promise<void> {
    // Taken now: the value may change while it waits
    const json = toJson(value);
    await this.queue(key, () => this.write(key, json));
  }

  change<T>(key: string, change: (value: any) => T): Promise<T> {
    return this.queue(key, async () => {
      const value = change(await this.load(key));
      await this.write(key, toJson(value));
      return value;
    });
  }

  /** When everything asked for so far is written. */
  async idle(): Promise<void> {
    while (this.queues.size) await Promise.allSettled(this.queues.values());
  }

  private async load(key: string): Promise<unknown> {
    const json = await this.read(key);
    return json === null ? undefined : JSON.parse(json);
  }

  private queue<T>(key: string, work: () => Promise<T>): Promise<T> {
    const result = (this.queues.get(key) ?? Promise.resolve()).then(work, work);
    this.queues.set(key, result);
    const done = () => { if (this.queues.get(key) === result) this.queues.delete(key); };
    result.then(done, done);
    return result;
  }
}

function toJson(value: unknown): string | null {
  if (value === undefined) return null;
  const json = JSON.stringify(value);
  if (json === undefined) throw new Error('only plain values can be stored');
  if (json.length > MAX_VALUE) throw new Error('the value is too large to store');
  return json;
}

export class MemoryStore extends Store {
  private readonly values = new Map<string, string>();

  protected override async read(key: string): Promise<string | null> {
    return this.values.get(key) ?? null;
  }

  protected override async write(key: string, json: string | null): Promise<void> {
    if (json === null) this.values.delete(key);
    else this.values.set(key, json);
  }
}

class FileStore extends Store {
  constructor(private readonly dir: string) {
    super();
  }

  protected override async read(key: string): Promise<string | null> {
    try {
      return JSON.stringify(JSON.parse(await readFile(this.fileOf(key), 'utf8')).value);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw error;
    }
  }

  protected override async write(key: string, json: string | null): Promise<void> {
    const file = this.fileOf(key);
    if (json === null) return rm(file, { force: true });
    await mkdir(path.dirname(file), { recursive: true });
    // A crash in the middle must leave the old value
    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temp, `{"key":${JSON.stringify(key)},"value":${json}}\n`, 'utf8');
      for (let attempt = 1; ; attempt++) {
        try {
          return await rename(temp, file);
        } catch (error) {
          // Windows refuses while a virus scanner or a backup reads the file
          if (attempt === 5) throw error;
          await new Promise((done) => setTimeout(done, attempt * 20));
        }
      }
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  /** Readable, but two keys never share a file, not even where case does not count. */
  private fileOf(key: string): string {
    const [kind, ...rest] = key.split('/');
    const readable = rest.join('-').replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 40);
    return path.join(this.dir, kind!, `${readable}-${createHash('sha256').update(key).digest('hex').slice(0, 24)}.json`);
  }
}

const open = new Map<string, FileStore>();

/** When every file is written. */
export const storesIdle = async (): Promise<void> => { await Promise.all([...open.values()].map((store) => store.idle())); };

/** The same one for the same folder, so that writes wait for each other. */
export function fileStore(dir: string): Store {
  const key = path.resolve(dir);
  const store = open.get(key) ?? new FileStore(key);
  open.set(key, store);
  return store;
}
