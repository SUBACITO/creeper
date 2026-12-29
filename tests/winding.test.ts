import { expect, test } from 'bun:test';
import { BoxGeometry, DoubleSide, FrontSide, Mesh, MeshStandardMaterial } from 'three';
import { repairWinding } from '../src/infrastructure/three/winding';

const indices = (mesh: Mesh) => [...mesh.geometry.index!.array];
const mirrored = () => {
  const geometry = new BoxGeometry();
  const right = [...geometry.index!.array];
  geometry.setIndex(right.map((_, i) => right[i % 3 === 0 ? i : i % 3 === 1 ? i + 1 : i - 1]!));
  return { geometry, right };
};

test('triangles that face away from their normals are turned around, once', () => {
  const { geometry, right } = mirrored();
  const mesh = new Mesh(geometry, new MeshStandardMaterial({ side: DoubleSide }));
  repairWinding(mesh);
  expect(indices(mesh)).toEqual(right);
  repairWinding(mesh); // the next mesh with the same geometry
  expect(indices(mesh)).toEqual(right);
});

test('a material for one side keeps showing the same triangles', () => {
  const mesh = new Mesh(mirrored().geometry, new MeshStandardMaterial({ side: FrontSide }));
  const before = indices(mesh);
  repairWinding(mesh);
  expect(indices(mesh)).toEqual(before);
});

test('triangles without an index are turned around too', () => {
  const { geometry } = mirrored();
  const mesh = new Mesh(geometry.toNonIndexed(), new MeshStandardMaterial({ side: DoubleSide }));
  repairWinding(mesh);
  expect(indices(mesh).slice(0, 6)).toEqual([0, 2, 1, 3, 5, 4]);
});
