/** Keyboard and pointer state. Keys use `KeyboardEvent.code`, e.g. `KeyW`, `Space`, `ArrowUp`. */
export class Input {
  /** From -1 to 1, with y up, as three.js raycasters expect. */
  readonly pointer = { x: 0, y: 0 };
  /** Pixels the mouse moved since the last frame, with y down. It has no limit while the mouse is captured. */
  readonly movement = { x: 0, y: 0 };
  private element: HTMLElement | null = null;
  private capturing = false;
  private readonly held = new Set<string>();
  private readonly justPressed = new Set<string>();
  private listening: AbortController | null = null;

  /** Is the key held down? */
  key(code: string): boolean {
    return this.held.has(code);
  }

  /** Did the key go down in this frame? */
  pressed(code: string): boolean {
    return this.justPressed.has(code);
  }

  /** -1, 0 or 1 from two opposite keys: `axis('KeyA', 'KeyD')`. */
  axis(negative: string, positive: string): number {
    return Number(this.key(positive)) - Number(this.key(negative));
  }

  /** Is the pointer button held down? 0 is left, 1 middle, 2 right. */
  button(index = 0): boolean {
    return this.key(`Button${index}`);
  }

  clicked(index = 0): boolean {
    return this.pressed(`Button${index}`);
  }

  /** Hide the mouse and keep it inside the game from the next click on. The player gets it back with Esc. */
  captureMouse(): void {
    this.capturing = true;
  }

  releaseMouse(): void {
    this.capturing = false;
    if (this.mouseCaptured) document.exitPointerLock();
  }

  get mouseCaptured(): boolean {
    return this.element !== null && document.pointerLockElement === this.element;
  }

  move(x: number, y: number): void {
    this.movement.x += x;
    this.movement.y += y;
  }

  press(code: string): void {
    if (!this.held.has(code)) this.justPressed.add(code);
    this.held.add(code);
  }

  release(code: string): void {
    this.held.delete(code);
  }

  endFrame(): void {
    this.justPressed.clear();
    this.movement.x = this.movement.y = 0;
  }

  listen(element: HTMLElement): void {
    this.stop();
    this.element = element;
    this.listening = new AbortController();
    const { signal } = this.listening;
    const typing = (e: Event) => e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]');
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || typing(e)) return;
      if (/^(Space|Arrow|Page)/.test(e.code)) e.preventDefault(); // these scroll the page
      this.press(e.code);
    }, { signal });
    window.addEventListener('keyup', (e) => this.release(e.code), { signal });
    window.addEventListener('blur', () => this.held.clear(), { signal });
    element.addEventListener('pointerdown', (e) => {
      if (!this.capturing || this.mouseCaptured) return this.press(`Button${e.button}`);
      // A finger has no mouse to take, and iPhones do not know pointer lock at all
      if (e.pointerType === 'touch') return;
      // This click only takes the mouse. Browsers refuse for a moment after Esc; the next click tries again
      const locked = element.requestPointerLock() as Promise<void> | undefined;
      locked?.catch(() => {});
    }, { signal });
    element.addEventListener('contextmenu', (e) => { if (this.capturing) e.preventDefault(); }, { signal });
    // The keys that were down are not released here once the player has left the game
    document.addEventListener('pointerlockchange', () => { if (!this.mouseCaptured) this.held.clear(); }, { signal });
    window.addEventListener('pointerup', (e) => this.release(`Button${e.button}`), { signal });
    window.addEventListener('pointermove', (e) => {
      this.move(e.movementX, e.movementY);
      if (this.mouseCaptured) return;
      const rect = element.getBoundingClientRect();
      this.pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      this.pointer.y = 1 - ((e.clientY - rect.top) / rect.height) * 2;
    }, { signal });
  }

  stop(): void {
    this.releaseMouse();
    this.element = null;
    this.endFrame();
    this.listening?.abort();
    this.listening = null;
    this.held.clear();
  }
}
