import { beforeEach, expect, test } from 'bun:test';
import { Editor } from '../src/application/editor';
import { ConflictError, type LoadedScene, type ProjectGateway, type SceneView, type ScriptInfo } from '../src/application/ports';
import type { Project, ProjectEntry } from '../src/domain/project';
import { childrenOf, createEntity, pathOf, type Entity, type SceneDocument } from '../src/domain/scene';

const project: Project = {
  id: 'p', name: 'P', tags: ['Untagged'], layers: ['Default'], settings: {}, previews: {}, packages: {},
  components: {
    Box: { label: 'Box', gizmo: 'box', fields: {
      enabled: { type: 'boolean', label: 'Enabled', default: true },
      size: { type: 'vec3', label: 'Size', default: [1, 1, 1], min: 0.1 },
    } },
  },
};

function doc(name: string, entities: Entity[]): SceneDocument {
  return { name, version: 1, settings: {}, deletedPaths: [], entities: new Map(entities.map((e) => [e.id, e])) };
}

let saved: { name: string; revision: string | null }[];
let conflict: boolean;
let files: ProjectEntry[];
let prefabFiles: LoadedScene[];
let editor: Editor;
let gateway: ProjectGateway;
let n: number;

beforeEach(async () => {
  saved = [];
  conflict = false;
  prefabFiles = [];
  files = [{ path: 'models', kind: 'folder', ref: null, size: 0 }];
  n = 0;
  gateway = {
    listProjects: async () => ({ location: '/games', projects: [{ id: 'p', name: 'P', path: '/games/P', lastOpened: 0, error: null }] }),
    openProject: async (id) => { if (id === 'broken') throw new Error('no creeper.json'); return { ...project, id }; },
    createProject: async (name) => name.toLowerCase(),
    addProject: async () => 'added',
    forgetProject: async () => {},
    listFolders: async (path) => ({ path, parent: null, folders: [] }),
    listScenes: async () => ['main', 'other'],
    loadScene: async (_, name) => ({ revision: `${name}-1`, scene: doc(name, name === 'other' ? [] : [
      createEntity({ id: 'a', kind: 'group', name: 'A', transform: { position: [10, 0, 0], rotation: [0, 90, 0], scale: [2, 2, 2] } }),
      createEntity({ id: 'm', kind: 'model', name: 'M', assetUrl: '/m.glb', parentId: 'a' }),
      createEntity({ id: 'o', kind: 'override', name: 'Door', parentId: 'm', attachPath: ['Walls'] }),
      createEntity({ id: 'b', kind: 'group', name: 'B' }),
    ]) }),
    saveScene: async (_, scene, revision) => {
      if (conflict && revision !== null) throw new ConflictError();
      saved.push({ name: scene.name, revision });
      return 'r2';
    },
    createScene: async () => {},
    listAssets: async () => [],
    listFiles: async () => files,
    createFolder: async (_, parent, name) => { files = [...files, { path: `${parent}/${name}`, kind: 'folder', ref: null, size: 0 }]; },
    openFile: async () => {},
    importAsset: async () => { throw new Error('unused'); },
    deleteAsset: async () => {},
    findAssetUsage: async () => ['cs1'],
    loadPrefabs: async () => prefabFiles,
    loadPrefab: async (_, name) => prefabFiles.find((p) => p.scene.name === name)!,
    createPrefab: async (_, prefab) => { prefabFiles = [...prefabFiles, { scene: prefab, revision: 'p1' }]; },
    installPackage: async () => ({ ...project, packages: { tree: { url: 'https://example.com/tree', commit: 'abcdef0123' } } }),
    removePackage: async () => project,
    build: async () => ({ folder: '/games/P/dist', url: '/play', size: 1, scene: 'main', server: null }),
  };
  editor = new Editor(gateway, () => `new${++n}`);
  await editor.start({ project: 'p' });
});

const scene = () => editor.state.scene!;
const get = (id: string) => scene().entities.get(id)!;

test('switching scene loads it, so saving never writes one scene into another', async () => {
  await editor.openScene('other');
  expect(scene().entities.size).toBe(0);
  await editor.save();
  expect(saved).toEqual([{ name: 'other', revision: 'other-1' }]);
});

test('undo and redo restore document, selection and saved state', () => {
  editor.select(['b']);
  editor.removeSelected();
  expect(scene().entities.has('b')).toBe(false);
  expect(editor.hasUnsavedChanges()).toBe(true);
  editor.undo();
  expect(editor.state.selection).toEqual(['b']);
  expect(editor.hasUnsavedChanges()).toBe(false);
  editor.redo();
  expect(scene().entities.has('b')).toBe(false);
});

test('one slider drag is one undo step', () => {
  editor.select(['b']);
  for (const x of [1, 2, 3]) editor.setTransformAxis('position', 0, x, 'drag-1');
  editor.setTransformAxis('position', 0, 4, 'drag-2');
  expect(editor.state.past).toHaveLength(2);
  editor.undo();
  expect(get('b').transform.position).toEqual([3, 0, 0]);
  editor.undo();
  expect(get('b').transform.position).toEqual([0, 0, 0]);
});

test('siblings always get different names', () => {
  editor.createGroup();
  editor.createGroup();
  editor.rename('b', 'A');
  const names = childrenOf(scene(), null).map((e) => e.name);
  expect(new Set(names).size).toBe(names.length);
});

test('reparenting keeps the world position and refuses cycles', () => {
  editor.reparent(['b'], 'a');
  expect(get('b').parentId).toBe('a');
  expect(get('b').transform).toEqual({ position: [0, 0, 5].map((v) => v * -1 || 0) as never, rotation: [0, -90, 0], scale: [0.5, 0.5, 0.5] });
  editor.reparent(['a'], 'b');
  expect(get('a').parentId).toBeNull();
  editor.reparent(['b'], 'o');
  expect(get('b').parentId).toBe('a');
});

test('duplicate copies the whole subtree with new ids', () => {
  editor.select(['a', 'm']);
  editor.duplicateSelected();
  const [copy] = editor.state.selection;
  expect(editor.state.selection).toHaveLength(1);
  const model = childrenOf(scene(), copy!)[0]!;
  expect(pathOf(scene(), childrenOf(scene(), model.id)[0]!.id)).toBe('A_1/M/Walls/Door');
});

test('copy and paste works across scenes', async () => {
  editor.select(['m']);
  editor.copySelected();
  await editor.openScene('other');
  editor.paste();
  expect([...scene().entities.values()].map((e) => pathOf(scene(), e.id))).toEqual(['M', 'M/Walls/Door']);
});

test('model nodes cannot be renamed, moved or copied alone', () => {
  editor.select(['o']);
  editor.rename('o', 'X');
  editor.reparent(['o'], 'b');
  editor.duplicateSelected();
  expect(editor.hasUnsavedChanges()).toBe(false);
});

test('components use the project schema', () => {
  editor.select(['a', 'b']);
  editor.addComponent('Box');
  editor.setComponentField('Box', 'enabled', false);
  expect(get('b').components.Box).toEqual({ enabled: false, size: [1, 1, 1] });
  editor.removeComponent('Box');
  expect(get('a').components).toEqual({});
});

test('a file changed outside the editor is only overwritten on request', async () => {
  conflict = true;
  editor.createGroup();
  expect(await editor.save()).toBe('conflict');
  expect(editor.hasUnsavedChanges()).toBe(true);
  expect(await editor.save({ overwrite: true })).toBe('saved');
  expect(editor.hasUnsavedChanges()).toBe(false);
});

test('asset usage includes the unsaved open scene', async () => {
  expect(await editor.assetUsage({ url: '/m.glb', name: 'm', folder: '', size: 1 })).toEqual(['cs1', 'main']);
});

test('a placed model stands on the point, whatever its origin is', async () => {
  let loaded = Promise.resolve(-4);
  editor.attachView({ modelBase: () => loaded, focusPoint: () => [0, 0, 0] } as Partial<SceneView> as SceneView);
  const asset = { url: '/tower.glb', name: 'tower', folder: '', size: 1 };
  await editor.placeModel(asset, [1, 2, 3]);
  expect(get(editor.state.selection[0]!).transform.position).toEqual([1, 6, 3]);

  // Not placed when another scene was opened while the model was loading
  let finish = (_: number) => {};
  loaded = new Promise((resolve) => { finish = resolve; });
  const placing = editor.placeModel(asset);
  await editor.openScene('other');
  finish(0);
  await placing;
  expect(scene().entities.size).toBe(0);
});

test('scripts become components, and Play works on a copy that locks editing', async () => {
  let infos: ScriptInfo[] = [];
  let changed = () => {};
  editor.attachScripts({ load: async () => infos, create: async () => {}, open: async () => {}, watch: (f) => { changed = f; } });
  const schema = { label: 'Spin', fields: { speed: { type: 'number', label: 'Speed', default: 2 } }, script: true } as const;
  infos = [{ name: 'Spin', schema, error: null }];
  await editor.createScript('Spin');
  editor.select(['b']);
  editor.addComponent('Spin');
  expect(get('b').components).toEqual({ Spin: { speed: 2 } });

  // A compile error keeps the fields and prevents playing
  infos = [{ name: 'Spin', schema: null, error: 'Spin.ts:3: oops' }];
  changed();
  await Bun.sleep(0);
  expect(editor.state.project!.components.Spin).toBe(schema);
  let stopped = 0;
  let begin = (_: boolean) => {};
  editor.attachView({ play: () => new Promise<boolean>((r) => { begin = r; }), stop: () => { stopped++; } } as Partial<SceneView> as SceneView);
  await editor.play();
  expect(editor.state.play).toBe('stopped');

  infos = [{ name: 'Spin', schema, error: null }];
  await editor.refreshScripts();
  const before = scene();
  const playing = editor.play();
  expect(editor.state.play).toBe('starting');
  begin(true);
  await playing;
  expect(editor.state.play).toBe('playing');
  editor.removeSelected();
  editor.undo();
  expect(scene()).toBe(before);
  await editor.openScene('other');
  expect([editor.state.play, stopped]).toEqual(['stopped', 1]);
});

test('a new script is added to the selection even when the file watcher reports it meanwhile', async () => {
  let changed = () => {};
  let files: ScriptInfo[] = [];
  editor.attachScripts({
    load: async () => { const now = files; await Bun.sleep(1); return now; },
    create: async () => {
      files = [{ name: 'Jump', schema: { label: 'Jump', fields: {}, script: true }, error: null }];
      setTimeout(() => changed(), 0);
    },
    open: async () => {},
    watch: (listener) => { changed = listener; },
  });
  editor.select(['b']);
  await editor.createScript('Jump');
  expect(get('b').components).toEqual({ Jump: {} });
});

test('a message a game repeats is counted instead of listed again', () => {
  editor.clearLog();
  const hello = { level: 'info', message: 'Hello' } as const;
  editor.logFromGame([hello, hello]);
  editor.logFromGame([hello, { level: 'warning', message: 'Hello' }]);
  expect(editor.state.log.map((e) => [e.level, e.count])).toEqual([['info', 3], ['warning', 1]]);
});

test('projects: the list shows until one is opened, and closing returns to it', async () => {
  await editor.closeProject();
  expect([editor.state.project, editor.state.scene, editor.state.projects.length]).toEqual([null, null, 1]);
  await editor.createProject('Racing', '/games');
  expect([editor.state.project?.id, editor.state.scene?.name, editor.state.busy]).toEqual(['racing', 'main', null]);
  await editor.closeProject();
  await editor.openProject('broken');
  expect([editor.state.project, editor.state.busy, editor.state.log.at(-1)?.level]).toEqual([null, null, 'error']);
});

test('a project that finishes loading late does not replace the one opened after it', async () => {
  let finish = () => {};
  const { openProject } = gateway;
  gateway.openProject = (id) => (id === 'slow' ? new Promise((done) => { finish = () => done({ ...project, id }); }) : openProject(id));
  const slow = editor.openProject('slow');
  await editor.openProject('fast');
  finish();
  await slow;
  expect([editor.state.project?.id, editor.state.scene?.name, editor.state.busy]).toEqual(['fast', 'main', null]);
});

test('shapes stand on the ground, get different names, and go inside an object at its origin', () => {
  editor.createShape('Capsule');
  editor.createShape('Capsule');
  const id = editor.state.selection[0]!;
  expect([get(id).name, get(id).transform.position]).toEqual(['Capsule_1', [0, 1, 0]]);
  expect(get(id).components).toEqual({
    Shape: { shape: 'Capsule', color: '#cccccc', roughness: 0.6, metalness: 0 },
    CapsuleCollider: { enabled: true, center: [0, 0, 0], radius: 0.5, height: 2, isTrigger: false, friction: 0.6, bounciness: 0 },
  });
  editor.setComponentField('Shape', 'color', '#ff0000');
  editor.createShape('Cube', id);
  const inside = editor.state.selection[0]!;
  expect([pathOf(scene(), inside), get(inside).transform.position]).toEqual(['Capsule_1/Cube', [0, 0, 0]]);
  expect(get(id).components.Shape).toMatchObject({ color: '#ff0000' });
});

test('lights point down, and a picture on a shape keeps how rough it is', () => {
  editor.createLight('Directional');
  const sun = get(editor.state.selection[0]!);
  expect([sun.name, sun.transform.position, sun.transform.rotation]).toEqual(['Directional Light', [0, 5, 0], [-50, 30, 0]]);
  expect(sun.components.Light).toMatchObject({ kind: 'Directional', castShadows: true });
  editor.createShape('Cube');
  const id = editor.state.selection[0]!;
  editor.setComponentField('Shape', 'roughness', 0.1);
  editor.setTexture(id, '/a.png');
  expect(get(id).components.Material).toMatchObject({ texture: '/a.png', color: '#ffffff', roughness: 0.1, tilingX: 1 });
  editor.setComponentField('Material', 'tilingX', 4);
  editor.setTexture(id, '/b.png');
  expect(get(id).components.Material).toMatchObject({ texture: '/b.png', tilingX: 4 });
  editor.createUi('Button');
  const button = editor.state.selection[0]!;
  editor.setTexture(button, '/a.png');
  expect(get(button).components).toMatchObject({ UI: { kind: 'Button', image: '/a.png' } });
  expect(get(button).components.Material).toBeUndefined();
});

test('the files of the project are listed, and again after a change', async () => {
  expect(editor.state.files.map((f) => f.path)).toEqual(['models']);
  await editor.createFolder('models', 'trees');
  expect(editor.state.files.map((f) => f.path)).toEqual(['models', 'models/trees']);
  await editor.closeProject();
  expect(editor.state.files).toEqual([]);
});

test('a camera inside an object starts behind and above it', () => {
  editor.createCamera('b');
  const id = editor.state.selection[0]!;
  expect([pathOf(scene(), id), get(id).transform.position]).toEqual(['B/Camera', [0, 2, 5]]);
  expect(get(id).components).toMatchObject({ Camera: { enabled: true, fov: 60, near: 0.1, far: 1000, lens: 'Custom' } });
});

test('prefabs: made from an object, placed again, changed per instance', async () => {
  expect(await editor.createPrefab('a', 'Block')).toBe(true);
  expect(prefabFiles[0]!.scene.entities.size).toBe(3);
  expect(get('a')).toMatchObject({ prefab: 'Block', kind: 'group', transform: { position: [10, 0, 0] } });
  expect([...scene().entities.keys()]).toEqual(['a', 'b']);
  editor.placePrefab('Block', [1, 0, 1]);
  const placed = editor.state.selection[0]!;
  expect(get(placed)).toMatchObject({ prefab: 'Block', transform: { position: [1, 0, 1], scale: [2, 2, 2] } });
  editor.createGroup(placed);
  expect(editor.state.log.at(-1)!.message).toContain('Open the prefab Block');
  editor.unpackPrefabs([placed]);
  expect(childrenOf(scene(), placed)).toHaveLength(1);
  editor.undo();
  expect(get(placed).prefab).toBe('Block');
});

test('an instance stores only the fields that differ, and gives them back', async () => {
  editor.select(['b']);
  editor.addComponent('Box');
  await editor.createPrefab('b', 'Crate');
  expect(get('b').components).toEqual({});
  editor.setComponentField('Box', 'enabled', false);
  expect(get('b').components).toEqual({ Box: { enabled: false } });
  editor.removeComponent('Box');
  expect(get('b').components).toEqual({});
});

test('an open prefab keeps one object at the top and never contains itself', async () => {
  await editor.createPrefab('a', 'Block');
  await editor.openPrefab('Block');
  expect([scene().prefab, editor.state.lastScene]).toEqual([true, 'main']);
  const root = childrenOf(scene(), null)[0]!.id;
  editor.createGroup();
  expect(get(editor.state.selection[0]!).parentId).toBe(root);
  editor.select([root]);
  editor.removeSelected();
  expect(scene().entities.has(root)).toBe(true);
  const { size } = scene().entities;
  editor.placePrefab('Block');
  expect(scene().entities.size).toBe(size);
  await editor.save();
  expect(editor.state.prefabs.get('Block')!.entities.size).toBe(size);
});

test('building takes the editor out of the game and says where the folder is', async () => {
  expect(await editor.build()).toMatchObject({ scene: 'main' });
  expect([editor.state.busy, editor.state.log.at(-1)!.message]).toEqual([null, 'Built the game in /games/P/dist']);
});

test('UI goes on a canvas: made with the first element, shared by the next, in the world inside an object', () => {
  const parentOf = (id: string) => get(get(id).parentId!);
  editor.select([]);
  editor.createUi('Panel');
  const panel = editor.state.selection[0]!;
  const canvas = parentOf(panel);
  expect(canvas).toMatchObject({ name: 'Canvas', parentId: null, components: { Canvas: { space: 'Screen' } } });
  editor.createUi('Button', panel);
  expect(get(editor.state.selection[0]!)).toMatchObject({ parentId: panel, components: { UI: { kind: 'Button', text: 'Button' } } });
  editor.select([]);
  editor.createUi('Text');
  expect(parentOf(editor.state.selection[0]!).id).toBe(canvas.id);
  editor.createUi('Bar', 'b');
  const world = parentOf(editor.state.selection[0]!);
  expect(world).toMatchObject({ parentId: 'b', components: { Canvas: { space: 'World' } } });
  editor.createUi('Text', 'b');
  expect(parentOf(editor.state.selection[0]!).id).toBe(world.id);
  // Of the selected bar the canvas is in the world, and this is for the screen
  editor.createUi('Text');
  expect(parentOf(editor.state.selection[0]!).id).toBe(canvas.id);
  editor.undo();
  editor.undo();
  editor.undo();
  expect(scene().entities.has(world.id)).toBe(false);
});
