import {
  DynamicDrawUsage, Group, InstancedMesh, Material, Matrix4, Mesh, Object3D, Scene, Sphere, Vector3, type BufferGeometry, type Object3DEventMap,
} from 'three';
import type { Reflections } from './reflections';

/** Fewer copies than this are drawn as they are. */
const MIN_COPIES = 3;
/** For heavy models one draw call more is nothing, but drawing copies that are out of view is. */
const MAX_TRIANGLES = 2000;
/** Metres. Copies are drawn together with those near them, so that what is out of view can still be left out. */
const CELL = 40;

/** One of several equal meshes. */
interface Copy {
  readonly mesh: Mesh;
  /** Where it was when the group was made. */
  readonly place: Matrix4;
}

interface Batch {
  readonly drawn: InstancedMesh;
  readonly copies: readonly Copy[];
  readonly material: Material | Material[];
  readonly geometry: BufferGeometry;
  /** Which copies `drawn` has now. */
  shown: readonly Copy[];
}

type SceneHook = Scene['onBeforeRender'];

const sphere = new Sphere();
const [x, y, z] = [new Vector3(), new Vector3(), new Vector3()];
const { onBeforeCompile } = Material.prototype;
const { onBeforeRender, onAfterRender, onBeforeShadow, onAfterShadow } = Object3D.prototype;

/**
 * Draws equal static meshes in one go. The meshes stay in the scene as they are, for scripts, rays and physics:
 * only while a picture is taken do others stand in for them. One that a script moves, or gives another look, is drawn by itself again.
 */
export class Copies {
  private readonly meshes = new Set<Mesh>();
  private batches: Batch[] = [];
  private stale = false;
  private readonly standIns = new Group();
  /** Meshes that are not drawn in the picture that is being taken. */
  private readonly away: Mesh[] = [];
  private scene: Scene | null = null;
  private before: SceneHook = onBeforeRender as SceneHook;
  private after: SceneHook = onAfterRender as SceneHook;

  constructor(private readonly root: Object3D, private readonly reflections: Reflections) {}

  /** Meshes that are not expected to move. */
  add(meshes: Iterable<Mesh>): void {
    for (const mesh of meshes) this.meshes.add(mesh);
    this.regroup();
  }

  /** Reflection Probes came or went: what is drawn together has to reflect the same one. */
  regroup(): void {
    this.stale = true;
  }

  /** Take part in the pictures of the scene the game is in now. */
  follow(): void {
    let top = this.root;
    while (top.parent) top = top.parent;
    const scene = (top as Scene).isScene ? top as Scene : null;
    if (scene === this.scene) return;
    this.leave();
    if (!scene) return;
    this.scene = scene;
    this.before = scene.onBeforeRender;
    this.after = scene.onAfterRender;
    scene.onBeforeRender = this.start;
    scene.onAfterRender = this.end;
  }

  clear(): void {
    this.leave();
    this.dropBatches();
    this.meshes.clear();
    this.stale = false;
  }

  private leave(): void {
    this.putBack();
    const { scene } = this;
    this.scene = null;
    if (scene?.onBeforeRender === this.start) scene.onBeforeRender = this.before;
    if (scene?.onAfterRender === this.end) scene.onAfterRender = this.after;
  }

  /** The matrices of the scene are up to date here, and nothing was looked at yet. */
  private readonly start: SceneHook = (...picture) => {
    const [, scene] = picture;
    this.before.apply(scene, picture);
    // The last picture may have failed
    this.putBack();
    this.check();
    if (this.stale) this.group();
    for (const batch of this.batches) this.fill(batch);
    if (this.away.length) scene.add(this.standIns);
  };

  private readonly end: SceneHook = (...picture) => {
    this.putBack();
    this.after.apply(picture[1], picture);
  };

  private putBack(): void {
    for (const mesh of this.away) mesh.layers.set(0);
    this.away.length = 0;
    this.standIns.removeFromParent();
  }

  /** Forget the meshes that turned out not to be copies that stand still. */
  private check(): void {
    for (const { copies, material, geometry, drawn } of this.batches) {
      for (const { mesh, place } of copies) {
        if (mesh.material === material && mesh.geometry === geometry && mesh.castShadow === drawn.castShadow && mesh.receiveShadow === drawn.receiveShadow
          && mesh.matrixWorld.equals(place) && isPlain(mesh)) continue;
        this.meshes.delete(mesh);
        this.stale = true;
      }
    }
  }

  private group(): void {
    this.stale = false;
    this.dropBatches();
    const groups = new Map<string, Mesh[]>();
    for (const mesh of this.meshes) {
      if (!isPlain(mesh) || isSkewed(mesh.matrixWorld)) continue;
      const { geometry, material, castShadow, receiveShadow } = mesh;
      if ((geometry.index ?? geometry.attributes.position)!.count / 3 > MAX_TRIANGLES) continue;
      if (!geometry.boundingSphere) geometry.computeBoundingSphere();
      const { center } = sphere.copy(geometry.boundingSphere!).applyMatrix4(mesh.matrixWorld);
      const key = [
        geometry.id, [material].flat().map(({ id }) => id), castShadow, receiveShadow, this.reflections.probeFor(mesh)?.object.id,
        ...center.toArray().map((n) => Math.floor(n / CELL)),
      ].join('|');
      const group = groups.get(key);
      if (group) group.push(mesh);
      else groups.set(key, [mesh]);
    }
    for (const group of groups.values()) {
      if (group.length < MIN_COPIES) continue;
      const [{ geometry, material, castShadow, receiveShadow }] = group as [Mesh];
      const drawn = new InstancedMesh(geometry, material, group.length);
      drawn.instanceMatrix.setUsage(DynamicDrawUsage);
      Object.assign(drawn, { castShadow, receiveShadow, matrixAutoUpdate: false });
      this.reflections.standIn(drawn, group[0]!);
      this.standIns.add(drawn);
      this.batches.push({ drawn, geometry, material, copies: group.map((mesh) => ({ mesh, place: mesh.matrixWorld.clone() })), shown: [] });
    }
  }

  private fill(batch: Batch): void {
    const { drawn, copies } = batch;
    const shown = copies.filter(({ mesh }) => this.isShown(mesh));
    drawn.visible = shown.length > 0;
    for (const { mesh } of shown) {
      mesh.layers.disableAll();
      this.away.push(mesh);
    }
    if (shown.length === batch.shown.length && shown.every((copy, i) => copy === batch.shown[i])) return;
    batch.shown = shown;
    drawn.count = shown.length;
    shown.forEach(({ place }, i) => drawn.setMatrixAt(i, place));
    drawn.instanceMatrix.needsUpdate = true;
    if (shown.length) drawn.computeBoundingSphere();
  }

  private isShown(mesh: Mesh): boolean {
    for (let node: Object3D | null = mesh; node?.visible; node = node.parent) if (node === this.root) return true;
    return false;
  }

  private dropBatches(): void {
    for (const { drawn } of this.batches) {
      drawn.removeFromParent();
      drawn.dispose();
    }
    this.batches = [];
  }
}

/** Whether an InstancedMesh would look the same. */
function isPlain(mesh: Mesh<BufferGeometry, Material | Material[], Object3DEventMap>): boolean {
  if ('isSkinnedMesh' in mesh || 'isInstancedMesh' in mesh || 'isBatchedMesh' in mesh) return false;
  if (mesh.renderOrder !== 0 || mesh.layers.mask !== 1 || !mesh.frustumCulled || mesh.customDepthMaterial || mesh.customDistanceMaterial) return false;
  if (mesh.onBeforeRender !== onBeforeRender || mesh.onAfterRender !== onAfterRender
    || mesh.onBeforeShadow !== onBeforeShadow || mesh.onAfterShadow !== onAfterShadow) return false;
  if (Object.keys(mesh.geometry.morphAttributes).length || 'isInstancedBufferGeometry' in mesh.geometry) return false;
  // What one can see through is drawn from far to near, one by one
  return [mesh.material].flat().every((material) => !material.transparent && !((material as Partial<{ transmission: number }>).transmission! > 0)
    && !('isShaderMaterial' in material) && material.onBeforeCompile === onBeforeCompile);
}

/** Mirrored and slanted things: the light on them would be wrong. */
function isSkewed(matrix: Matrix4): boolean {
  if (matrix.determinant() <= 0) return true;
  matrix.extractBasis(x, y, z);
  for (const axis of [x, y, z]) axis.normalize();
  return Math.max(Math.abs(x.dot(y)), Math.abs(y.dot(z)), Math.abs(z.dot(x))) > 1e-3;
}
