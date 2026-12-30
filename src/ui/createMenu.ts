import type { Editor } from '../application/editor';
import type { EntityId } from '../domain/scene';
import { LIGHT_KINDS } from '../domain/looks';
import { PARTICLE_PRESET_NAMES } from '../domain/particles';
import { SHAPE_NAMES } from '../domain/shapes';
import { UI_KINDS } from '../domain/ui';
import type { MenuItem } from './components/Menu';

/** Everything that can be created in a scene, at the root or inside an object. */
export function createMenu(editor: Editor, parentId: EntityId | null = null): MenuItem[] {
  const disabled = editor.state.scene === null;
  return [
    parentId ? { label: 'Group', disabled, run: () => editor.createGroup(parentId) } : 'createGroup',
    {
      label: '3D Object',
      disabled,
      items: SHAPE_NAMES.map((shape) => ({ label: shape, run: () => editor.createShape(shape, parentId) })),
    },
    { label: 'Light', disabled, items: LIGHT_KINDS.map((kind) => ({ label: `${kind} Light`, run: () => editor.createLight(kind, parentId) })) },
    { label: 'Reflection Probe', disabled, run: () => editor.createReflectionProbe(parentId) },
    { label: 'Particles', disabled, items: PARTICLE_PRESET_NAMES.map((preset) => ({ label: preset, run: () => editor.createParticles(preset, parentId) })) },
    { label: 'Camera', disabled, run: () => editor.createCamera(parentId) },
    {
      label: 'Cinema',
      disabled,
      items: [
        { label: 'Cinema Sequence', run: () => editor.createCinema(parentId) },
        { label: 'Dolly Track', run: () => editor.createDollyTrack(parentId) },
      ],
    },
    { label: 'UI', disabled, items: [...UI_KINDS.map((kind) => ({ label: kind, run: () => editor.createUi(kind, parentId) })), '-', { label: 'Canvas', run: () => editor.createCanvas(parentId) }] },
    { label: 'Audio Source', disabled, run: () => editor.createAudioSource(parentId) },
    { label: 'Network Manager', disabled, run: () => editor.createNetworkManager(parentId) },
  ];
}
