import { afterAll, beforeAll, expect, test } from 'bun:test';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createApi } from '../server/api';
import { ProjectRegistry } from '../server/registry';
import type { FolderListing, ProjectEntry, ProjectList } from '../src/domain/project';
import { readableError } from '../server/scripts';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'creeper-'));
const game = path.join(temp, 'demo');
const sceneFile = path.join(game, 'scenes/main.scene.json');
let server: http.Server;
let base: string;
const added: string[] = [];

beforeAll(async () => {
  fs.mkdirSync(path.join(game, 'scenes'), { recursive: true });
  fs.mkdirSync(path.join(game, 'models/props'), { recursive: true });
  fs.writeFileSync(sceneFile, '{"objects":[{"name":"T","assetUrl":"/models/props/tree.glb"}]}\r\n');
  fs.writeFileSync(path.join(game, 'models/props/tree.glb'), 'glTF-tree');
  fs.writeFileSync(path.join(game, 'secret.glb'), 'secret');
  fs.writeFileSync(path.join(game, 'creeper.json'), JSON.stringify({
    name: 'Demo', assets: { dir: 'models', url: '/models' }, scripts: 'scripts',
  }));
  server = http.createServer(createApi(new ProjectRegistry({ file: path.join(temp, 'data/projects.json'), template: path.resolve(import.meta.dir, '../template'), creeper: 'E:/creeper' }), {
    add: (folder) => added.push(folder.id),
    urlOf: (file) => `/@fs/${path.basename(file)}`, check: async () => 'line 1: oops',
  }));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await post('add', { path: game });
});

afterAll(() => {
  server.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

const post = (request: string, body: unknown) => fetch(`${base}/${request}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const list = async () => await (await fetch(base)).json() as ProjectList;

const put = (name: string, body: unknown) => fetch(`${base}/demo/scenes/${name}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

test('saving detects outside changes and keeps line endings', async () => {
  const { revision } = await (await fetch(`${base}/demo/scenes/main`)).json() as { revision: string };
  const data = { version: 1, objects: [{ name: 'T', assetUrl: '/models/props/tree.glb' }] };
  expect((await put('main', { data, revision: 'stale' })).status).toBe(409);
  expect((await put('main', { data, revision })).status).toBe(200);
  const text = fs.readFileSync(sceneFile, 'utf8');
  expect(text).toContain('\r\n');
  expect(JSON.parse(text)).toEqual(data);
  expect((await put('main', { data, revision })).status).toBe(409);
  expect(fs.readdirSync(path.dirname(sceneFile))).toEqual(['main.scene.json']);
});

test('creating never replaces a scene', async () => {
  expect((await fetch(`${base}/demo/scenes/new-one`, { method: 'POST' })).status).toBe(200);
  expect((await fetch(`${base}/demo/scenes/main`, { method: 'POST' })).status).toBe(409);
  expect((await fetch(`${base}/demo/scenes/..%2Fevil`, { method: 'POST' })).status).toBe(400);
});

test('models: list, usage, import and delete to trash', async () => {
  const assets = await (await fetch(`${base}/demo/assets`)).json();
  expect(assets).toEqual([{ url: '/models/props/tree.glb', name: 'tree', folder: 'props', size: 9 }]);
  expect(await (await fetch(`${base}/demo/asset-usage?url=/models/props/tree.glb`)).json()).toEqual(['main']);
  const upload = (name: string, body: string) => fetch(`${base}/demo/assets?name=${name}`, { method: 'POST', body });
  expect((await upload('a.glb', 'glTF-0123456789')).status).toBe(200);
  expect((await upload('a.glb', 'glTF-0123456789')).status).toBe(409);
  expect((await upload('b.glb', 'not a model at all')).status).toBe(400);
  const remove = (url: string) => fetch(`${base}/demo/assets?url=${encodeURIComponent(url)}`, { method: 'DELETE' });
  expect((await remove('/models/../secret.glb')).status).toBe(403);
  expect((await remove('/models/imported/a.glb')).status).toBe(200);
  expect(fs.existsSync(path.join(game, 'models/imported/a.glb'))).toBe(false);
  expect(fs.readdirSync(path.join(game, '.creeper/trash'))).toHaveLength(1);
});

test('pictures are assets too: checked, served as pictures, and found inside components', async () => {
  const upload = (name: string, body: BodyInit) => fetch(`${base}/demo/assets?name=${name}`, { method: 'POST', body });
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 0]);
  expect((await upload('wall.png', 'not a picture')).status).toBe(400);
  expect((await upload('wall.svg', '<svg/>')).status).toBe(400);
  expect(await (await upload('wall.png', png)).json()).toMatchObject({ url: '/models/imported/wall.png', name: 'wall' });
  expect((await fetch(`${base}/demo/files/imported/wall.png`)).headers.get('content-type')).toBe('image/png');
  const scene = { objects: [{ name: 'A', isEmpty: true, components: { Material: { texture: '/models/imported/wall.png' } } }] };
  await fetch(`${base}/demo/scenes/painted`, { method: 'POST' });
  await fetch(`${base}/demo/scenes/painted`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data: scene, revision: null }) });
  expect(await (await fetch(`${base}/demo/asset-usage?url=/models/imported/wall.png`)).json()).toEqual(['painted']);
});

test('files outside the assets folder and foreign websites are refused', async () => {
  expect(await (await fetch(`${base}/demo/files/props/tree.glb`)).text()).toBe('glTF-tree');
  expect((await fetch(`${base}/demo/files/..%2Fsecret.glb`)).status).toBe(403);
  expect((await fetch(`${base}/demo/files/..%5Csecret.glb`)).status).toBe(process.platform === 'win32' ? 403 : 404);
  expect((await fetch(base, { headers: { Origin: 'https://evil.example' } })).status).toBe(403);
  expect((await fetch(base, { headers: { Host: 'evil.example' } })).status).toBe(403);
});

test('scripts: create, list capitalised files only, report compile errors', async () => {
  const create = (name: string) => fetch(`${base}/demo/scripts/${name}`, { method: 'POST' });
  expect(await (await fetch(`${base}/demo/scripts`)).json()).toEqual([]);
  expect((await create('Rotator')).status).toBe(200);
  expect((await create('rotator')).status).toBe(400);
  expect((await create('ROTATOR')).status).toBe(400);
  expect((await create('..%2FEvil')).status).toBe(400);
  fs.writeFileSync(path.join(game, 'scripts/helpers.ts'), '');
  const list = await (await fetch(`${base}/demo/scripts`)).json() as { name: string; url: string }[];
  expect(list.map((s) => [s.name, s.url])).toEqual([['Rotator', '/@fs/Rotator.ts']]);
  expect(fs.readFileSync(path.join(game, 'scripts/Rotator.ts'), 'utf8')).toContain('class Rotator extends Script');
  expect(await (await fetch(`${base}/demo/scripts/Rotator`)).json()).toEqual({ error: 'line 1: oops' });
});

test('compile errors fit on one line', () => {
  const drawing = 'Transform failed with 1 error:\n\n[PARSE_ERROR] Unexpected token\n   ╭─[ workspace/scripts/speeds.ts:1:23 ]\n   │\n 1 │ export const FACTOR = ;\n';
  expect(readableError(drawing)).toBe('speeds.ts:1: Unexpected token');
  expect(readableError('Failed to resolve import "./x"')).toBe('Failed to resolve import "./x"');
});

test('projects: create, list, open, add again and remove from the list', async () => {
  expect(await (await post('new', { name: 'My Game', location: temp })).json()).toEqual({ id: 'my-game' });
  const root = path.join(temp, 'My Game');
  expect(fs.readdirSync(root).sort()).toEqual(['.gitignore', 'creeper.json', 'models', 'scenes', 'scripts', 'tsconfig.json']);
  const project = await (await fetch(`${base}/my-game`)).json() as { name: string; components: object };
  expect([project.name, Object.keys(project.components)]).toEqual(['My Game', ['PlayerSpawn']]);
  expect(added).toContain('my-game');
  expect(fs.readFileSync(path.join(root, '.creeper/tsconfig.json'), 'utf8')).toContain('E:/creeper/runtime/index.ts');
  expect(await (await fetch(`${base}/my-game/scenes`)).json()).toEqual(['main']);
  const before = await list();
  expect(before.projects.map((p) => [p.id, p.name, p.error])).toEqual([['my-game', 'My Game', null], ['demo', 'Demo', null]]);
  expect(before.location).toBe(temp);

  expect(await (await post('add', { path: root })).json()).toEqual({ id: 'my-game' });
  expect((await fetch(`${base}/my-game`, { method: 'DELETE' })).status).toBe(200);
  expect((await list()).projects.map((p) => p.id)).toEqual(['demo']);
  expect(fs.existsSync(path.join(root, 'creeper.json'))).toBe(true);
  expect((await fetch(`${base}/my-game/scenes`)).status).toBe(404);
});

test('creating a project never writes into a folder that has something in it', async () => {
  const full = path.join(temp, 'full');
  fs.mkdirSync(full);
  fs.writeFileSync(path.join(full, 'notes.txt'), 'mine');
  for (const name of ['full', 'a/b', '..', 'con', 'x.', '']) expect((await post('new', { name, location: temp })).status).toBe(400);
  expect((await post('new', { name: 'ok', location: path.join(temp, 'missing') })).status).toBe(400);
  expect(fs.readdirSync(full)).toEqual(['notes.txt']);
  expect((await post('add', { path: full })).status).toBe(404);
});

test('a project whose folder is gone stays in the list with the reason', async () => {
  await post('new', { name: 'Gone', location: temp });
  fs.rmSync(path.join(temp, 'Gone'), { recursive: true });
  expect((await list()).projects.find((p) => p.id === 'gone')?.error).toContain('There is no creeper.json');
  expect((await fetch(`${base}/gone`)).status).toBe(404);
  await fetch(`${base}/gone`, { method: 'DELETE' });
});

test('the folder picker marks projects', async () => {
  const listing = await (await fetch(`${base}/folders?path=${encodeURIComponent(temp)}`)).json() as FolderListing;
  expect(listing.parent).toBe(path.dirname(temp));
  expect(listing.folders.filter((f) => f.isProject).map((f) => f.name)).toContain('demo');
  expect((await fetch(`${base}/folders?path=${encodeURIComponent(path.join(temp, 'nope'))}`)).status).toBe(404);
});

test('the project tree shows every file with what it is, but not those of tools', async () => {
  await post('new', { name: 'Tree', location: temp });
  const root = path.join(temp, 'Tree');
  fs.mkdirSync(path.join(root, 'node_modules/three'), { recursive: true });
  fs.writeFileSync(path.join(root, 'scripts/Spin.ts'), 'x');
  fs.writeFileSync(path.join(root, 'scripts/helper.ts'), 'x');
  expect((await post('tree/folders', { parent: 'models', name: 'trees' })).status).toBe(200);
  for (const [parent, name] of [['models', 'trees'], ['models', '..'], ['models', 'a/b'], ['models', '.git'], ['..', 'x'], ['nope', 'x']]) {
    expect((await post('tree/folders', { parent, name })).ok).toBe(false);
  }
  const upload = (folder: string) => fetch(`${base}/tree/assets?name=oak.glb&folder=${encodeURIComponent(folder)}`, { method: 'POST', body: 'glTF-0123456789' });
  expect(await (await upload('models/trees')).json()).toMatchObject({ url: '/models/trees/oak.glb' });
  expect(await (await upload('scripts')).json()).toMatchObject({ url: '/models/imported/oak.glb' });
  const entries = await (await fetch(`${base}/tree/tree`)).json() as ProjectEntry[];
  expect(entries.find((e) => e.path === 'models/textures/grid.png')).toMatchObject({ kind: 'image', ref: '/models/textures/grid.png' });
  expect(entries.filter((e) => !e.path.startsWith('models/textures')).map((e) => [e.path, e.kind, e.ref])).toEqual([
    ['creeper.json', 'file', null],
    ['models', 'folder', null],
    ['models/imported', 'folder', null],
    ['models/imported/oak.glb', 'model', '/models/imported/oak.glb'],
    ['models/trees', 'folder', null],
    ['models/trees/oak.glb', 'model', '/models/trees/oak.glb'],
    ['scenes', 'folder', null],
    ['scenes/main.scene.json', 'scene', 'main'],
    ['scripts', 'folder', null],
    ['scripts/helper.ts', 'file', null],
    ['scripts/Spin.ts', 'script', 'Spin'],
    ['tsconfig.json', 'file', null],
  ]);
  const locate = (file: string) => fetch(`${base}/tree/location?path=${encodeURIComponent(file)}`);
  expect(await (await locate('scripts/Spin.ts')).json()).toEqual({ file: path.join(root, 'scripts', 'Spin.ts') });
  for (const file of ['../demo/creeper.json', '.creeper/tsconfig.json', 'C:/Windows/win.ini']) expect((await locate(file)).status).toBe(403);
});

test('folders outside the project are in the tree too', async () => {
  const root = path.join(temp, 'apart');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'creeper.json'), JSON.stringify({ name: 'Apart', assets: { dir: '../demo/models', url: '/models' } }));
  await post('add', { path: root });
  const entries = await (await fetch(`${base}/apart/tree`)).json() as ProjectEntry[];
  expect(entries.map((e) => [e.path, e.kind])).toContainEqual(['models (models)/props/tree.glb', 'model']);
  const { file } = await (await fetch(`${base}/apart/location?path=${encodeURIComponent('models (models)/props/tree.glb')}`)).json() as { file: string };
  expect(file).toBe(path.join(game, 'models/props/tree.glb'));
});

test('prefabs are read, created and saved like scenes; sounds and fonts are checked and served', async () => {
  const data = { version: 1, objects: [{ name: 'Enemy', isEmpty: true, components: { AudioSource: { clip: '/models/imported/hit.wav' } } }] };
  expect((await post('demo/prefabs/Enemy', { data })).status).toBe(200);
  expect((await post('demo/prefabs/Enemy', { data })).status).toBe(409);
  expect(fs.existsSync(path.join(game, 'prefabs/Enemy.prefab.json'))).toBe(true);
  const [file] = await (await fetch(`${base}/demo/prefabs`)).json() as { name: string; revision: string; data: unknown }[];
  expect(file).toMatchObject({ name: 'Enemy', data });
  const save = await fetch(`${base}/demo/prefabs/Enemy`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ data, revision: 'stale' }) });
  expect(save.status).toBe(409);
  const upload = (name: string, body: string) => fetch(`${base}/demo/assets?name=${name}`, { method: 'POST', body });
  expect((await upload('hit.wav', 'not a sound, really')).status).toBe(400);
  expect((await upload('hit.wav', 'RIFF0000WAVEfmt ')).status).toBe(200);
  expect((await fetch(`${base}/demo/files/imported/hit.wav`)).headers.get('content-type')).toBe('audio/wav');
  expect((await upload('title.ttf', 'not a font')).status).toBe(400);
  expect((await upload('title.ttf', '\0\x01\0\0 and the letters')).status).toBe(200);
  expect((await fetch(`${base}/demo/files/imported/title.ttf`)).headers.get('content-type')).toBe('font/ttf');
  expect(await (await fetch(`${base}/demo/tree`)).json()).toContainEqual(expect.objectContaining({ kind: 'font', ref: '/models/imported/title.ttf' }));
  expect(await (await fetch(`${base}/demo/asset-usage?url=/models/imported/hit.wav`)).json()).toEqual(['Enemy (prefab)']);
  expect((await fetch(`${base}/demo/build/..%2f..%2fcreeper.json`)).status).toBe(403);
});
