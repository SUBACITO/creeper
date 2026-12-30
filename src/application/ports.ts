import type { Asset, BuiltGame, FolderListing, Project, ProjectEntry, ProjectList } from '../domain/project';
import type { CinemaSequence } from '../domain/cinema';
import type { Prefabs } from '../domain/prefab';
import type { ComponentSchema } from '../domain/schema';
import type { EntityId, SceneDocument } from '../domain/scene';
import type { Transform, Vec3 } from '../domain/transform';
import type { ReadableStore } from './store';

export interface LoadedScene {
  readonly scene: SceneDocument;
  /** Identifies the file contents, to notice changes made outside the editor. */
  readonly revision: string;
}

/** The file on disk is not the one that was opened. */
export class ConflictError extends Error {}

export interface ProjectGateway {
  listProjects(): Promise<ProjectList>;
  openProject(id: string): Promise<Project>;
  /** Make a folder `name` inside `location` with an empty project. Resolves to its id. */
  createProject(name: string, location: string): Promise<string>;
  /** Put an existing project folder in the list. Resolves to its id. */
  addProject(folder: string): Promise<string>;
  /** Take a project out of the list; its files stay. */
  forgetProject(id: string): Promise<void>;
  /** An empty path lists the drives. */
  listFolders(path: string): Promise<FolderListing>;
  listScenes(projectId: string): Promise<string[]>;
  loadScene(projectId: string, name: string): Promise<LoadedScene>;
  /** Also saves prefabs. Pass `null` as revision to overwrite whatever is on disk. */
  saveScene(projectId: string, scene: SceneDocument, revision: string | null): Promise<string>;
  createScene(projectId: string, name: string): Promise<void>;
  /** Every prefab of the project. */
  loadPrefabs(projectId: string): Promise<LoadedScene[]>;
  loadPrefab(projectId: string, name: string): Promise<LoadedScene>;
  createPrefab(projectId: string, prefab: SceneDocument): Promise<void>;
  listAssets(projectId: string): Promise<Asset[]>;
  /** Everything in the project's folder; folders come before what is in them. */
  listFiles(projectId: string): Promise<ProjectEntry[]>;
  createFolder(projectId: string, parent: string, name: string): Promise<void>;
  /** Show a file in the user's code editor. */
  openFile(projectId: string, path: string): Promise<void>;
  /** `folder` is used when it is one for models. */
  importAsset(projectId: string, file: File, folder: string): Promise<Asset>;
  deleteAsset(projectId: string, url: string): Promise<void>;
  /** Names of the saved scenes that use the asset. */
  findAssetUsage(projectId: string, url: string): Promise<string[]>;
  /** Download a package from a git repository, or its newest version. Resolves to the changed project. */
  installPackage(projectId: string, url: string): Promise<Project>;
  removePackage(projectId: string, name: string): Promise<Project>;
  /** Make a folder a web server can show, from what is saved. */
  build(projectId: string): Promise<BuiltGame>;
}

export interface ScriptInfo {
  readonly name: string;
  /** Null when the script does not compile. */
  readonly schema: ComponentSchema | null;
  readonly error: string | null;
}

/** The script components of a project. */
export interface ScriptCatalog {
  /** Compile and load every script. The view plays the versions loaded last. */
  load(projectId: string): Promise<ScriptInfo[]>;
  create(projectId: string, name: string): Promise<void>;
  /** Show the file in the user's code editor. */
  open(projectId: string, name: string): Promise<void>;
  /** Called when a script file was saved, added or removed. */
  watch(listener: () => void): void;
}

/** What a running game can ask for. */
export interface PlayWorld {
  readonly prefabs: Prefabs;
  loadScene(name: string): Promise<SceneDocument>;
}

/** What use cases need to know about the 3D view. */
export interface SceneView {
  /** Point new objects are placed at. */
  focusPoint(): Vec3;
  /** Where the author looks from. */
  viewTransform(): Transform;
  focus(ids: readonly EntityId[]): void;
  /** World-space distance each entity must move vertically to rest on what is below it. */
  dropDistances(ids: readonly EntityId[]): ReadonlyMap<EntityId, number>;
  /** Convert a world-space offset to the local space of the entity's parent. */
  toParentSpace(id: EntityId, worldOffset: Vec3): Vec3;
  /** Bounds of the entity in its own space, or null when it has nothing visible. */
  localBounds(id: EntityId): { center: Vec3; size: Vec3 } | null;
  /** Height of a model's lowest point above its own origin; loads the model when needed. */
  modelBase(assetUrl: string): Promise<number>;
  /** Current local transform of a node inside a model. */
  nodeTransform(modelId: EntityId, nodePath: readonly string[]): Transform | null;
  /** Run a copy of the scene with its scripts. Resolves to false when stopped before it began. */
  play(project: Project, scene: SceneDocument, world: PlayWorld): Promise<boolean>;
  /** Throw the copy away and show the scene as it was. */
  stop(): void;
}

export interface ViewportStats {
  readonly loadingModels: number;

  /** Loudness in dB, from -80 for silence. */
  readonly audioLevel: number;
  /** Part of the sound that is cut off, 0 to 1. */
  readonly audioClipping: number;
  readonly audioRunning: boolean;

  /** Frames per second, or null while nothing is being drawn. */
  readonly fps: number | null;
  /** Average time the page works on a frame, in milliseconds; `renderMs` is the part spent on drawing. */
  readonly frameMs: number;
  readonly renderMs: number;

  // The last frame
  readonly drawCalls: number;
  /** Draw calls avoided by drawing copies together. */
  readonly savedCalls: number;
  readonly triangles: number;
  readonly vertices: number;
  readonly materialChanges: number;
  readonly shadowCasters: number;
  readonly skinnedMeshes: number;
  readonly animations: number;

  /** Size of the picture in device pixels, and its estimated memory in bytes. */
  readonly width: number;
  readonly height: number;
  readonly screenBytes: number;
}

export interface VideoRenderOptions {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly format: 'webm' | 'mp4';
  readonly bitrateMbps: number;
  readonly hideGuides: boolean;
}

export interface RecordingState {
  readonly status: 'idle' | 'recording' | 'rendering';
  readonly progress: number;
  readonly elapsed: number;
  readonly frames: number;
  readonly lastFile: string | null;
  readonly error: string | null;
}

export interface ReplaySummary {
  readonly id: string;
  readonly name: string;
  readonly createdAt: number;
  readonly duration: number;
  readonly frameCount: number;
  readonly sampleRate: number;
  readonly objectPaths: readonly string[];
}

export type ReplayCameraMode = 'original' | 'free' | 'follow';

export interface CinemaViewportState {
  readonly previewActive: boolean;
  readonly lookThrough: boolean;
  readonly letterbox: string;
  readonly guides: boolean;
  readonly recording: RecordingState;
  readonly replayAutoRecord: boolean;
  readonly replayRecording: boolean;
  readonly replays: readonly ReplaySummary[];
  readonly activeReplayId: string | null;
  readonly replayCameraMode: ReplayCameraMode;
  readonly replayFollowPath: string;
}

/** What the UI needs to show the 3D view in a panel. */
export interface Viewport extends SceneView {
  readonly stats: ReadableStore<ViewportStats>;
  readonly cinema: ReadableStore<CinemaViewportState>;
  mount(container: HTMLElement): () => void;
  /** Scene position under a screen point. */
  /** What is drawn at a point of the page, or null. */
  entityAt(clientX: number, clientY: number): EntityId | null;
  /** The object whose UI is under the mouse, from the target of its event. */
  uiAt(target: EventTarget): EntityId | null;
  pointAt(clientX: number, clientY: number): Vec3;
  /** Names of the clips an Animator on the object can use. */
  clipsOf(id: EntityId): readonly string[];
  /** Let the author hear a file. Returns how to stop it; `onEnd` runs in any case. */
  listen(assetUrl: string, onEnd: () => void): () => void;
  /** Show the UI of the scene over it while editing. */
  setUiVisible(visible: boolean): void;
  setGridVisible(visible: boolean): void;
  /** Preview a Cinema sequence at `time` directly in the Editor viewport. */
  previewCinema(sequence: CinemaSequence, time: number, options?: { lookThrough?: boolean; letterbox?: string; guides?: boolean }): void;
  stopCinemaPreview(): void;
  setViewportFraming(letterbox: string, guides: boolean): void;
  /** Video recording & offline movie render. */
  startRealtimeRecording(options: VideoRenderOptions): void;
  stopRecording(cancel?: boolean): Promise<void>;
  renderCinemaVideo(sequence: CinemaSequence, options: VideoRenderOptions): Promise<void>;
  renderReplayVideo(replayId: string, options: VideoRenderOptions, directorCuts?: CinemaSequence | null): Promise<void>;
  /** Rockstar-style gameplay Replay & Director Mode. */
  setReplayAutoRecord(enabled: boolean): void;
  enterReplay(replayId: string): void;
  scrubReplay(time: number, directorCuts?: CinemaSequence | null): void;
  setReplayCamera(mode: ReplayCameraMode, followPath?: string): void;
  exitReplay(): void;
  deleteReplay(replayId: string): void;
}

export interface ModelThumbnails {
  /** Data URL of a small picture, or null when the model cannot be read. */
  get(assetUrl: string): Promise<string | null>;
}
