import type { DockviewApi } from 'dockview-react';
import 'dockview-react/dist/styles/dockview.css';
import { useEffect, useState } from 'react';
import { useShortcuts } from './commands';
import { DialogHost } from './dialogs';
import { Dock, showPanel } from './dock';
import { Hub } from './Hub';
import { setPanelOpener } from './openPanel';
import { StatusBar } from './StatusBar';
import { ServicesContext, useEditorState, type Services } from './services';
import './styles/tokens.css';
import './styles/app.css';
import { TopBar } from './TopBar';

export function App({ services }: { services: Services }) {
  return (
    <ServicesContext value={services}>
      <Shell />
    </ServicesContext>
  );
}

function Shell() {
  const open = useEditorState((s) => s.project !== null);
  useShortcuts();
  return (
    <div className="app">
      {open ? <Workspace /> : <Hub />}
      <Toast />
      <DialogHost />
    </div>
  );
}

function Workspace() {
  const [dock, setDock] = useState<DockviewApi | null>(null);
  useEffect(() => setPanelOpener(dock && ((id) => showPanel(dock, id))), [dock]);
  return (
    <>
      <TopBar dock={dock} />
      <Dock onReady={setDock} />
      <StatusBar dock={dock} />
    </>
  );
}

/** Shows the newest message that matters; everything stays in the console. */
function Toast() {
  const entry = useEditorState((s) => s.log.findLast((e) => e.level !== 'info'));
  const [dismissed, setDismissed] = useState(0);
  useEffect(() => {
    if (!entry) return;
    const timer = setTimeout(() => setDismissed(entry.id), entry.level === 'success' ? 2500 : 6000);
    return () => clearTimeout(timer);
  }, [entry?.id]); // not `entry`: its count changes while a game repeats it
  return entry && entry.id > dismissed
    ? <p className={`toast ${entry.level}`} role={entry.level === 'error' ? 'alert' : 'status'}>{entry.message}</p>
    : null;
}
