import { AppWindow, Network, Box, Component, Cuboid, Globe, Film, Folder, Lightbulb, Package, PanelsTopLeft, Sparkles, Spline, Video, Volume2, type LucideIcon } from 'lucide-react';
import { AUDIO_COMPONENT } from '../domain/audio';
import { CAMERA_COMPONENT } from '../domain/builtIn';
import { CINEMA_COMPONENT, DOLLY_TRACK_COMPONENT } from '../domain/cinema';
import { LIGHT_COMPONENT, PROBE_COMPONENT } from '../domain/looks';
import { NETWORK_MANAGER_COMPONENT } from '../domain/net';
import { PARTICLES_COMPONENT } from '../domain/particles';
import { CANVAS_COMPONENT, UI_COMPONENT } from '../domain/ui';
import type { Entity } from '../domain/scene';
import { SHAPE_COMPONENT } from '../domain/shapes';

const KINDS = {
  group: { icon: Folder, label: 'Group' },
  model: { icon: Box, label: 'Model' },
  override: { icon: Component, label: 'Model node' },
} as const;

/** How the panels show what an object is. */
export function entityLook({ kind, prefab, components }: Entity): { readonly icon: LucideIcon; readonly label: string } {
  if (prefab) return { icon: Package, label: 'Prefab' };
  if (kind === 'group' && CAMERA_COMPONENT in components) return { icon: Video, label: 'Camera' };
  if (kind === 'group' && CINEMA_COMPONENT in components) return { icon: Film, label: 'Cinema' };
  if (kind === 'group' && DOLLY_TRACK_COMPONENT in components) return { icon: Spline, label: 'Dolly Track' };
  if (kind === 'group' && LIGHT_COMPONENT in components) return { icon: Lightbulb, label: 'Light' };
  if (kind === 'group' && PROBE_COMPONENT in components) return { icon: Globe, label: 'Reflection Probe' };
  if (kind === 'group' && PARTICLES_COMPONENT in components) return { icon: Sparkles, label: 'Particles' };
  if (kind === 'group' && SHAPE_COMPONENT in components) return { icon: Cuboid, label: 'Shape' };
  if (kind === 'group' && NETWORK_MANAGER_COMPONENT in components) return { icon: Network, label: 'Network' };
  if (kind === 'group' && CANVAS_COMPONENT in components) return { icon: AppWindow, label: 'Canvas' };
  if (kind === 'group' && UI_COMPONENT in components) return { icon: PanelsTopLeft, label: 'UI' };
  if (kind === 'group' && AUDIO_COMPONENT in components) return { icon: Volume2, label: 'Audio' };
  return KINDS[kind];
}
