export type Vec3 = readonly [number, number, number];

/** Local transform. Rotation is XYZ Euler, in degrees. */
export interface Transform {
  readonly position: Vec3;
  readonly rotation: Vec3;
  readonly scale: Vec3;
}

/** Column-major 4x4 affine matrix. */
export type Matrix = readonly number[];

export const IDENTITY: Transform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };

const DEG = Math.PI / 180;
const MIN_SCALE = 1e-3; // a zero scale makes the matrix impossible to invert

function round(value: number, digits: number): number {
  const rounded = Number(value.toFixed(digits));
  return rounded === 0 ? 0 : rounded; // no -0 in saved files
}

function mapVec(v: Vec3, fn: (n: number) => number): Vec3 {
  return [fn(v[0]), fn(v[1]), fn(v[2])];
}

/** Round to the precision scene files use and keep the scale invertible. */
export function normalizeTransform(t: Transform): Transform {
  return {
    position: mapVec(t.position, (n) => round(n, 3)),
    rotation: mapVec(t.rotation, (n) => round(n, 2)),
    scale: mapVec(t.scale, (n) => (Math.abs(n) < MIN_SCALE ? MIN_SCALE : round(n, 3))),
  };
}

export function transformsEqual(a: Transform, b: Transform): boolean {
  return (['position', 'rotation', 'scale'] as const).every((key) => a[key].every((n, i) => n === b[key][i]));
}

export function toMatrix({ position, rotation, scale }: Transform): Matrix {
  const [a, c, e] = mapVec(rotation, (n) => Math.cos(n * DEG));
  const [b, d, f] = mapVec(rotation, (n) => Math.sin(n * DEG));
  const [sx, sy, sz] = scale;
  return [
    c * e * sx, (a * f + b * e * d) * sx, (b * f - a * e * d) * sx, 0,
    -c * f * sy, (a * e - b * f * d) * sy, (b * e + a * f * d) * sy, 0,
    d * sz, -b * c * sz, a * c * sz, 0,
    position[0], position[1], position[2], 1,
  ];
}

export function multiply(a: Matrix, b: Matrix): Matrix {
  const out = new Array<number>(16).fill(0);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      for (let k = 0; k < 4; k++) out[col * 4 + row]! += a[k * 4 + row]! * b[col * 4 + k]!;
    }
  }
  return out;
}

function determinant3(m: Matrix): number {
  return m[0]! * (m[5]! * m[10]! - m[6]! * m[9]!)
    - m[4]! * (m[1]! * m[10]! - m[2]! * m[9]!)
    + m[8]! * (m[1]! * m[6]! - m[2]! * m[5]!);
}

export function invert(m: Matrix): Matrix {
  const det = determinant3(m);
  if (det === 0) throw new Error('Matrix is not invertible');
  const [a, b, c, , d, e, f, , g, h, i, , x, y, z] = m as number[] as [
    number, number, number, number, number, number, number, number,
    number, number, number, number, number, number, number, number,
  ];
  const r = [
    (e * i - f * h) / det, (c * h - b * i) / det, (b * f - c * e) / det,
    (f * g - d * i) / det, (a * i - c * g) / det, (c * d - a * f) / det,
    (d * h - e * g) / det, (b * g - a * h) / det, (a * e - b * d) / det,
  ] as const;
  return [
    r[0], r[1], r[2], 0,
    r[3], r[4], r[5], 0,
    r[6], r[7], r[8], 0,
    -(r[0] * x + r[3] * y + r[6] * z),
    -(r[1] * x + r[4] * y + r[7] * z),
    -(r[2] * x + r[5] * y + r[8] * z),
    1,
  ];
}

export function fromMatrix(m: Matrix): Transform {
  let sx = Math.hypot(m[0]!, m[1]!, m[2]!);
  const sy = Math.hypot(m[4]!, m[5]!, m[6]!);
  const sz = Math.hypot(m[8]!, m[9]!, m[10]!);
  if (determinant3(m) < 0) sx = -sx;
  const m11 = m[0]! / sx;
  const m12 = m[4]! / sy;
  const m13 = Math.max(-1, Math.min(1, m[8]! / sz));
  const m22 = m[5]! / sy;
  const m23 = m[9]! / sz;
  const m32 = m[6]! / sy;
  const m33 = m[10]! / sz;
  const ry = Math.asin(m13);
  const locked = Math.abs(m13) > 0.9999999;
  const rx = locked ? Math.atan2(m32, m22) : Math.atan2(-m23, m33);
  const rz = locked ? 0 : Math.atan2(-m12, m11);
  return {
    position: [m[12]!, m[13]!, m[14]!],
    rotation: simplestRotation([rx / DEG, ry / DEG, rz / DEG]),
    scale: [sx, sy, sz],
  };
}

/** Every rotation has two sets of angles; 0, 180, 0 is easier to read and edit than 180, 0, 180. */
function simplestRotation([x, y, z]: Vec3): Vec3 {
  const flip = (angle: number) => (angle > 0 ? angle - 180 : angle + 180);
  const other: Vec3 = [flip(x), y >= 0 ? 180 - y : -180 - y, flip(z)];
  const total = (angles: Vec3) => angles.reduce((sum, angle) => sum + Math.abs(angle), 0);
  return total(other) < total([x, y, z]) - 1e-6 ? other : [x, y, z];
}
