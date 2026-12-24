import {
  DirectionalLight, HemisphereLight, MathUtils, Matrix4, Mesh, PointLight, SpotLight, Vector3, type Camera, type Light, type Material, type Object3D,
} from 'three';

/** Component of a scene file that makes an object a light. It shines along the object's -Z axis. */
export const LIGHT = 'Light';

/** What intensity 1 means for three.js, so that it looks right for every kind. */
const POWER = { Directional: 2.5, Point: 20, Spot: 40 } as const;
type Kind = keyof typeof POWER;
/** Graphics cards read 16 pictures per material at least, and shadows count. */
const MAX_SHADOWS = 6;
/** How far outside the view a sun looks for things that cast a shadow into it. */
const SHADOW_REACH = 200;

const UP = new Vector3(0, 1, 0);
const ORIGIN = new Vector3();

const number = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const color = (value: unknown, fallback: string): string => (typeof value === 'string' ? value : fallback);
const read = (data: unknown): Record<string, unknown> => (data ?? {}) as Record<string, unknown>;
const kindOf = (data: unknown): Kind => {
  const { kind } = read(data);
  return typeof kind === 'string' && Object.hasOwn(POWER, kind) ? kind as Kind : 'Directional';
};

interface Item {
  data: unknown;
  readonly kind: Kind;
  readonly light: DirectionalLight | PointLight | SpotLight;
}

/** The lights of a scene, for the editor and for the game. */
export class Lighting {
  private readonly items = new Map<Object3D, Item>();

  /** Whether the scene brings its own light, on or off. */
  get any(): boolean {
    return this.items.size > 0;
  }

  lightOf(object: Object3D): Light | null {
    return this.items.get(object)?.light ?? null;
  }

  /** The Light components there are now. */
  sync(entries: readonly { object: Object3D; data: unknown }[]): void {
    const kept = new Map(entries.map(({ object, data }) => [object, data]));
    for (const [object, item] of [...this.items]) {
      if (!kept.has(object) || kindOf(kept.get(object)) !== item.kind) this.drop(object, item);
    }
    for (const [object, data] of kept) {
      let item = this.items.get(object);
      if (item?.data === data) continue;
      if (!item) this.items.set(object, item = create(object, kindOf(data)));
      item.data = data;
      configure(item);
    }
    let shadows = 0;
    const sunsFirst = [...this.items.values()].sort((a, b) => Number(b.kind === 'Directional') - Number(a.kind === 'Directional'));
    for (const { data, light } of sunsFirst) light.castShadow = light.visible && read(data).castShadows === true && shadows++ < MAX_SHADOWS;
  }

  /** Before every picture: the shadows of a sun are only drawn around what the camera sees. */
  update(camera: Camera): void {
    for (const [object, { light, kind, data }] of this.items) {
      if (kind !== 'Directional') continue;
      const sun = light as DirectionalLight;
      if (sun.castShadow) followView(sun, object, camera, Math.max(number(read(data).shadowDistance, 50), 1));
      else {
        sun.position.set(0, 0, 0);
        sun.target.position.set(0, 0, -1);
      }
    }
  }

  dispose(): void {
    for (const [object, item] of [...this.items]) this.drop(object, item);
  }

  private drop(object: Object3D, { light }: Item): void {
    this.items.delete(object);
    light.removeFromParent();
    if ('target' in light) light.target.removeFromParent();
    light.dispose();
  }
}

function create(object: Object3D, kind: Kind): Item {
  const light = kind === 'Point' ? new PointLight() : kind === 'Spot' ? new SpotLight() : new DirectionalLight();
  light.position.set(0, 0, 0);
  light.shadow.mapSize.setScalar(kind === 'Directional' ? 2048 : 1024);
  light.shadow.normalBias = 0.03;
  light.shadow.bias = kind === 'Point' ? -0.001 : -0.0002;
  light.userData.helper = true;
  object.add(light);
  if ('target' in light) {
    light.target.position.set(0, 0, -1);
    light.target.userData.helper = true;
    object.add(light.target);
  }
  return { data: null, kind, light };
}

function configure({ data, kind, light }: Item): void {
  const values = read(data);
  light.visible = values.enabled !== false;
  light.color.set(color(values.color, '#ffffff'));
  light.intensity = number(values.intensity, 1) * POWER[kind];
  if (light instanceof DirectionalLight) return;
  light.distance = Math.max(number(values.range, 15), 0.01);
  light.shadow.camera.near = 0.05;
  if (light instanceof SpotLight) {
    light.angle = MathUtils.degToRad(MathUtils.clamp(number(values.angle, 50), 1, 170) / 2);
    light.penumbra = MathUtils.clamp(number(values.softness, 0.3), 0, 1);
  }
}

const direction = new Vector3();
const centre = new Vector3();
const toLight = new Matrix4();

function followView(sun: DirectionalLight, object: Object3D, camera: Camera, distance: number): void {
  object.updateWorldMatrix(true, false);
  direction.set(0, 0, -1).transformDirection(object.matrixWorld);
  camera.updateWorldMatrix(true, false);
  centre.set(0, 0, -distance * 0.7).applyMatrix4(camera.matrixWorld);
  // Whole pixels of the shadow picture only, else its edges crawl when the camera moves
  const pixel = 2 * distance / sun.shadow.mapSize.x;
  toLight.lookAt(ORIGIN, direction, UP);
  centre.applyMatrix4(toLight.clone().invert());
  centre.set(Math.round(centre.x / pixel) * pixel, Math.round(centre.y / pixel) * pixel, centre.z).applyMatrix4(toLight);

  sun.target.position.copy(object.worldToLocal(centre.clone()));
  sun.position.copy(object.worldToLocal(centre.addScaledVector(direction, -distance - SHADOW_REACH)));
  const lens = sun.shadow.camera;
  const far = 2 * distance + SHADOW_REACH * 1.5;
  if (lens.right === distance && lens.far === far) return;
  Object.assign(lens, { left: -distance, right: distance, top: distance, bottom: -distance, near: 0.5, far });
  sun.shadow.bias = -0.01 / far; // a centimetre; more shows as a gap between things and their shadow
  lens.updateProjectionMatrix();
}

/** Light from everywhere, from the `lighting` setting of a scene. */
export function applyAmbient(light: HemisphereLight, data: unknown): void {
  const { sky, ground, ambient } = read(data);
  light.color.set(color(sky, '#ffffff'));
  light.groundColor.set(color(ground, '#8a9488'));
  light.intensity = number(ambient, 1) * 1.8;
}

/** Let everything in an object cast and receive shadows; glass casts none. */
export function enableShadows(object: Object3D): void {
  object.traverse((node) => {
    if (!(node as Mesh).isMesh || node.userData.helper) return;
    const { material } = node as Mesh;
    node.castShadow = ![material].flat().every((m: Material) => m.transparent);
    node.receiveShadow = true;
  });
}
