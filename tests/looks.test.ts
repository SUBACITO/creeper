import { expect, test } from 'bun:test';
import { DirectionalLight, Group, Mesh, MeshStandardMaterial, PointLight, SpotLight, Texture, Vector3, type Object3D } from 'three';
import { Input, createGame, type SceneData } from 'creeper';
import { LIGHT_SCHEMA } from '../src/domain/looks';
import { isFieldShown } from '../src/domain/schema';

const start = async (data: SceneData, loadModel = () => new Group() as Object3D) => {
  const errors: string[] = [];
  const picture = new Texture();
  const game = await createGame(data, {
    input: new Input(), scripts: {}, loadModel: async () => loadModel(), onError: (m) => errors.push(m),
    loadTexture: async (url) => { if (url.includes('gone')) throw new Error('404'); return picture; },
  });
  return { game, errors, picture };
};

test('a scene without lights leaves the lighting to the game around it', async () => {
  const { game } = await start({ objects: [{ name: 'A', isEmpty: true }] });
  expect(game.lit).toBe(false);
  expect(game.root.children.length).toBe(1);
});

test('lights shine along their object, and the shadows of the sun follow the camera', async () => {
  const { game } = await start({
    lighting: { ambient: 0.5 },
    objects: [
      { name: 'Turned', isEmpty: true, rotationDeg: [0, 90, 0], scale: [2, 2, 2] },
      { name: 'Sun', path: 'Turned/Sun', isEmpty: true, rotationDeg: [-90, 0, 0], components: { Light: { castShadows: true, shadowDistance: 40 } } },
      { name: 'Lamp', isEmpty: true, components: { Light: { kind: 'Point', range: 7, castShadows: false } } },
      { name: 'Torch', isEmpty: true, components: { Light: { kind: 'Spot', angle: 60, enabled: false } } },
      { name: 'Box', isEmpty: true, components: { Shape: {} } },
    ],
  });
  expect(game.lit).toBe(true);
  const sun = game.light(game.find('Turned/Sun')!) as DirectionalLight;
  for (const x of [0, 500]) {
    game.camera.position.set(x, 2, 0);
    game.update(1 / 60);
    game.root.updateMatrixWorld(true);
    const from = sun.getWorldPosition(new Vector3());
    const to = sun.target.getWorldPosition(new Vector3());
    const way = to.clone().sub(from).normalize();
    expect(way.y).toBeCloseTo(-1);
    expect(Math.abs(to.x - x)).toBeLessThan(0.1);
    expect(to.z).toBeCloseTo(-28, 0);
  }
  expect(sun.shadow.camera.right).toBe(40);
  expect((game.light(game.find('Lamp')!) as PointLight).distance).toBe(7);
  const torch = game.light(game.find('Torch')!) as SpotLight;
  expect([torch.visible, torch.castShadow]).toEqual([false, false]);
  const box = game.find('Box')!.children[0]!;
  expect([box.castShadow, box.receiveShadow]).toEqual([true, true]);
  game.destroy();
});

test('at most six lights cast shadows, the sun first', async () => {
  const lamps = Array.from({ length: 8 }, (_, i) => ({ name: `L${i}`, isEmpty: true, components: { Light: { kind: i === 7 ? 'Directional' : 'Point', castShadows: true } } }));
  const { game } = await start({ objects: lamps });
  const casting = lamps.map(({ name }) => game.light(game.find(name)!)!.castShadow);
  expect(casting.filter(Boolean).length).toBe(6);
  expect(casting[7]).toBe(true);
});

test('a material covers a shape or a model, but not the objects inside it', async () => {
  const original = new MeshStandardMaterial();
  const { game, errors, picture } = await start({
    objects: [
      { name: 'House', assetUrl: '/h.glb', components: { Material: { texture: '/wall.png', tilingX: 3, tilingY: 2, roughness: 0.2 } } },
      { name: 'Door', path: 'House/Door', components: { Material: { color: '#ff0000', opacity: 0.5 } } },
      { name: 'Lamp', path: 'House/Lamp', isEmpty: true, components: { Shape: { color: '#00ff00' } } },
      { name: 'Floor', isEmpty: true, components: { Shape: { shape: 'Plane' }, Material: { texture: '/wall.png', normalMap: '/gone.png', tilingX: 5 } } },
    ],
  }, () => new Group().add(...['Wall', 'Door', 'Roof'].map((name) => Object.assign(new Mesh(undefined, original), { name }))));
  const of = (path: string) => (game.find(path) as Mesh).material as MeshStandardMaterial;
  const wall = of('House/Wall');
  expect(of('House/Roof')).toBe(wall);
  expect(wall.roughness).toBe(0.2);
  expect(wall.map).not.toBe(picture);
  expect(wall.map!.source).toBe(picture.source);
  expect(wall.map!.repeat.toArray()).toEqual([3, -2]); // rows from the top in model files
  expect([of('House/Door').color.getHexString(), of('House/Door').transparent]).toEqual(['ff0000', true]);
  const child = (path: string) => (game.find(path)!.children[0] as Mesh).material as MeshStandardMaterial;
  expect(child('House/Lamp').color.getHexString()).toBe('00ff00');
  expect(child('Floor').map!.repeat.toArray()).toEqual([5, 1]);
  expect(child('Floor').normalMap).toBeNull();
  expect(errors).toEqual(['Could not load the picture /gone.png']);
  game.destroy();
  expect(original.map).toBeNull();
});

test('the inspector shows only the fields that matter for a kind of light', () => {
  const shown = (kind: string) => Object.keys(LIGHT_SCHEMA.fields).filter((key) => isFieldShown(LIGHT_SCHEMA, { kind }, key));
  expect(shown('Point')).toEqual(['enabled', 'kind', 'color', 'intensity', 'range', 'castShadows']);
  expect(shown('Directional')).toContain('shadowDistance');
  expect(shown('Spot')).toContain('angle');
});
