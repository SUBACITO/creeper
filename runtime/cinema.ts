import { MathUtils, Quaternion, Vector3, type Object3D, type PerspectiveCamera } from 'three';
import { applyCameraPose, blendCameraPose, computeCameraPose, type CameraOverride } from './camera';

/** Component of a scene file that plays a multi-track Cinema sequence (cutscene). */
export const CINEMA = 'Cinema';

type Easing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'step';
type Vec3 = readonly [number, number, number];

interface CameraClip {
  readonly id?: string;
  readonly start: number;
  readonly end: number;
  readonly cameraPath: string;
  readonly blendDuration?: number;
  readonly easing?: Easing;
}

interface TransformKey {
  readonly time: number;
  readonly position?: Vec3;
  readonly rotation?: Vec3;
  readonly scale?: Vec3;
  readonly easing?: Easing;
}

interface LensKey {
  readonly time: number;
  readonly fov?: number;
  readonly shake?: number;
  readonly dollyPosition?: number;
  readonly easing?: Easing;
}

interface AnimatorClip {
  readonly id?: string;
  readonly start: number;
  readonly end: number;
  readonly state: string;
  readonly fade?: number;
}

interface AudioClip {
  readonly id?: string;
  readonly start: number;
  readonly end: number;
  readonly assetUrl: string;
  readonly volume?: number;
}

interface TimeScaleKey {
  readonly time: number;
  readonly value: number;
  readonly easing?: Easing;
}

interface VisibilityKey {
  readonly time: number;
  readonly visible: boolean;
}

type Track =
  | { readonly kind: 'camera'; readonly muted?: boolean; readonly clips?: readonly CameraClip[] }
  | { readonly kind: 'transform'; readonly muted?: boolean; readonly targetPath?: string; readonly keyframes?: readonly TransformKey[] }
  | { readonly kind: 'lens'; readonly muted?: boolean; readonly targetPath?: string; readonly keyframes?: readonly LensKey[] }
  | { readonly kind: 'animator'; readonly muted?: boolean; readonly targetPath?: string; readonly clips?: readonly AnimatorClip[] }
  | { readonly kind: 'audio'; readonly muted?: boolean; readonly clips?: readonly AudioClip[] }
  | { readonly kind: 'timeScale'; readonly muted?: boolean; readonly keyframes?: readonly TimeScaleKey[] }
  | { readonly kind: 'visibility'; readonly muted?: boolean; readonly targetPath?: string; readonly keyframes?: readonly VisibilityKey[] };

interface SequenceData {
  readonly duration?: number;
  readonly fps?: number;
  readonly tracks?: readonly Track[];
}

export interface CinemaHost {
  readonly camera: PerspectiveCamera;
  find(path: string): Object3D | null;
  playAnimator?(object: Object3D, state: string, fade: number): void;
  playSound?(url: string, volume: number): void;
  setTimeScale?(value: number): void;
}

const posA = new Vector3();
const quatA = new Quaternion();
const posB = new Vector3();
const quatB = new Quaternion();

function ease(t: number, mode?: Easing): number {
  const x = Math.min(1, Math.max(0, t));
  switch (mode) {
    case 'easeIn': return x * x * x;
    case 'easeOut': return 1 - (1 - x) ** 3;
    case 'easeInOut': return x < 0.5 ? 4 * x * x * x : 1 - ((-2 * x + 2) ** 3) / 2;
    case 'step': return x >= 1 ? 1 : 0;
    default: return x;
  }
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function sampleNum<K extends { readonly time: number; readonly easing?: Easing }>(
  keys: readonly K[],
  time: number,
  pick: (k: K) => number | undefined,
): number | undefined {
  const valid = keys.filter((k) => pick(k) !== undefined);
  if (!valid.length) return undefined;
  if (time <= valid[0]!.time) return pick(valid[0]!);
  if (time >= valid.at(-1)!.time) return pick(valid.at(-1)!);
  for (let i = 0; i < valid.length - 1; i++) {
    const a = valid[i]!;
    const b = valid[i + 1]!;
    if (time >= a.time && time <= b.time) {
      const span = b.time - a.time;
      const u = span > 1e-6 ? ease((time - a.time) / span, a.easing) : 1;
      return lerp(pick(a)!, pick(b)!, u);
    }
  }
  return pick(valid.at(-1)!);
}

function sampleVec<K extends { readonly time: number; readonly easing?: Easing }>(
  keys: readonly K[],
  time: number,
  pick: (k: K) => Vec3 | undefined,
): [number, number, number] | undefined {
  const valid = keys.filter((k) => pick(k) !== undefined);
  if (!valid.length) return undefined;
  if (time <= valid[0]!.time) {
    const v = pick(valid[0]!)!;
    return [v[0], v[1], v[2]];
  }
  if (time >= valid.at(-1)!.time) {
    const v = pick(valid.at(-1)!)!;
    return [v[0], v[1], v[2]];
  }
  for (let i = 0; i < valid.length - 1; i++) {
    const a = valid[i]!;
    const b = valid[i + 1]!;
    if (time >= a.time && time <= b.time) {
      const span = b.time - a.time;
      const u = span > 1e-6 ? ease((time - a.time) / span, a.easing) : 1;
      const va = pick(a)!;
      const vb = pick(b)!;
      return [lerp(va[0], vb[0], u), lerp(va[1], vb[1], u), lerp(va[2], vb[2], u)];
    }
  }
  return undefined;
}

/** Runs a Cinema sequence in a game: camera cuts & blends, transform/lens keyframes, animator/audio cues, slow-mo. */
export class CinemaPlayer {
  enabled = true;
  loop = false;
  speed = 1;
  aspect: string;
  /** Seconds from the start of the sequence. */
  time = 0;
  readonly duration: number;
  readonly fps: number;
  /** Called once each time a non-looping sequence reaches its end. */
  onComplete?: () => void;

  private _playing = false;
  private readonly tracks: readonly Track[];
  private readonly triggeredAnim = new Set<string>();
  private readonly triggeredAudio = new Set<string>();
  private readonly lensOverrides = new Map<string, CameraOverride>();
  private _controlsCamera = false;

  /** @internal */
  constructor(data: unknown) {
    const rec = (data ?? {}) as Record<string, unknown>;
    this.enabled = rec.enabled !== false;
    this.loop = rec.loop === true;
    this.aspect = typeof rec.aspect === 'string' ? rec.aspect : '2.39:1';
    const seq = (rec.sequence ?? {}) as SequenceData;
    this.duration = typeof seq.duration === 'number' && seq.duration > 0 ? seq.duration : 10;
    this.fps = typeof seq.fps === 'number' && seq.fps > 0 ? seq.fps : 30;
    this.tracks = Array.isArray(seq.tracks) ? seq.tracks : [];
    if (this.enabled && rec.autoPlay === true) this._playing = true;
  }

  get playing(): boolean {
    return this._playing;
  }

  /** True when the last evaluation drove the scene camera via a Camera Cut track. */
  get controlsCamera(): boolean {
    return this._controlsCamera;
  }

  play(): void {
    if (this.time >= this.duration) this.time = 0;
    this._playing = true;
  }

  pause(): void {
    this._playing = false;
  }

  stop(): void {
    this._playing = false;
    this.time = 0;
    this.triggeredAnim.clear();
    this.triggeredAudio.clear();
    this._controlsCamera = false;
  }

  seek(time: number, host?: CinemaHost): void {
    const next = Math.min(this.duration, Math.max(0, time));
    if (next < this.time) {
      this.triggeredAnim.clear();
      this.triggeredAudio.clear();
    }
    this.time = next;
    if (host) this.apply(host, 0);
  }

  /** @internal Advance the sequence by `dt` (unscaled seconds) and apply it to the scene. */
  update(dt: number, host: CinemaHost): boolean {
    if (!this.enabled || !this._playing) {
      this._controlsCamera = false;
      return false;
    }
    this.time += dt * this.speed;
    if (this.time >= this.duration) {
      if (this.loop) {
        this.time = this.time % this.duration;
        this.triggeredAnim.clear();
        this.triggeredAudio.clear();
      } else {
        this.time = this.duration;
        this._playing = false;
        this.apply(host, dt);
        this.onComplete?.();
        return this._controlsCamera;
      }
    }
    this.apply(host, dt);
    return this._controlsCamera;
  }

  /** @internal Apply all tracks at `this.time` to `host`. */
  apply(host: CinemaHost, dt: number): void {
    const t = this.time;
    this.lensOverrides.clear();
    this._controlsCamera = false;

    // Pass 1: Transforms, Visibility, Lens overrides, TimeScale, Animator, Audio
    let activeCam: { clip: CameraClip; prev: CameraClip | null } | null = null;

    for (const track of this.tracks) {
      if (track.muted) continue;
      switch (track.kind) {
        case 'transform': {
          if (!track.targetPath || !track.keyframes?.length) break;
          const target = host.find(track.targetPath);
          if (!target) break;
          const pos = sampleVec(track.keyframes, t, (k) => k.position);
          const rot = sampleVec(track.keyframes, t, (k) => k.rotation);
          const scl = sampleVec(track.keyframes, t, (k) => k.scale);
          if (pos) target.position.set(pos[0], pos[1], pos[2]);
          if (rot) target.rotation.set(MathUtils.degToRad(rot[0]), MathUtils.degToRad(rot[1]), MathUtils.degToRad(rot[2]), 'XYZ');
          if (scl) target.scale.set(scl[0], scl[1], scl[2]);
          break;
        }
        case 'visibility': {
          if (!track.targetPath || !track.keyframes?.length) break;
          const target = host.find(track.targetPath);
          if (!target) break;
          let vis = track.keyframes[0]!.visible;
          for (const kf of track.keyframes) {
            if (kf.time <= t) vis = kf.visible;
            else break;
          }
          target.visible = vis;
          break;
        }
        case 'lens': {
          if (!track.targetPath || !track.keyframes?.length) break;
          const fov = sampleNum(track.keyframes, t, (k) => k.fov);
          const shake = sampleNum(track.keyframes, t, (k) => k.shake);
          const dollyPosition = sampleNum(track.keyframes, t, (k) => k.dollyPosition);
          this.lensOverrides.set(track.targetPath, { fov, shake, dollyPosition });
          break;
        }
        case 'timeScale': {
          if (!track.keyframes?.length) break;
          const val = sampleNum(track.keyframes, t, (k) => k.value);
          if (val !== undefined) host.setTimeScale?.(val);
          break;
        }
        case 'animator': {
          if (!track.targetPath || !track.clips?.length || !host.playAnimator) break;
          const target = host.find(track.targetPath);
          if (!target) break;
          for (const clip of track.clips) {
            const key = clip.id ?? `${track.targetPath}:${clip.start}:${clip.state}`;
            if (t >= clip.start && t <= clip.end && clip.state && !this.triggeredAnim.has(key)) {
              this.triggeredAnim.add(key);
              host.playAnimator(target, clip.state, clip.fade ?? 0.2);
            }
          }
          break;
        }
        case 'audio': {
          if (!track.clips?.length || !host.playSound) break;
          for (const clip of track.clips) {
            const key = clip.id ?? `${clip.start}:${clip.assetUrl}`;
            if (t >= clip.start && t <= clip.end && clip.assetUrl && !this.triggeredAudio.has(key)) {
              this.triggeredAudio.add(key);
              host.playSound(clip.assetUrl, clip.volume ?? 1);
            }
          }
          break;
        }
        case 'camera': {
          const clips = track.clips ?? [];
          for (let i = 0; i < clips.length; i++) {
            const clip = clips[i]!;
            if (t >= clip.start && t <= clip.end && clip.cameraPath) {
              activeCam = { clip, prev: i > 0 ? clips[i - 1]! : null };
            }
          }
          break;
        }
      }
    }

    // Pass 2: Camera Cut & Cross-Camera Blending (after transforms & lens overrides are applied)
    if (activeCam) {
      const { clip, prev } = activeCam;
      const toObj = host.find(clip.cameraPath);
      if (toObj) {
        const toLens = computeCameraPose(toObj, toObj.userData.camera, posB, quatB, {
          find: (p) => host.find(p),
          dt,
          time: t,
          override: this.lensOverrides.get(clip.cameraPath),
        });
        const blend = clip.blendDuration ?? 0;
        const fromObj = prev && prev.cameraPath && blend > 0 && t < clip.start + blend ? host.find(prev.cameraPath) : null;
        if (fromObj) {
          const fromLens = computeCameraPose(fromObj, fromObj.userData.camera, posA, quatA, {
            find: (p) => host.find(p),
            dt,
            time: t,
            override: this.lensOverrides.get(prev!.cameraPath),
          });
          const alpha = ease((t - clip.start) / blend, clip.easing);
          blendCameraPose(host.camera, posA, quatA, fromLens, posB, quatB, toLens, alpha);
        } else {
          applyCameraPose(host.camera, posB, quatB, toLens);
        }
        this._controlsCamera = true;
      }
    }
  }
}
