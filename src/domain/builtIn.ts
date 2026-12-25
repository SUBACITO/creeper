import { ANIMATOR_COMPONENT, ANIMATOR_SCHEMA } from './animator';
import { AUDIO_COMPONENT, AUDIO_SCHEMA } from './audio';
import { LIGHT_COMPONENT, LIGHT_SCHEMA, MATERIAL_COMPONENT, MATERIAL_SCHEMA } from './looks';
import { NETWORK_SCHEMAS } from './net';
import { PHYSICS } from './physics';
import type { ComponentSchema } from './schema';
import { SHAPE_COMPONENT, SHAPE_SCHEMA } from './shapes';
import { CANVAS_COMPONENT, CANVAS_SCHEMA, UI_COMPONENT, UI_SCHEMA } from './ui';
import type { Transform } from './transform';

/** Makes an object a camera. The game shows what the first one that is on sees. */
export const CAMERA_COMPONENT = 'Camera';

export const CAMERA_SCHEMA: ComponentSchema = {
  label: 'Camera',
  gizmo: 'camera',
  fields: {
    enabled: { type: 'boolean', label: 'Enabled', default: true },
    fov: { type: 'number', label: 'Field of view', default: 60, min: 1, max: 179, step: 1 },
    near: { type: 'number', label: 'Near', default: 0.1, min: 0.01, step: 0.1 },
    far: { type: 'number', label: 'Far', default: 1000, min: 1, step: 10 },
  },
};

/** Behind and above an object, to follow it. */
export const FOLLOW_VIEW: Transform = { position: [0, 2, 5], rotation: [-15, 0, 0], scale: [1, 1, 1] };

/** Components every project has. The runtime knows them. */
export const BUILT_IN: Readonly<Record<string, ComponentSchema>> = {
  [SHAPE_COMPONENT]: SHAPE_SCHEMA,
  [MATERIAL_COMPONENT]: MATERIAL_SCHEMA,
  [LIGHT_COMPONENT]: LIGHT_SCHEMA,
  [CAMERA_COMPONENT]: CAMERA_SCHEMA,
  [ANIMATOR_COMPONENT]: ANIMATOR_SCHEMA,
  [AUDIO_COMPONENT]: AUDIO_SCHEMA,
  [CANVAS_COMPONENT]: CANVAS_SCHEMA,
  [UI_COMPONENT]: UI_SCHEMA,
  ...PHYSICS,
  ...NETWORK_SCHEMAS,
};
