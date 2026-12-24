import type { ComponentSchema } from './schema';

/** Makes an object a basic 3D shape. Every project has it; the runtime builds it in the game. */
export const SHAPE_COMPONENT = 'Shape';

/** Height of the origin above the lowest point, to stand a new shape on the ground. */
export const SHAPES = { Cube: 0.5, Sphere: 0.5, Capsule: 1, Cylinder: 1, Plane: 0, Quad: 0.5 } as const;

export type ShapeName = keyof typeof SHAPES;

export const SHAPE_NAMES = Object.keys(SHAPES) as ShapeName[];

export const SHAPE_SCHEMA: ComponentSchema = {
  label: 'Shape',
  fields: {
    shape: { type: 'select', label: 'Shape', default: 'Cube', options: SHAPE_NAMES },
    color: { type: 'color', label: 'Color', default: '#cccccc' },
    roughness: { type: 'number', label: 'Roughness', default: 0.6, min: 0, max: 1, step: 0.05 },
    metalness: { type: 'number', label: 'Metalness', default: 0, min: 0, max: 1, step: 0.05 },
  },
};
