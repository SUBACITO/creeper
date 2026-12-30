import {
  BoxGeometry, BufferGeometry, CapsuleGeometry, ConeGeometry, EdgesGeometry, Group, Float32BufferAttribute, LineBasicMaterial,
  LineSegments, MathUtils, Mesh, MeshBasicMaterial, MeshStandardMaterial, OctahedronGeometry, SphereGeometry, CircleGeometry, type Object3D,
} from 'three';
import { readWaypoints, sampleCatmullRom, lensToFov } from '../../domain/cinema';
import { isJsonObject, type Json } from '../../domain/json';
import type { ColorStop, ComponentSchema } from '../../domain/schema';
import { readField } from '../../domain/schema';

const boxEdges = new EdgesGeometry(new BoxGeometry(1, 1, 1));
const capsule: BufferGeometry = new EdgesGeometry(new CapsuleGeometry(0.4, 1, 2, 8));
const ball: BufferGeometry = new EdgesGeometry(new SphereGeometry(1, 12, 8), 1);
const arrow = new ConeGeometry(0.18, 0.5, 8).rotateX(-Math.PI / 2).translate(0, 0.9, -0.75);
const lineMaterial = new LineBasicMaterial({ color: 0x26a0ff, depthTest: false, transparent: true });
const dollyMaterial = new LineBasicMaterial({ color: 0xffa31a, depthTest: false, transparent: true });
const dollyNodeMaterial = new MeshBasicMaterial({ color: 0xffa31a });
const dollyNodeGeo = new SphereGeometry(0.11, 10, 8);
const markerMaterial = new MeshBasicMaterial({ color: 0x26a0ff });

const cameraBody = new BoxGeometry(0.3, 0.3, 0.45).translate(0, 0, 0.225);

/** Edges of what a camera sees, up to a distance that shows where it looks. */
function viewEdges(fov: number, length = 1.5, aspect = 16 / 9): BufferGeometry {
  const y = Math.min(length * Math.tan(MathUtils.degToRad(fov / 2)), 4);
  const x = y * aspect;
  const corners = [[-x, -y], [x, -y], [x, y], [-x, y]].map(([cx, cy]) => [cx!, cy!, -length]);
  const points = corners.flatMap((corner, i) => [[0, 0, 0], corner, corner, corners[(i + 1) % 4]!]);
  // A roof on the upper edge, as the up side is hard to tell otherwise
  points.push([-x * 0.3, y * 1.1, -length], [0, y * 1.5, -length], [0, y * 1.5, -length], [x * 0.3, y * 1.1, -length]);
  return new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points.flat(), 3));
}

/** Shows what the probe sees, as it is in its own box. */
const mirrorBall = new Mesh(new SphereGeometry(0.25, 32, 16), new MeshStandardMaterial({ metalness: 1, roughness: 0 }));
const bulb = new SphereGeometry(0.14, 12, 8);
const ring = new EdgesGeometry(new CircleGeometry(1, 48));

const lines = (points: number[][]): LineSegments =>
  new LineSegments(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(points.flat(), 3)), lineMaterial);

const around = (count: number, radius: number, z: number) => Array.from({ length: count }, (_, i) => {
  const angle = (i / count) * Math.PI * 2;
  return [Math.cos(angle) * radius, Math.sin(angle) * radius, z];
});

/** A bulb, and lines the way it shines. How far it reaches shows only while it is selected. */
function lightGizmo(schema: ComponentSchema, data: Json): Object3D[] {
  const read = (key: string) => readField(schema, data, key);
  const kind = read('kind');
  const range = read('range') as number;
  const parts: Object3D[] = [new Mesh(bulb, new MeshBasicMaterial({ color: read('color') as string }))];
  const reach: Object3D[] = [];
  if (kind === 'Point') {
    parts.push(lines(around(8, 0.22, 0).flatMap((p) => [p, p.map((n) => n * 1.7)])));
    for (const [x, y] of [[0, 0], [Math.PI / 2, 0], [0, Math.PI / 2]] as const) {
      const circle = new LineSegments(ring, lineMaterial);
      circle.rotation.set(x, y, 0);
      circle.scale.setScalar(range);
      reach.push(circle);
    }
  } else if (kind === 'Spot') {
    const slope = Math.min(Math.tan(MathUtils.degToRad(read('angle') as number / 2)), 20);
    parts.push(lines(around(4, slope * 0.8, -0.8).flatMap((p) => [[0, 0, 0], p])));
    const edge = around(32, slope * range, -range);
    reach.push(lines([...edge.flatMap((p, i) => [p, edge[(i + 1) % edge.length]!]), ...edge.filter((_, i) => i % 8 === 0).flatMap((p) => [[0, 0, 0], p])]));
  } else parts.push(lines([[0, 0, 0], ...around(6, 0.25, 0)].flatMap((p) => [p, [p[0]!, p[1]!, -1.4]])));
  for (const part of reach) part.userData.selectedOnly = true;
  return [...parts, ...reach];
}

const spark = new OctahedronGeometry(0.1);

/** Something to click on, and where particles come from while it is selected. */
function emitterGizmo(schema: ComponentSchema, data: Json): Object3D[] {
  const read = (key: string) => readField(schema, data, key);
  const shape = read('shape');
  const radius = read('radius') as number;
  let outline: LineSegments;
  if (shape === 'Box') {
    outline = new LineSegments(boxEdges, lineMaterial);
    outline.scale.fromArray(read('box') as number[]);
  } else if (shape === 'Sphere') {
    outline = new LineSegments(ball, lineMaterial);
    outline.scale.setScalar(radius);
  } else if (shape === 'Line') {
    outline = lines([[-radius, 0, 0], [radius, 0, 0]]);
  } else if (shape === 'Circle') {
    outline = new LineSegments(ring, lineMaterial);
    outline.rotation.x = Math.PI / 2;
    outline.scale.setScalar(radius);
  } else {
    const tilt = MathUtils.degToRad(read('angle') as number);
    const [bottom, top] = [around(32, radius, 0), around(32, radius + Math.sin(tilt), -Math.cos(tilt))];
    const circle = (edge: number[][]) => edge.flatMap((p, i) => [p, edge[(i + 1) % edge.length]!]);
    outline = lines([...circle(bottom), ...circle(top), ...bottom.flatMap((p, i) => (i % 8 === 0 ? [p, top[i]!] : []))]);
    outline.rotation.x = Math.PI / 2;
  }
  outline.renderOrder = 10;
  outline.userData.selectedOnly = true;
  const { color } = (read('colors') as unknown as readonly ColorStop[])[0]!;
  return [new Mesh(spark, new MeshBasicMaterial({ color })), outline];
}

/** Helpers are drawn for the author only: they do not count as part of the object. */
export const isHelper = (object: Object3D): boolean => object.userData.helper === true;

export function createGizmo(schema: ComponentSchema, data: Json): Object3D | null {
  if (!schema.gizmo || (isJsonObject(data) && data.enabled === false)) return null;
  const gizmo = new Group();
  if (schema.gizmo === 'box') {
    const box = new LineSegments(boxEdges, lineMaterial);
    box.position.fromArray(readField(schema, data, 'center') as number[]);
    box.scale.fromArray(readField(schema, data, 'size') as number[]);
    box.renderOrder = 10;
    gizmo.add(box);
  } else if (schema.gizmo === 'sphere' || schema.gizmo === 'capsule') {
    const radius = readField(schema, data, 'radius') as number;
    const length = schema.gizmo === 'capsule' ? Math.max(readField(schema, data, 'height') as number - 2 * radius, 0) : 0;
    const shape = length > 0 ? new EdgesGeometry(new CapsuleGeometry(radius, length, 3, 12), 1) : ball;
    const outline = new LineSegments(shape, lineMaterial);
    if (shape === ball) outline.scale.setScalar(radius);
    outline.position.fromArray(readField(schema, data, 'center') as number[]);
    outline.renderOrder = 10;
    gizmo.add(outline);
  } else if (schema.gizmo === 'probe') {
    const box = new LineSegments(boxEdges, lineMaterial);
    box.position.fromArray(readField(schema, data, 'center') as number[]);
    box.scale.fromArray(readField(schema, data, 'size') as number[]);
    box.renderOrder = 10;
    box.userData.selectedOnly = true;
    gizmo.add(mirrorBall.clone(), box);
  } else if (schema.gizmo === 'light') {
    gizmo.add(...lightGizmo(schema, data));
  } else if (schema.gizmo === 'emitter') {
    gizmo.add(...emitterGizmo(schema, data));
  } else if (schema.gizmo === 'camera') {
    const fov = lensToFov(String(readField(schema, data, 'lens')), readField(schema, data, 'fov') as number);
    gizmo.add(new LineSegments(viewEdges(fov), lineMaterial), new Mesh(cameraBody, markerMaterial));
  } else if (schema.gizmo === 'dolly') {
    const waypoints = readWaypoints(data);
    const closed = readField(schema, data, 'closed') === true;
    const samples = 48;
    const pts: number[] = [];
    for (let i = 0; i < samples; i++) {
      const a = sampleCatmullRom(waypoints, i / samples, closed);
      const b = sampleCatmullRom(waypoints, (i + 1) / samples, closed);
      pts.push(a[0], a[1], a[2], b[0], b[1], b[2]);
    }
    const curve = new LineSegments(new BufferGeometry().setAttribute('position', new Float32BufferAttribute(pts, 3)), dollyMaterial);
    curve.renderOrder = 10;
    gizmo.add(curve);
    for (const [wx, wy, wz] of waypoints) {
      const marker = new Mesh(dollyNodeGeo, dollyNodeMaterial);
      marker.position.set(wx, wy, wz);
      gizmo.add(marker);
    }
  } else {
    const body = new LineSegments(capsule, lineMaterial);
    body.position.y = 0.9;
    gizmo.add(body, new Mesh(arrow, markerMaterial));
  }
  gizmo.traverse((node) => { node.userData.helper = true; });
  return gizmo;
}
