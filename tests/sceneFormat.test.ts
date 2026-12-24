import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { duplicatePaths, renameEntity, subtreeOf, pathOf, type SceneDocument } from '../src/domain/scene';
import { parseScene, serializeScene } from '../src/infrastructure/format/sceneFormat';

const dir = new URL('./fixtures/', import.meta.url);
let n = 0;
const newId = () => `e${++n}`;

const text = readFileSync(new URL('sample.scene.json', dir), 'utf8').replaceAll('\r\n', '\n');
const open = () => parseScene(JSON.parse(text), 'sample', newId);

test('a scene survives open and save unchanged, unknown fields included', () => {
  const scene = open();
  expect(serializeScene(scene) as unknown).toEqual(JSON.parse(text));
  expect(duplicatePaths(scene)).toEqual([]);
});

test('saving a saved scene keeps its exact bytes', () => {
  const save = (scene: SceneDocument) => JSON.stringify(serializeScene(scene), null, 2);
  const saved = save(open());
  expect(save(parseScene(JSON.parse(saved), 'sample', newId))).toBe(saved);
});

test('renaming a model carries the nodes edited inside it', () => {
  const scene = open();
  const model = [...scene.entities.values()].find((e) => e.name === 'House')!;
  const renamed = renameEntity(scene, model.id, 'Shop');
  expect(subtreeOf(renamed, model.id).slice(1).map((e) => pathOf(renamed, e.id))).toEqual([
    'Town/Shop/House_Root/Walls/Door', 'Town/Shop/House_Root/Roof',
  ]);
});

test('rejects files that are not scenes', () => {
  expect(() => parseScene({ foo: 1 }, 'x', newId)).toThrow('not a scene file');
  expect(() => parseScene({ objects: [{}] }, 'x', newId)).toThrow('has no name');
});
