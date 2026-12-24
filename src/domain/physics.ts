import type { ComponentSchema, FieldSchema } from './schema';
import type { ShapeName } from './shapes';

const enabled: FieldSchema = { type: 'boolean', label: 'Enabled', default: true };
const center: FieldSchema = { type: 'vec3', label: 'Center', default: [0, 0, 0], step: 0.1 };
const radius: FieldSchema = { type: 'number', label: 'Radius', default: 0.5, min: 0.01, step: 0.05 };
const height: FieldSchema = { type: 'number', label: 'Height', default: 2, min: 0.01, step: 0.1 };
const surface: Readonly<Record<string, FieldSchema>> = {
  isTrigger: { type: 'boolean', label: 'Is trigger', default: false },
  friction: { type: 'number', label: 'Friction', default: 0.6, min: 0, step: 0.05 },
  bounciness: { type: 'number', label: 'Bounciness', default: 0, min: 0, max: 1, step: 0.05 },
};

/** The runtime makes these work in the game. */
export const PHYSICS: Readonly<Record<string, ComponentSchema>> = {
  Rigidbody: {
    label: 'Rigidbody',
    fields: {
      enabled,
      mass: { type: 'number', label: 'Mass', default: 1, min: 0.001, step: 0.1 },
      drag: { type: 'number', label: 'Drag', default: 0, min: 0, step: 0.05 },
      angularDrag: { type: 'number', label: 'Angular drag', default: 0.05, min: 0, step: 0.05 },
      useGravity: { type: 'boolean', label: 'Use gravity', default: true },
      isKinematic: { type: 'boolean', label: 'Is kinematic', default: false },
      freezeRotation: { type: 'boolean', label: 'Freeze rotation', default: false },
      continuous: { type: 'boolean', label: 'Fast object', default: false },
    },
  },
  BoxCollider: {
    label: 'Box Collider',
    gizmo: 'box',
    fields: { enabled, center, size: { type: 'vec3', label: 'Size', default: [1, 1, 1], min: 0.01, step: 0.1 }, ...surface },
  },
  SphereCollider: { label: 'Sphere Collider', gizmo: 'sphere', fields: { enabled, center, radius, ...surface } },
  CapsuleCollider: { label: 'Capsule Collider', gizmo: 'capsule', fields: { enabled, center, radius, height, ...surface } },
  MeshCollider: {
    label: 'Mesh Collider',
    fields: { enabled, convex: { type: 'boolean', label: 'Convex', default: false }, ...surface },
  },
  CharacterController: {
    label: 'Character Controller',
    gizmo: 'capsule',
    fields: {
      enabled, center, radius, height,
      slopeLimit: { type: 'number', label: 'Slope limit', default: 45, min: 0, max: 89, step: 1 },
      stepOffset: { type: 'number', label: 'Step offset', default: 0.3, min: 0, step: 0.05 },
    },
  },
};

/** The collider a new shape starts with, and what differs from its defaults. */
export const SHAPE_COLLIDERS: Readonly<Record<ShapeName, { type: string; convex?: boolean }>> = {
  Cube: { type: 'BoxCollider' },
  Sphere: { type: 'SphereCollider' },
  Capsule: { type: 'CapsuleCollider' },
  Cylinder: { type: 'MeshCollider', convex: true },
  Plane: { type: 'MeshCollider' },
  Quad: { type: 'MeshCollider' },
};
