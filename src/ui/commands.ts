import { useEffect } from 'react';
import type { Editor } from '../application/editor';
import { isDirty, type EditorState } from '../application/editorState';
import { buildGame, closeProject, makePrefab, newScene, playTogether, reloadScene, saveScene } from './flows';
import { useServices } from './services';

export interface Command {
  readonly label: string;
  /** `Mod` is Ctrl, or Cmd on a Mac. */
  readonly shortcut?: string;
  readonly enabled?: (state: EditorState) => boolean;
  readonly run: (editor: Editor) => void;
}

const hasScene = (s: EditorState) => s.scene !== null;
/** The one object that is selected. */
const single = (s: EditorState) => (s.selection.length === 1 ? s.scene?.entities.get(s.selection[0]!) ?? null : null);
const hasSelection = (s: EditorState) => s.selection.length > 0;

/** One definition per action; menus, buttons and the keyboard all use it. */
export const COMMANDS = {
  newScene: { label: 'New scene…', enabled: (s) => s.project !== null, run: (e) => void newScene(e) },
  closeProject: { label: 'Projects…', enabled: (s) => s.project !== null, run: (e) => void closeProject(e) },
  reload: { label: 'Reload from disk', enabled: hasScene, run: (e) => void reloadScene(e) },
  build: { label: 'Build game…', shortcut: 'Mod+B', enabled: (s) => s.project !== null && !s.busy, run: (e) => void buildGame(e) },
  createPrefab: {
    label: 'Create prefab…', run: (e) => void makePrefab(e, e.state.selection[0]!),
    enabled: (s) => { const entity = single(s); return entity !== null && entity.kind !== 'override' && !entity.prefab; },
  },
  unpackPrefab: {
    label: 'Unpack prefab', run: (e) => e.unpackPrefabs(e.state.selection),
    enabled: (s) => s.selection.some((id) => s.scene?.entities.get(id)?.prefab),
  },
  play: {
    label: 'Play / Stop', shortcut: 'Mod+P', enabled: hasScene,
    run: (e) => { if (e.state.play === 'stopped') void e.play(); else e.stop(); },
  },
  playTogether: {
    label: 'Play with one more player', enabled: (s) => hasScene(s) && !s.scene?.prefab && !s.busy,
    run: (e) => void playTogether(e),
  },
  save: { label: 'Save', shortcut: 'Mod+S', enabled: (s) => isDirty(s) && !s.busy, run: (e) => void saveScene(e) },
  undo: { label: 'Undo', shortcut: 'Mod+Z', enabled: (s) => s.past.length > 0, run: (e) => e.undo() },
  redo: { label: 'Redo', shortcut: 'Mod+Shift+Z', enabled: (s) => s.future.length > 0, run: (e) => e.redo() },
  copy: { label: 'Copy', shortcut: 'Mod+C', enabled: hasSelection, run: (e) => e.copySelected() },
  paste: { label: 'Paste', shortcut: 'Mod+V', enabled: hasScene, run: (e) => e.paste() },
  duplicate: { label: 'Duplicate', shortcut: 'Mod+D', enabled: hasSelection, run: (e) => e.duplicateSelected() },
  remove: { label: 'Delete', shortcut: 'Delete', enabled: hasSelection, run: (e) => e.removeSelected() },
  selectAll: { label: 'Select all', shortcut: 'Mod+A', enabled: hasScene, run: (e) => e.selectAll() },
  deselect: { label: 'Deselect', shortcut: 'Escape', enabled: hasSelection, run: (e) => e.select([]) },
  createGroup: { label: 'Create group', shortcut: 'Mod+G', enabled: hasScene, run: (e) => e.createGroup() },
  focus: { label: 'Focus selection', shortcut: 'F', enabled: hasSelection, run: (e) => e.focusSelection() },
  drop: { label: 'Drop to ground', shortcut: 'End', enabled: hasSelection, run: (e) => e.dropToGround() },
  resetTransform: { label: 'Reset transform', enabled: hasSelection, run: (e) => e.resetTransform() },
  toRoot: {
    label: 'Move to scene root', enabled: hasSelection, run: (e) => e.reparent(e.state.selection, null),
  },
  select: { label: 'Select', shortcut: 'Q', run: (e) => e.setTool('select') },
  translate: { label: 'Move', shortcut: 'W', run: (e) => e.setTool('translate') },
  rotate: { label: 'Rotate', shortcut: 'E', run: (e) => e.setTool('rotate') },
  scale: { label: 'Scale', shortcut: 'R', run: (e) => e.setTool('scale') },
  toggleSpace: {
    label: 'World / local axes', shortcut: 'X', run: (e) => e.setSpace(e.state.space === 'world' ? 'local' : 'world'),
  },
  toggleSnap: { label: 'Snap', shortcut: 'G', run: (e) => e.setSnap(!e.state.snap) },
} satisfies Record<string, Command>;

export type CommandId = keyof typeof COMMANDS;

const isMac = /Mac|iPhone|iPad/.test(navigator.userAgent);

export function shortcutLabel(shortcut: string): string {
  return shortcut.replace('Mod', isMac ? '⌘' : 'Ctrl');
}

function shortcutOf(event: KeyboardEvent): string {
  const key = event.code.startsWith('Key') ? event.code.slice(3) : event.key;
  return `${event.ctrlKey || event.metaKey ? 'Mod+' : ''}${event.shiftKey ? 'Shift+' : ''}${key}`;
}

const byShortcut = new Map<string, Command>([
  ...Object.values(COMMANDS as Record<string, Command>).flatMap((c) => (c.shortcut ? [[c.shortcut, c] as const] : [])),
  ['Mod+Y', COMMANDS.redo],
]);

export function useShortcuts(): void {
  const { editor } = useServices();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (document.querySelector('dialog[open]') || event.altKey) return;
      const shortcut = shortcutOf(event);
      const command = byShortcut.get(shortcut);
      if (!command) return;
      // The running game gets the other keys
      if (editor.state.play !== 'stopped' && command !== COMMANDS.play && command !== COMMANDS.save) return;
      const typing = target.matches('input:not([type=checkbox], [type=range], [type=color]), textarea, select');
      if (typing && command !== COMMANDS.save && command !== COMMANDS.play) return;
      // Text selected in the console can still be copied
      if (command === COMMANDS.copy && !getSelection()?.isCollapsed) return;
      event.preventDefault();
      if (typing) target.blur(); // commit the field being edited before saving
      if (command.enabled?.(editor.state) ?? true) command.run(editor);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [editor]);
}
