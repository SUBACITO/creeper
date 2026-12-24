import { AudioListener, type Object3D } from 'three';

export interface AudioLevels {
  /** Loudness in dB, from -80 for silence. */
  readonly audioLevel: number;
  /** Part of the sound that is too loud and gets cut off, 0 to 1. */
  readonly audioClipping: number;
  /** Whether a sound system runs. The browser does not tell how much work it is. */
  readonly audioRunning: boolean;
}

export const SILENCE: AudioLevels = { audioLevel: -80, audioClipping: 0, audioRunning: false };

export function levelsOf(samples: Float32Array): Omit<AudioLevels, 'audioRunning'> {
  let sum = 0;
  let clipped = 0;
  for (const sample of samples) {
    sum += sample * sample;
    if (Math.abs(sample) >= 1) clipped++;
  }
  return { audioLevel: Math.max(-80, 10 * Math.log10(sum / samples.length)), audioClipping: clipped / samples.length };
}

/** Listens to the `AudioListener` a script created. */
export class AudioMeter {
  private listener: AudioListener | null = null;
  private analyser: AnalyserNode | null = null;
  private samples = new Float32Array(0);

  read(roots: readonly Object3D[]): AudioLevels {
    let listener: AudioListener | null = null;
    for (const root of roots) root.traverse((node) => { if (node instanceof AudioListener) listener ??= node; });
    if (listener !== this.listener) this.connect(listener);
    if (!this.analyser) return SILENCE;
    this.analyser.getFloatTimeDomainData(this.samples);
    return { ...levelsOf(this.samples), audioRunning: this.analyser.context.state === 'running' };
  }

  stop(): void {
    this.connect(null);
  }

  private connect(listener: AudioListener | null): void {
    if (this.listener && this.analyser) this.listener.gain.disconnect(this.analyser);
    this.listener = listener;
    this.analyser = listener ? listener.context.createAnalyser() : null;
    if (!listener || !this.analyser) return;
    this.samples = new Float32Array(this.analyser.fftSize);
    listener.gain.connect(this.analyser); // an extra branch; what is heard does not change
  }
}
