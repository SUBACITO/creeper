import type { ComponentSchema } from './schema';

export const NETWORK_MANAGER_COMPONENT = 'NetworkManager';

/** The same values as the runtime's defaults; a test keeps them together. */
export const NETWORK_SCHEMAS: Readonly<Record<string, ComponentSchema>> = {
  [NETWORK_MANAGER_COMPONENT]: {
    label: 'Network Manager',
    fields: {
      enabled: { type: 'boolean', label: 'Enabled', default: true },
      server: { type: 'text', label: 'Server', default: '' },
      autoJoin: { type: 'boolean', label: 'Join on start', default: true },
      maxPlayers: { type: 'number', label: 'Max players', default: 8, min: 1, max: 200, step: 1 },
      playerPrefab: { type: 'text', label: 'Player prefab', default: '' },
      spacing: { type: 'number', label: 'Player spacing', default: 1.5, min: 0, step: 0.5 },
      maxSpeed: { type: 'number', label: 'Max speed', default: 20, min: 0, step: 1 },
      viewDistance: { type: 'number', label: 'View distance', default: 0, min: 0, step: 10 },
      login: { type: 'boolean', label: 'Login needed', default: false },
    },
  },
  NetworkObject: {
    label: 'Network Object',
    fields: { ownerScripts: { type: 'boolean', label: 'Scripts for owner only', default: false } },
  },
  NetworkTransform: {
    label: 'Network Transform',
    fields: {
      enabled: { type: 'boolean', label: 'Enabled', default: true },
      delay: { type: 'number', label: 'Delay (s)', default: 0.1, min: 0, max: 1, step: 0.05 },
      snapDistance: { type: 'number', label: 'Snap distance', default: 5, min: 0, step: 0.5 },
    },
  },
  NetworkAnimator: { label: 'Network Animator', fields: {} },
};
