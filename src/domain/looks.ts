import type { ComponentSchema, FieldSchema, ObjectSchema } from './schema';
import type { Transform } from './transform';

export const LIGHT_COMPONENT = 'Light';
export const MATERIAL_COMPONENT = 'Material';
export const PROBE_COMPONENT = 'ReflectionProbe';

/** Where a new light goes: this much above the point the author looks at, turned this way. */
export const LIGHTS = {
  Directional: { height: 5, rotation: [-50, 30, 0], castShadows: true },
  Point: { height: 3, rotation: [0, 0, 0], castShadows: false },
  Spot: { height: 5, rotation: [-90, 0, 0], castShadows: true },
} as const satisfies Record<string, { height: number; rotation: Transform['rotation']; castShadows: boolean }>;

export type LightKind = keyof typeof LIGHTS;
export const LIGHT_KINDS = Object.keys(LIGHTS) as LightKind[];

export const LIGHT_SCHEMA: ComponentSchema = {
  label: 'Light',
  gizmo: 'light',
  fields: {
    enabled: { type: 'boolean', label: 'Enabled', default: true },
    kind: { type: 'select', label: 'Type', default: 'Directional', options: LIGHT_KINDS },
    color: { type: 'color', label: 'Color', default: '#ffffff' },
    intensity: { type: 'number', label: 'Intensity', default: 1, min: 0, step: 0.1 },
    range: { type: 'number', label: 'Range', default: 15, min: 0.1, step: 0.5, when: { kind: ['Point', 'Spot'] } },
    angle: { type: 'number', label: 'Angle', default: 50, min: 1, max: 170, step: 1, when: { kind: ['Spot'] } },
    softness: { type: 'number', label: 'Soft edge', default: 0.3, min: 0, max: 1, step: 0.05, when: { kind: ['Spot'] } },
    castShadows: { type: 'boolean', label: 'Shadows', default: false },
    shadowDistance: { type: 'number', label: 'Shadow distance', default: 50, min: 1, step: 5, when: { kind: ['Directional'] } },
  },
};

/** Takes a picture of its surroundings, which shiny things in its box reflect. */
export const PROBE_SCHEMA: ComponentSchema = {
  label: 'Reflection Probe',
  gizmo: 'probe',
  fields: {
    enabled: { type: 'boolean', label: 'Enabled', default: true },
    refresh: { type: 'select', label: 'Refresh', default: 'On start', options: ['On start', 'Every frame'] },
    center: { type: 'vec3', label: 'Box offset', default: [0, 0, 0], step: 0.1 },
    size: { type: 'vec3', label: 'Box size', default: [10, 5, 10], min: 0.01, step: 0.1 },
    boxProjection: { type: 'boolean', label: 'Box projection', default: true },
    intensity: { type: 'number', label: 'Intensity', default: 1, min: 0, step: 0.1 },
    importance: { type: 'number', label: 'Importance', default: 1, min: 0, step: 1 },
    resolution: { type: 'select', label: 'Resolution', default: '256', options: ['256', '512', '1024'] },
    near: { type: 'number', label: 'Near', default: 0.1, min: 0.001, step: 0.1 },
    far: { type: 'number', label: 'Far', default: 1000, min: 0.1, step: 10 },
    hiddenLayer: { type: 'text', label: 'Leave out layer', default: '' },
  },
};

const tiling = (label: string): FieldSchema => ({ type: 'number', label, default: 1, step: 0.5 });

export const MATERIAL_SCHEMA: ComponentSchema = {
  label: 'Material',
  fields: {
    color: { type: 'color', label: 'Color', default: '#ffffff' },
    texture: { type: 'image', label: 'Texture', default: '' },
    normalMap: { type: 'image', label: 'Normal map', default: '' },
    tilingX: tiling('Tiling X'),
    tilingY: tiling('Tiling Y'),
    roughness: { type: 'number', label: 'Roughness', default: 0.6, min: 0, max: 1, step: 0.05 },
    metalness: { type: 'number', label: 'Metalness', default: 0, min: 0, max: 1, step: 0.05 },
    emissive: { type: 'color', label: 'Glow', default: '#000000' },
    emissiveIntensity: { type: 'number', label: 'Glow strength', default: 1, min: 0, step: 0.1 },
    opacity: { type: 'number', label: 'Opacity', default: 1, min: 0, max: 1, step: 0.05 },
    doubleSided: { type: 'boolean', label: 'Both sides', default: false },
  },
};

/** Scene settings every project has. */
export const BUILT_IN_SETTINGS: Readonly<Record<string, ObjectSchema>> = {
  lighting: {
    label: 'Lighting',
    fields: {
      ambient: { type: 'number', label: 'Ambient light', default: 1, min: 0, step: 0.05 },
      sky: { type: 'color', label: 'From above', default: '#ffffff' },
      ground: { type: 'color', label: 'From below', default: '#8a9488' },
    },
  },
};
