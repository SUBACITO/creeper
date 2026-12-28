import { Quaternion, Vector3, type Object3D, type PerspectiveCamera } from 'three';

export interface ReplayObjectPose {
  readonly p: readonly [number, number, number];
  readonly q: readonly [number, number, number, number];
  readonly s: readonly [number, number, number];
  readonly v: boolean;
}

export interface ReplayCameraPose {
  readonly p: readonly [number, number, number];
  readonly q: readonly [number, number, number, number];
  readonly fov: number;
}

export interface ReplayFrame {
  readonly time: number;
  readonly objects: Readonly<Record<string, ReplayObjectPose>>;
  readonly camera: ReplayCameraPose;
}

export interface ReplayClip {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly duration: number;
  readonly sampleRate: number;
  readonly frames: readonly ReplayFrame[];
}

const posA = new Vector3();
const posB = new Vector3();
const sclA = new Vector3();
const sclB = new Vector3();
const quatA = new Quaternion();
const quatB = new Quaternion();

function collectNamedObjects(root: Object3D): Map<string, Object3D> {
  const map = new Map<string, Object3D>();
  const walk = (node: Object3D, prefix: string) => {
    for (const child of node.children) {
      if (!child.name) continue;
      const path = prefix ? `${prefix}/${child.name}` : child.name;
      if (!map.has(path)) map.set(path, child);
      walk(child, path);
    }
  };
  walk(root, '');
  return map;
}

/** Captures gameplay frames (object poses + camera) for Rockstar-style Replay & Director Mode. */
export class ReplayRecorder {
  private frames: ReplayFrame[] = [];
  private elapsed = 0;
  private accumulator = 0;
  private active = false;

  constructor(
    private readonly sampleRate = 30,
    private readonly maxDuration = 120,
  ) {}

  get recording(): boolean {
    return this.active;
  }

  get duration(): number {
    return this.elapsed;
  }

  get frameCount(): number {
    return this.frames.length;
  }

  start(): void {
    this.frames = [];
    this.elapsed = 0;
    this.accumulator = 1 / this.sampleRate; // capture frame 0 immediately
    this.active = true;
  }

  capture(dt: number, root: Object3D, camera: PerspectiveCamera): void {
    if (!this.active) return;
    this.elapsed += dt;
    this.accumulator += dt;
    const step = 1 / this.sampleRate;
    if (this.accumulator < step) return;
    this.accumulator %= step;

    const objects: Record<string, ReplayObjectPose> = {};
    for (const [path, obj] of collectNamedObjects(root)) {
      objects[path] = {
        p: [obj.position.x, obj.position.y, obj.position.z],
        q: [obj.quaternion.x, obj.quaternion.y, obj.quaternion.z, obj.quaternion.w],
        s: [obj.scale.x, obj.scale.y, obj.scale.z],
        v: obj.visible,
      };
    }
    camera.updateWorldMatrix(true, false);
    camera.getWorldPosition(posA);
    camera.getWorldQuaternion(quatA);
    this.frames.push({
      time: this.elapsed,
      objects,
      camera: {
        p: [posA.x, posA.y, posA.z],
        q: [quatA.x, quatA.y, quatA.z, quatA.w],
        fov: camera.fov,
      },
    });

    if (this.elapsed >= this.maxDuration) this.active = false;
  }

  stop(name = `Take ${new Date().toLocaleTimeString()}`): ReplayClip | null {
    this.active = false;
    if (this.frames.length < 2) return null;
    const firstTime = this.frames[0]!.time;
    const normalized = this.frames.map((f) => ({ ...f, time: Math.max(0, f.time - firstTime) }));
    const duration = normalized.at(-1)!.time;
    const clip: ReplayClip = {
      id: `rep_${Date.now().toString(36)}`,
      name,
      createdAt: Date.now(),
      duration,
      sampleRate: this.sampleRate,
      frames: normalized,
    };
    this.frames = [];
    return clip;
  }
}

/** Scrubs and interpolates a recorded ReplayClip onto a scene root and optional camera. */
export function applyReplayFrame(
  clip: ReplayClip,
  time: number,
  root: Object3D,
  camera?: PerspectiveCamera | null,
): void {
  const { frames } = clip;
  if (!frames.length) return;
  const t = Math.min(clip.duration, Math.max(0, time));

  let hi = frames.findIndex((f) => f.time >= t);
  if (hi < 0) hi = frames.length - 1;
  const lo = Math.max(0, hi - 1);
  const a = frames[lo]!;
  const b = frames[hi]!;
  const span = b.time - a.time;
  const alpha = span > 1e-6 ? Math.min(1, Math.max(0, (t - a.time) / span)) : 0;

  const byPath = collectNamedObjects(root);
  for (const [path, poseA] of Object.entries(a.objects)) {
    const obj = byPath.get(path);
    if (!obj) continue;
    const poseB = b.objects[path] ?? poseA;
    posA.set(poseA.p[0], poseA.p[1], poseA.p[2]);
    posB.set(poseB.p[0], poseB.p[1], poseB.p[2]);
    obj.position.copy(posA).lerp(posB, alpha);

    quatA.set(poseA.q[0], poseA.q[1], poseA.q[2], poseA.q[3]);
    quatB.set(poseB.q[0], poseB.q[1], poseB.q[2], poseB.q[3]);
    obj.quaternion.copy(quatA).slerp(quatB, alpha);

    sclA.set(poseA.s[0], poseA.s[1], poseA.s[2]);
    sclB.set(poseB.s[0], poseB.s[1], poseB.s[2]);
    obj.scale.copy(sclA).lerp(sclB, alpha);

    obj.visible = alpha < 0.5 ? poseA.v : poseB.v;
  }

  if (camera) {
    posA.set(a.camera.p[0], a.camera.p[1], a.camera.p[2]);
    posB.set(b.camera.p[0], b.camera.p[1], b.camera.p[2]);
    camera.position.copy(posA).lerp(posB, alpha);

    quatA.set(a.camera.q[0], a.camera.q[1], a.camera.q[2], a.camera.q[3]);
    quatB.set(b.camera.q[0], b.camera.q[1], b.camera.q[2], b.camera.q[3]);
    camera.quaternion.copy(quatA).slerp(quatB, alpha);

    const fov = a.camera.fov + (b.camera.fov - a.camera.fov) * alpha;
    if (camera.fov !== fov) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
    camera.updateMatrixWorld(true);
  }
}
