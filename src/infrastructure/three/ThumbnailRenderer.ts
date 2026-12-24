import { Box3, DirectionalLight, HemisphereLight, PerspectiveCamera, Scene, Sphere, Vector3, WebGLRenderer } from 'three';
import type { ModelThumbnails } from '../../application/ports';
import { isImage } from '../../domain/project';
import type { ModelLoader } from './ModelLoader';

const WIDTH = 240;
const HEIGHT = 160;

/** Draws model pictures one at a time so browsing assets stays smooth. */
export class ThumbnailRenderer implements ModelThumbnails {
  private renderer: WebGLRenderer | null = null;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(35, WIDTH / HEIGHT, 0.01, 10000);
  private readonly cache = new Map<string, Promise<string | null>>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly models: ModelLoader) {
    const sun = new DirectionalLight(0xffffff, 2.4);
    sun.position.set(3, 5, 4);
    this.scene.add(new HemisphereLight(0xffffff, 0x8a9488, 2), sun);
  }

  get(assetUrl: string): Promise<string | null> {
    if (isImage(assetUrl)) return Promise.resolve(this.models.hrefOf(assetUrl));
    // Another project may use the same URL for another model
    const key = this.models.hrefOf(assetUrl) ?? assetUrl;
    let picture = this.cache.get(key);
    if (!picture) {
      picture = this.queue.then(() => this.render(assetUrl)).catch(() => {
        this.cache.delete(key);
        return null;
      });
      this.queue = picture;
      this.cache.set(key, picture);
    }
    return picture;
  }

  private async render(assetUrl: string): Promise<string> {
    const model = await this.models.instantiate(assetUrl);
    if (!this.renderer) {
      this.renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
      this.renderer.setSize(WIDTH, HEIGHT, false);
    }
    const { center, radius } = new Box3().setFromObject(model).getBoundingSphere(new Sphere());
    this.camera.position.copy(center).addScaledVector(new Vector3(1, 0.7, 1.2).normalize(), radius * 3.1);
    this.camera.near = radius / 50;
    this.camera.far = radius * 10;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(center);
    this.scene.add(model);
    this.renderer.render(this.scene, this.camera);
    model.removeFromParent();
    return this.renderer.domElement.toDataURL('image/webp', 0.85);
  }
}
