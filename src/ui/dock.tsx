import { DockviewDefaultTab, DockviewReact, type DockviewApi, type DockviewReadyEvent, type IDockviewPanelHeaderProps, type IDockviewPanelProps } from 'dockview-react';
import { Film, Folder, Globe, PackageOpen, Workflow, Layers, SlidersHorizontal, SquareTerminal, Video, type LucideIcon } from 'lucide-react';
import { Fragment, type FunctionComponent, type ReactNode } from 'react';
import { PanelBoundary } from './components/PanelBoundary';
import { AnimatorPanel } from './panels/AnimatorPanel';
import { CinemaPanel } from './panels/CinemaPanel';
import { ConsolePanel } from './panels/ConsolePanel';
import { HierarchyPanel } from './panels/HierarchyPanel';
import { InspectorPanel } from './panels/InspectorPanel';
import { PackagesPanel } from './panels/PackagesPanel';
import { ProjectPanel } from './panels/ProjectPanel';
import { ScenePanel } from './panels/ScenePanel';
import { ViewportPanel } from './panels/ViewportPanel';
import { useEditorState } from './services';

const STORAGE_KEY = 'creeper.layout.v2';

const PANELS = {
  viewport: { title: 'Scene', icon: Video, component: ViewportPanel },
  hierarchy: { title: 'Hierarchy', icon: Layers, component: HierarchyPanel },
  inspector: { title: 'Inspector', icon: SlidersHorizontal, component: InspectorPanel },
  scene: { title: 'Scene settings', icon: Globe, component: ScenePanel },
  assets: { title: 'Project', icon: Folder, component: ProjectPanel },
  packages: { title: 'Packages', icon: PackageOpen, component: PackagesPanel },
  console: { title: 'Console', icon: SquareTerminal, component: ConsolePanel },
  animator: { title: 'Animator', icon: Workflow, component: AnimatorPanel },
  cinema: { title: 'Cinema', icon: Film, component: CinemaPanel },
} satisfies Record<string, { title: string; icon: LucideIcon; component: FunctionComponent }>;

export type PanelId = keyof typeof PANELS;
export const PANEL_IDS = Object.keys(PANELS) as PanelId[];
export const panelTitle = (id: PanelId) => PANELS[id].title;

/** Changes made while playing would not reach the running copy. */
const EDITING_PANELS: ReadonlySet<PanelId> = new Set(['hierarchy', 'inspector', 'scene', 'assets', 'packages', 'animator']);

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

function Tab(props: IDockviewPanelHeaderProps) {
  const Icon = PANELS[props.api.id as PanelId]?.icon;
  return <div className="dock-tab">{Icon && <Icon size={14} />}<DockviewDefaultTab {...props} /></div>;
}

const theme = { name: 'creeper', className: 'dockview-theme-dark dock-theme', colorScheme: 'dark' } as const;

const MIN_WIDTH: Partial<Record<PanelId, number>> = { hierarchy: 170, inspector: 260, scene: 260 };

const panel = (id: PanelId) => ({ id, component: id, title: PANELS[id].title, minimumWidth: MIN_WIDTH[id] });

export function resetLayout(api: DockviewApi): void {
  api.clear();
  api.addPanel(panel('viewport'));
  api.addPanel({ ...panel('assets'), position: { referencePanel: 'viewport', direction: 'below' }, initialHeight: 250 });
  api.addPanel({ ...panel('packages'), position: { referencePanel: 'assets', direction: 'within' }, inactive: true });
  api.addPanel({ ...panel('console'), position: { referencePanel: 'assets', direction: 'within' }, inactive: true });
  api.addPanel({ ...panel('hierarchy'), position: { direction: 'right' }, initialWidth: 340 });
  api.addPanel({ ...panel('inspector'), position: { referencePanel: 'hierarchy', direction: 'below' }, initialHeight: Math.round(api.height * 0.62) });
  api.addPanel({ ...panel('scene'), position: { referencePanel: 'inspector', direction: 'within' }, inactive: true });
}

/** Opens a panel, or brings it to the front. */
export function showPanel(api: DockviewApi, id: PanelId): void {
  const open = api.getPanel(id);
  if (open) open.api.setActive();
  else togglePanel(api, id);
}

export function togglePanel(api: DockviewApi, id: PanelId): void {
  const open = api.getPanel(id);
  if (open) return open.api.close();
  const beside = ['assets', 'console'].find((other) => api.getPanel(other));
  if ((id === 'packages' || id === 'animator' || id === 'cinema') && beside) api.addPanel({ ...panel(id), position: { referencePanel: beside, direction: 'within' } });
  else api.addPanel({ ...panel(id), position: { direction: id === 'assets' || id === 'console' || id === 'packages' || id === 'animator' || id === 'cinema' ? 'below' : 'right' }, initialWidth: 300, initialHeight: 230 });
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
  return <DockviewReact className="dock" theme={theme} components={components} defaultTabComponent={Tab} onReady={ready} />;
}
