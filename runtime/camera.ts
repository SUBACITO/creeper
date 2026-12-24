import { Quaternion, Vector3, type Object3D, type PerspectiveCamera } from 'three';

/** Component of a scene file that makes an object a camera. It looks along the object's -Z axis. */
export const CAMERA = 'Camera';

const position = new Vector3();
const rotation = new Quaternion();
const scale = new Vector3();

/** Make a three.js camera see what an object with a Camera component sees. */
export function aimCamera(camera: PerspectiveCamera, object: Object3D, data: unknown): void {
  const { fov, near, far } = (data ?? {}) as Record<string, unknown>;
  const lens = {
    fov: typeof fov === 'number' ? fov : 60,
    near: typeof near === 'number' ? near : 0.1,
    far: typeof far === 'number' ? far : 1000,
  };
  if (camera.fov !== lens.fov || camera.near !== lens.near || camera.far !== lens.far) {
    Object.assign(camera, lens);
    camera.updateProjectionMatrix();
  }
  object.updateWorldMatrix(true, false);
  object.matrixWorld.decompose(position, rotation, scale);
  camera.position.copy(position);
  camera.quaternion.copy(rotation);
  if (camera.parent) {
    camera.parent.updateWorldMatrix(true, false);
    camera.parent.worldToLocal(camera.position);
    camera.quaternion.premultiply(camera.parent.getWorldQuaternion(rotation).invert());
  }
  camera.updateMatrixWorld(true);
}
