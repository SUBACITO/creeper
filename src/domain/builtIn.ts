import { ANIMATOR_COMPONENT, ANIMATOR_SCHEMA } from './animator';
import { AUDIO_COMPONENT, AUDIO_SCHEMA } from './audio';
import {
  ASPECT_RATIOS, CINEMA_COMPONENT, CINEMA_SCHEMA, DOLLY_TRACK_COMPONENT, DOLLY_TRACK_SCHEMA, LENS_PRESETS,
} from './cinema';
import { LIGHT_COMPONENT, LIGHT_SCHEMA, MATERIAL_COMPONENT, MATERIAL_SCHEMA, PROBE_COMPONENT, PROBE_SCHEMA } from './looks';
import { NETWORK_SCHEMAS } from './net';
import { PARTICLES_COMPONENT, PARTICLES_SCHEMA } from './particles';
import { PHYSICS } from './physics';
import type { ComponentSchema, FieldSchema } from './schema';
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
    lens: { type: 'select', label: 'Lens', default: 'Custom', options: LENS_PRESETS },
    fov: { type: 'number', label: 'Field of view', default: 60, min: 1, max: 179, step: 1, when: { lens: ['Custom'] } },
    near: { type: 'number', label: 'Near', default: 0.1, min: 0.01, step: 0.1 },
    far: { type: 'number', label: 'Far', default: 1000, min: 1, step: 10 },
    aspect: { type: 'select', label: 'Letterbox', default: 'Free', options: ASPECT_RATIOS },
    guides: { type: 'boolean', label: 'Composition guides', default: false },
    lookAt: { type: 'text', label: 'Look at (path)', default: '' },
    follow: { type: 'text', label: 'Follow (path)', default: '' },
    followOffset: { type: 'vec3', label: 'Follow offset', default: [0, 2, 5], step: 0.1 },
    damping: { type: 'number', label: 'Follow damping', default: 5, min: 0, max: 30, step: 0.5 },
    dollyTrack: { type: 'text', label: 'Dolly track (path)', default: '' },
    dollyPosition: { type: 'number', label: 'Dolly position', default: 0, min: 0, max: 1, step: 0.01 },
    shake: { type: 'number', label: 'Camera shake', default: 0, min: 0, max: 2, step: 0.05 },
    shakeSpeed: { type: 'number', label: 'Shake speed', default: 12, min: 1, max: 40, step: 1 },
  },
};

/** Changes the finished picture of the camera on the same object. */
export const POST_COMPONENT = 'PostProcessing';

const amount = (label: string, value: number, min = 0): FieldSchema => ({ type: 'number', label, default: value, min, max: 1, step: 0.05 });

export const POST_SCHEMA: ComponentSchema = {
  label: 'Post Processing',
  fields: {
    enabled: { type: 'boolean', label: 'Enabled', default: true },
    toneMapping: { type: 'select', label: 'Tone mapping', default: 'Neutral', options: ['None', 'Neutral', 'ACES', 'AgX'] },
    exposure: { type: 'number', label: 'Exposure', default: 0, min: -10, max: 10, step: 0.1 },
    contrast: amount('Contrast', 0, -1),
    saturation: amount('Saturation', 0, -1),
    temperature: amount('Temperature', 0, -1),
    filter: { type: 'color', label: 'Color filter', default: '#ffffff' },
    ambientOcclusion: amount('Ambient occlusion', 0),
    occlusionRadius: { type: 'number', label: 'Occlusion radius', default: 0.5, min: 0.01, step: 0.05 },
    bloom: { type: 'number', label: 'Bloom', default: 0.3, min: 0, step: 0.05 },
    bloomThreshold: { type: 'number', label: 'Bloom threshold', default: 1, min: 0, step: 0.05 },
    bloomSpread: amount('Bloom spread', 0.7),
    vignette: amount('Vignette', 0.25),
    vignetteSoftness: amount('Vignette softness', 0.6),
    vignetteColor: { type: 'color', label: 'Vignette color', default: '#000000' },
    chromaticAberration: amount('Color fringes', 0),
    grain: amount('Film grain', 0),
  },
};

/** Behind and above an object, to follow it. */
export const FOLLOW_VIEW: Transform = { position: [0, 2, 5], rotation: [-15, 0, 0], scale: [1, 1, 1] };

/** Components every project has. The runtime knows them. */
export const BUILT_IN: Readonly<Record<string, ComponentSchema>> = {
  [SHAPE_COMPONENT]: SHAPE_SCHEMA,
  [MATERIAL_COMPONENT]: MATERIAL_SCHEMA,
  [LIGHT_COMPONENT]: LIGHT_SCHEMA,
  [PROBE_COMPONENT]: PROBE_SCHEMA,
  [PARTICLES_COMPONENT]: PARTICLES_SCHEMA,
  [CAMERA_COMPONENT]: CAMERA_SCHEMA,
  [POST_COMPONENT]: POST_SCHEMA,
  [CINEMA_COMPONENT]: CINEMA_SCHEMA,
  [DOLLY_TRACK_COMPONENT]: DOLLY_TRACK_SCHEMA,
  [ANIMATOR_COMPONENT]: ANIMATOR_SCHEMA,
  [AUDIO_COMPONENT]: AUDIO_SCHEMA,
  [CANVAS_COMPONENT]: CANVAS_SCHEMA,
  [UI_COMPONENT]: UI_SCHEMA,
  ...PHYSICS,
  ...NETWORK_SCHEMAS,
};
