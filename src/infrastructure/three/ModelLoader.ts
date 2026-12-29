import { enableShadows } from 'creeper';
import { Mesh, TextureLoader, type Object3D, type Texture, type WebGLRenderer } from 'three';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';
import { repairWinding } from './winding';

const BVH_MIN_TRIANGLES = 400;

Mesh.prototype.raycast = acceleratedRaycast;

/** Loads each model file once and hands out instances that share geometry and materials. */
export class ModelLoader {
  private readonly loader = new GLTFLoader();
  private readonly templates = new Map<string, Promise<Object3D>>();
  private readonly textures = new Map<string, Promise<Texture>>();

  constructor(renderer: WebGLRenderer, readonly hrefOf: (assetUrl: string) => string | null) {
    this.loader.setDRACOLoader(new DRACOLoader());
    this.loader.setKTX2Loader(new KTX2Loader().detectSupport(renderer));
    this.loader.setMeshoptDecoder(MeshoptDecoder);
  }

  async instantiate(assetUrl: string): Promise<Object3D> {
    const href = this.hrefOf(assetUrl);
    if (!href) throw new Error('file not found');
    let template = this.templates.get(href);
    if (!template) {
      template = this.load(href);
      this.templates.set(href, template);
      template.catch(() => this.templates.delete(href)); // allow another try after the file is fixed
    }
    return clone(await template);
  }

  /** The same texture every time: copy it before changing it. */
  loadTexture = (assetUrl: string): Promise<Texture> => {
    const href = this.hrefOf(assetUrl);
    if (!href) return Promise.reject(new Error('file not found'));
    let texture = this.textures.get(href);
    if (!texture) {
      texture = new TextureLoader().loadAsync(href);
      this.textures.set(href, texture);
      texture.catch(() => this.textures.delete(href));
    }
    return texture;
  };

  private async load(href: string): Promise<Object3D> {
    const { scene, animations } = await this.loader.loadAsync(href);
    scene.animations = animations;
    enableShadows(scene);
    scene.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      repairWinding(node);
      if ('isSkinnedMesh' in node) return;
      const { geometry } = node;
      const count = (geometry.index ?? geometry.attributes.position)?.count ?? 0;
      // `indirect` leaves the index buffer as it is
      if (!geometry.boundsTree && count / 3 >= BVH_MIN_TRIANGLES) geometry.boundsTree = new MeshBVH(geometry, { indirect: true });
    });
    return scene;
  }
}
