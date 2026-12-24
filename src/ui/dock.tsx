import { DockviewReact, type DockviewApi, type DockviewReadyEvent, type IDockviewPanelProps } from 'dockview-react';
import { Fragment, type FunctionComponent, type ReactNode } from 'react';
import { PanelBoundary } from './components/PanelBoundary';
import { ConsolePanel } from './panels/ConsolePanel';
import { HierarchyPanel } from './panels/HierarchyPanel';
import { InspectorPanel } from './panels/InspectorPanel';
import { ProjectPanel } from './panels/ProjectPanel';
import { ScenePanel } from './panels/ScenePanel';
import { ViewportPanel } from './panels/ViewportPanel';
import { useEditorState } from './services';

const STORAGE_KEY = 'creeper.layout.v1';

const PANELS = {
  viewport: { title: 'Scene', component: ViewportPanel },
  hierarchy: { title: 'Hierarchy', component: HierarchyPanel },
  inspector: { title: 'Inspector', component: InspectorPanel },
  scene: { title: 'Scene settings', component: ScenePanel },
  assets: { title: 'Project', component: ProjectPanel },
  console: { title: 'Console', component: ConsolePanel },
} satisfies Record<string, { title: string; component: FunctionComponent }>;

export type PanelId = keyof typeof PANELS;
export const PANEL_IDS = Object.keys(PANELS) as PanelId[];
export const panelTitle = (id: PanelId) => PANELS[id].title;

/** Changes made while playing would not reach the running copy. */
const EDITING_PANELS: ReadonlySet<PanelId> = new Set(['hierarchy', 'inspector', 'scene', 'assets']);

function LockedWhilePlaying({ children }: { children: ReactNode }) {
  const playing = useEditorState((s) => s.play !== 'stopped');
  return <div className="lockable" inert={playing}>{children}</div>;
}

const components: Record<string, FunctionComponent<IDockviewPanelProps>> = Object.fromEntries(
  PANEL_IDS.map((id) => {
    const Panel = PANELS[id].component;
    const Locked = EDITING_PANELS.has(id) ? LockedWhilePlaying : Fragment;
    return [id, () => <PanelBoundary><Locked><Panel /></Locked></PanelBoundary>];
  }),
);
const theme = { name: 'creeper', className: 'dockview-theme-dark dock-theme', colorScheme: 'dark' } as const;

const MIN_WIDTH: Partial<Record<PanelId, number>> = { hierarchy: 170, inspector: 260, scene: 260 };

const panel = (id: PanelId) => ({ id, component: id, title: PANELS[id].title, minimumWidth: MIN_WIDTH[id] });

export function resetLayout(api: DockviewApi): void {
  api.clear();
  api.addPanel(panel('viewport'));
  api.addPanel({ ...panel('assets'), position: { referencePanel: 'viewport', direction: 'below' }, initialHeight: 230 });
  api.addPanel({ ...panel('console'), position: { referencePanel: 'assets', direction: 'within' }, inactive: true });
  api.addPanel({ ...panel('hierarchy'), position: { referencePanel: 'viewport', direction: 'left' }, initialWidth: 250 });
  api.addPanel({ ...panel('inspector'), position: { direction: 'right' }, initialWidth: 300 });
  api.addPanel({ ...panel('scene'), position: { referencePanel: 'inspector', direction: 'within' }, inactive: true });
}

export function togglePanel(api: DockviewApi, id: PanelId): void {
  const open = api.getPanel(id);
  if (open) open.api.close();
  else api.addPanel({ ...panel(id), position: { direction: id === 'assets' || id === 'console' ? 'below' : 'right' }, initialWidth: 300, initialHeight: 230 });
}

export function Dock({ onReady }: { onReady: (api: DockviewApi) => void }) {
  const ready = ({ api }: DockviewReadyEvent) => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) api.fromJSON(JSON.parse(saved));
    } catch {
      localStorage.removeItem(STORAGE_KEY); // saved by an incompatible version
    }
    if (!api.panels.length) resetLayout(api);
    // A saved layout has the titles of the version that saved it
    for (const { id, api: open } of api.panels) if (id in PANELS) open.setTitle(panelTitle(id as PanelId));
    api.onDidLayoutChange(() => localStorage.setItem(STORAGE_KEY, JSON.stringify(api.toJSON())));
    onReady(api);
  };
  return <DockviewReact className="dock" theme={theme} components={components} onReady={ready} />;
}
