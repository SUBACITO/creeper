import { expect, test } from 'bun:test';
import { BoxGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshStandardMaterial, Raycaster, Scene, Vector3, type Object3D } from 'three';
import { Input, createGame, expandPrefabs, type SceneData } from 'creeper';

const geometry = new BoxGeometry();
const heavy = new BoxGeometry(1, 1, 1, 20, 20, 20);
const brick = new MeshStandardMaterial();
const glass = new MeshStandardMaterial({ transparent: true, opacity: 0.5 });

const wall = (name: string, x: number, more: object = {}) => ({ name, assetUrl: '/wall.glb', static: true, position: [x, 0, 0] as const, ...more });

async function start(data: SceneData, scenes: Record<string, SceneData> = {}) {
  const game = await createGame(data, {
    input: new Input(), scripts: {}, loadScene: async (name) => scenes[name]!,
    loadModel: async (url) => new Group().add(new Mesh(url.includes('heavy') ? heavy : geometry, url.includes('glass') ? glass : brick)),
  });
  const world = new Scene();
  world.add(game.root);
  /** What three.js would draw: how many copies each time. */
  const draw = () => {
    game.update(1 / 60);
    world.updateMatrixWorld();
    const picture = [null, world, null, null] as unknown as Parameters<Scene['onBeforeRender']>;
    world.onBeforeRender(...picture);
    const batches: InstancedMesh[] = [];
    let single = 0;
    world.traverseVisible((node) => {
      if (node instanceof InstancedMesh) batches.push(node);
      else if (node instanceof Mesh && node.layers.isEnabled(0)) single++;
    });
    const drawn = { copies: batches.map(({ count }) => count).sort(), single };
    world.onAfterRender(...picture);
    return { ...drawn, batches };
  };
  return { game, world, draw };
}
const counts = ({ copies, single }: { copies: number[]; single: number }) => ({ copies, single });
const meshOf = (object: Object3D) => object.children[0] as Mesh;

test('copies that are static and near each other are drawn together', async () => {
  const { game, draw } = await start({
    objects: [
      ...[1, 2, 3, 4].map((x) => wall(`Near ${x}`, x)), ...[1, 2, 3].map((x) => wall(`Far ${x}`, 400 + x)),
      wall('Moves', 5, { static: false }), wall('Mirrored', 6, { scale: [-1, 1, 1] }), wall('Lonely', 900),
      ...['glass', 'heavy'].flatMap((model) => [1, 2, 3].map((x) => wall(`${model} ${x}`, x, { assetUrl: `/${model}.glb` }))),
    ],
  });
  const picture = draw();
  expect(counts(picture)).toEqual({ copies: [3, 4], single: 9 });
  const near = picture.batches.find(({ count }) => count === 4)!;
  const places = [0, 1, 2, 3].map((i) => {
    const matrix = new Matrix4();
    near.getMatrixAt(i, matrix);
    return new Vector3().setFromMatrixPosition(matrix).x;
  });
  expect(places).toEqual([1, 2, 3, 4]);
  game.destroy();
});

test('between pictures the scene is as it was', async () => {
  const { game, world, draw } = await start({ objects: [1, 2, 3].map((x) => wall(`W${x}`, x)) });
  const before: Object3D[] = [];
  world.traverse((node) => before.push(node));
  expect(counts(draw())).toEqual({ copies: [3], single: 0 });
  const after: Object3D[] = [];
  world.traverse((node) => after.push(node));
  expect(after).toEqual(before);
  expect(new Raycaster(new Vector3(2, 0, 5), new Vector3(0, 0, -1)).intersectObject(world)[0]?.object).toBe(meshOf(game.find('W2')!));
  game.destroy();
  expect(world.onBeforeRender).toBe(new Scene().onBeforeRender);
});

test('one that a script moves, paints, hides or removes is no copy any more', async () => {
  const { game, draw } = await start({ objects: [1, 2, 3, 4, 5, 6, 7].map((x) => wall(`W${x}`, x)) });
  expect(counts(draw())).toEqual({ copies: [7], single: 0 });
  game.find('W1')!.visible = false;
  expect(counts(draw())).toEqual({ copies: [6], single: 0 });
  game.find('W1')!.visible = true;
  expect(counts(draw())).toEqual({ copies: [7], single: 0 });
  game.find('W2')!.position.y = 3;
  expect(counts(draw())).toEqual({ copies: [6], single: 1 });
  meshOf(game.find('W3')!).material = new MeshStandardMaterial();
  expect(counts(draw())).toEqual({ copies: [5], single: 2 });
  game.remove(game.find('W4')!);
  expect(counts(draw())).toEqual({ copies: [4], single: 2 });
  game.destroy();
});

test('what is in a static object is static, unless it is so for itself only', async () => {
  const inside = [1, 2, 3].map((x) => wall(`W${x}`, x, { static: false, path: `Kit/W${x}` }));
  const kit = (more: object) => ({ objects: [{ name: 'Kit', isEmpty: true, static: true, ...more }, ...inside] });
  const all = await start(kit({}));
  expect(counts(all.draw())).toEqual({ copies: [3], single: 0 });
  const self = await start(kit({ staticSelfOnly: true }));
  expect(counts(self.draw())).toEqual({ copies: [], single: 3 });
  all.game.destroy();
  self.game.destroy();
});

test('instances of a static prefab are static', () => {
  const Wall = { objects: [wall('Wall', 0)] };
  const { objects } = expandPrefabs({ objects: [{ name: 'A', isEmpty: true, prefab: 'Wall', static: false }] }, { Wall }, () => {});
  expect(objects[0]).toMatchObject({ name: 'A', static: true });
});

test('copies in different Reflection Probes are not drawn together', async () => {
  const probe = (name: string, x: number) => ({ name, isEmpty: true, position: [x, 0, 0] as const, components: { ReflectionProbe: { size: [6, 6, 6] } } });
  const { game, draw } = await start({ objects: [probe('A', 2), probe('B', 22), ...[1, 2, 3, 21, 22, 23].map((x) => wall(`W${x}`, x))] });
  game.reflections.gather();
  const { copies, batches } = draw();
  expect(copies).toEqual([3, 3]);
  expect(batches.map((batch) => game.reflections.probeFor(batch)?.object.name).sort()).toEqual(['A', 'B']);
  game.remove(game.find('A')!);
  game.remove(game.find('B')!);
  expect(draw().copies).toEqual([6]);
  game.destroy();
});

test('another scene has copies of its own', async () => {
  const { game, draw } = await start({ objects: [1, 2, 3].map((x) => wall(`W${x}`, x)) }, { next: { objects: [1, 2, 3, 4].map((x) => wall(`N${x}`, x)) } });
  draw();
  await game.loadScene('next');
  expect(counts(draw())).toEqual({ copies: [4], single: 0 });
  game.destroy();
});
