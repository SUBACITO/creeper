import type { DockviewApi } from 'dockview-react';
import { Boxes, Play, Redo2, Save, Square, Undo2 } from 'lucide-react';
import { isDirty } from '../application/editorState';
import { COMMANDS, shortcutLabel } from './commands';
import { createMenu } from './createMenu';
import { CommandButton } from './components/CommandButton';
import { MenuButton } from './components/Menu';
import { PANEL_IDS, panelTitle, resetLayout, togglePanel } from './dock';
import { closeProject, saveScene, switchScene } from './flows';
import { useEditorState, useServices } from './services';

export function TopBar({ dock }: { dock: DockviewApi | null }) {
  const { editor } = useServices();
  const project = useEditorState((s) => s.project?.name);
  const scenes = useEditorState((s) => s.scenes);
  const scene = useEditorState((s) => s.scene?.name ?? '');
  const dirty = useEditorState(isDirty);
  const busy = useEditorState((s) => s.busy);
  const play = useEditorState((s) => s.play);
  return (
    <header className="topbar">
      <strong className="brand">Creeper</strong>
      <nav className="menus" aria-label="Main menu">
        <MenuButton items={() => ['newScene', '-', 'save', 'reload', '-', 'closeProject']}>File</MenuButton>
        <MenuButton items={() => ['undo', 'redo', '-', 'copy', 'paste', 'duplicate', 'remove', '-', 'selectAll', 'deselect']}>Edit</MenuButton>
        <MenuButton items={() => [...createMenu(editor), '-', 'focus', 'drop', 'resetTransform', 'toRoot']}>Object</MenuButton>
        <MenuButton items={() => (dock ? [
          ...PANEL_IDS.map((id) => ({ label: panelTitle(id), checked: Boolean(dock.getPanel(id)), run: () => togglePanel(dock, id) })),
          '-' as const,
          { label: 'Reset layout', run: () => resetLayout(dock) },
        ] : [])}
        >
          View
        </MenuButton>
      </nav>
      <div className="topbar-scene">
        <button type="button" className="menu-button project-name" title="Show all projects" onClick={() => void closeProject(editor)}>
          <Boxes size={14} /> <span>{project}</span>
        </button>
        <select className="input" aria-label="Scene" value={scene} disabled={!scenes.length || busy !== null} onChange={(e) => void switchScene(editor, e.target.value)}>
          {!scene && <option value="">No scene</option>}
          {scenes.map((name) => <option key={name}>{name}</option>)}
        </select>
        <span className="dirty" role="status">{dirty ? 'Unsaved changes' : ''}</span>
      </div>
      <button
        type="button"
        className={`button play ${play === 'stopped' ? '' : 'active'}`}
        title={`${play === 'stopped' ? 'Play' : 'Stop'} (${shortcutLabel(COMMANDS.play.shortcut)})`}
        disabled={!scene || busy !== null}
        onClick={(e) => { e.currentTarget.blur(); COMMANDS.play.run(editor); }}
      >
        {play === 'stopped' ? <><Play size={14} /> Play</> : <><Square size={13} /> {play === 'starting' ? 'Starting…' : 'Stop'}</>}
      </button>
      <div className="topbar-actions">
        <CommandButton command="undo" icon={Undo2} />
        <CommandButton command="redo" icon={Redo2} />
        <button type="button" className="button primary" disabled={!dirty || busy !== null} onClick={() => void saveScene(editor)}>
          <Save size={14} /> {busy === 'saving' ? 'Saving…' : 'Save'}
        </button>
      </div>
    </header>
  );
}
