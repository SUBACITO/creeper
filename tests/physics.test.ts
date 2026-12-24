import { expect, test } from 'bun:test';
import { BoxGeometry, Group, Mesh, Vector3, type Object3D } from 'three';
import { Input, Script, createGame, type Game, type SceneData } from 'creeper';

type Entry = SceneData['objects'][number];

const box = (name: string, position: [number, number, number], scale: [number, number, number], components = {}): Entry =>
  ({ name, isEmpty: true, position, scale, components: { BoxCollider: {}, ...components } });
const floor = box('Floor', [0, -0.5, 0], [400, 1, 400]);

const log: string[] = [];
class Listener extends Script {
  override onCollisionEnter(other: Object3D) { log.push(`${this.object.name} hits ${other.name}`); }
  override onCollisionExit(other: Object3D) { log.push(`${this.object.name} leaves ${other.name}`); }
  override onTriggerEnter(other: Object3D) { log.push(`${this.object.name} sees ${other.name}`); }
  override onTriggerExit(other: Object3D) { log.push(`${this.object.name} loses ${other.name}`); }
}

async function start(objects: Entry[], loadModel: () => Object3D = () => new Group()) {
  log.length = 0;
  const errors: string[] = [];
  const game = await createGame({ objects }, { input: new Input(), scripts: { Listener }, loadModel: async () => loadModel(), onError: (m) => errors.push(m) });
  const run = (seconds: number, each?: () => void, rate = 60) => {
    for (let i = 0; i < Math.round(seconds * rate); i++) { each?.(); game.update(1 / rate); }
  };
  return { game, run, errors, at: (name: string) => game.find(name)!.getWorldPosition(new Vector3()) };
}

const walk = (game: Game, name: string, x: number, z: number, down = 0.1) => game.physics.character(game.find(name)!)!.move(new Vector3(x / 60, -down, z / 60));

test('bodies fall on scaled colliders, inside a moved and turned parent too, and tell their scripts', async () => {
  const { run, at, errors, game } = await start([
    floor,
    { name: 'Room', isEmpty: true, position: [10, 0, 0], rotationDeg: [0, 90, 0], scale: [2, 2, 2] },
    { ...box('Crate', [0, 3, 1], [1, 1, 1], { Rigidbody: { mass: 4 }, Listener: {} }), path: 'Room/Crate' },
    { name: 'Ball', isEmpty: true, position: [0, 5, 0], components: { SphereCollider: { bounciness: 0.9 }, Rigidbody: {} } },
    { name: 'Pill', isEmpty: true, position: [-5, 3, 0], components: { CapsuleCollider: {}, Rigidbody: { freezeRotation: true } } },
  ]);
  expect(game.physics.body(game.find('Room/Crate')!)!.mass).toBeCloseTo(4, 3);
  let high = 0;
  run(1.2);
  run(0.8, () => { high = Math.max(high, at('Ball').y); });
  expect(high).toBeGreaterThan(2);
  run(1);
  const crate = at('Room/Crate');
  expect(crate.distanceTo(new Vector3(12, 1, 0))).toBeLessThan(0.05);
  expect(at('Pill').y).toBeCloseTo(1, 1);
  expect(log).toEqual(['Crate hits Floor']);
  expect(errors).toEqual([]);
  game.destroy();
});

test('the same time passes at any frame rate', async () => {
  const heights = await Promise.all([30, 60, 165].map(async (rate) => {
    const { run, at } = await start([{ name: 'Ball', isEmpty: true, position: [0, 100, 0], components: { SphereCollider: {}, Rigidbody: {} } }]);
    run(1, undefined, rate);
    return at('Ball').y;
  }));
  for (const y of heights) expect(Math.abs(y - (100 - 9.81 / 2))).toBeLessThan(0.3);
});

test('forces, impulses, speeds and moving a body by hand', async () => {
  const { run, at, game } = await start([floor, box('Crate', [0, 0.5, 0], [1, 1, 1], { Rigidbody: { mass: 2, useGravity: false } })]);
  const object = game.find('Crate')!;
  const body = game.physics.body(object)!;
  body.addImpulse(new Vector3(0, 4, 0));
  expect(body.velocity.y).toBeCloseTo(2);
  run(0.5);
  expect(at('Crate').y).toBeCloseTo(1.5, 1);
  object.position.set(7, 20, 0);
  body.velocity = new Vector3();
  body.addForce(new Vector3(120, 0, 0)); // one step only
  run(1);
  expect(at('Crate').y).toBeCloseTo(20);
  expect(body.velocity.x).toBeCloseTo(1, 2);
});

test('models collide with their own surface, and moving bodies with a shell around it', async () => {
  const model = () => {
    const part = new Mesh(new BoxGeometry(4, 1, 4));
    part.position.set(0, 2, 0);
    return new Group().add(part);
  };
  const { run, at, errors } = await start([
    { name: 'Table', assetUrl: '/t.glb', scale: [2, 1, 2], components: { MeshCollider: {} } },
    { name: 'Top', path: 'Table/Top', isEmpty: true, position: [0, 6, 0], components: { SphereCollider: {}, Rigidbody: {} } },
    { name: 'Slab', assetUrl: '/t.glb', position: [50, 5, 0], components: { MeshCollider: {}, Rigidbody: {} } },
    box('Low', [50, -0.5, 0], [100, 1, 100]),
    { name: 'Nothing', isEmpty: true, components: { MeshCollider: {} } },
  ], model);
  run(3);
  expect(at('Table/Top').y).toBeCloseTo(3.5, 1); // scaled twice across: the largest scale sizes a sphere
  expect(at('Slab').y).toBeCloseTo(-1.5, 1);
  expect(errors).toEqual(['MeshCollider on Nothing: the object has no model or shape to collide with']);
});

test('characters walk into walls, up steps and gentle slopes, and push things', async () => {
  const hero = { CharacterController: {}, CapsuleCollider: {} };
  const { game, run, at, errors } = await start([
    floor,
    box('Wall', [0, 2, -5], [10, 4, 1]),
    box('Step', [20, 0.1, -12], [4, 0.25, 20]),
    { ...box('Slope', [40, 0, -5], [4, 1, 20]), rotationDeg: [30, 0, 0] },
    { ...box('Cliff', [60, 0, -5], [4, 1, 20]), rotationDeg: [60, 0, 0] },
    box('Crate', [80, 0.5, -4], [1, 1, 1], { Rigidbody: { mass: 5 } }),
    ...[0, 20, 40, 60, 80].map((x) => ({ name: `Hero${x}`, isEmpty: true, position: [x, 1.05, 3] as const, components: hero })),
  ]);
  run(3, () => { for (const x of [0, 20, 40, 60, 80]) walk(game, `Hero${x}`, x ? 0 : 1, -4); });
  expect(errors).toEqual([]);
  expect(at('Hero0').z).toBeCloseTo(-4, 1);
  expect(at('Hero0').x).toBeCloseTo(3, 1); // slides along
  expect(at('Hero0').y).toBeCloseTo(1, 1);
  expect(at('Hero20').y).toBeCloseTo(1.225, 1);
  expect(at('Hero40').y).toBeGreaterThan(2);
  expect(at('Hero60').y).toBeCloseTo(1, 0); // too steep
  expect(at('Hero60').z).toBeGreaterThan(-5);
  expect(at('Crate').z).toBeLessThan(-5);
  expect(game.physics.character(game.find('Hero0')!)!.grounded).toBe(true);
});

test('a crouched character fits under a beam', async () => {
  const { game, run, at } = await start([
    floor, box('Beam', [0, 2, -5], [10, 1, 1]), { name: 'Hero', isEmpty: true, position: [0, 1, 0], components: { CharacterController: {} } },
  ]);
  run(2, () => walk(game, 'Hero', 0, -4));
  expect(at('Hero').z).toBeGreaterThan(-4.6);
  game.physics.character(game.find('Hero')!)!.height = 1.2;
  run(1, () => walk(game, 'Hero', 0, -4));
  expect(at('Hero').z).toBeLessThan(-6);
  expect(at('Hero').y).toBeCloseTo(1, 1); // the feet stay on the floor
});

test('triggers let things through and notice them once', async () => {
  const { game, run, errors } = await start([
    floor,
    { name: 'Zone', isEmpty: true, position: [0, 1, -5], components: { BoxCollider: { size: [4, 2, 2], isTrigger: true }, Listener: {} } },
    { name: 'Hero', isEmpty: true, position: [0, 1, 0], components: { CharacterController: {}, CapsuleCollider: {}, Listener: {} } },
    { name: 'Ball', isEmpty: true, position: [0, 6, -5], components: { SphereCollider: {}, Rigidbody: {} } },
  ]);
  run(2, () => walk(game, 'Hero', 1.5, -4));
  run(0.5);
  expect(log.filter((l) => l !== 'Hero hits Ball' && l !== 'Hero leaves Ball').sort()).toEqual(
    ['Hero loses Zone', 'Hero sees Zone', 'Zone loses Hero', 'Zone sees Ball', 'Zone sees Hero']);
  log.length = 0;
  game.remove(game.find('Ball')!);
  run(0.1);
  expect(log).toEqual(['Zone loses Ball']);
  expect(errors).toEqual([]);
});

test('a kinematic lift carries a crate, and rays find what is in the way', async () => {
  const { game, run, at } = await start([
    box('Lift', [0, 0, 0], [4, 1, 4], { Rigidbody: { isKinematic: true } }),
    box('Crate', [0, 1, 0], [1, 1, 1], { Rigidbody: {} }),
    box('Zone', [0, 10, 0], [4, 1, 4], { BoxCollider: { isTrigger: true } }),
  ]);
  const lift = game.find('Lift')!;
  run(2, () => { lift.position.y += 1 / 60; });
  expect(at('Crate').y).toBeCloseTo(3, 1);
  run(0.2);
  const down = new Vector3(0, -2, 0);
  const from = new Vector3(0, 20, 0);
  const hit = game.physics.raycast(from, down)!;
  expect(hit.object.name).toBe('Crate');
  expect(hit.normal.y).toBeCloseTo(1);
  expect(hit.distance).toBeCloseTo(16.5, 1);
  expect(game.physics.raycast(from, down, 5)).toBeNull();
  expect(game.physics.raycast(from, down, 100, { ignore: hit.object })!.object).toBe(lift);
  expect(game.physics.raycast(from, down, 100, { triggers: true })!.object.name).toBe('Zone');
});

test('scripts add things with physics; a scene without any says so', async () => {
  const { game, run } = await start([floor]);
  const ball = new Group();
  ball.position.set(0, 4, 0);
  game.root.add(ball);
  game.physics.add(ball, { SphereCollider: { radius: 1 }, Rigidbody: { mass: 3 } });
  run(2);
  expect(ball.position.y).toBeCloseTo(1, 1);
  const plain = await start([{ name: 'A', isEmpty: true }]);
  expect(() => plain.game.physics).toThrow('no physics');
});
