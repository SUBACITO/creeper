import { Matrix4, Quaternion, Vector3, type Object3D, type PerspectiveCamera } from 'three';

/** Component of a scene file that makes an object a camera. It looks along the object's -Z axis. */
export const CAMERA = 'Camera';

/** Component of a scene file that defines a spline path for a camera to glide along. */
export const DOLLY_TRACK = 'DollyTrack';

export interface CameraOverride {
  readonly fov?: number;
  readonly shake?: number;
  readonly dollyPosition?: number;
}

export interface CameraContext {
  find?(path: string): Object3D | null;
  readonly dt?: number;
  readonly time?: number;
  readonly override?: CameraOverride;
}

const position = new Vector3();
const rotation = new Quaternion();
const scale = new Vector3();
const targetPos = new Vector3();
const followPos = new Vector3();
const lookMatrix = new Matrix4();
const upVec = new Vector3(0, 1, 0);
const shakeOffset = new Vector3();
const shakeQuat = new Quaternion();
const parentQuat = new Quaternion();
const splineLocal = new Vector3();

/** Convert a 35mm full-frame focal length preset (e.g. '35mm') to vertical FOV in degrees. */
export function lensFov(lens: unknown, fov: unknown): number {
  const custom = typeof fov === 'number' && Number.isFinite(fov) ? fov : 60;
  if (typeof lens !== 'string' || lens === 'Custom') return custom;
  const mm = Number.parseFloat(lens);
  if (!Number.isFinite(mm) || mm <= 0) return custom;
  return (2 * Math.atan(24 / (2 * mm)) * 180) / Math.PI;
}

/** Sample a Catmull-Rom spline at t in [0, 1] into `out`. */
export function sampleSpline(
  points: readonly (readonly [number, number, number])[],
  t: number,
  closed: boolean,
  out: Vector3,
): Vector3 {
  const n = points.length;
  if (n === 0) return out.set(0, 0, 0);
  if (n === 1) return out.set(points[0]![0], points[0]![1], points[0]![2]);
  const clamped = closed ? ((t % 1) + 1) % 1 : Math.min(1, Math.max(0, t));
  const segments = closed ? n : n - 1;
  const scaled = clamped * segments;
  const seg = Math.min(Math.floor(scaled), segments - 1);
  const u = scaled - seg;
  const at = (i: number) => (closed ? points[((i % n) + n) % n]! : points[Math.min(n - 1, Math.max(0, i))]!);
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
  return out.set(axis(0), axis(1), axis(2));
}

/** Read the world pose and lens of a camera object, applying Dolly Track, Follow, Look-At and Shake. */
export function computeCameraPose(
  object: Object3D,
  data: unknown,
  outPos: Vector3,
  outQuat: Quaternion,
  context?: CameraContext,
): { fov: number; near: number; far: number } {
  const rec = (data ?? {}) as Record<string, unknown>;
  const override = context?.override;
  const fov = override?.fov ?? lensFov(rec.lens, rec.fov);
  const near = typeof rec.near === 'number' ? rec.near : 0.1;
  const far = typeof rec.far === 'number' ? rec.far : 1000;

  object.updateWorldMatrix(true, false);
  object.matrixWorld.decompose(outPos, outQuat, scale);

  const find = context?.find;
  const dt = context?.dt ?? 0;
  const time = context?.time ?? 0;

  // 1. Dolly Track positioning
  const dollyPath = typeof rec.dollyTrack === 'string' ? rec.dollyTrack.trim() : '';
  if (dollyPath && find) {
    const trackObj = find(dollyPath);
    const trackData = trackObj?.userData.dollyTrack as { waypoints?: [number, number, number][]; closed?: boolean; enabled?: boolean } | undefined;
    if (trackObj && trackData && trackData.enabled !== false && Array.isArray(trackData.waypoints) && trackData.waypoints.length >= 2) {
      const dollyT = override?.dollyPosition ?? (typeof rec.dollyPosition === 'number' ? rec.dollyPosition : 0);
      sampleSpline(trackData.waypoints, dollyT, trackData.closed === true, splineLocal);
      trackObj.updateWorldMatrix(true, false);
      outPos.copy(splineLocal).applyMatrix4(trackObj.matrixWorld);
    }
  }

  // 2. Smooth Follow target
  const followPath = typeof rec.follow === 'string' ? rec.follow.trim() : '';
  if (followPath && find) {
    const target = find(followPath);
    if (target) {
      target.updateWorldMatrix(true, false);
      target.getWorldPosition(targetPos);
      const offset = Array.isArray(rec.followOffset) && rec.followOffset.length >= 3
        ? rec.followOffset as [number, number, number]
        : [0, 2, 5] as const;
      followPos.set(offset[0] ?? 0, offset[1] ?? 2, offset[2] ?? 5).applyQuaternion(target.getWorldQuaternion(parentQuat)).add(targetPos);
      const damping = typeof rec.damping === 'number' ? Math.max(0, rec.damping) : 5;
      const prev = object.userData._cinemaFollowPos as Vector3 | undefined;
      if (!prev || damping <= 0 || dt <= 0) {
        outPos.copy(followPos);
      } else {
        const alpha = 1 - Math.exp(-damping * dt);
        outPos.copy(prev).lerp(followPos, alpha);
      }
      object.userData._cinemaFollowPos = outPos.clone();
    }
  }

  // 3. Look-At target
  const lookAtPath = typeof rec.lookAt === 'string' ? rec.lookAt.trim() : '';
  if (lookAtPath && find) {
    const target = find(lookAtPath);
    if (target) {
      target.updateWorldMatrix(true, false);
      target.getWorldPosition(targetPos);
      if (outPos.distanceToSquared(targetPos) > 1e-6) {
        lookMatrix.lookAt(outPos, targetPos, upVec);
        outQuat.setFromRotationMatrix(lookMatrix);
      }
    }
  }

  // 4. Procedural handheld / impact Camera Shake
  const shake = override?.shake ?? (typeof rec.shake === 'number' ? rec.shake : 0);
  if (shake > 0) {
    const speed = typeof rec.shakeSpeed === 'number' ? rec.shakeSpeed : 12;
    const t = time * speed;
    const sx = (Math.sin(t * 1.13) + Math.sin(t * 2.37) * 0.5) * 0.08 * shake;
    const sy = (Math.cos(t * 1.41) + Math.sin(t * 2.91) * 0.5) * 0.08 * shake;
    const roll = (Math.sin(t * 0.89) + Math.cos(t * 1.97) * 0.5) * 0.025 * shake;
    shakeOffset.set(sx, sy, 0).applyQuaternion(outQuat);
    outPos.add(shakeOffset);
    shakeQuat.setFromAxisAngle(upVec.set(0, 0, 1), roll);
    outQuat.multiply(shakeQuat);
    upVec.set(0, 1, 0);
  }

  return { fov, near, far };
}

/** Apply a world-space pose and lens to a three.js PerspectiveCamera. */
export function applyCameraPose(
  camera: PerspectiveCamera,
  worldPos: Vector3,
  worldQuat: Quaternion,
  lens: { fov: number; near: number; far: number },
): void {
  if (camera.fov !== lens.fov || camera.near !== lens.near || camera.far !== lens.far) {
    Object.assign(camera, lens);
    camera.updateProjectionMatrix();
  }
  camera.position.copy(worldPos);
  camera.quaternion.copy(worldQuat);
  if (camera.parent) {
    camera.parent.updateWorldMatrix(true, false);
    camera.parent.worldToLocal(camera.position);
    camera.quaternion.premultiply(camera.parent.getWorldQuaternion(parentQuat).invert());
  }
  camera.updateMatrixWorld(true);
}

/** Smoothly blend between two camera poses and apply to `camera`. */
export function blendCameraPose(
  camera: PerspectiveCamera,
  fromPos: Vector3,
  fromQuat: Quaternion,
  fromLens: { fov: number; near: number; far: number },
  toPos: Vector3,
  toQuat: Quaternion,
  toLens: { fov: number; near: number; far: number },
  alpha: number,
): void {
  const t = Math.min(1, Math.max(0, alpha));
  position.copy(fromPos).lerp(toPos, t);
  rotation.copy(fromQuat).slerp(toQuat, t);
  applyCameraPose(camera, position, rotation, {
    fov: fromLens.fov + (toLens.fov - fromLens.fov) * t,
    near: fromLens.near + (toLens.near - fromLens.near) * t,
    far: fromLens.far + (toLens.far - fromLens.far) * t,
  });
}

/** Make a three.js camera see what an object with a Camera component sees. */
export function aimCamera(camera: PerspectiveCamera, object: Object3D, data: unknown, context?: CameraContext): void {
  const lens = computeCameraPose(object, data, position, rotation, context);
  applyCameraPose(camera, position, rotation, lens);
}
