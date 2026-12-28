import type { VideoRenderOptions } from '../../application/ports';

export interface RecorderCallbacks {
  onProgress(info: { progress: number; elapsed: number; frames: number }): void;
  onError(message: string): void;
  onFinish(filename: string): void;
}

function pickMimeType(preferred: 'webm' | 'mp4'): { mimeType: string; ext: string } {
  const candidates = preferred === 'mp4'
    ? ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'];
  if (typeof MediaRecorder !== 'undefined') {
    for (const mimeType of candidates) {
      if (MediaRecorder.isTypeSupported(mimeType)) {
        return { mimeType, ext: mimeType.startsWith('video/mp4') ? 'mp4' : 'webm' };
      }
    }
  }
  return { mimeType: 'video/webm', ext: 'webm' };
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function timestampName(prefix: string, ext: string): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${prefix}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext}`;
}

/** Records a Three.js WebGL canvas in realtime or offline frame-by-frame to a downloadable video file. */
export class VideoRecorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private timer: number | null = null;
  private startedAt = 0;
  private cancelled = false;
  private stopPromise: Promise<void> | null = null;

  get active(): boolean {
    return this.recorder !== null;
  }

  /** Start capturing the live canvas in realtime until `stop()` is called. */
  startRealtime(canvas: HTMLCanvasElement, options: VideoRenderOptions, callbacks: RecorderCallbacks): void {
    if (this.recorder) return;
    if (typeof MediaRecorder === 'undefined' || typeof canvas.captureStream !== 'function') {
      callbacks.onError('This browser does not support canvas video recording.');
      return;
    }
    const { mimeType, ext } = pickMimeType(options.format);
    const stream = canvas.captureStream(options.fps);
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: Math.round((options.bitrateMbps || 12) * 1_000_000),
    });
    this.chunks = [];
    this.cancelled = false;
    this.startedAt = performance.now();
    this.recorder = recorder;

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };

    this.stopPromise = new Promise<void>((resolve) => {
      recorder.onstop = () => {
        if (this.timer !== null) {
          window.clearInterval(this.timer);
          this.timer = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(this.chunks, { type: mimeType });
        this.chunks = [];
        this.recorder = null;
        this.stopPromise = null;
        if (!this.cancelled && blob.size > 0) {
          const filename = timestampName('creeper-cinema', ext);
          downloadBlob(blob, filename);
          callbacks.onFinish(filename);
        }
        resolve();
      };
    });

    recorder.start(250);
    this.timer = window.setInterval(() => {
      const elapsed = (performance.now() - this.startedAt) / 1000;
      callbacks.onProgress({ progress: 0, elapsed, frames: Math.round(elapsed * options.fps) });
    }, 200);
  }

  /** Deterministically step and render every frame of a timeline/replay into a smooth video file. */
  async renderOffline(
    sourceCanvas: HTMLCanvasElement,
    duration: number,
    options: VideoRenderOptions,
    renderFrame: (time: number) => void,
    callbacks: RecorderCallbacks,
  ): Promise<void> {
    if (this.recorder) return;
    if (typeof MediaRecorder === 'undefined') {
      callbacks.onError('This browser does not support video encoding.');
      return;
    }

    const totalFrames = Math.max(1, Math.ceil(duration * options.fps));
    const stage = document.createElement('canvas');
    stage.width = options.width;
    stage.height = options.height;
    const ctx = stage.getContext('2d');
    if (!ctx) {
      callbacks.onError('Could not create 2D capture surface.');
      return;
    }

    const { mimeType, ext } = pickMimeType(options.format);
    const stream = stage.captureStream(options.fps);
    const videoTrack = stream.getVideoTracks()[0] as (MediaStreamTrack & { requestFrame?: () => void }) | undefined;
    const recorder = new MediaRecorder(stream, {
      mimeType,
      videoBitsPerSecond: Math.round((options.bitrateMbps || 16) * 1_000_000),
    });

    this.chunks = [];
    this.cancelled = false;
    this.recorder = recorder;

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) this.chunks.push(e.data);
    };

    const done = new Promise<void>((resolve) => {
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(this.chunks, { type: mimeType });
        this.chunks = [];
        this.recorder = null;
        this.stopPromise = null;
        if (!this.cancelled && blob.size > 0) {
          const filename = timestampName('creeper-movie', ext);
          downloadBlob(blob, filename);
          callbacks.onFinish(filename);
        }
        resolve();
      };
    });
    this.stopPromise = done;

    recorder.start();
    const frameIntervalMs = Math.max(8, Math.round(1000 / options.fps));

    for (let i = 0; i < totalFrames; i++) {
      if (this.cancelled) break;
      const t = Math.min(duration, i / options.fps);
      renderFrame(t);
      ctx.clearRect(0, 0, stage.width, stage.height);
      ctx.drawImage(sourceCanvas, 0, 0, stage.width, stage.height);
      videoTrack?.requestFrame?.();
      callbacks.onProgress({ progress: (i + 1) / totalFrames, elapsed: t, frames: i + 1 });
      // Yield to the browser encoder so frame timestamps advance smoothly
      await new Promise<void>((r) => setTimeout(r, frameIntervalMs));
    }

    if (recorder.state !== 'inactive') recorder.stop();
    await done;
  }

  async stop(cancel = false): Promise<void> {
    this.cancelled = cancel;
    if (this.recorder && this.recorder.state !== 'inactive') {
      this.recorder.stop();
    }
    await this.stopPromise;
  }
}
