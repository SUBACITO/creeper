export interface FrameRate {
  /** Frames per second, or null while nothing is being drawn. */
  readonly fps: number | null;
  /** Average time the page works on a frame, in milliseconds. */
  readonly frameMs: number;
  /** The part of it spent on drawing. */
  readonly renderMs: number;
}

const PUBLISH_MS = 500;
/** A longer pause than this means drawing had stopped, unless it was meant to go on. */
const PAUSE_MS = 250;
const IDLE_MS = 1000;

/** Measures speed while frames are drawn. The viewport draws only when something changes. */
export class FrameMeter {
  private windowStart = 0;
  private last = -Infinity;
  private frames = 0;
  private work = 0;
  private render = 0;
  private continuing = false;
  private idle: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly publish: (rate: FrameRate) => void) {}

  /** `continues`: another frame follows right after this one. */
  frame(time: number, workMs: number, renderMs: number, continues: boolean): void {
    const resumed = !this.continuing && time - this.last > PAUSE_MS;
    this.last = time;
    this.continuing = continues;
    if (resumed) this.restart(time);
    else {
      this.frames++;
      this.work += workMs;
      this.render += renderMs;
      const elapsed = time - this.windowStart;
      if (elapsed >= PUBLISH_MS) {
        this.publish({ fps: this.frames * 1000 / elapsed, frameMs: this.work / this.frames, renderMs: this.render / this.frames });
        this.restart(time);
      }
    }
    clearTimeout(this.idle);
    this.idle = setTimeout(() => this.publish({ fps: null, frameMs: 0, renderMs: 0 }), IDLE_MS);
  }

  private restart(time: number): void {
    this.windowStart = time;
    this.frames = 0;
    this.work = 0;
    this.render = 0;
  }
}
