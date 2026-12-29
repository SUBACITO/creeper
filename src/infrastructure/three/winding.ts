import { DoubleSide, Vector3, type BufferGeometry, type Material, type Mesh } from 'three';

/**
 * Some exporters mirror a model without turning its triangles around, so they face away from their own normals.
 * With a material for both sides three.js then lights the inside: paint looks grey. One for a single side is left
 * alone, as turning its triangles would show other ones.
 */
export function repairWinding({ geometry, material }: Mesh): void {
  if (!([material].flat() as Material[]).every(({ side }) => side === DoubleSide)) return;
  if (!facesAway(geometry)) return;
  const { index } = geometry;
  const count = index?.count ?? geometry.attributes.position!.count;
  const corners = Array.from({ length: count }, (_, i) => index?.getX(i) ?? i);
  for (let i = 0; i + 2 < count; i += 3) [corners[i + 1], corners[i + 2]] = [corners[i + 2]!, corners[i + 1]!];
  geometry.setIndex(corners);
}

/** Whether nearly all triangles disagree with their normals; a few always do. */
function facesAway({ index, attributes: { position, normal } }: BufferGeometry): boolean {
  if (!position || !normal) return false;
  const count = index?.count ?? position.count;
  const [a, b, c, n, sum] = [new Vector3(), new Vector3(), new Vector3(), new Vector3(), new Vector3()];
  let away = 0;
  let all = 0;
  for (let i = 0; i + 2 < count; i += 3) {
    const [p, q, r] = [i, i + 1, i + 2].map((k) => index?.getX(k) ?? k) as [number, number, number];
    a.fromBufferAttribute(position, p);
    b.fromBufferAttribute(position, q).sub(a);
    c.fromBufferAttribute(position, r).sub(a);
    sum.fromBufferAttribute(normal, p).add(n.fromBufferAttribute(normal, q)).add(n.fromBufferAttribute(normal, r));
    const side = b.cross(c).dot(sum);
    if (side !== 0) all++;
    if (side < 0) away++;
  }
  return all > 0 && away / all > 0.9;
}
