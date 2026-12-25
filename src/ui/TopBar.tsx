import type { DockviewApi } from 'dockview-react';
import { ArrowLeft, Boxes, Clapperboard, Hammer, Package, Play, Plus, Redo2, Save, Square, Undo2, UserPlus } from 'lucide-react';
import { isDirty } from '../application/editorState';
import { COMMANDS, shortcutLabel } from './commands';
import { createMenu } from './createMenu';
import { CommandButton } from './components/CommandButton';
import { Logo } from './components/Logo';
import { MenuButton } from './components/Menu';
import { PANEL_IDS, panelTitle, resetLayout, togglePanel } from './dock';
import { buildGame, closeProject, leavePrefab, saveScene, switchScene } from './flows';
import { useEditorState, useServices } from './services';

export function TopBar({ dock }: { dock: DockviewApi | null }) {
  const { editor } = useServices();
  const project = useEditorState((s) => s.project?.name);
  return (
    <header>
      <div className="menubar">
        <Logo />
        <nav className="menus" aria-label="Main menu">
          <MenuButton items={() => ['newScene', '-', 'save', 'reload', '-', 'build', '-', 'closeProject']}>File</MenuButton>
          <MenuButton items={() => ['undo', 'redo', '-', 'copy', 'paste', 'duplicate', 'remove', '-', 'selectAll', 'deselect']}>Edit</MenuButton>
          <MenuButton items={() => [...createMenu(editor), '-', 'createPrefab', 'unpackPrefab', '-', 'focus', 'drop', 'resetTransform', 'toRoot']}>Object</MenuButton>
          <MenuButton items={() => (dock ? [
            ...PANEL_IDS.map((id) => ({ label: panelTitle(id), checked: Boolean(dock.getPanel(id)), run: () => togglePanel(dock, id) })),
            '-' as const,
            { label: 'Reset layout', run: () => resetLayout(dock) },
          ] : [])}
          >
            View
          </MenuButton>
        </nav>
        <button type="button" className="menu-button project-name" title="Show all projects" onClick={() => void closeProject(editor)}>
          <Boxes size={14} /> <span>{project}</span>
        </button>
      </div>
      <Toolbar />
    </header>
  );
}

function Toolbar() {
  const { editor } = useServices();
  const scenes = useEditorState((s) => s.scenes);
  const scene = useEditorState((s) => s.scene?.name ?? '');
  const prefab = useEditorState((s) => s.scene?.prefab === true);
  const dirty = useEditorState(isDirty);
  const busy = useEditorState((s) => s.busy);
  return (
    <div className="toolbar">
      <button type="button" className={`button ${dirty ? 'primary' : ''}`} title={`Save (${shortcutLabel(COMMANDS.save.shortcut)})`} disabled={!dirty || busy !== null} onClick={() => void saveScene(editor)}>
        <Save size={15} /> {busy === 'saving' ? 'Saving…' : 'Save'}
      </button>
      {prefab ? (
        <div className="prefab-open">
          <button type="button" className="button" disabled={busy !== null} onClick={() => void leavePrefab(editor)}><ArrowLeft size={15} /> Back to the scene</button>
          <Package size={15} /> <b>{scene}</b> <span>Changes reach every instance once saved</span>
        </div>
      ) : (
        <label className="scene-choice" title="Scene">
          <Clapperboard size={15} />
          <select className="input" aria-label="Scene" value={scene} disabled={!scenes.length || busy !== null} onChange={(e) => void switchScene(editor, e.target.value)}>
            {!scene && <option value="">No scene</option>}
            {scenes.map((name) => <option key={name}>{name}</option>)}
          </select>
        </label>
      )}
      <hr />
      <MenuButton items={() => createMenu(editor)}><Plus size={16} /> Add</MenuButton>
      <hr />
      <PlayControls />
      <button type="button" className="button" title={`Make a folder for a web host (${shortcutLabel(COMMANDS.build.shortcut)})`} disabled={busy !== null} onClick={() => void buildGame(editor)}>
        <Hammer size={15} /> {busy === 'building' ? 'Building…' : 'Build'}
      </button>
      <hr />
      <div className="toolbar-group">
        <CommandButton command="undo" icon={Undo2} />
        <CommandButton command="redo" icon={Redo2} />
      </div>
    </div>
  );
}

function PlayControls() {
  const { editor } = useServices();
  const ready = useEditorState((s) => s.scene !== null && s.busy === null);
  const play = useEditorState((s) => s.play);
  const together = useEditorState((s) => COMMANDS.playTogether.enabled(s));
  const shortcut = shortcutLabel(COMMANDS.play.shortcut);
  return (
    <div className="play-controls" role="group" aria-label="Game">
      {/* Without the focus on a button, the keys go to the game */}
      <button type="button" className="play" title={`Play (${shortcut})`} disabled={!ready || play !== 'stopped'} onClick={(e) => { e.currentTarget.blur(); COMMANDS.play.run(editor); }}>
        <Play size={15} /> {play === 'starting' ? 'Starting…' : play === 'stopped' ? 'Play' : 'Playing'}
      </button>
      <button type="button" className="stop" title={`Stop (${shortcut})`} aria-label="Stop" disabled={!ready || play === 'stopped'} onClick={(e) => { e.currentTarget.blur(); COMMANDS.play.run(editor); }}>
        <Square size={14} />
      </button>
      <button type="button" title="Play with one more player, in a new window" aria-label="Play with one more player" disabled={!together} onClick={(e) => { e.currentTarget.blur(); COMMANDS.playTogether.run(editor); }}>
        <UserPlus size={15} />
      </button>
    </div>
  );
}
