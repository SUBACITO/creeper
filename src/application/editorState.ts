import type { Asset, Project, ProjectEntry, ProjectSummary } from '../domain/project';
import type { Prefabs } from '../domain/prefab';
import type { Entity, EntityId, SceneDocument } from '../domain/scene';
import type { Transform } from '../domain/transform';
import type { ScriptInfo } from './ports';

export type Tool = 'select' | 'translate' | 'rotate' | 'scale';
export type Space = 'world' | 'local';

export interface HistoryEntry {
  readonly label: string;
  readonly scene: SceneDocument;
  readonly selection: readonly EntityId[];
}

export interface LogEntry {
  readonly id: number;
  readonly level: 'info' | 'success' | 'warning' | 'error';
  readonly message: string;
  readonly time: Date;
  /** How many times a script wrote this in a row. */
  readonly count?: number;
}

export interface EditorState {
  readonly projects: readonly ProjectSummary[];
  /** Folder offered for a new project. */
  readonly projectLocation: string;
  /** The open project; its components include those made from scripts. */
  readonly project: Project | null;
  readonly scenes: readonly string[];
  readonly scripts: readonly ScriptInfo[];
  /** As they are on disk. */
  readonly prefabs: Prefabs;
  readonly assets: readonly Asset[];
  /** What is in the project's folder. */
  readonly files: readonly ProjectEntry[];

  readonly scene: SceneDocument | null;
  readonly savedScene: SceneDocument | null;
  readonly revision: string | null;

  /** Scene to return to after editing a prefab. */
  readonly lastScene: string | null;

  /** The last id is the primary selection. */
  readonly selection: readonly EntityId[];
  readonly past: readonly HistoryEntry[];
  readonly future: readonly HistoryEntry[];
  /** Transforms shown while a gizmo is dragged; not part of the document yet. */
  readonly liveTransforms: ReadonlyMap<EntityId, Transform> | null;

  /** The scene cannot be edited unless this is `stopped`. */
  readonly play: 'stopped' | 'starting' | 'playing';
  readonly tool: Tool;
  readonly space: Space;
  readonly snap: boolean;
  readonly busy: 'loading' | 'saving' | 'building' | 'installing' | null;
  readonly log: readonly LogEntry[];
}

export const INITIAL_STATE: EditorState = {
  projects: [],
  projectLocation: '',
  project: null,
  scenes: [],
  scripts: [],
  prefabs: new Map(),
  assets: [],
  files: [],
  scene: null,
  savedScene: null,
  revision: null,
  lastScene: null,
  selection: [],
  past: [],
  future: [],
  liveTransforms: null,
  play: 'stopped',
  tool: 'translate',
  space: 'world',
  snap: false,
  busy: null,
  log: [],
};

export const isDirty = (state: EditorState): boolean => state.scene !== state.savedScene;

export function selectedEntities(state: EditorState): Entity[] {
  return state.selection.flatMap((id) => state.scene?.entities.get(id) ?? []);
}
