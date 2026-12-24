import { expect, test } from 'bun:test';
import { Box3, Color, Group, Mesh, MeshStandardMaterial, PerspectiveCamera, Vector3 } from 'three';
import { Input, Script, createGame, createShape, scriptsFrom, shapeNames, type SceneData } from 'creeper';
import { SHAPES, SHAPE_NAMES } from '../src/domain/shapes';
import { describeScript, scriptNameFrom } from '../src/domain/scriptSchema';

const log: string[] = [];

class Mover extends Script {
  static fields = { mode: { options: ['a', 'b'] }, speed: { min: 0 } };
  speed = 2;
  mode = 'a';
  direction = new Vector3(1, 0, 0);
  tint = new Color('#ff0000');
  #secret = 5;
  _hidden = 1;
  target = null;

  override start() { log.push(`start ${this.object.name} ${this.speed} ${this.#secret}`); }
  override update(dt: number) { this.object.position.addScaledVector(this.direction, this.speed * dt); }
  override destroy() { log.push(`destroy ${this.object.name}`); }
}

class Broken extends Script {
  count = 0;
  override update() { this.count++; throw new Error('boom'); }
}

const data: SceneData = {
  objects: [
    // Children may come before their parents
    { name: 'Door', path: 'Town/House/Walls/Door', position: [0, 5, 0] },
    { name: 'House', path: 'Town/House', assetUrl: '/house.glb', components: { Mover: { speed: 3, direction: [0, 0, 1], mode: 7, tint: '#00ff00' } } },
    { name: 'Town', isEmpty: true, tag: 'City', rotationDeg: [0, 90, 0], components: { Broken: {}, Mover: { enabled: false } } },
  ],
  deleted: ['Town/House/Junk'],
};

function start(errors: string[] = [], input = new Input()) {
  return createGame(data, {
    input,
    scripts: { Mover, Broken },
    loadModel: async () => {
      const model = new Group();
      const walls = Object.assign(new Group(), { name: 'Walls' });
      walls.add(Object.assign(new Group(), { name: 'Door' }));
      return model.add(walls, Object.assign(new Group(), { name: 'Junk' }));
    },
    onError: (message) => errors.push(message),
  });
}

test('a game builds the scene file, and scripts run with the values set in the editor', async () => {
  log.length = 0;
  const errors: string[] = [];
  const game = await start(errors);
  const house = game.find('Town/House')!;
  expect(game.find('Town/House/Walls/Door')!.position.y).toBe(5);
  expect(game.find('Town/House/Junk')).toBeNull();
  expect(game.findByTag('City')).toEqual([game.find('Town')!]);
  expect(game.find('Town')!.rotation.y).toBeCloseTo(Math.PI / 2);

  game.update(0.5);
  game.update(0.5);
  expect(house.position.toArray()).toEqual([0, 0, 3]);
  const mover = game.getScript(house, Mover)!;
  expect([mover.mode, mover.tint.getHexString()]).toEqual(['a', '00ff00']);

  // A failing script is reported once and does not stop the others
  expect(errors).toEqual(['Broken on Town: boom']);
  // A disabled script starts when it is enabled
  expect(log).toEqual(['start House 3 5']);
  game.getScript(game.find('Town')!, Mover)!.enabled = true;
  game.update(0);
  game.remove(house);
  game.destroy();
  expect(log).toEqual(['start House 3 5', 'start Town 2 5', 'destroy House', 'destroy Town']);
});

test('a key counts as pressed for one frame', async () => {
  const input = new Input();
  const game = await start([], input);
  input.press('Space');
  input.press('KeyD');
  expect([input.pressed('Space'), input.axis('KeyA', 'KeyD')]).toEqual([true, 1]);
  game.update(0);
  expect([input.pressed('Space'), input.key('Space')]).toEqual([false, true]);
});

test('fields with a value show in the Inspector', () => {
  const schema = describeScript('MoveTowards', new Mover(), Mover.fields);
  expect(schema.label).toBe('Move towards');
  expect(schema.fields).toEqual({
    enabled: { label: 'Enabled', type: 'boolean', default: true },
    speed: { label: 'Speed', type: 'number', default: 2, min: 0, step: 0.1 },
    mode: { label: 'Mode', type: 'select', default: 'a', options: ['a', 'b'] },
    direction: { label: 'Direction', type: 'vec3', default: [1, 0, 0], step: 0.1 },
    tint: { label: 'Tint', type: 'color', default: '#ff0000' },
  });
});

test('script classes are named after their files', () => {
  expect(scriptsFrom({ './scripts/Mover.ts': { default: Mover } })).toEqual({ Mover });
});

test('the game builds the shapes the editor offers, with their origin at the height it expects', async () => {
  expect(shapeNames).toEqual(SHAPE_NAMES);
  for (const shape of SHAPE_NAMES) {
    expect(-new Box3().setFromObject(createShape({ shape })).min.y).toBeCloseTo(SHAPES[shape], 5);
  }
  const game = await createGame({ objects: [
    { name: 'Ball', isEmpty: true, components: { Shape: { shape: 'Sphere', color: '#ff0000' }, Mover: {} } },
  ] }, { scripts: { Mover }, loadModel: async () => new Group() });
  const mesh = game.find('Ball')!.children[0] as Mesh<never, MeshStandardMaterial>;
  expect([mesh.isMesh, mesh.material.color.getHexString()]).toEqual([true, 'ff0000']);
});

test('a searched text becomes the name of a new script', () => {
  expect(['player jump', 'Xoay đều', '2fast', 'script', '  ', 'a/b'].map(scriptNameFrom)).toEqual(['PlayerJump', 'XoayDeu', null, null, null, 'AB']);
});

test('the view follows the first camera that is on, through its parents, after the scripts', async () => {
  const camera = new PerspectiveCamera(55, 1, 0.1, 4000);
  const game = await createGame({ objects: [
    { name: 'Off', isEmpty: true, components: { Camera: { enabled: false } } },
    { name: 'Hidden', isEmpty: true, visible: false, components: { Camera: {} } },
    { name: 'Player', isEmpty: true, rotationDeg: [0, 90, 0], components: { Mover: { speed: 10 } } },
    { name: 'Camera', path: 'Player/Camera', isEmpty: true, position: [0, 2, 5], components: { Camera: { fov: 40 } } },
  ] }, { camera, scripts: { Mover }, loadModel: async () => new Group() });
  expect(camera.fov).toBe(55);
  game.update(0.5);
  expect(camera.position.toArray().map((n) => Math.round(n * 1000) / 1000 + 0)).toEqual([10, 2, 0]);
  expect(camera.getWorldDirection(new Vector3()).x).toBeCloseTo(-1);
  expect(camera.fov).toBe(40);

  // The game may keep its camera inside something else
  const rig = new Group();
  rig.position.set(1, 2, 3);
  rig.rotation.y = 1;
  rig.add(camera);
  game.update(0);
  expect(camera.getWorldPosition(new Vector3()).distanceTo(new Vector3(10, 2, 0))).toBeCloseTo(0);
  expect(camera.getWorldDirection(new Vector3()).x).toBeCloseTo(-1);

  game.remove(game.find('Player')!);
  expect(game.cameraObject).toBeNull();
});

test('mouse movement adds up within a frame', () => {
  const input = new Input();
  input.move(3, 1);
  input.move(2, -4);
  expect(input.movement).toEqual({ x: 5, y: -3 });
  input.endFrame();
  expect(input.movement).toEqual({ x: 0, y: 0 });
});
