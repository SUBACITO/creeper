import type { ComponentSchema } from './schema';

export const AUDIO_COMPONENT = 'AudioSource';

export const AUDIO_SCHEMA: ComponentSchema = {
  label: 'Audio Source',
  fields: {
    enabled: { type: 'boolean', label: 'Enabled', default: true },
    clip: { type: 'sound', label: 'Sound', default: '' },
    playOnStart: { type: 'boolean', label: 'Play on start', default: true },
    loop: { type: 'boolean', label: 'Loop', default: false },
    volume: { type: 'number', label: 'Volume', default: 1, min: 0, max: 1, step: 0.05 },
    pitch: { type: 'number', label: 'Pitch', default: 1, min: 0.1, max: 4, step: 0.05 },
    spatial: { type: 'boolean', label: '3D sound', default: true },
    range: { type: 'number', label: 'Range', default: 20, min: 0.1, step: 1, when: { spatial: ['true'] } },
  },
};
