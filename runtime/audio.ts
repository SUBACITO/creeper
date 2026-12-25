import { Audio, AudioListener, AudioLoader, Object3D, PositionalAudio, type Vector3 } from 'three';

/** Component of a scene file that plays a sound. */
export const AUDIO_SOURCE = 'AudioSource';

export type LoadSound = (url: string) => Promise<AudioBuffer>;

export interface PlayOptions {
  /** 0 to 1. */
  readonly volume?: number;
  /** Where it comes from. Without it the sound is equally loud everywhere. */
  readonly position?: Vector3;
  /** Distance from which it can no longer be heard. */
  readonly range?: number;
}

const number = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

type AnyAudio = Audio<GainNode | PannerNode>;

function create(listener: AudioListener, spatial: boolean, range: number): AnyAudio {
  if (!spatial) return new Audio(listener) as AnyAudio;
  const audio = new PositionalAudio(listener);
  audio.setDistanceModel('linear');
  audio.setRefDistance(Math.min(1, range / 2));
  audio.setMaxDistance(range);
  return audio as AnyAudio;
}

/** The sound of an Audio Source. */
export class Sound {
  /** Play as soon as the file is there. */
  private wanted = false;
  private ready = false;

  /** @internal */
  constructor(private readonly audio: AnyAudio) {}

  get playing(): boolean {
    return this.ready ? this.audio.isPlaying : this.wanted;
  }

  get volume(): number {
    return this.audio.getVolume();
  }

  set volume(value: number) {
    this.audio.setVolume(value);
  }

  /** 1 is normal, 2 twice as fast and an octave higher. */
  get pitch(): number {
    return this.audio.getPlaybackRate();
  }

  set pitch(value: number) {
    this.audio.setPlaybackRate(value);
  }

  /** From the beginning, or from where it was paused. */
  play(): void {
    this.wanted = true;
    if (!this.ready) return;
    if (this.audio.isPlaying) this.audio.stop();
    this.audio.play();
  }

  pause(): void {
    this.wanted = false;
    if (this.playing) this.audio.pause();
  }

  stop(): void {
    this.wanted = false;
    if (this.ready) this.audio.stop();
  }

  /** @internal */
  fill(buffer: AudioBuffer): void {
    this.audio.setBuffer(buffer);
    this.ready = true;
    if (this.wanted) this.play();
  }

  /** @internal */
  dispose(): void {
    this.stop();
    if (this.audio.source) this.audio.disconnect();
    this.audio.removeFromParent();
  }
}

/** Everything that is heard in a game. */
export class Sounds {
  private listener: AudioListener | null = null;
  private readonly sources = new Map<Object3D, Sound>();
  private readonly once = new Set<Sound>();
  private readonly waiting = new AbortController();
  private loudness = 1;
  private readonly files = new Map<string, Promise<AudioBuffer>>();

  constructor(
    private readonly camera: Object3D,
    private readonly root: Object3D,
    private readonly load: LoadSound = (url) => new AudioLoader().loadAsync(url),
    private readonly report: (message: string, error: unknown) => void,
  ) {}

  /** Of the whole game, 0 to 1. */
  get volume(): number {
    return this.loudness;
  }

  set volume(value: number) {
    this.loudness = value;
    this.listener?.setMasterVolume(value);
  }

  of(object: Object3D): Sound | null {
    return this.sources.get(object) ?? null;
  }

  add(object: Object3D, data: unknown): void {
    const values = (data ?? {}) as Record<string, unknown>;
    if (values.enabled === false || this.sources.has(object)) return;
    const audio = create(this.ears(), values.spatial !== false, Math.max(number(values.range, 20), 0.1));
    audio.setLoop(values.loop === true);
    audio.setVolume(number(values.volume, 1));
    audio.setPlaybackRate(Math.max(number(values.pitch, 1), 0.01));
    object.add(audio);
    const sound = new Sound(audio);
    this.sources.set(object, sound);
    if (values.playOnStart !== false) sound.play();
    if (typeof values.clip === 'string' && values.clip) void this.fill(sound, values.clip, () => this.sources.get(object) === sound);
  }

  play(url: string, { volume = 1, position, range = 20 }: PlayOptions): void {
    const audio = create(this.ears(), position !== undefined, range);
    audio.setVolume(volume);
    if (position) audio.position.copy(position);
    const sound = new Sound(audio);
    this.once.add(sound);
    this.root.add(audio);
    const ended = audio.onEnded.bind(audio);
    audio.onEnded = () => {
      ended();
      if (this.once.delete(sound)) sound.dispose();
    };
    sound.play();
    void this.fill(sound, url, () => this.once.has(sound));
  }

  remove(objects: ReadonlySet<Object3D>): void {
    for (const [object, sound] of [...this.sources]) {
      if (!objects.has(object)) continue;
      this.sources.delete(object);
      sound.dispose();
    }
  }

  /** Silence, but ready for the next scene. */
  clear(): void {
    const all = [...this.sources.values(), ...this.once];
    this.sources.clear();
    this.once.clear();
    for (const sound of all) sound.dispose();
  }

  dispose(): void {
    this.clear();
    this.waiting.abort();
    this.listener?.removeFromParent();
    this.listener = null;
  }

  private async fill(sound: Sound, url: string, isUsed: () => boolean): Promise<void> {
    try {
      let file = this.files.get(url);
      if (!file) {
        this.files.set(url, file = this.load(url));
        file.catch(() => this.files.delete(url)); // allow another try
      }
      const buffer = await file;
      if (isUsed()) sound.fill(buffer);
    } catch (error) {
      this.report(`Could not load the sound ${url}: ${error instanceof Error ? error.message : 'the file cannot be read'}`, error);
    }
  }

  private ears(): AudioListener {
    if (this.listener) return this.listener;
    const listener = new AudioListener();
    listener.setMasterVolume(this.loudness);
    this.camera.add(listener);
    this.listener = listener;
    // Browsers keep a page silent until the player does something
    const { context } = listener;
    if (context.state === 'suspended') {
      const wake = () => void context.resume().catch(() => {});
      for (const event of ['pointerdown', 'keydown'] as const) window.addEventListener(event, wake, { signal: this.waiting.signal, capture: true });
    }
    return listener;
  }
}
