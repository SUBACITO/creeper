import { NETWORK_MANAGER_COMPONENT, NETWORK_SCHEMAS } from '../domain/net';
import type { Json, JsonObject } from '../domain/json';
import { isJsonObject } from '../domain/json';
import type { Asset, BuiltGame, FolderListing, Project } from '../domain/project';
import { componentsOf, contains, extractPrefab, replaceByInstance, rootOf, unpackInstance, type Prefabs } from '../domain/prefab';
import * as scenes from '../domain/scene';
import type { Entity, EntityId, SceneDocument } from '../domain/scene';
import { AUDIO_COMPONENT, AUDIO_SCHEMA } from '../domain/audio';
import { CANVAS_COMPONENT, CANVAS_SCHEMA, UI_COMPONENT, UI_SCHEMA, createUi, isScreenCanvas, isUi, type UiKind } from '../domain/ui';
import { BUILT_IN, CAMERA_COMPONENT, CAMERA_SCHEMA, FOLLOW_VIEW } from '../domain/builtIn';
import { CINEMA_COMPONENT, CINEMA_SCHEMA, DEFAULT_WAYPOINTS, DOLLY_TRACK_COMPONENT, DOLLY_TRACK_SCHEMA, writeWaypoints } from '../domain/cinema';
import { BUILT_IN_SETTINGS, LIGHTS, LIGHT_COMPONENT, LIGHT_SCHEMA, MATERIAL_COMPONENT, MATERIAL_SCHEMA, PROBE_COMPONENT, PROBE_SCHEMA, type LightKind } from '../domain/looks';
import { PARTICLES_COMPONENT, PARTICLES_SCHEMA, PARTICLE_PRESETS, type ParticlePreset } from '../domain/particles';
import { PHYSICS, SHAPE_COLLIDERS } from '../domain/physics';
import { SHAPES, SHAPE_COMPONENT, SHAPE_SCHEMA, type ShapeName } from '../domain/shapes';
import { createDefaults, hasSize, isFieldShown, type ComponentSchema } from '../domain/schema';
import { IDENTITY, type Transform, type Vec3 } from '../domain/transform';
import { INITIAL_STATE, isDirty, type EditorState, type LogEntry, type Space, type Tool } from './editorState';
import { ConflictError, type LoadedScene, type ProjectGateway, type SceneView, type ScriptCatalog, type ScriptInfo } from './ports';
import { Store } from './store';

const HISTORY_LIMIT = 200;
const LOG_LIMIT = 300;

interface ApplyOptions {
  selection?: readonly EntityId[];
  /** Consecutive changes with the same key (one slider drag) become a single undo step. */
  mergeKey?: string;
}

export type SaveResult = 'saved' | 'conflict' | 'failed';

/** Every action the user can take. The UI and the viewport only talk to this class. */
export class Editor {
  readonly store = new Store<EditorState>(INITIAL_STATE);
  private view: SceneView | null = null;
  private scripts: ScriptCatalog | null = null;
  private clipboard: readonly (readonly Entity[])[] = [];
  private mergeKey: string | null = null;
  private loadToken = 0;
  private scriptRefresh: Promise<void> = Promise.resolve();
  /** Components of the project's config and the built-in ones, without the scripts. */
  private ownComponents: Project['components'] = {};
  private logId = 0;
  /** Prefabs by name with the revision they were read at, to keep the ones that did not change. */
  private prefabFiles = new Map<string, LoadedScene>();

  constructor(
    private readonly gateway: ProjectGateway,
    private readonly newId: () => EntityId = () => crypto.randomUUID(),
  ) {}

  get state(): EditorState {
    return this.store.getState();
  }

  attachView(view: SceneView): void {
    this.view = view;
  }

  attachScripts(scripts: ScriptCatalog): void {
    this.scripts = scripts;
    scripts.watch(() => void this.refreshScripts());
  }

  // --- Project and files ---------------------------------------------------

  /** Load the project list, and open a project when one is given. */
  async start(open: { project?: string | null; scene?: string | null } = {}): Promise<void> {
    if (open.project) await this.openProject(open.project, open.scene);
    if (this.state.project) return;
    this.store.set({ busy: 'loading' });
    await this.refreshProjects();
    this.store.set({ busy: null });
  }

  private async refreshProjects(): Promise<void> {
    await this.attempt('Could not load the project list', async () => {
      const { projects, location } = await this.gateway.listProjects();
      this.store.set({ projects, projectLocation: location });
    });
  }

  /** Replaces the open project. Callers ask about unsaved changes first. */
  async openProject(id: string, preferredScene?: string | null): Promise<void> {
    this.stop();
    const token = ++this.loadToken;
    this.store.set({ busy: 'loading' });
    const opened = await this.attempt('Could not open the project', async () => {
      const project = await this.gateway.openProject(id);
      if (token !== this.loadToken) return;
      this.ownComponents = { ...project.components, ...BUILT_IN };
      this.resetTo({ ...project, components: this.ownComponents, settings: { ...BUILT_IN_SETTINGS, ...project.settings } });
      const [names, assets, files] = await Promise.all([
        this.gateway.listScenes(id), this.gateway.listAssets(id), this.gateway.listFiles(id), this.refreshScripts(), this.refreshPrefabs(),
      ]);
      if (token !== this.loadToken) return;
      this.store.set({ scenes: names, assets, files });
      const first = names.find((n) => n === preferredScene) ?? names.find((n) => n === 'main') ?? names[0];
      if (first) await this.openScene(first);
    });
    if (token === this.loadToken) this.store.set({ busy: null });
    if (!opened && !this.state.project) await this.refreshProjects();
  }

  /** Back to the project list. Callers ask about unsaved changes first. */
  async closeProject(): Promise<void> {
    this.stop();
    this.loadToken++;
    this.resetTo(null);
    await this.refreshProjects();
  }

  async createProject(name: string, location: string): Promise<void> {
    await this.openNew(`Could not create ${name}`, () => this.gateway.createProject(name, location));
  }

  /** Open a project that is not in the list yet. */
  async openFolder(folder: string): Promise<void> {
    await this.openNew('Could not open the folder', () => this.gateway.addProject(folder));
  }

  private async openNew(failure: string, add: () => Promise<string>): Promise<void> {
    let id: string | null = null;
    await this.attempt(failure, async () => { id = await add(); });
    if (id !== null) await this.openProject(id);
  }

  async forgetProject(id: string): Promise<void> {
    await this.attempt('Could not change the project list', () => this.gateway.forgetProject(id));
    await this.refreshProjects();
  }

  listFolders(path: string): Promise<FolderListing> {
    return this.gateway.listFolders(path);
  }

  private resetTo(project: Project | null): void {
    const { projects, projectLocation, log } = this.state;
    this.mergeKey = null;
    this.clipboard = [];
    this.prefabFiles = new Map();
    this.store.set({ ...INITIAL_STATE, projects, projectLocation, log, project });
  }

  /** Replaces the open document. Callers ask about unsaved changes first. */
  async openScene(name: string): Promise<void> {
    await this.openDocument(name, (projectId) => this.gateway.loadScene(projectId, name));
  }

  /** Edit a prefab the way a scene is edited. Callers ask about unsaved changes first. */
  async openPrefab(name: string): Promise<void> {
    await this.openDocument(name, (projectId) => this.gateway.loadPrefab(projectId, name));
  }

  private async openDocument(name: string, load: (projectId: string) => Promise<LoadedScene>): Promise<void> {
    const { project } = this.state;
    if (!project) return;
    this.stop();
    const token = ++this.loadToken;
    this.store.set({ busy: 'loading' });
    await this.attempt(`Could not open "${name}"`, async () => {
      const { scene, revision } = await load(project.id);
      if (token !== this.loadToken) return;
      this.mergeKey = null;
      const lastScene = scene.prefab ? this.state.lastScene : scene.name;
      this.store.set({ lastScene, scene, savedScene: scene, revision, selection: [], past: [], future: [], liveTransforms: null });
      this.log('info', `Opened ${name} (${scene.entities.size} objects)`);
      this.reportProblems(scene);
    });
    if (token === this.loadToken) this.store.set({ busy: null });
  }

  async createScene(name: string): Promise<boolean> {
    const { project } = this.state;
    if (!project) return false;
    return this.attempt(`Could not create "${name}"`, async () => {
      await this.gateway.createScene(project.id, name);
      await this.refreshFiles();
      await this.openScene(name);
    });
  }

  async save({ overwrite = false } = {}): Promise<SaveResult> {
    const { project, scene, revision, busy } = this.state;
    if (!project || !scene || busy) return 'failed';
    this.store.set({ busy: 'saving' });
    try {
      const nextRevision = await this.gateway.saveScene(project.id, scene, overwrite ? null : revision);
      this.store.set({ savedScene: scene, revision: nextRevision });
      if (scene.prefab) this.keepPrefabs([...this.prefabFiles.values()].filter((p) => p.scene.name !== scene.name).concat({ scene, revision: nextRevision }));
      this.log('success', `Saved ${scene.name}`);
      return 'saved';
    } catch (error) {
      if (error instanceof ConflictError) return 'conflict';
      this.log('error', `Could not save ${scene.name}: ${messageOf(error)}`);
      return 'failed';
    } finally {
      this.store.set({ busy: null });
    }
  }

  private reportProblems(scene: SceneDocument): void {
    for (const path of scenes.duplicatePaths(scene)) {
      this.log('warning', `Two objects share the path "${path}". Rename one of them.`);
    }
    const known = new Set(this.state.assets.map((a) => a.url));
    const missing = new Set([...scene.entities.values()].flatMap((e) => (e.assetUrl && !known.has(e.assetUrl) ? [e.assetUrl] : [])));
    for (const url of missing) this.log('warning', `Model file not found: ${url}`);
    const lost = new Set([...scene.entities.values()].flatMap((e) => (e.prefab && !this.state.prefabs.has(e.prefab) ? [e.prefab] : [])));
    for (const name of lost) this.log('warning', `Prefab not found: ${name}`);
  }

  // --- History ---------------------------------------------------------------

  private apply(label: string, change: (scene: SceneDocument) => SceneDocument, options: ApplyOptions = {}): boolean {
    const { scene, selection, past, play } = this.state;
    if (!scene || play !== 'stopped') return false;
    let next: SceneDocument;
    try {
      next = change(scene);
    } catch (error) {
      if (!(error instanceof scenes.SceneError)) throw error;
      this.log('warning', error.message);
      return false;
    }
    if (next === scene) return false;
    if (scene.prefab && scenes.childrenOf(next, null).length !== 1) {
      this.log('warning', 'A prefab has exactly one object at the top; the others go inside it');
      return false;
    }
    const merge = options.mergeKey !== undefined && options.mergeKey === this.mergeKey;
    this.mergeKey = options.mergeKey ?? null;
    this.store.set({
      scene: next,
      past: merge ? past : [...past, { label, scene, selection }].slice(-HISTORY_LIMIT),
      future: [],
      liveTransforms: null,
      selection: (options.selection ?? selection).filter((id) => next.entities.has(id)),
    });
    return true;
  }

  undo(): void {
    this.travel('past', 'future');
  }

  redo(): void {
    this.travel('future', 'past');
  }

  private travel(from: 'past' | 'future', to: 'past' | 'future'): void {
    const { scene, selection } = this.state;
    const entry = this.state[from].at(-1);
    if (!entry || !scene || this.state.play !== 'stopped') return;
    this.mergeKey = null;
    this.store.set({
      scene: entry.scene,
      selection: entry.selection.filter((id) => entry.scene.entities.has(id)),
      liveTransforms: null,
      [from]: this.state[from].slice(0, -1),
      [to]: [...this.state[to], { label: entry.label, scene, selection }],
    });
  }

  // --- Selection and tools ---------------------------------------------------

  select(ids: readonly EntityId[]): void {
    this.store.set({ selection: [...new Set(ids)] });
  }

  toggleSelected(id: EntityId): void {
    const { selection } = this.state;
    this.select(selection.includes(id) ? selection.filter((other) => other !== id) : [...selection, id]);
  }

  selectAll(): void {
    const { scene } = this.state;
    if (scene) this.select(scenes.childrenOf(scene, null).map((e) => e.id));
  }

  setTool(tool: Tool): void {
    this.store.set({ tool });
  }

  setSpace(space: Space): void {
    this.store.set({ space });
  }

  setSnap(snap: boolean): void {
    this.store.set({ snap });
  }

  focusSelection(): void {
    if (this.state.selection.length) this.view?.focus(this.state.selection);
  }

  // --- Objects ---------------------------------------------------------------

  /** In a prefab, new objects go inside the one at the top. */
  private home(parentId: EntityId | null): EntityId | null {
    const { scene } = this.state;
    return parentId ?? (scene?.prefab ? rootOf(scene)?.id ?? null : null);
  }

  createGroup(inside: EntityId | null = null): void {
    const parentId = this.home(inside);
    const id = this.newId();
    const transform = parentId ? IDENTITY : { ...IDENTITY, position: this.view?.focusPoint() ?? IDENTITY.position };
    this.apply('Create group', (scene) => scenes.setTransforms(
      scenes.addEntity(scene, scenes.createEntity({ id, kind: 'group', name: 'Group', parentId })),
      new Map([[id, transform]]),
    ), { selection: [id] });
  }

  /** Create a cube, sphere... standing on the point the camera looks at, or inside another object. */
  createShape(shape: ShapeName, inside: EntityId | null = null): void {
    const parentId = this.home(inside);
    const id = this.newId();
    const [x, y, z] = this.view?.focusPoint() ?? IDENTITY.position;
    const position: Vec3 = parentId ? IDENTITY.position : [x, y + SHAPES[shape], z];
    const { type, ...collider } = SHAPE_COLLIDERS[shape];
    const components = {
      [SHAPE_COMPONENT]: { ...createDefaults(SHAPE_SCHEMA), shape },
      [type]: { ...createDefaults(PHYSICS[type]!), ...collider },
    };
    this.apply(`Create ${shape}`, (scene) => scenes.setTransforms(
      scenes.addEntity(scene, scenes.createEntity({ id, kind: 'group', name: shape, parentId, components })),
      new Map([[id, { ...IDENTITY, position }]]),
    ), { selection: [id] });
  }

  /** Create a camera that sees what the author sees, or one that follows another object. */
  createCamera(inside: EntityId | null = null): void {
    const parentId = this.home(inside);
    const id = this.newId();
    const transform = parentId ? FOLLOW_VIEW : this.view?.viewTransform() ?? IDENTITY;
    const components = { [CAMERA_COMPONENT]: createDefaults(CAMERA_SCHEMA) };
    this.apply('Create camera', (scene) => scenes.setTransforms(
      scenes.addEntity(scene, scenes.createEntity({ id, kind: 'group', name: 'Camera', parentId, components })),
      new Map([[id, transform]]),
    ), { selection: [id] });
  }

  /** Create a Cinema sequence director object. */
  createCinema(inside: EntityId | null = null): void {
    const parentId = this.home(inside);
    const id = this.newId();
    const components = { [CINEMA_COMPONENT]: createDefaults(CINEMA_SCHEMA) };
    this.apply('Create cinema sequence', (scene) => scenes.addEntity(
      scene,
      scenes.createEntity({ id, kind: 'group', name: 'Cinema', parentId, components }),
    ), { selection: [id] });
  }

  /** Create a Dolly Track spline for smooth camera movement. */
  createDollyTrack(inside: EntityId | null = null): void {
    const parentId = this.home(inside);
    const id = this.newId();
    const transform = parentId ? IDENTITY : { ...IDENTITY, position: this.view?.focusPoint() ?? IDENTITY.position };
    const components = {
      [DOLLY_TRACK_COMPONENT]: { ...createDefaults(DOLLY_TRACK_SCHEMA), waypoints: writeWaypoints(DEFAULT_WAYPOINTS) },
    };
    this.apply('Create dolly track', (scene) => scenes.setTransforms(
      scenes.addEntity(scene, scenes.createEntity({ id, kind: 'group', name: 'Dolly Track', parentId, components })),
      new Map([[id, transform]]),
    ), { selection: [id] });
  }

  createLight(kind: LightKind, inside: EntityId | null = null): void {
    const parentId = this.home(inside);
    const id = this.newId();
    const { height, rotation, castShadows } = LIGHTS[kind];
    const [x, y, z] = this.view?.focusPoint() ?? IDENTITY.position;
    const position: Vec3 = parentId ? IDENTITY.position : [x, y + height, z];
    const components = { [LIGHT_COMPONENT]: { ...createDefaults(LIGHT_SCHEMA), kind, castShadows } };
    this.apply(`Create ${kind} light`, (scene) => scenes.setTransforms(
      scenes.addEntity(scene, scenes.createEntity({ id, kind: 'group', name: `${kind} Light`, parentId, components })),
      new Map([[id, { ...IDENTITY, position, rotation }]]),
    ), { selection: [id] });
  }

  /** Create a reflection probe whose box stands on the point the camera looks at. */
  createReflectionProbe(inside: EntityId | null = null): void {
    const parentId = this.home(inside);
    const id = this.newId();
    const [x, y, z] = this.view?.focusPoint() ?? IDENTITY.position;
    const components = { [PROBE_COMPONENT]: createDefaults(PROBE_SCHEMA) };
    const height = (PROBE_SCHEMA.fields.size!.default as Vec3)[1];
    this.apply('Create reflection probe', (scene) => scenes.setTransforms(
      scenes.addEntity(scene, scenes.createEntity({ id, kind: 'group', name: 'Reflection Probe', parentId, components })),
      new Map([[id, { ...IDENTITY, position: parentId ? IDENTITY.position : [x, y + height / 2, z] }]]),
    ), { selection: [id] });
  }

  /** Create fire, snow... at the point the camera looks at, or above it. */
  createParticles(preset: ParticlePreset, inside: EntityId | null = null): void {
    const parentId = this.home(inside);
    const id = this.newId();
    const { height, values } = PARTICLE_PRESETS[preset];
    const [x, y, z] = this.view?.focusPoint() ?? IDENTITY.position;
    const components = { [PARTICLES_COMPONENT]: { ...createDefaults(PARTICLES_SCHEMA), ...values } };
    this.apply(`Create ${preset}`, (scene) => scenes.setTransforms(
      scenes.addEntity(scene, scenes.createEntity({ id, kind: 'group', name: preset, parentId, components })),
      new Map([[id, { ...IDENTITY, position: parentId ? IDENTITY.position : [x, y + height, z] }]]),
    ), { selection: [id] });
  }

  /** Create UI on a canvas: the one it is made in, the screen canvas of the selected object, one that is there, or a new one. */
  createUi(kind: UiKind, inside: EntityId | null = null): void {
    const { scene, selection } = this.state;
    if (!scene) return;
    const canvasOf = (id: EntityId) => [scene.entities.get(id)!, ...scenes.ancestorsOf(scene, id)].find((e) => isScreenCanvas(this.componentsOf(e.id)));
    const parent = this.home(inside);
    const id = this.newId();
    let home: EntityId | null = parent;
    if (!parent || !isUi(this.componentsOf(parent))) {
      const selected = inside === null && selection.length ? canvasOf(selection.at(-1)!) : undefined;
      const there = scenes.childrenOf(scene, parent).find((e) => !e.prefab && (parent ? CANVAS_COMPONENT in this.componentsOf(e.id) : isScreenCanvas(this.componentsOf(e.id))));
      home = selected && !selected.prefab ? selected.id : there?.id ?? null;
    }
    const canvas = home === null ? this.newId() : null;
    this.apply(`Create ${kind}`, (current) => scenes.addEntity(
      canvas ? this.addCanvas(current, canvas, parent) : current,
      scenes.createEntity({ id, kind: 'group', name: kind, parentId: home ?? canvas, components: { [UI_COMPONENT]: createUi(kind) } }),
    ), { selection: [id] });
  }

  createCanvas(inside: EntityId | null = null): void {
    const id = this.newId();
    this.apply('Create Canvas', (scene) => this.addCanvas(scene, id, this.home(inside)), { selection: [id] });
  }

  /** Inside an object of the world it follows that object, for a name or a health bar. */
  private addCanvas(scene: SceneDocument, id: EntityId, parentId: EntityId | null): SceneDocument {
    const space = parentId && !isUi(this.componentsOf(parentId)) ? 'World' : 'Screen';
    return scenes.addEntity(scene, scenes.createEntity({
      id, kind: 'group', name: 'Canvas', parentId, components: { [CANVAS_COMPONENT]: { ...createDefaults(CANVAS_SCHEMA), space } },
    }));
  }

  createNetworkManager(inside: EntityId | null = null): void {
    const parentId = this.home(inside);
    const id = this.newId();
    const components = { [NETWORK_MANAGER_COMPONENT]: createDefaults(NETWORK_SCHEMAS[NETWORK_MANAGER_COMPONENT]!) };
    this.apply('Create network manager', (scene) => scenes.addEntity(scene, scenes.createEntity({ id, kind: 'group', name: 'Network Manager', parentId, components })), { selection: [id] });
  }

  createAudioSource(inside: EntityId | null = null): void {
    const parentId = this.home(inside);
    const id = this.newId();
    const position = parentId ? IDENTITY.position : this.view?.focusPoint() ?? IDENTITY.position;
    const components = { [AUDIO_COMPONENT]: createDefaults(AUDIO_SCHEMA) };
    this.apply('Create audio source', (scene) => scenes.setTransforms(
      scenes.addEntity(scene, scenes.createEntity({ id, kind: 'group', name: 'Audio Source', parentId, components })),
      new Map([[id, { ...IDENTITY, position }]]),
    ), { selection: [id] });
  }

  /** Let an object make a sound, with the Audio Source it has or a new one. */
  setSound(id: EntityId, url: string): void {
    this.apply('Set sound', (scene) => {
      const has = AUDIO_COMPONENT in this.componentsOf(id);
      const own = scene.entities.get(id)!.components[AUDIO_COMPONENT];
      const data = has ? (isJsonObject(own) ? own : {}) : createDefaults(AUDIO_SCHEMA);
      return scenes.setComponent(scene, [id], AUDIO_COMPONENT, { ...data, clip: url });
    }, { selection: [id] });
  }

  /** Components of an object, with those it has from its prefab. */
  private componentsOf(id: EntityId): JsonObject {
    return componentsOf(this.state.scene!.entities.get(id)!, this.state.prefabs);
  }

  // --- Prefabs -----------------------------------------------------------------

  /** Make a prefab of an object, which becomes the first instance. Resolves to whether that worked. */
  async createPrefab(id: EntityId, name: string): Promise<boolean> {
    const { project, scene, play } = this.state;
    if (!project || !scene || play !== 'stopped') return false;
    return this.attempt(`Could not create the prefab ${name}`, async () => {
      if (scene.prefab && id === rootOf(scene)?.id) throw new Error('this object is the prefab that is open');
      await this.gateway.createPrefab(project.id, extractPrefab(scene, id, name));
      await this.refreshFiles();
      // Not when the object changed while the file was written
      if (this.state.scene === scene) this.apply(`Create prefab ${name}`, (current) => replaceByInstance(current, id, name), { selection: [id] });
      this.log('success', `Created the prefab ${name}`);
    });
  }

  placePrefab(name: string, [x, y, z]: Vec3 = this.view?.focusPoint() ?? [0, 0, 0]): void {
    const { scene, prefabs } = this.state;
    const prefab = prefabs.get(name);
    const root = prefab && rootOf(prefab);
    if (!scene || !root) return;
    if (scene.prefab && contains(prefabs, name, scene.name)) return this.log('warning', `${scene.name} cannot contain itself`);
    const id = this.newId();
    const parentId = this.home(null);
    this.apply(`Place ${name}`, (current) => scenes.setTransforms(
      scenes.addEntity(current, scenes.createEntity({ id, kind: 'group', name, prefab: name, parentId })),
      new Map([[id, { ...root.transform, position: [x, y, z] }]]),
    ), { selection: [id] });
  }

  /** Turn instances into ordinary objects that no longer follow the prefab. */
  unpackPrefabs(ids: readonly EntityId[]): void {
    this.apply('Unpack prefab', (scene) => ids.reduce((next, id) => unpackInstance(next, id, this.state.prefabs, this.newId), scene));
  }

  private async refreshPrefabs(): Promise<void> {
    const id = this.state.project?.id;
    if (!id) return;
    await this.attempt('Could not load the prefabs', async () => {
      const loaded = await this.gateway.loadPrefabs(id);
      if (this.state.project?.id === id) this.keepPrefabs(loaded);
    });
  }

  private keepPrefabs(loaded: readonly LoadedScene[]): void {
    const before = this.prefabFiles;
    const files = new Map(loaded.map((file) => {
      const old = before.get(file.scene.name);
      return [file.scene.name, old?.revision === file.revision ? old : file];
    }));
    if (files.size === before.size && [...files].every(([name, file]) => before.get(name) === file)) return;
    this.prefabFiles = files;
    const prefabs: Prefabs = new Map([...files].map(([name, { scene }]) => [name, scene]));
    this.store.set({ prefabs });
  }

  /** Show a picture on an object, with the Material it has or a new one. */
  setTexture(id: EntityId, url: string): void {
    this.apply('Set texture', (scene) => {
      const components = this.componentsOf(id);
      if (UI_COMPONENT in components) {
        if (!isFieldShown(UI_SCHEMA, components[UI_COMPONENT], 'image')) return scene;
        const own = scene.entities.get(id)!.components[UI_COMPONENT];
        return scenes.setComponent(scene, [id], UI_COMPONENT, { ...(isJsonObject(own) ? own : {}), image: url });
      }
      const now = scene.entities.get(id)!.components[MATERIAL_COMPONENT];
      const data = isJsonObject(now) ? now : MATERIAL_COMPONENT in components ? {} : { ...createDefaults(MATERIAL_SCHEMA), ...this.look(components), color: '#ffffff' };
      return scenes.setComponent(scene, [id], MATERIAL_COMPONENT, { ...data, texture: url });
    }, { selection: [id] });
  }

  /** What a new Material takes over from the shape it is put on. */
  private look(components: JsonObject): JsonObject {
    const shape = components[SHAPE_COMPONENT];
    if (!isJsonObject(shape)) return {};
    return Object.fromEntries(['color', 'roughness', 'metalness'].flatMap((key) => (shape[key] === undefined ? [] : [[key, shape[key]!]])));
  }

  /** Stand a model on a point. */
  async placeModel(asset: Asset, [x, y, z]: Vec3 = this.view?.focusPoint() ?? [0, 0, 0]): Promise<void> {
    const { project, scene: target } = this.state;
    // A file that cannot be read is reported by the view once the object is there
    const base = await this.view?.modelBase(asset.url).catch(() => 0) ?? 0;
    const { scene: current } = this.state;
    if (this.state.project?.id !== project?.id || current?.name !== target?.name) return;
    const position: Vec3 = [x, Number((y - base).toFixed(3)), z];
    const id = this.newId();
    this.apply(`Place ${asset.name}`, (scene) => scenes.setTransforms(
      scenes.addEntity(scene, scenes.createEntity({ id, kind: 'model', name: asset.name, assetUrl: asset.url, parentId: this.home(null) })),
      new Map([[id, { ...IDENTITY, position }]]),
    ), { selection: [id] });
  }

  /** Make a node inside a model editable on its own. */
  editModelNode(modelId: EntityId, nodePath: readonly string[]): void {
    const { scene } = this.state;
    const name = nodePath.at(-1);
    if (!scene || !name) return;
    const attachPath = nodePath.slice(0, -1);
    const existing = scenes.childrenOf(scene, modelId).find(
      (e) => e.name === name && e.attachPath.join('/') === attachPath.join('/'),
    );
    if (existing) return this.select([existing.id]);
    const transform = this.view?.nodeTransform(modelId, nodePath);
    if (!transform) return;
    const id = this.newId();
    this.apply(`Edit node ${name}`, (current) => scenes.addEntity(current, scenes.createEntity({
      id, kind: 'override', name, parentId: modelId, attachPath, transform,
      isStatic: current.entities.get(modelId)?.isStatic ?? false,
    })), { selection: [id] });
  }

  removeSelected(): void {
    this.apply('Delete', (scene) => scenes.removeEntities(scene, this.state.selection), { selection: [] });
  }

  duplicateSelected(): void {
    const { scene, selection } = this.state;
    if (!scene) return;
    const sources = scenes.topmost(scene, selection).map((id) => scenes.subtreeOf(scene, id));
    this.insert('Duplicate', sources, (subtree) => this.home(subtree[0]!.parentId));
  }

  copySelected(): void {
    const { scene, selection } = this.state;
    if (scene) this.clipboard = scenes.topmost(scene, selection).map((id) => scenes.subtreeOf(scene, id));
  }

  paste(): void {
    // Next to the original when its parent is still here, else at the root (another scene)
    this.insert('Paste', this.clipboard, (subtree) => {
      const parentId = subtree[0]!.parentId;
      return parentId && this.state.scene?.entities.has(parentId) ? parentId : this.home(null);
    });
  }

  private insert(
    label: string, subtrees: readonly (readonly Entity[])[], parentOf: (subtree: readonly Entity[]) => EntityId | null,
  ): void {
    const selection: EntityId[] = [];
    this.apply(label, (scene) => subtrees.reduce((current, subtree) => {
      const copy = scenes.insertCopy(current, subtree, parentOf(subtree), this.newId);
      selection.push(copy.rootId);
      return copy.scene;
    }, scene), { selection });
  }

  rename(id: EntityId, name: string): void {
    this.apply('Rename', (scene) => scenes.renameEntity(scene, id, name));
  }

  reparent(ids: readonly EntityId[], parentId: EntityId | null): void {
    this.apply('Move in hierarchy', (scene) => scenes.reparentEntities(scene, ids, parentId));
  }

  patch(label: string, ids: readonly EntityId[], patch: scenes.EntityPatch): void {
    this.apply(label, (scene) => scenes.patchEntities(scene, ids, patch));
  }

  // --- Transforms --------------------------------------------------------------

  previewTransforms(liveTransforms: ReadonlyMap<EntityId, Transform> | null): void {
    this.store.set({ liveTransforms });
  }

  setTransforms(transforms: ReadonlyMap<EntityId, Transform>, options: Pick<ApplyOptions, 'mergeKey'> = {}): void {
    const changed = this.apply('Transform', (scene) => scenes.setTransforms(scene, transforms), options);
    if (!changed && this.state.liveTransforms) this.store.set({ liveTransforms: null });
  }

  /** Set one axis on every selected object and leave the other values alone. */
  setTransformAxis(key: keyof Transform, axis: 0 | 1 | 2, value: number, mergeKey?: string): void {
    const { scene, selection } = this.state;
    if (!scene || !Number.isFinite(value)) return;
    this.setTransforms(new Map(selection.map((id) => {
      const { transform } = scene.entities.get(id)!;
      const next = [...transform[key]] as [number, number, number];
      next[axis] = value;
      return [id, { ...transform, [key]: next }];
    })), { mergeKey });
  }

  resetTransform(): void {
    this.setTransforms(new Map(this.state.selection.map((id) => [id, IDENTITY])));
  }

  dropToGround(): void {
    const { scene, selection } = this.state;
    if (!scene || !this.view) return;
    const view = this.view;
    const distances = view.dropDistances(scenes.topmost(scene, selection));
    if (distances.size === 0) return this.log('warning', 'Nothing below the selection to rest on');
    this.setTransforms(new Map([...distances].map(([id, distance]) => {
      const { transform } = scene.entities.get(id)!;
      const offset = view.toParentSpace(id, [0, distance, 0]);
      return [id, { ...transform, position: transform.position.map((n, i) => n + offset[i]!) as unknown as Vec3 }];
    })));
  }

  // --- Components and scene settings ---------------------------------------------

  addComponent(type: string): void {
    const { project, scene, selection } = this.state;
    const schema = project?.components[type];
    if (!schema || !scene) return;
    const targets = selection.filter((id) => !(type in this.componentsOf(id)));
    if (!targets.length) return;
    this.apply(`Add ${schema.label}`, (current) => targets.reduce((next, id) => {
      const data = { ...createDefaults(schema), ...this.fitted(id, schema), ...(type === MATERIAL_COMPONENT ? this.look(this.componentsOf(id)) : {}) };
      return scenes.setComponent(next, [id], type, data);
    }, current));
  }

  fitComponent(type: string): void {
    const schema = this.state.project?.components[type];
    if (!schema) return;
    this.apply('Fit to model', (scene) => this.state.selection.reduce((next, id) => {
      const data = scene.entities.get(id)!.components[type] ?? {};
      const size = type in this.componentsOf(id) ? this.fitted(id, schema) : null;
      return size && isJsonObject(data) ? scenes.setComponent(next, [id], type, { ...data, ...size }) : next;
    }, scene));
  }

  /** Fields that make a component as large as what the object shows. */
  private fitted(id: EntityId, schema: ComponentSchema): JsonObject | null {
    const bounds = hasSize(schema) ? this.view?.localBounds(id) : null;
    if (!bounds) return null;
    const round = (n: number, min = -Infinity) => Math.max(min, Number(n.toFixed(2)));
    const [x, y, z] = bounds.size;
    const center = bounds.center.map((n) => round(n));
    if (schema.gizmo === 'box') return { center, size: bounds.size.map((n) => round(n, 0.01)) };
    if (schema.gizmo === 'sphere') return { center, radius: round(Math.max(x, y, z) / 2, 0.01) };
    return { center, radius: round(Math.max(x, z) / 2, 0.01), height: round(y, 0.01) };
  }

  setComponentField(type: string, key: string, value: Json, mergeKey?: string): void {
    this.apply('Edit component', (scene) => this.state.selection.reduce((next, id) => {
      const data = scene.entities.get(id)!.components[type];
      // An instance has only the fields that differ from its prefab
      return !(type in this.componentsOf(id)) ? next : scenes.setComponent(next, [id], type, { ...(isJsonObject(data) ? data : {}), [key]: value });
    }, scene), { mergeKey });
  }

  /** Of an instance, only what it changes goes: the component of the prefab stays. */
  removeComponent(type: string): void {
    this.apply('Remove component', (scene) => scenes.removeComponent(scene, this.state.selection, type));
  }

  setSettingField(name: string, key: string, value: Json, mergeKey?: string): void {
    const schema = this.state.project?.settings[name];
    if (!schema) return;
    this.apply(`Edit ${schema.label}`, (scene) => {
      const current = scene.settings[name];
      return scenes.setSetting(scene, name, { ...createDefaults(schema), ...(isJsonObject(current) ? current : {}), [key]: value });
    }, { mergeKey });
  }

  // --- Files ------------------------------------------------------------------------

  /** Read the project's folder again. */
  async refreshFiles(): Promise<void> {
    const id = this.state.project?.id;
    if (!id) return;
    await this.attempt('Could not list the files of the project', async () => {
      const [files, assets, names] = await Promise.all([this.gateway.listFiles(id), this.gateway.listAssets(id), this.gateway.listScenes(id)]);
      if (this.state.project?.id === id) this.store.set({ files, assets, scenes: names });
    });
    await this.refreshPrefabs();
  }

  async createFolder(parent: string, name: string): Promise<void> {
    const { project } = this.state;
    if (!project) return;
    await this.attempt(`Could not create ${name}`, () => this.gateway.createFolder(project.id, parent, name));
    await this.refreshFiles();
  }

  async openFile(path: string): Promise<void> {
    const { project } = this.state;
    if (project) await this.attempt(`Could not open ${path}`, () => this.gateway.openFile(project.id, path));
  }

  async importAssets(files: readonly File[], folder = ''): Promise<Asset[]> {
    const { project } = this.state;
    if (!project) return [];
    const imported: Asset[] = [];
    for (const file of files) {
      await this.attempt(`Could not import ${file.name}`, async () => {
        imported.push(await this.gateway.importAsset(project.id, file, folder));
        this.log('success', `Imported ${file.name}`);
      });
    }
    await this.refreshFiles();
    return imported;
  }

  /** Scenes that need the asset, including unsaved use in the open one. */
  async assetUsage(asset: Asset): Promise<string[]> {
    const { project, scene } = this.state;
    if (!project) return [];
    const used = new Set(await this.gateway.findAssetUsage(project.id, asset.url));
    if (scene && [...scene.entities.values()].some((e) => e.assetUrl === asset.url
      || Object.values(e.components).some((data) => isJsonObject(data) && Object.values(data).includes(asset.url)))) used.add(scene.name);
    return [...used].sort();
  }

  async deleteAsset(asset: Asset): Promise<void> {
    const { project } = this.state;
    if (!project) return;
    await this.attempt(`Could not delete ${asset.name}`, async () => {
      await this.gateway.deleteAsset(project.id, asset.url);
      this.log('success', `Deleted ${asset.name}`);
    });
    await this.refreshFiles();
  }

  // --- Packages ------------------------------------------------------------------------

  /** Download a package, or its newest version when it is there already. Resolves to whether that worked. */
  installPackage(url: string): Promise<boolean> {
    return this.changePackages('Could not install the package', (id) => this.gateway.installPackage(id, url), (before, after) => {
      const [name, now] = Object.entries(after).find(([key, { commit, url: link }]) => before[key]?.commit !== commit || before[key]?.url !== link) ?? [];
      if (!name || !now) return 'This is already the newest version';
      const version = `${name} (${now.commit.slice(0, 7)})`;
      return before[name] ? `Updated the package ${version}. Reload the page to see changed models` : `Installed the package ${version}`;
    });
  }

  removePackage(name: string): Promise<boolean> {
    return this.changePackages(`Could not remove ${name}`, (id) => this.gateway.removePackage(id, name), () => `Removed the package ${name}`);
  }

  private async changePackages(
    failure: string, change: (projectId: string) => Promise<Project>, describe: (before: Project['packages'], after: Project['packages']) => string,
  ): Promise<boolean> {
    const { project, busy } = this.state;
    if (!project || busy) return false;
    this.stop();
    this.store.set({ busy: 'installing' });
    const ok = await this.attempt(failure, async () => {
      const { packages } = await change(project.id);
      const { project: current } = this.state;
      if (current?.id !== project.id) return;
      this.store.set({ project: { ...current, packages } });
      await Promise.all([this.refreshScripts(), this.refreshFiles()]);
      this.log('success', describe(project.packages, packages));
    });
    if (this.state.busy === 'installing') this.store.set({ busy: null });
    return ok;
  }

  // --- Scripts and play ----------------------------------------------------------------

  /** Compile the scripts again and offer them as components. */
  refreshScripts(): Promise<void> {
    // Saving a file and creating one can overlap: the latest run counts, and earlier callers wait for it
    const current: Promise<void> = this.loadScripts(() => this.scriptRefresh === current);
    this.scriptRefresh = current;
    return current;
  }

  private async loadScripts(isLatest: () => boolean): Promise<void> {
    const id = this.state.project?.id;
    if (!this.scripts || !id) return;
    const { scripts: catalog } = this;
    await this.attempt('Could not load the scripts', async () => {
      const loaded = await catalog.load(id);
      const { project, scripts: before, play } = this.state;
      if (!isLatest()) return this.scriptRefresh;
      if (project?.id !== id) return;
      const base = this.ownComponents;
      const schemas: Record<string, ComponentSchema> = {};
      const scripts = loaded.map((script): ScriptInfo => {
        const error = script.name in base ? `"${script.name}" is already a component of this project; rename the file` : script.error;
        // While a script does not compile, its fields stay as they were
        const schema = script.schema ?? before.find((s) => s.name === script.name)?.schema ?? null;
        if (schema && !(script.name in base)) schemas[script.name] = schema;
        return { ...script, schema, error };
      });
      this.store.set({ scripts, project: { ...project, components: { ...base, ...schemas } } });
      const broken = scripts.filter((s) => s.error);
      for (const { name, error } of broken) this.log('error', `${name} does not compile: ${error}`);
      if (scripts.length && !broken.length) this.log('info', `Compiled ${scripts.length} ${scripts.length === 1 ? 'script' : 'scripts'}`);
      if (play !== 'stopped') this.log('info', 'Stop and play again to use the changed scripts');
    });
  }

  /** Create a script file, put it on the selected objects and open it. */
  async createScript(name: string): Promise<boolean> {
    const { project } = this.state;
    const { scripts } = this;
    if (!project || !scripts) return false;
    const created = await this.attempt(`Could not create ${name}`, () => scripts.create(project.id, name));
    if (!created) return false;
    await Promise.all([this.refreshScripts(), this.refreshFiles()]);
    this.addComponent(name);
    await this.openScript(name);
    return true;
  }

  async openScript(name: string): Promise<void> {
    const { project } = this.state;
    if (project) await this.attempt(`Could not open ${name}`, async () => this.scripts?.open(project.id, name));
  }

  async play(): Promise<void> {
    const { project, scene, scripts, busy, play } = this.state;
    if (!project || !scene || !this.view || busy || play !== 'stopped') return;
    const broken = scripts.filter((s) => s.error).map((s) => s.name);
    if (broken.length) return this.log('error', `Fix ${broken.join(', ')} before playing; the Console has the details`);
    this.store.set({ play: 'starting' });
    const { view } = this;
    let running = false;
    const ok = await this.attempt('Could not play', async () => { 
      running = await view.play(project, scene, {
        prefabs: this.state.prefabs,
        // The open scene as it is now, saved or not
        loadScene: async (name) => (!scene.prefab && name === scene.name ? scene : (await this.gateway.loadScene(project.id, name)).scene),
      });
    });
    if (running) this.store.set({ play: 'playing' });
    else if (!ok) this.stop();
  }

  stop(): void {
    if (this.state.play === 'stopped') return;
    this.view?.stop();
    this.store.set({ play: 'stopped' });
  }

  /** Make the game ready for a web server. Callers save first. */
  async build(): Promise<BuiltGame | null> {
    const { project, busy } = this.state;
    if (!project || busy) return null;
    this.stop();
    this.store.set({ busy: 'building' });
    let built: BuiltGame | null = null;
    await this.attempt('Could not build the game', async () => {
      built = await this.gateway.build(project.id);
      this.log('success', `Built the game in ${built.folder}`);
    });
    this.store.set({ busy: null });
    return built;
  }

  // --- Log -----------------------------------------------------------------------------

  log(level: LogEntry['level'], message: string): void {
    this.store.set({ log: [...this.state.log, { id: ++this.logId, level, message, time: new Date() }].slice(-LOG_LIMIT) });
  }

  /** Add what a running game wrote. The same message in a row becomes one entry with a count. */
  logFromGame(messages: readonly Pick<LogEntry, 'level' | 'message'>[]): void {
    const log = [...this.state.log];
    for (const { level, message } of messages) {
      const last = log.at(-1);
      if (last?.count && last.level === level && last.message === message) log[log.length - 1] = { ...last, count: last.count + 1 };
      else log.push({ id: ++this.logId, level, message, time: new Date(), count: 1 });
    }
    this.store.set({ log: log.slice(-LOG_LIMIT) });
  }

  clearLog(): void {
    this.store.set({ log: [] });
  }

  hasUnsavedChanges(): boolean {
    return isDirty(this.state);
  }

  private async attempt(failure: string, action: () => Promise<void>): Promise<boolean> {
    try {
      await action();
      return true;
    } catch (error) {
      this.log('error', `${failure}: ${messageOf(error)}`);
      return false;
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
