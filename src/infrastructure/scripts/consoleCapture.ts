import type { LogEntry } from '../../application/editorState';

export type ScriptMessage = Pick<LogEntry, 'level' | 'message'>;

const LEVELS = { log: 'info', info: 'info', debug: 'info', warn: 'warning', error: 'error' } as const;
type Method = keyof typeof LEVELS;
const METHODS = Object.keys(LEVELS) as Method[];

const FLUSH_MS = 100;
const MAX_ITEMS = 20;

/** Copies what is written to `console` to a listener while a game runs. */
export class ConsoleCapture {
  private readonly native = Object.fromEntries(METHODS.map((name) => [name, console[name]])) as Pick<Console, Method>;
  private pending: ScriptMessage[] = [];
  private timer: ReturnType<typeof setTimeout> | undefined;

  /** `listener` gets messages in batches: a script may log on every frame. */
  constructor(private readonly listener: (messages: readonly ScriptMessage[]) => void) {
    for (const name of METHODS) {
      console[name] = (...values: unknown[]) => {
        this.native[name](...values);
        this.pending.push({ level: LEVELS[name], message: values.map((value) => formatValue(value)).join(' ') });
        this.timer ??= setTimeout(() => this.flush(), FLUSH_MS);
      };
    }
  }

  /** Write an error only to the browser's console, with its stack. */
  nativeError(message: string, error: unknown): void {
    this.native.error(message, error);
  }

  flush(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const messages = this.pending;
    this.pending = [];
    if (messages.length) this.listener(messages);
  }

  stop(): void {
    Object.assign(console, this.native);
    this.flush();
  }
}

const round = (value: number) => String(Math.round(value * 1000) / 1000);

/** Short text for a logged value. Three.js objects refer to the whole scene, so they are only named. */
export function formatValue(value: unknown, depth = 0): string {
  if (typeof value === 'string') return depth ? JSON.stringify(value) : value;
  if (typeof value === 'function') return `[function ${value.name}]`;
  if (typeof value !== 'object' || value === null) return String(value);
  if (value instanceof Error) return `${value.name}: ${value.message}`;
  const type = value.constructor?.name ?? 'Object';
  const fields = value as Record<string, unknown>;
  if (fields.isObject3D) return `${String(fields.type)} "${String(fields.name)}"`;
  const numbers = ['x', 'y', 'z', 'w'].map((axis) => fields[axis]).filter((n) => typeof n === 'number');
  if (numbers.length >= 2 && type !== 'Object') return `${type}(${numbers.map(round).join(', ')})`;
  if (depth >= 2) return Array.isArray(value) ? '[…]' : `${type} {…}`;
  const list = (items: string[], total: number) => [...items, ...(total > MAX_ITEMS ? ['…'] : [])].join(', ');
  if (Array.isArray(value)) return `[${list(value.slice(0, MAX_ITEMS).map((item) => formatValue(item, depth + 1)), value.length)}]`;
  const keys = Object.keys(value);
  const text = list(keys.slice(0, MAX_ITEMS).map((key) => `${key}: ${formatValue(fields[key], depth + 1)}`), keys.length);
  return `${type === 'Object' ? '' : `${type} `}{ ${text} }`;
}
