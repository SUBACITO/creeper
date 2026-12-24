export interface ReadableStore<T> {
  getState(): T;
  subscribe(listener: () => void): () => void;
}

export class Store<T extends object> implements ReadableStore<T> {
  private listeners = new Set<() => void>();

  constructor(private state: T) {}

  getState = (): T => this.state;

  set(patch: Partial<T>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of [...this.listeners]) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
}
