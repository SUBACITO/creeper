import { expect, test } from 'bun:test';
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { fromMatrix, invert, multiply, toMatrix, type Transform } from '../src/domain/transform';

const DEG = Math.PI / 180;
const cases: Transform[] = [
  { position: [1, 2, 3], rotation: [10, 20, 30], scale: [1, 2, 3] },
  { position: [-5, 0, 8], rotation: [-170, 45, 90], scale: [0.5, 0.5, 0.5] },
  { position: [0, 0, 0], rotation: [30, 90, 0], scale: [1, 1, 1] },
];

function threeMatrix(t: Transform): Matrix4 {
  const [x, y, z] = t.rotation;
  return new Matrix4().compose(
    new Vector3(...t.position), new Quaternion().setFromEuler(new Euler(x * DEG, y * DEG, z * DEG)), new Vector3(...t.scale),
  );
}

function expectClose(a: readonly number[], b: readonly number[]) {
  a.forEach((n, i) => expect(n).toBeCloseTo(b[i]!, 6));
}

test('matrices match three.js', () => {
  for (const t of cases) {
    expectClose(toMatrix(t), threeMatrix(t).elements);
    expectClose(invert(toMatrix(t)), threeMatrix(t).invert().elements);
    expectClose(toMatrix(fromMatrix(toMatrix(t))), toMatrix(t));
  }
  expectClose(multiply(toMatrix(cases[0]!), toMatrix(cases[1]!)), threeMatrix(cases[0]!).multiply(threeMatrix(cases[1]!)).elements);
});

test('mirrored matrices keep their handedness', () => {
  const mirrored = toMatrix({ position: [0, 0, 0], rotation: [0, 40, 0], scale: [1, -2, 1] });
  expectClose(toMatrix(fromMatrix(mirrored)), mirrored);
});

test('rotations come back as the angles a person would type', () => {
  for (const rotation of [[0, 180, 0], [0, 135, 0], [0, -120, 0], [20, 30, 40]] as const) {
    expectClose(fromMatrix(toMatrix({ position: [0, 0, 0], rotation, scale: [1, 1, 1] })).rotation, rotation);
  }
});
