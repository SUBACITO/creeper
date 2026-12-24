import { AnimationMixer, BatchedMesh, InstancedMesh, type Material, type Object3D, type WebGLRenderer } from 'three';

/** Counts what three.js does not: called for every draw call of a frame. */
export class DrawCounter {
  vertices = 0;
  /** Draw calls avoided because one call drew several copies. */
  saved = 0;
  /** Times the GPU had to switch to another material. */
  materialChanges = 0;
  shadowCasters = 0;
  private material: Material | null = null;
  private readonly skinned = new Set<Object3D>();
  private readonly mixers = new Set<AnimationMixer>();

  constructor(renderer: Pick<WebGLRenderer, 'renderBufferDirect'>) {
    const draw = renderer.renderBufferDirect;
    renderer.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
      const copies = copiesOf(object);
      this.vertices += (geometry.attributes.position?.count ?? 0) * copies;
      this.saved += Math.max(0, copies - 1);
      if (material !== this.material) this.materialChanges++;
      this.material = material;
      // The shadow pass draws without a scene, and blurs the result with a rectangle that casts none
      if (!scene) this.shadowCasters += Number(object.castShadow);
      else if ('isSkinnedMesh' in object) this.skinned.add(object);
      draw.call(renderer, camera, scene, geometry, material, object, group);
    };
    const { mixers } = this;
    const update = AnimationMixer.prototype.update;
    AnimationMixer.prototype.update = function (dt) {
      mixers.add(this);
      return update.call(this, dt);
    };
  }

  get skinnedMeshes(): number {
    return this.skinned.size;
  }

  /** Animation mixers that moved in this frame. */
  get animations(): number {
    return this.mixers.size;
  }

  /** Call after the numbers of a frame were read. */
  reset(): void {
    this.vertices = this.saved = this.materialChanges = this.shadowCasters = 0;
    this.material = null;
    this.skinned.clear();
    this.mixers.clear();
  }
}

function copiesOf(object: Object3D): number {
  if (object instanceof InstancedMesh) return object.count;
  // Not in the public API of three.js
  if (object instanceof BatchedMesh) return (object as unknown as { _multiDrawCount?: number })._multiDrawCount ?? 1;
  return 1;
}
