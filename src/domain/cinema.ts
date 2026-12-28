import { isJsonObject, type Json, type JsonObject } from './json';
import type { ComponentSchema } from './schema';
import type { Vec3 } from './transform';

export const CINEMA_COMPONENT = 'Cinema';
export const DOLLY_TRACK_COMPONENT = 'DollyTrack';

export const LENS_PRESETS = ['Custom', '24mm', '35mm', '50mm', '85mm', '135mm'] as const;
export type LensPreset = (typeof LENS_PRESETS)[number];

export const ASPECT_RATIOS = ['Free', '16:9', '2.39:1', '21:9', '4:3', '1:1'] as const;
export type AspectRatioPreset = (typeof ASPECT_RATIOS)[number];

export const EASING_MODES = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'step'] as const;
export type EasingMode = (typeof EASING_MODES)[number];

export const TRACK_KINDS = ['camera', 'transform', 'lens', 'animator', 'audio', 'timeScale', 'visibility'] as const;
export type TrackKind = (typeof TRACK_KINDS)[number];

export const CINEMA_SCHEMA: ComponentSchema = {
  label: 'Cinema',
  fields: {
    enabled: { type: 'boolean', label: 'Enabled', default: true },
    autoPlay: { type: 'boolean', label: 'Play on start', default: true },
    loop: { type: 'boolean', label: 'Loop', default: false },
    aspect: { type: 'select', label: 'Letterbox', default: '2.39:1', options: ASPECT_RATIOS },
  },
};

export const DOLLY_TRACK_SCHEMA: ComponentSchema = {
  label: 'Dolly Track',
  gizmo: 'dolly',
  fields: {
    enabled: { type: 'boolean', label: 'Enabled', default: true },
    closed: { type: 'boolean', label: 'Closed loop', default: false },
  },
};

export const DEFAULT_WAYPOINTS: readonly Vec3[] = [
  [-4, 1.5, 4],
  [-1.5, 2, 1.5],
  [1.5, 2, 1.5],
  [4, 1.5, 4],
];

/** Convert a 35mm full-frame focal length preset to vertical FOV in degrees. */
export function lensToFov(lens: string, customFov: number): number {
  const mm = Number.parseFloat(lens);
  if (!Number.isFinite(mm) || mm <= 0) return customFov;
  // Standard 35mm full-frame sensor height is 24mm
  return (2 * Math.atan(24 / (2 * mm)) * 180) / Math.PI;
}

/** Numeric width/height ratio for a letterbox preset, or null for Free. */
export function aspectRatioValue(aspect: string): number | null {
  switch (aspect) {
    case '16:9': return 16 / 9;
    case '2.39:1': return 2.39;
    case '21:9': return 21 / 9;
    case '4:3': return 4 / 3;
    case '1:1': return 1;
    default: return null;
  }
}

export function applyEasing(t: number, mode: EasingMode): number {
  const x = Math.min(1, Math.max(0, t));
  switch (mode) {
    case 'easeIn': return x * x * x;
    case 'easeOut': return 1 - (1 - x) ** 3;
    case 'easeInOut': return x < 0.5 ? 4 * x * x * x : 1 - ((-2 * x + 2) ** 3) / 2;
    case 'step': return x >= 1 ? 1 : 0;
    default: return x;
  }
}

// --- Dolly Track Waypoints & Catmull-Rom Spline ----------------------------

export function readWaypoints(data: Json | undefined): Vec3[] {
  const raw = isJsonObject(data) && Array.isArray(data.waypoints) ? data.waypoints : null;
  if (!raw || raw.length < 2) return DEFAULT_WAYPOINTS.map((p) => [...p] as Vec3);
  const points: Vec3[] = [];
  for (const item of raw) {
    if (Array.isArray(item) && item.length >= 3) {
      const [x, y, z] = item;
      if (typeof x === 'number' && typeof y === 'number' && typeof z === 'number') {
        points.push([x, y, z]);
      }
    }
  }
  return points.length >= 2 ? points : DEFAULT_WAYPOINTS.map((p) => [...p] as Vec3);
}

export const writeWaypoints = (waypoints: readonly Vec3[]): Json => waypoints as unknown as Json;

/** Evaluate a Catmull-Rom spline at normalized parameter t in [0, 1]. */
export function sampleCatmullRom(points: readonly Vec3[], t: number, closed = false): Vec3 {
  const n = points.length;
  if (n === 0) return [0, 0, 0];
  if (n === 1) return points[0]!;
  const clamped = closed ? ((t % 1) + 1) % 1 : Math.min(1, Math.max(0, t));
  const segments = closed ? n : n - 1;
  const scaled = clamped * segments;
  const seg = Math.min(Math.floor(scaled), segments - 1);
  const u = scaled - seg;

  const at = (i: number): Vec3 => {
    if (closed) return points[((i % n) + n) % n]!;
    return points[Math.min(n - 1, Math.max(0, i))]!;
  };

  const p0 = at(seg - 1);
  const p1 = at(seg);
  const p2 = at(seg + 1);
  const p3 = at(seg + 2);
  const u2 = u * u;
  const u3 = u2 * u;

  const axis = (k: 0 | 1 | 2) =>
    0.5 * (
      2 * p1[k]
      + (-p0[k] + p2[k]) * u
      + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * u2
      + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * u3
    );
  return [axis(0), axis(1), axis(2)];
}

// --- Cinema Sequence Data Model --------------------------------------------

export interface CameraCutClip {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly cameraPath: string;
  /** Seconds to smoothly blend from the previous camera. 0 = hard cut. */
  readonly blendDuration: number;
  readonly easing: EasingMode;
}

export interface TransformKeyframe {
  readonly time: number;
  readonly position?: Vec3;
  readonly rotation?: Vec3;
  readonly scale?: Vec3;
  readonly easing: EasingMode;
}

export interface LensKeyframe {
  readonly time: number;
  readonly fov?: number;
  readonly shake?: number;
  readonly dollyPosition?: number;
  readonly easing: EasingMode;
}

export interface AnimatorClip {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly state: string;
  readonly fade: number;
}

export interface AudioClip {
  readonly id: string;
  readonly start: number;
  readonly end: number;
  readonly assetUrl: string;
  readonly volume: number;
}

export interface TimeScaleKeyframe {
  readonly time: number;
  readonly value: number;
  readonly easing: EasingMode;
}

export interface VisibilityKeyframe {
  readonly time: number;
  readonly visible: boolean;
}

interface TrackBase {
  readonly id: string;
  readonly name: string;
  readonly muted: boolean;
}

export type CinemaTrack =
  | (TrackBase & { readonly kind: 'camera'; readonly clips: readonly CameraCutClip[] })
  | (TrackBase & { readonly kind: 'transform'; readonly targetPath: string; readonly keyframes: readonly TransformKeyframe[] })
  | (TrackBase & { readonly kind: 'lens'; readonly targetPath: string; readonly keyframes: readonly LensKeyframe[] })
  | (TrackBase & { readonly kind: 'animator'; readonly targetPath: string; readonly clips: readonly AnimatorClip[] })
  | (TrackBase & { readonly kind: 'audio'; readonly clips: readonly AudioClip[] })
  | (TrackBase & { readonly kind: 'timeScale'; readonly keyframes: readonly TimeScaleKeyframe[] })
  | (TrackBase & { readonly kind: 'visibility'; readonly targetPath: string; readonly keyframes: readonly VisibilityKeyframe[] });

export interface CinemaSequence {
  readonly duration: number;
  readonly fps: number;
  readonly tracks: readonly CinemaTrack[];
}

// --- Serialization ---------------------------------------------------------

const list = (value: Json | undefined): JsonObject[] => (Array.isArray(value) ? (value as readonly Json[]).filter(isJsonObject) : []);
const str = (value: Json | undefined, fallback = ''): string => (typeof value === 'string' ? value : fallback);
const num = (value: Json | undefined, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const ease = (value: Json | undefined): EasingMode => (EASING_MODES.includes(value as EasingMode) ? (value as EasingMode) : 'easeInOut');
const vec3 = (value: Json | undefined): Vec3 | undefined => {
  if (!Array.isArray(value) || value.length < 3) return undefined;
  const [x, y, z] = value;
  return typeof x === 'number' && typeof y === 'number' && typeof z === 'number' ? [x, y, z] : undefined;
};

let uidCounter = 1;
export const nextCinemaId = (prefix = 'c'): string => `${prefix}_${Date.now().toString(36)}_${(uidCounter++).toString(36)}`;

export function readSequence(data: Json | undefined): CinemaSequence {
  const source = isJsonObject(data) && isJsonObject(data.sequence) ? data.sequence : {};
  const duration = Math.max(1, num(source.duration, 10));
  const fps = [24, 30, 60].includes(num(source.fps, 30)) ? num(source.fps, 30) : 30;
  const tracks: CinemaTrack[] = list(source.tracks).flatMap((t, i): CinemaTrack[] => {
    const base: TrackBase = {
      id: str(t.id, `track_${i + 1}`),
      name: str(t.name, `Track ${i + 1}`),
      muted: t.muted === true,
    };
    switch (t.kind) {
      case 'camera':
        return [{
          ...base,
          kind: 'camera',
          clips: list(t.clips).map((c, ci): CameraCutClip => ({
            id: str(c.id, `cam_${ci + 1}`),
            start: Math.max(0, num(c.start, 0)),
            end: Math.max(0.1, num(c.end, 3)),
            cameraPath: str(c.cameraPath),
            blendDuration: Math.max(0, num(c.blendDuration, 0)),
            easing: ease(c.easing),
          })).sort((a, b) => a.start - b.start),
        }];
      case 'transform':
        return [{
          ...base,
          kind: 'transform',
          targetPath: str(t.targetPath),
          keyframes: list(t.keyframes).map((k): TransformKeyframe => ({
            time: Math.max(0, num(k.time, 0)),
            position: vec3(k.position),
            rotation: vec3(k.rotation),
            scale: vec3(k.scale),
            easing: ease(k.easing),
          })).sort((a, b) => a.time - b.time),
        }];
      case 'lens':
        return [{
          ...base,
          kind: 'lens',
          targetPath: str(t.targetPath),
          keyframes: list(t.keyframes).map((k): LensKeyframe => ({
            time: Math.max(0, num(k.time, 0)),
            fov: typeof k.fov === 'number' ? k.fov : undefined,
            shake: typeof k.shake === 'number' ? k.shake : undefined,
            dollyPosition: typeof k.dollyPosition === 'number' ? k.dollyPosition : undefined,
            easing: ease(k.easing),
          })).sort((a, b) => a.time - b.time),
        }];
      case 'animator':
        return [{
          ...base,
          kind: 'animator',
          targetPath: str(t.targetPath),
          clips: list(t.clips).map((c, ci): AnimatorClip => ({
            id: str(c.id, `anim_${ci + 1}`),
            start: Math.max(0, num(c.start, 0)),
            end: Math.max(0.1, num(c.end, 2)),
            state: str(c.state),
            fade: Math.max(0, num(c.fade, 0.2)),
          })).sort((a, b) => a.start - b.start),
        }];
      case 'audio':
        return [{
          ...base,
          kind: 'audio',
          clips: list(t.clips).map((c, ci): AudioClip => ({
            id: str(c.id, `aud_${ci + 1}`),
            start: Math.max(0, num(c.start, 0)),
            end: Math.max(0.1, num(c.end, 3)),
            assetUrl: str(c.assetUrl),
            volume: Math.min(1, Math.max(0, num(c.volume, 1))),
          })).sort((a, b) => a.start - b.start),
        }];
      case 'timeScale':
        return [{
          ...base,
          kind: 'timeScale',
          keyframes: list(t.keyframes).map((k): TimeScaleKeyframe => ({
            time: Math.max(0, num(k.time, 0)),
            value: Math.min(4, Math.max(0.05, num(k.value, 1))),
            easing: ease(k.easing),
          })).sort((a, b) => a.time - b.time),
        }];
      case 'visibility':
        return [{
          ...base,
          kind: 'visibility',
          targetPath: str(t.targetPath),
          keyframes: list(t.keyframes).map((k): VisibilityKeyframe => ({
            time: Math.max(0, num(k.time, 0)),
            visible: k.visible !== false,
          })).sort((a, b) => a.time - b.time),
        }];
      default:
        return [];
    }
  });
  return { duration, fps, tracks };
}

export const writeSequence = (sequence: CinemaSequence): Json => sequence as unknown as Json;

// --- Sequence Editing Helpers (Immutable) ----------------------------------

const updateTrack = (seq: CinemaSequence, trackId: string, fn: (t: CinemaTrack) => CinemaTrack): CinemaSequence => ({
  ...seq,
  tracks: seq.tracks.map((t) => (t.id === trackId ? fn(t) : t)),
});

export function addTrack(seq: CinemaSequence, kind: TrackKind, targetPath = '', name?: string): CinemaSequence {
  const id = nextCinemaId('trk');
  const label = name ?? (targetPath ? `${targetPath.split('/').at(-1)} (${kind})` : {
    camera: 'Camera Cuts',
    transform: 'Transform',
    lens: 'Camera Lens',
    animator: 'Animator',
    audio: 'Audio',
    timeScale: 'Time Scale',
    visibility: 'Visibility',
  }[kind]);

  let track: CinemaTrack;
  switch (kind) {
    case 'camera': track = { id, name: label, muted: false, kind: 'camera', clips: [] }; break;
    case 'transform': track = { id, name: label, muted: false, kind: 'transform', targetPath, keyframes: [] }; break;
    case 'lens': track = { id, name: label, muted: false, kind: 'lens', targetPath, keyframes: [] }; break;
    case 'animator': track = { id, name: label, muted: false, kind: 'animator', targetPath, clips: [] }; break;
    case 'audio': track = { id, name: label, muted: false, kind: 'audio', clips: [] }; break;
    case 'timeScale': track = { id, name: label, muted: false, kind: 'timeScale', keyframes: [{ time: 0, value: 1, easing: 'easeInOut' }] }; break;
    case 'visibility': track = { id, name: label, muted: false, kind: 'visibility', targetPath, keyframes: [] }; break;
  }
  return { ...seq, tracks: [...seq.tracks, track] };
}

export function removeTrack(seq: CinemaSequence, trackId: string): CinemaSequence {
  return { ...seq, tracks: seq.tracks.filter((t) => t.id !== trackId) };
}

export function toggleTrackMute(seq: CinemaSequence, trackId: string): CinemaSequence {
  return updateTrack(seq, trackId, (t) => ({ ...t, muted: !t.muted }));
}

export function renameTrack(seq: CinemaSequence, trackId: string, name: string): CinemaSequence {
  return updateTrack(seq, trackId, (t) => ({ ...t, name: name.trim() || t.name }));
}

export function setTrackTarget(seq: CinemaSequence, trackId: string, targetPath: string): CinemaSequence {
  return updateTrack(seq, trackId, (t) => ('targetPath' in t ? { ...t, targetPath } : t));
}

export function addCameraClip(seq: CinemaSequence, trackId: string, clip: Omit<CameraCutClip, 'id'>): CinemaSequence {
  const full: CameraCutClip = { ...clip, id: nextCinemaId('cam') };
  return updateTrack(seq, trackId, (t) => (
    t.kind === 'camera' ? { ...t, clips: [...t.clips, full].sort((a, b) => a.start - b.start) } : t
  ));
}

export function updateCameraClip(seq: CinemaSequence, trackId: string, clipId: string, patch: Partial<Omit<CameraCutClip, 'id'>>): CinemaSequence {
  return updateTrack(seq, trackId, (t) => (
    t.kind === 'camera'
      ? { ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)).sort((a, b) => a.start - b.start) }
      : t
  ));
}

export function addAnimatorClip(seq: CinemaSequence, trackId: string, clip: Omit<AnimatorClip, 'id'>): CinemaSequence {
  const full: AnimatorClip = { ...clip, id: nextCinemaId('anim') };
  return updateTrack(seq, trackId, (t) => (
    t.kind === 'animator' ? { ...t, clips: [...t.clips, full].sort((a, b) => a.start - b.start) } : t
  ));
}

export function updateAnimatorClip(seq: CinemaSequence, trackId: string, clipId: string, patch: Partial<Omit<AnimatorClip, 'id'>>): CinemaSequence {
  return updateTrack(seq, trackId, (t) => (
    t.kind === 'animator'
      ? { ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)).sort((a, b) => a.start - b.start) }
      : t
  ));
}

export function addAudioClip(seq: CinemaSequence, trackId: string, clip: Omit<AudioClip, 'id'>): CinemaSequence {
  const full: AudioClip = { ...clip, id: nextCinemaId('aud') };
  return updateTrack(seq, trackId, (t) => (
    t.kind === 'audio' ? { ...t, clips: [...t.clips, full].sort((a, b) => a.start - b.start) } : t
  ));
}

export function updateAudioClip(seq: CinemaSequence, trackId: string, clipId: string, patch: Partial<Omit<AudioClip, 'id'>>): CinemaSequence {
  return updateTrack(seq, trackId, (t) => (
    t.kind === 'audio'
      ? { ...t, clips: t.clips.map((c) => (c.id === clipId ? { ...c, ...patch } : c)).sort((a, b) => a.start - b.start) }
      : t
  ));
}

export function removeClip(seq: CinemaSequence, trackId: string, clipId: string): CinemaSequence {
  return updateTrack(seq, trackId, (t) => {
    if (t.kind === 'camera') return { ...t, clips: t.clips.filter((c) => c.id !== clipId) };
    if (t.kind === 'animator') return { ...t, clips: t.clips.filter((c) => c.id !== clipId) };
    if (t.kind === 'audio') return { ...t, clips: t.clips.filter((c) => c.id !== clipId) };
    return t;
  });
}

function upsertKeyframe<K extends { readonly time: number }>(list: readonly K[], kf: K, eps = 0.015): K[] {
  const idx = list.findIndex((other) => Math.abs(other.time - kf.time) <= eps);
  const next = idx >= 0 ? list.map((other, i) => (i === idx ? kf : other)) : [...list, kf];
  return next.sort((a, b) => a.time - b.time);
}

export function setTransformKeyframe(seq: CinemaSequence, trackId: string, kf: TransformKeyframe): CinemaSequence {
  return updateTrack(seq, trackId, (t) => (t.kind === 'transform' ? { ...t, keyframes: upsertKeyframe(t.keyframes, kf) } : t));
}

export function setLensKeyframe(seq: CinemaSequence, trackId: string, kf: LensKeyframe): CinemaSequence {
  return updateTrack(seq, trackId, (t) => (t.kind === 'lens' ? { ...t, keyframes: upsertKeyframe(t.keyframes, kf) } : t));
}

export function setTimeScaleKeyframe(seq: CinemaSequence, trackId: string, kf: TimeScaleKeyframe): CinemaSequence {
  return updateTrack(seq, trackId, (t) => (t.kind === 'timeScale' ? { ...t, keyframes: upsertKeyframe(t.keyframes, kf) } : t));
}

export function setVisibilityKeyframe(seq: CinemaSequence, trackId: string, kf: VisibilityKeyframe): CinemaSequence {
  return updateTrack(seq, trackId, (t) => (t.kind === 'visibility' ? { ...t, keyframes: upsertKeyframe(t.keyframes, kf) } : t));
}

export function removeKeyframe(seq: CinemaSequence, trackId: string, index: number): CinemaSequence {
  return updateTrack(seq, trackId, (t) => {
    if ('keyframes' in t) {
      return { ...t, keyframes: t.keyframes.filter((_, i) => i !== index) } as CinemaTrack;
    }
    return t;
  });
}

// --- Pure Sequence Evaluation (Shared by Editor Preview & Tests) -----------

export interface EvaluatedCamera {
  readonly cameraPath: string;
  readonly fromCameraPath: string | null;
  /** 0 = fully fromCameraPath, 1 = fully cameraPath. */
  readonly blendAlpha: number;
}

export interface EvaluatedTransform {
  readonly position?: Vec3;
  readonly rotation?: Vec3;
  readonly scale?: Vec3;
}

export interface EvaluatedLens {
  readonly fov?: number;
  readonly shake?: number;
  readonly dollyPosition?: number;
}

export interface EvaluatedSequence {
  readonly camera: EvaluatedCamera | null;
  readonly transforms: ReadonlyMap<string, EvaluatedTransform>;
  readonly lenses: ReadonlyMap<string, EvaluatedLens>;
  readonly visibility: ReadonlyMap<string, boolean>;
  readonly animatorStates: ReadonlyMap<string, { readonly state: string; readonly fade: number; readonly clipId: string }>;
  readonly audioClips: readonly AudioClip[];
  readonly timeScale: number | null;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpVec3 = (a: Vec3, b: Vec3, t: number): Vec3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

function sampleScalar<K extends { readonly time: number; readonly easing: EasingMode }>(
  keyframes: readonly K[],
  time: number,
  pick: (k: K) => number | undefined,
): number | undefined {
  const valid = keyframes.filter((k) => pick(k) !== undefined);
  if (!valid.length) return undefined;
  if (time <= valid[0]!.time) return pick(valid[0]!);
  if (time >= valid.at(-1)!.time) return pick(valid.at(-1)!);
  for (let i = 0; i < valid.length - 1; i++) {
    const a = valid[i]!;
    const b = valid[i + 1]!;
    if (time >= a.time && time <= b.time) {
      const span = b.time - a.time;
      const u = span > 1e-6 ? applyEasing((time - a.time) / span, a.easing) : 1;
      return lerp(pick(a)!, pick(b)!, u);
    }
  }
  return pick(valid.at(-1)!);
}

function sampleVec3<K extends { readonly time: number; readonly easing: EasingMode }>(
  keyframes: readonly K[],
  time: number,
  pick: (k: K) => Vec3 | undefined,
): Vec3 | undefined {
  const valid = keyframes.filter((k) => pick(k) !== undefined);
  if (!valid.length) return undefined;
  if (time <= valid[0]!.time) return pick(valid[0]!);
  if (time >= valid.at(-1)!.time) return pick(valid.at(-1)!);
  for (let i = 0; i < valid.length - 1; i++) {
    const a = valid[i]!;
    const b = valid[i + 1]!;
    if (time >= a.time && time <= b.time) {
      const span = b.time - a.time;
      const u = span > 1e-6 ? applyEasing((time - a.time) / span, a.easing) : 1;
      return lerpVec3(pick(a)!, pick(b)!, u);
    }
  }
  return pick(valid.at(-1)!);
}

export function evaluateSequence(sequence: CinemaSequence, time: number): EvaluatedSequence {
  let camera: EvaluatedCamera | null = null;
  const transforms = new Map<string, EvaluatedTransform>();
  const lenses = new Map<string, EvaluatedLens>();
  const visibility = new Map<string, boolean>();
  const animatorStates = new Map<string, { readonly state: string; readonly fade: number; readonly clipId: string }>();
  const audioClips: AudioClip[] = [];
  let timeScale: number | null = null;

  for (const track of sequence.tracks) {
    if (track.muted) continue;
    switch (track.kind) {
      case 'camera': {
        for (let i = 0; i < track.clips.length; i++) {
          const clip = track.clips[i]!;
          if (time >= clip.start && time <= clip.end && clip.cameraPath) {
            const prev = i > 0 ? track.clips[i - 1]! : null;
            const inBlend = prev && prev.cameraPath && clip.blendDuration > 0 && time < clip.start + clip.blendDuration;
            const blendAlpha = inBlend
              ? applyEasing((time - clip.start) / clip.blendDuration, clip.easing)
              : 1;
            camera = {
              cameraPath: clip.cameraPath,
              fromCameraPath: inBlend ? prev.cameraPath : null,
              blendAlpha,
            };
          }
        }
        break;
      }
      case 'transform': {
        if (!track.targetPath || !track.keyframes.length) break;
        const position = sampleVec3(track.keyframes, time, (k) => k.position);
        const rotation = sampleVec3(track.keyframes, time, (k) => k.rotation);
        const scale = sampleVec3(track.keyframes, time, (k) => k.scale);
        if (position || rotation || scale) {
          transforms.set(track.targetPath, { position, rotation, scale });
        }
        break;
      }
      case 'lens': {
        if (!track.targetPath || !track.keyframes.length) break;
        const fov = sampleScalar(track.keyframes, time, (k) => k.fov);
        const shake = sampleScalar(track.keyframes, time, (k) => k.shake);
        const dollyPosition = sampleScalar(track.keyframes, time, (k) => k.dollyPosition);
        if (fov !== undefined || shake !== undefined || dollyPosition !== undefined) {
          lenses.set(track.targetPath, { fov, shake, dollyPosition });
        }
        break;
      }
      case 'animator': {
        if (!track.targetPath) break;
        for (const clip of track.clips) {
          if (time >= clip.start && time <= clip.end && clip.state) {
            animatorStates.set(track.targetPath, { state: clip.state, fade: clip.fade, clipId: clip.id });
          }
        }
        break;
      }
      case 'audio': {
        for (const clip of track.clips) {
          if (time >= clip.start && time <= clip.end && clip.assetUrl) {
            audioClips.push(clip);
          }
        }
        break;
      }
      case 'timeScale': {
        const sampled = sampleScalar(track.keyframes, time, (k) => k.value);
        if (sampled !== undefined) timeScale = sampled;
        break;
      }
      case 'visibility': {
        if (!track.targetPath || !track.keyframes.length) break;
        let current = track.keyframes[0]!.visible;
        for (const kf of track.keyframes) {
          if (kf.time <= time) current = kf.visible;
          else break;
        }
        visibility.set(track.targetPath, current);
        break;
      }
    }
  }

  return { camera, transforms, lenses, visibility, animatorStates, audioClips, timeScale };
}
