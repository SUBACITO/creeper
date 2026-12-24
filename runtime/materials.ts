import { DoubleSide, FrontSide, MeshStandardMaterial, RepeatWrapping, SRGBColorSpace, type Material, type Mesh, type Object3D, type Texture } from 'three';

/** Component of a scene file that replaces the materials of an object. */
export const MATERIAL = 'Material';

/** May return the same texture every time. */
export type LoadTexture = (url: string) => Promise<Texture>;

export interface Painting {
  readonly object: Object3D;
  readonly data: unknown;
  /** Model files count the rows of a picture from the top. */
  readonly fromFile: boolean;
}

const number = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const color = (value: unknown, fallback: string): string => (typeof value === 'string' ? value : fallback);

const SLOTS = { map: 'texture', normalMap: 'normalMap' } as const;
type Slot = keyof typeof SLOTS;

class Paint {
  readonly material = new MeshStandardMaterial();
  data: unknown = null;
  private readonly urls: Partial<Record<Slot, string>> = {};

  constructor(
    private readonly fromFile: boolean,
    private readonly load: (url: string) => Promise<Texture | null>,
    private readonly onChange: () => void,
  ) {}

  /** Resolves when the pictures are there. */
  update(data: unknown): Promise<unknown> {
    this.data = data;
    const values = (data ?? {}) as Record<string, unknown>;
    const { material } = this;
    material.color.set(color(values.color, '#ffffff'));
    material.roughness = number(values.roughness, 0.6);
    material.metalness = number(values.metalness, 0);
    material.emissive.set(color(values.emissive, '#000000'));
    material.emissiveIntensity = number(values.emissiveIntensity, 1);
    material.opacity = number(values.opacity, 1);
    material.transparent = material.opacity < 1;
    material.side = values.doubleSided === true ? DoubleSide : FrontSide;
    material.needsUpdate = true;
    return Promise.all((Object.keys(SLOTS) as Slot[]).map((slot) => this.fill(slot, values)));
  }

  dispose(): void {
    for (const slot of Object.keys(SLOTS) as Slot[]) {
      delete this.urls[slot];
      this.material[slot]?.dispose();
    }
    this.material.dispose();
  }

  private async fill(slot: Slot, values: Record<string, unknown>): Promise<void> {
    const { material, urls } = this;
    const url = color(values[SLOTS[slot]], '');
    if (url === (urls[slot] ?? '')) return this.tile(material[slot], values);
    urls[slot] = url;
    const source = url ? await this.load(url) : null;
    if (urls[slot] !== url) return; // changed again, or gone
    material[slot]?.dispose();
    material[slot] = null;
    if (source) {
      // A copy: the same picture may repeat differently elsewhere
      const texture = source.clone();
      texture.wrapS = texture.wrapT = RepeatWrapping;
      texture.anisotropy = 8;
      if (slot === 'map') texture.colorSpace = SRGBColorSpace;
      texture.needsUpdate = true;
      this.tile(texture, (this.data ?? {}) as Record<string, unknown>);
      material[slot] = texture;
    }
    material.needsUpdate = true;
    this.onChange();
  }

  private tile(texture: Texture | null, values: Record<string, unknown>): void {
    const x = number(values.tilingX, 1);
    const y = number(values.tilingY, 1);
    texture?.repeat.set(x, this.fromFile ? -y : y);
    texture?.offset.set(0, this.fromFile ? 1 : 0);
  }
}

export interface PainterOptions {
  readonly loadTexture: LoadTexture;
  onChange?(): void;
  onError(message: string, error: unknown): void;
}

/** Puts Material components on the meshes of a scene, for the editor and for the game. */
export class Painter {
  private readonly paints = new Map<Object3D, Paint>();
  private readonly originals = new Map<Mesh, Material | Material[]>();

  constructor(private readonly options: PainterOptions) {}

  /**
   * Paint the objects given and nothing else, parents before what is inside them.
   * `isApart` tells which children are objects of their own that keep their look. Resolves when the pictures are there.
   */
  async sync(paintings: readonly Painting[], isApart: (node: Object3D) => boolean): Promise<void> {
    this.restore();
    const kept = new Set(paintings.map(({ object }) => object));
    for (const [object, paint] of [...this.paints]) {
      if (kept.has(object)) continue;
      paint.dispose();
      this.paints.delete(object);
    }
    const loads: Promise<unknown>[] = [];
    for (const { object, data, fromFile } of paintings) {
      let paint = this.paints.get(object);
      if (!paint) this.paints.set(object, paint = new Paint(fromFile, (url) => this.load(url), () => this.options.onChange?.()));
      if (paint.data !== data) loads.push(paint.update(data));
      const { material } = paint;
      const visit = (node: Object3D) => {
        if (node.userData.helper || (node !== object && isApart(node))) return;
        const mesh = node as Mesh;
        if (mesh.isMesh) {
          if (!this.originals.has(mesh)) this.originals.set(mesh, mesh.material);
          mesh.material = material;
        }
        node.children.forEach(visit);
      };
      visit(object);
    }
    await Promise.all(loads);
  }

  /** Give every mesh its own material back. */
  restore(): void {
    for (const [mesh, material] of this.originals) mesh.material = material;
    this.originals.clear();
  }

  dispose(): void {
    this.restore();
    for (const paint of this.paints.values()) paint.dispose();
    this.paints.clear();
  }

  private async load(url: string): Promise<Texture | null> {
    try {
      return await this.options.loadTexture(url);
    } catch (error) {
      this.options.onError(`Could not load the picture ${url}`, error);
      return null;
    }
  }
}
