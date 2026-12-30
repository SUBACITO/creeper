import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ProjectPackages } from '../server/packages';
import { ProjectFiles } from '../server/projectFiles';
import { ProjectTree } from '../server/projectTree';
import { loadProject } from '../server/projects';
import { ProjectScripts } from '../server/scripts';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'creeper-packages-'));
const repo = path.join(temp, 'remote/fluffy-tree');
const game = path.join(temp, 'game');
const LINK = 'https://example.test/fluffy-tree';
const before = { ...process.env };

const write = (root: string, file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  fs.writeFileSync(path.join(root, file), text);
};
const read = (file: string) => fs.readFileSync(path.join(game, file), 'utf8');
const git = (...args: string[]) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.test', ...args], { stdio: 'pipe', env: { ...process.env, GIT_CONFIG_GLOBAL: os.devNull } });
const commit = () => { git('add', '-A'); git('commit', '-qm', 'x'); };
const config = (extra: object = {}) => JSON.stringify({ name: 'Any', assets: { dir: 'models', url: '/models' }, scripts: 'scripts', ...extra });

beforeAll(() => {
  // Git itself sends the address to a folder of this computer
  Object.assign(process.env, {
    GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: `url.file://${temp}/remote/.insteadOf`, GIT_CONFIG_VALUE_0: 'https://example.test/',
  });
});
afterAll(() => {
  for (const key of ['GIT_ALLOW_PROTOCOL', 'GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) {
    if (before[key] === undefined) delete process.env[key];
    else process.env[key] = before[key];
  }
  fs.rmSync(temp, { recursive: true, force: true });
});

beforeEach(() => {
  for (const dir of [repo, game]) fs.rmSync(dir, { recursive: true, force: true });
  // Its models have another address than those of the game
  write(repo, 'creeper.json', JSON.stringify({ name: 'Fluffy', assets: { dir: 'art', url: '/art' }, scripts: 'code' }));
  write(repo, 'art/tree.glb', 'glTF-1');
  write(repo, 'code/TreeWind.ts', "import './helper';");
  write(repo, 'code/helper.ts', '');
  write(repo, 'scenes/demo.scene.json', '{"objects":[]}');
  write(repo, 'prefabs/FluffyTree.prefab.json', JSON.stringify({ objects: [{ name: 'FluffyTree', assetUrl: '/art/tree.glb', components: { M: { texture: '/art/a.png', note: 'an /art/ word' } } }] }));
  git('init', '-q');
  commit();
  git('tag', 'v1');
  write(game, 'creeper.json', config({ tags: ['Mine'] }));
});

async function open() {
  const folder = await loadProject('game', game);
  const scripts = new ProjectScripts(folder, { add: () => {}, urlOf: (file) => file, check: async () => null });
  return { folder, scripts, packages: new ProjectPackages(folder, scripts), prefabs: new ProjectFiles(folder, true), files: new ProjectFiles(folder), tree: new ProjectTree(folder) };
}
const install = async (link = LINK) => (await open()).packages.install(link);

test('a package brings its models, prefabs and scripts, where the project finds them', async () => {
  await install(`${LINK}/`);
  const { folder, scripts, prefabs, files, tree } = await open();
  expect(folder.project.packages['fluffy-tree']).toEqual({ url: `${LINK}/`, commit: expect.stringMatching(/^[0-9a-f]{40}$/) });
  expect(folder.project.tags).toEqual(['Mine']);
  expect((await scripts.list()).map((s) => s.name)).toEqual(['TreeWind']);
  const url = '/models/packages/fluffy-tree/tree.glb';
  expect((await files.listAssets()).map((a) => a.url)).toEqual([url]);
  expect((await prefabs.readScene('FluffyTree')).data).toEqual({ objects: [{ name: 'FluffyTree', assetUrl: url, components: { M: { texture: '/models/packages/fluffy-tree/a.png', note: 'an /art/ word' } } }] });
  expect((await tree.list()).filter((e) => e.ref).map((e) => [e.kind, e.ref])).toEqual([['model', url], ['prefab', 'FluffyTree'], ['script', 'TreeWind']]);
  expect(await files.listScenes()).toEqual([]);
  expect(fs.readdirSync(path.join(game, '.creeper'))).toEqual([]);
  // It may not be changed here, as an update would undo that
  expect(prefabs.writeScene('FluffyTree', {}, null)).rejects.toThrow('belongs to a package');
  expect(prefabs.createScene('FluffyTree', {})).rejects.toThrow('already exists');
});

test('updating replaces the files and keeps the old ones; a tag stays where it is; removing takes all away', async () => {
  await install();
  const first = read('creeper.json');
  await install();
  expect(read('creeper.json')).toBe(first);
  write(repo, 'art/tree.glb', 'glTF-2');
  fs.rmSync(path.join(repo, 'code'), { recursive: true });
  commit();
  await install();
  expect(read('models/packages/fluffy-tree/tree.glb')).toBe('glTF-2');
  expect(fs.existsSync(path.join(game, 'scripts/packages'))).toBe(false);
  const [old] = fs.readdirSync(path.join(game, '.creeper/trash'));
  expect(read(`.creeper/trash/${old}/models/tree.glb`)).toBe('glTF-1');

  await install(`${LINK}#v1`);
  expect(read('models/packages/fluffy-tree/tree.glb')).toBe('glTF-1');

  await (await open()).packages.remove('fluffy-tree');
  expect(['models', 'prefabs', 'scripts'].map((dir) => fs.readdirSync(path.join(game, dir)))).toEqual([[], [], []]);
  expect(JSON.parse(read('creeper.json'))).toEqual(JSON.parse(config({ tags: ['Mine'] })));
  expect((await open()).packages.remove('../models')).rejects.toThrow('not installed');
});

test('nothing changes when a package does not fit', async () => {
  write(game, 'scripts/Treewind.ts', '');
  await expect(install()).rejects.toThrow('script TreeWind');
  fs.rmSync(path.join(game, 'scripts'), { recursive: true });
  write(repo, 'creeper.json', JSON.stringify({ name: 'Bad', assets: { dir: '../../game', url: '/x' } }));
  commit();
  await expect(install()).rejects.toThrow('outside it');
  fs.rmSync(path.join(repo, 'creeper.json'));
  commit();
  await expect(install()).rejects.toThrow('not a package');
  await expect(install(`${LINK}-gone`)).rejects.toThrow('Could not download');
  expect(fs.readdirSync(game).sort()).toEqual(['.creeper', 'creeper.json']);
  expect(read('creeper.json')).toBe(config({ tags: ['Mine'] }));
});

test('a symbolic link in a package does not bring files of this computer', async () => {
  write(temp, 'secret.txt', 'secret');
  fs.symlinkSync(path.join(temp, 'secret.txt'), path.join(repo, 'art/leak.txt'));
  commit();
  await install();
  expect(read('models/packages/fluffy-tree/leak.txt')).not.toBe('secret');
});

test('only plain https links are accepted', async () => {
  for (const link of ['', 'ext::sh -c id', 'file:///tmp/x', 'http://example.test/a', '--upload-pack=id', 'https://user:pw@example.test/a', `${LINK}#--upload-pack=id`, 'https://example.test/']) {
    await expect(install(link)).rejects.toThrow(/link|branch/);
  }
});
