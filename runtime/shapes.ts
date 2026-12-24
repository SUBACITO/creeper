import {
  BoxGeometry, CapsuleGeometry, CylinderGeometry, Mesh, MeshStandardMaterial, PlaneGeometry, SphereGeometry, type BufferGeometry,
} from 'three';

/** Component of a scene file that makes an object a basic shape. */
export const SHAPE = 'Shape';

/** Sizes in metres, the same as Unity's. */
const BUILDERS: Readonly<Record<string, () => BufferGeometry>> = {
  Cube: () => new BoxGeometry(1, 1, 1),
  Sphere: () => new SphereGeometry(0.5, 32, 16),
  Capsule: () => new CapsuleGeometry(0.5, 1, 8, 24),
  Cylinder: () => new CylinderGeometry(0.5, 0.5, 2, 32),
  Plane: () => new PlaneGeometry(10, 10, 10, 10).rotateX(-Math.PI / 2),
  Quad: () => new PlaneGeometry(1, 1),
};

export const shapeNames: readonly string[] = Object.keys(BUILDERS);

const geometries = new Map<string, BufferGeometry>();

function geometryOf(name: string): BufferGeometry {
  let geometry = geometries.get(name);
  if (!geometry) geometries.set(name, geometry = BUILDERS[name]!());
  return geometry;
}

type ShapeMesh = Mesh<BufferGeometry, MeshStandardMaterial>;

/** Shapes of the same kind share their geometry; each has its own material. */
export function createShape(data: unknown): ShapeMesh {
  const mesh = new Mesh(geometryOf('Cube'), new MeshStandardMaterial());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  updateShape(mesh, data);
  return mesh;
}

export function updateShape(mesh: ShapeMesh, data: unknown): void {
  const { shape, color, roughness, metalness } = (data ?? {}) as Record<string, unknown>;
  mesh.geometry = geometryOf(typeof shape === 'string' && Object.hasOwn(BUILDERS, shape) ? shape : 'Cube');
  mesh.material.color.set(typeof color === 'string' ? color : '#cccccc');
  mesh.material.roughness = typeof roughness === 'number' ? roughness : 0.6;
  mesh.material.metalness = typeof metalness === 'number' ? metalness : 0;
}
