import { Box, Component, Cuboid, Folder, Lightbulb, Video, type LucideIcon } from 'lucide-react';
import { CAMERA_COMPONENT } from '../domain/builtIn';
import { LIGHT_COMPONENT } from '../domain/looks';
import type { Entity } from '../domain/scene';
import { SHAPE_COMPONENT } from '../domain/shapes';

const KINDS = {
  group: { icon: Folder, label: 'Group' },
  model: { icon: Box, label: 'Model' },
  override: { icon: Component, label: 'Model node' },
} as const;

/** How the panels show what an object is. */
export function entityLook({ kind, components }: Entity): { readonly icon: LucideIcon; readonly label: string } {
  if (kind === 'group' && CAMERA_COMPONENT in components) return { icon: Video, label: 'Camera' };
  if (kind === 'group' && LIGHT_COMPONENT in components) return { icon: Lightbulb, label: 'Light' };
  if (kind === 'group' && SHAPE_COMPONENT in components) return { icon: Cuboid, label: 'Shape' };
  return KINDS[kind];
}
