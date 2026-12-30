import type { JsonObject } from './json';
import type { ColorStop, ComponentSchema, CurvePoint, FieldSchema } from './schema';

export const PARTICLES_COMPONENT = 'ParticleSystem';

/** Colors with their opacity, one after the other. */
const gradient = (...stops: [at: number, color: string, alpha: number][]): ColorStop[] => stops.map(([at, color, alpha]) => ({ at, color, alpha }));
const curve = (...points: [at: number, value: number][]): CurvePoint[] => points.map(([at, value]) => ({ at, value }));

const inGroup = <T extends Record<string, FieldSchema>>(group: string, fields: T) =>
  Object.fromEntries(Object.entries(fields).map(([key, field]) => [key, { ...field, group }]));

export const PARTICLES_SCHEMA: ComponentSchema = {
  label: 'Particle System',
  gizmo: 'emitter',
  fields: {
    enabled: { type: 'boolean', label: 'Enabled', default: true },
    playOnStart: { type: 'boolean', label: 'Play on start', default: true },
    loop: { type: 'boolean', label: 'Loop', default: true },
    duration: { type: 'number', label: 'Duration', default: 5, min: 0.05, step: 0.1 },
    prewarm: { type: 'boolean', label: 'Already going', default: false },
    max: { type: 'number', label: 'At most', default: 1000, min: 1, max: 20000, step: 100 },
    lifetime: { type: 'range', label: 'Lifetime', default: [1.5, 2], min: 0.01, step: 0.1 },
    speed: { type: 'range', label: 'Speed', default: [1.5, 2], step: 0.1 },
    size: { type: 'range', label: 'Size', default: [0.2, 0.3], min: 0, step: 0.05 },
    rotation: { type: 'range', label: 'Rotation', default: [0, 0], step: 5 },
    followObject: { type: 'boolean', label: 'Move with object', default: false },
    ...inGroup('How many', {
      rate: { type: 'number', label: 'Per second', default: 20, min: 0, step: 1 },
      rateByDistance: { type: 'number', label: 'Per metre moved', default: 0, min: 0, step: 1 },
      burst: { type: 'number', label: 'At once', default: 0, min: 0, step: 1 },
      burstTimes: { type: 'number', label: 'Times', default: 1, min: 1, step: 1 },
      burstEvery: { type: 'number', label: 'Seconds between', default: 0.5, min: 0.01, step: 0.05 },
    }),
    ...inGroup('Origin', {
      shape: { type: 'select', label: 'Shape', default: 'Cone', options: ['Cone', 'Sphere', 'Circle', 'Box', 'Line'] },
      angle: { type: 'number', label: 'Angle', default: 15, min: 0, max: 180, step: 1, when: { shape: ['Cone'] } },
      radius: { type: 'number', label: 'Radius', default: 0.2, min: 0, step: 0.05, when: { shape: ['Cone', 'Sphere', 'Circle', 'Line'] } },
      box: { type: 'vec3', label: 'Box size', default: [1, 1, 1], min: 0, step: 0.1, when: { shape: ['Box'] } },
    }),
    ...inGroup('Movement', {
      gravity: { type: 'number', label: 'Gravity', default: 0, step: 0.1 },
      force: { type: 'vec3', label: 'Wind', default: [0, 0, 0], step: 0.1 },
      drag: { type: 'number', label: 'Air drag', default: 0, min: 0, step: 0.1 },
      swirl: { type: 'number', label: 'Swirl', default: 0, step: 10 },
      turbulence: { type: 'number', label: 'Turbulence', default: 0, min: 0, step: 0.05 },
      turbulenceSpeed: { type: 'number', label: 'Turbulence speed', default: 1, min: 0, step: 0.1 },
      spin: { type: 'range', label: 'Spin', default: [0, 0], step: 5 },
    }),
    ...inGroup('Over its lifetime', {
      colors: { type: 'gradient', label: 'Color', default: gradient([0, '#ffffff', 0], [0.1, '#ffffff', 1], [1, '#ffffff', 0]) },
      sizes: { type: 'curve', label: 'Size', default: curve([0, 1], [1, 1]) },
    }),
    ...inGroup('Look', {
      colorVariety: { type: 'number', label: 'Color variety', default: 0, min: 0, max: 1, step: 0.05 },
      brightness: { type: 'number', label: 'Brightness', default: 1, min: 0, step: 0.1 },
      look: { type: 'select', label: 'Look', default: 'Soft', options: ['Soft', 'Cloud', 'Disc', 'Square'] },
      texture: { type: 'image', label: 'Picture', default: '' },
      blending: { type: 'select', label: 'Blending', default: 'Normal', options: ['Normal', 'Additive'] },
      stretch: { type: 'number', label: 'Stretch', default: 0, min: 0, step: 0.01 },
    }),
  },
};

/** Ready-made ones. `height` is how far above the point the author looks at they go. */
export const PARTICLE_PRESETS = {
  Fire: { height: 0.25, values: {
    prewarm: true, rate: 45, lifetime: [0.7, 1.1], speed: [1.1, 1.7], size: [0.5, 0.8], angle: 8, radius: 0.25, turbulence: 0.12, look: 'Cloud', blending: 'Additive', brightness: 1.5,
    colors: gradient([0, '#ffc04a', 0], [0.12, '#ffa63d', 0.38], [0.5, '#ff6a1a', 0.32], [1, '#a81404', 0]), sizes: curve([0, 0.6], [0.2, 1], [1, 0.15]),
  } },
  Smoke: { height: 0, values: {
    prewarm: true, rate: 10, lifetime: [3, 4.5], speed: [0.7, 1.1], size: [1.6, 2.4], rotation: [0, 360], spin: [-20, 20], angle: 10, turbulence: 0.3, force: [0.12, 0, 0], look: 'Cloud',
    colors: gradient([0, '#6b6b6b', 0], [0.12, '#808080', 0.5], [0.6, '#b0b0b0', 0.25], [1, '#cccccc', 0]), sizes: curve([0, 0.2], [0.4, 0.7], [1, 1]),
  } },
  Snow: { height: 9, values: {
    prewarm: true, rate: 220, max: 3000, lifetime: [9, 12], shape: 'Box', box: [20, 0, 20], speed: [-1.3, -0.8], turbulence: 0.6, size: [0.05, 0.1], look: 'Disc',
    colors: gradient([0, '#ffffff', 0.95]),
  } },
  Rain: { height: 9, values: {
    prewarm: true, rate: 3500, max: 3000, lifetime: [0.65, 0.7], shape: 'Box', box: [20, 0, 20], speed: [-14, -12], size: [0.02, 0.03], stretch: 0.04,
    colors: gradient([0, '#dbe8f5', 0.8]),
  } },
  Sparks: { height: 0.5, values: {
    duration: 1.5, rate: 0, burst: 60, lifetime: [0.4, 1], angle: 60, radius: 0.05, speed: [2, 6.5], gravity: 9.8, drag: 0.6, size: [0.02, 0.05], stretch: 0.03,
    blending: 'Additive', brightness: 3, colors: gradient([0, '#fff0b8', 1], [0.4, '#ffb347', 1], [1, '#ff3d0a', 0]), sizes: curve([0, 1], [1, 0.4]),
  } },
  Confetti: { height: 0, values: {
    duration: 5, rate: 0, burst: 150, lifetime: [3, 5], angle: 30, radius: 0.1, speed: [6, 14], gravity: 3, drag: 1.6, turbulence: 0.5, size: [0.07, 0.14],
    rotation: [0, 360], spin: [-360, 360], look: 'Square', colorVariety: 1, colors: gradient([0, '#ff4d6d', 1], [0.85, '#ff4d6d', 1], [1, '#ff4d6d', 0]),
  } },
  Portal: { height: 1, values: {
    prewarm: true, rate: 120, lifetime: [1, 1.8], shape: 'Circle', radius: 0.8, speed: [-0.5, -0.3], swirl: 160, force: [0, 0.5, 0], size: [0.05, 0.12],
    blending: 'Additive', brightness: 2, colors: gradient([0, '#4de1ff', 0], [0.2, '#4de1ff', 1], [0.7, '#9a5cff', 0.9], [1, '#ff4dd8', 0]), sizes: curve([0, 0.3], [0.3, 1], [1, 0]),
  } },
} as const satisfies Record<string, { height: number; values: JsonObject }>;

export type ParticlePreset = keyof typeof PARTICLE_PRESETS;
export const PARTICLE_PRESET_NAMES = Object.keys(PARTICLE_PRESETS) as ParticlePreset[];
