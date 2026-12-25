import { expect, test } from 'bun:test';
import { Group, MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { Input, Script, createGame, expandPrefabs as expandFile, type SceneData } from 'creeper';
import { componentsOf, contains, expandPrefabs, extractPrefab, replaceByInstance, unpackInstance, type Prefabs } from '../src/domain/prefab';
import { canReparent, pathOf, type SceneDocument } from '../src/domain/scene';
import { parseScene, serializeScene } from '../src/infrastructure/format/sceneFormat';

let n = 0;
const newId = () => `e${++n}`;
const gun = { version: 1, name: 'Gun', objects: [
  { name: 'Gun', isEmpty: true, components: { Shape: { kind: 'Cube' } } },
  { name: 'Muzzle', path: 'Gun/Muzzle', isEmpty: true, position: [0, 0, 1] },
] };
const enemy = { version: 1, name: 'Enemy', objects: [
  { name: 'Enemy', assetUrl: '/enemy.glb', tag: 'Enemy', components: { Health: { max: 10, regen: 1 }, Brain: {} } },
  { name: 'Weapon', path: 'Enemy/Weapon', isEmpty: true, prefab: 'Gun', components: { Shape: { kind: 'Sphere' } } },
], deleted: ['Enemy/Hat'] };
const level = { version: 1, name: 'main', objects: [
  { name: 'Town', isEmpty: true },
  { name: 'Boss', path: 'Town/Boss', isEmpty: true, prefab: 'Enemy', position: [5, 0, 0], components: { Health: { max: 99 } } },
  { name: 'Grunt', isEmpty: true, prefab: 'Enemy', visible: false },
  { name: 'Ghost', isEmpty: true, prefab: 'Gone' },
] };
const read = (data: unknown, name: string) => parseScene(data as never, name, newId);
const documents = () => new Map([['Gun', { ...read(gun, 'Gun'), prefab: true }], ['Enemy', { ...read(enemy, 'Enemy'), prefab: true }]]) satisfies Prefabs;
const find = (scene: SceneDocument, path: string) => [...scene.entities.values()].find((e) => pathOf(scene, e.id) === path)!;

test('an instance is saved as a link and what it changes', () => {
  const saved = JSON.parse(JSON.stringify(serializeScene(read(level, 'main'))));
  expect(saved.objects.find((o: { name: string }) => o.name === 'Boss')).toMatchObject({ prefab: 'Enemy', path: 'Town/Boss', components: { Health: { max: 99 } } });
  expect(saved.objects).toHaveLength(4);
});

test('the editor and the game make the same of an instance', () => {
  const errors: string[] = [];
  const inGame = expandFile(level as unknown as SceneData, { Gun: gun, Enemy: enemy } as unknown as Record<string, SceneData>, (e) => errors.push(e));
  const inEditor = expandPrefabs(read(level, 'main'), documents());
  const facts = (scene: SceneDocument) => Object.fromEntries([...scene.entities.values()].map((e) =>
    [pathOf(scene, e.id), { kind: e.kind, asset: e.assetUrl, components: e.components, tag: e.tag, transform: e.transform, visible: e.visible }]));
  expect(facts(read(inGame, 'main'))).toEqual(facts(inEditor));
  expect(find(inEditor, 'Town/Boss').components).toEqual({ Health: { max: 99, regen: 1 }, Brain: {} });
  expect(find(inEditor, 'Town/Boss/Weapon').components).toEqual({ Shape: { kind: 'Sphere' } });
  expect(find(inEditor, 'Town/Boss/Weapon/Muzzle').transform.position).toEqual([0, 0, 1]);
  expect(inGame.deleted).toEqual(['Town/Boss/Hat', 'Grunt/Hat']);
  expect(errors).toEqual(['Prefab not found: Gone']);
});

test('a prefab that contains itself ends', () => {
  const loop = { ...gun, objects: [...gun.objects, { name: 'Again', path: 'Gun/Again', isEmpty: true, prefab: 'Gun' }] };
  const prefabs: Prefabs = new Map([['Gun', read(loop, 'Gun')]]);
  const scene = read({ objects: [{ name: 'G', isEmpty: true, prefab: 'Gun' }] }, 'main');
  expect(expandPrefabs(scene, prefabs).entities.size).toBe(3);
  const errors: string[] = [];
  expect(expandFile({ objects: [{ name: 'G', isEmpty: true, prefab: 'Gun' }] }, { Gun: loop as unknown as SceneData }, (e) => errors.push(e)).objects).toHaveLength(3);
  expect(errors).toEqual(['The prefab Gun contains itself']);
  expect(contains(documents(), 'Enemy', 'Gun')).toBe(true);
  expect(contains(documents(), 'Gun', 'Enemy')).toBe(false);
});

test('making a prefab and unpacking it gives the same objects back; nothing goes inside an instance', () => {
  const scene = read(level, 'main');
  const prefabs = documents();
  const town = find(scene, 'Town');
  const prefab = extractPrefab(scene, town.id, 'Block');
  expect([...prefab.entities.values()].map((e) => pathOf(prefab, e.id))).toEqual(['Block', 'Block/Boss']);
  const placed = replaceByInstance(scene, town.id, 'Block');
  expect(placed.entities.size).toBe(3);
  expect(canReparent(placed, find(scene, 'Grunt').id, town.id)).toBe(false);
  const all: Prefabs = new Map([...prefabs, ['Block', prefab]]);
  const unpacked = unpackInstance(placed, town.id, all, newId);
  const paths = (s: SceneDocument) => [...s.entities.values()].map((e) => pathOf(s, e.id)).sort();
  expect(paths(expandPrefabs(unpacked, all))).toEqual(paths(expandPrefabs(scene, prefabs)));
  expect(find(unpacked, 'Town/Boss').prefab).toBe('Enemy');
  expect(componentsOf(find(unpacked, 'Town/Boss'), all).Health).toEqual({ max: 99, regen: 1 });
});

const log: string[] = [];
class Health extends Script {
  max = 1;
  regen = 0;
  override start() { log.push(`start ${this.object.name} ${this.max} ${this.regen}`); }
  override update() { log.push(`update ${this.object.name}`); }
  override destroy() { log.push(`destroy ${this.object.name}`); }
}

function play(scenes: Record<string, unknown>, errors: string[] = []) {
  let loads = 0;
  const game = createGame(scenes.main as SceneData, {
    camera: new PerspectiveCamera(), input: new Input(), scripts: { Health }, prefabs: { Gun: gun, Enemy: enemy } as never,
    loadModel: async () => { loads++; return new Group().add(Object.assign(new Group(), { name: 'Hat' })); },
    loadScene: async (name) => { if (!scenes[name]) throw new Error('no such file'); return scenes[name] as SceneData; },
    onError: (message) => errors.push(message),
  });
  return { game, loads: () => loads };
}

test('scripts make instances of prefabs while the game runs', async () => {
  log.length = 0;
  const { game: starting } = play({ main: { objects: [{ name: 'Town', isEmpty: true, position: [1, 0, 0] }] } });
  const game = await starting;
  game.update(0.1);
  const town = game.find('Town')!;
  const quaternion = town.quaternion.clone().setFromAxisAngle(new Vector3(0, 1, 0), MathUtils.degToRad(90));
  const made = await game.instantiate('Enemy', { position: new Vector3(0, 2, 0), quaternion, parent: town });
  expect(made.getWorldPosition(new Vector3()).toArray()).toEqual([1, 2, 0]);
  expect(game.find('Town/Enemy/Weapon/Muzzle')).not.toBeNull();
  expect(game.find('Town/Enemy/Hat')).toBeNull();
  expect(game.findByTag('Enemy')).toEqual([made]);
  game.update(0.1);
  expect(log).toEqual(['start Enemy 10 1', 'update Enemy']);
  game.remove(made);
  expect(log.at(-1)).toBe('destroy Enemy');
  expect(game.instantiate('Nope')).rejects.toThrow('there is no prefab "Nope"');
});

test('another scene replaces everything but what is shared, and a missing one changes nothing', async () => {
  log.length = 0;
  const errors: string[] = [];
  const main = { objects: [{ name: 'A', isEmpty: true, components: { Health: {}, BoxCollider: {}, Light: {} } }] };
  const { game: starting } = play({ main, two: { objects: [{ name: 'B', isEmpty: true, components: { Health: {} } }] } }, errors);
  const game = await starting;
  game.update(0.1);
  expect([game.physics !== null, game.lit]).toEqual([true, true]);
  game.shared.score = 7;
  await game.loadScene('nowhere');
  expect(errors).toEqual(['Could not load the scene nowhere: no such file']);
  expect(game.find('A')).not.toBeNull();
  await game.loadScene('two');
  game.update(0.1);
  expect([game.find('A'), game.find('B') !== null, game.lit, game.shared.score]).toEqual([null, true, false, 7]);
  expect(log).toEqual(['start A 1 0', 'update A', 'destroy A', 'start B 1 0', 'update B']);
  // What was on its way for the old scene does not land in the new one
  const late = game.instantiate('Enemy');
  await game.loadScene('two');
  await late.catch(() => {});
  expect(game.findByTag('Enemy')).toEqual([]);
  game.destroy();
});
