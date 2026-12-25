import type { DockviewApi } from 'dockview-react';
import { CircleCheck, Folder, Save, SquareTerminal } from 'lucide-react';
import { isDirty } from '../application/editorState';
import { showPanel } from './dock';
import { useEditorState } from './services';

/** The two bottom panels, the newest message, and whether everything is saved. */
export function StatusBar({ dock }: { dock: DockviewApi | null }) {
  const entry = useEditorState((s) => s.log.at(-1));
  const hasScene = useEditorState((s) => s.scene !== null);
  const dirty = useEditorState(isDirty);
  return (
    <footer className="statusbar">
      <button type="button" className="menu-button" title="Show the Project panel" onClick={() => dock && showPanel(dock, 'assets')}><Folder size={14} /> Project</button>
      <button type="button" className="menu-button" title="Show the Console panel" onClick={() => dock && showPanel(dock, 'console')}><SquareTerminal size={14} /> Console</button>
      <span className={`status-message ${entry?.level ?? ''}`} title={entry?.message}>{entry?.message}</span>
      <span className={`save-state ${dirty ? 'dirty' : ''}`} role="status">
        {hasScene && (dirty ? <><Save size={14} /> Unsaved changes</> : <><CircleCheck size={14} /> All saved</>)}
      </span>
    </footer>
  );
}
