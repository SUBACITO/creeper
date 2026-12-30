import { expect, test } from 'bun:test';
import { BoxGeometry, DataUtils, Group, Mesh, MeshStandardMaterial, Vector3, type DataTexture, type InstancedBufferAttribute, type Object3D } from 'three';
import {
  Input, PARTICLE_BLENDING, PARTICLE_DEFAULTS, PARTICLE_LOOKS, PARTICLE_SHAPES, Particles, createGame, type Game, type ParticleSystem, type SceneData,
} from 'creeper';
import { PARTICLES_SCHEMA, PARTICLE_PRESETS } from '../src/domain/particles';
import { createDefaults, normalizeField } from '../src/domain/schema';

const start = (data: SceneData, scenes: Record<string, SceneData> = {}) => createGame(data, {
  input: new Input(), scripts: {}, loadScene: async (name) => scenes[name]!,
  loadModel: async () => new Group().add(new Mesh(new BoxGeometry(), new MeshStandardMaterial())),
  prefabs: { Boom: { objects: [emitter('Boom', { loop: false, duration: 0.1, rate: 0, burst: 5, lifetime: 0.5 })] } },
});
/** One number for all is a range of nothing. */
const fixed = (data: object) => Object.fromEntries(Object.entries(data).flatMap(([key, n]) => (['lifetime', 'speed', 'size'].includes(key) && typeof n === 'number' ? [[key, [n, n]]] : [])));
const emitter = (name: string, data: object = {}, more: object = {}) => ({
  name, isEmpty: true, components: { ParticleSystem: { ...data, ...fixed(data) } }, ...more,
});
const run = (game: Game, seconds: number, dt = 1 / 60) => { for (let i = 0; i < Math.round(seconds / dt); i++) game.update(dt); };

/** Those that are out now, the way the shader works it out. */
function flying({ mesh }: ParticleSystem) {
  const { birth, flight } = mesh.geometry.attributes as Record<string, InstancedBufferAttribute>;
  const time = mesh.material.uniforms.time!.value as number;
  const found: { at: Vector3; way: Vector3; age: number }[] = [];
  for (let i = 0; i < birth!.count; i++) {
    const age = time - birth!.getW(i);
    if (age < 0 || age >= flight!.getW(i)) continue;
    found.push({ at: new Vector3().fromBufferAttribute(birth!, i), way: new Vector3().fromBufferAttribute(flight!, i), age });
  }
  return found;
}

test('the editor and the runtime agree on particles, and the presets have values that exist', () => {
  expect(createDefaults(PARTICLES_SCHEMA) as unknown).toEqual(PARTICLE_DEFAULTS);
  const { shape, look, blending } = PARTICLES_SCHEMA.fields;
  expect([shape, look, blending]).toMatchObject([PARTICLE_SHAPES, PARTICLE_LOOKS, PARTICLE_BLENDING].map((options) => ({ options: [...options] })));
  for (const { values } of Object.values(PARTICLE_PRESETS)) {
    for (const [key, value] of Object.entries(values)) expect(normalizeField(PARTICLES_SCHEMA.fields[key]!, value)).toEqual(value);
  }
});

test('a stream has as many as come in a lifetime, at any frame rate, and no more than the most', async () => {
  const game = await start({ objects: [emitter('A', { rate: 50, lifetime: 1 }), emitter('Few', { rate: 50, lifetime: 1, max: 20 })] });
  const count = (name: string) => flying(game.particles(game.find(name)!)!).length;
  run(game, 3);
  expect(Math.abs(count('A') - 50)).toBeLessThanOrEqual(1);
  run(game, 3, 0.05);
  expect(Math.abs(count('A') - 50)).toBeLessThanOrEqual(1);
  expect(count('Few')).toBe(20);
  game.destroy();
});

test('a burst comes at the start of each round; without a loop there is one', async () => {
  const game = await start({ objects: [
    emitter('Once', { rate: 0, burst: 10, loop: false, duration: 1, lifetime: 0.5 }), emitter('Again', { rate: 0, burst: 10, duration: 1, lifetime: 0.5 }),
  ] });
  const [once, again] = ['Once', 'Again'].map((name) => game.particles(game.find(name)!)!) as [ParticleSystem, ParticleSystem];
  run(game, 0.25);
  expect([flying(once).length, flying(again).length]).toEqual([10, 10]);
  run(game, 0.5);
  expect([flying(once).length, flying(again).length]).toEqual([0, 0]);
  run(game, 0.5);
  expect([flying(once).length, flying(again).length]).toEqual([0, 10]);
  expect([once.alive, again.alive]).toEqual([false, true]);
  game.destroy();
});

test('particles leave where the object is and as it is turned; what is out stays behind', async () => {
  const game = await start({ objects: [
    emitter('Jet', { rate: 100, angle: 0, radius: 0, speed: 3, lifetime: 10 }, { position: [5, 0, 0], rotationDeg: [0, 0, -90], scale: [2, 2, 2] }),
    emitter('Shield', { rate: 100, angle: 0, radius: 0, followObject: true }, { position: [5, 0, 0] }),
  ] });
  run(game, 0.5);
  const jet = game.find('Jet')!;
  for (const { at, way } of flying(game.particles(jet)!)) {
    expect(at.distanceTo(new Vector3(5, 0, 0))).toBeLessThan(1e-5);
    expect(way.distanceTo(new Vector3(6, 0, 0))).toBeLessThan(1e-5);
  }
  expect(flying(game.particles(game.find('Shield')!)!)[0]!.at.length()).toBe(0);
  // Fast: the new ones are spread over the way it went, not in one heap
  jet.position.x = 6;
  game.update(0.1);
  const fresh = flying(game.particles(jet)!).filter(({ age }) => age < 0.0999).map(({ at }) => at.x);
  expect(fresh.length).toBeGreaterThanOrEqual(9);
  expect(Math.min(...fresh)).toBeLessThan(5.2);
  expect(Math.max(...fresh)).toBeGreaterThan(5.8);
  game.destroy();
});

test('scripts start, stop and change them; hidden and paused ones wait', async () => {
  const game = await start({ objects: [emitter('A', { playOnStart: false, rate: 60, lifetime: 1 }), emitter('Snow', { prewarm: true, rate: 60, lifetime: 1 })] });
  const a = game.particles(game.find('A')!)!;
  expect(flying(game.particles(game.find('Snow')!)!).length).toBeGreaterThan(55);
  run(game, 0.5);
  expect([a.alive, a.mesh.visible]).toEqual([false, false]);
  a.emit(7);
  game.update(0.01);
  expect([flying(a).length, a.mesh.visible]).toEqual([7, true]);
  a.clear();
  a.play();
  a.values.rate = 120;
  run(game, 0.5);
  expect(Math.abs(flying(a).length - 60)).toBeLessThanOrEqual(1);
  game.timeScale = 0;
  run(game, 1);
  game.timeScale = 1;
  a.object.visible = false;
  run(game, 1);
  expect(a.mesh.visible).toBe(false);
  a.object.visible = true;
  a.stop();
  game.update(0.01);
  expect(flying(a).length).toBeGreaterThan(50);
  run(game, 1.1);
  expect([a.alive, a.mesh.visible]).toEqual([false, false]);
  game.destroy();
});

test('they come and go with their object and with the scene', async () => {
  const game = await start({ objects: [emitter('A')] }, { next: { objects: [] } });
  const meshes = () => { let count = 0; game.root.traverse((node) => { count += Number(node instanceof Mesh); }); return count; };
  const boom = await game.instantiate('Boom');
  expect(meshes()).toBe(2);
  run(game, 1);
  expect(game.particles(boom)!.alive).toBe(false);
  game.remove(boom);
  expect([meshes(), game.particles(boom)]).toEqual([1, null]);
  await game.loadScene('next');
  expect(meshes()).toBe(0);
  game.destroy();
});

test('in the editor the chosen one runs and the others are a picture that follows changes', () => {
  const particles = new Particles({ loadTexture: async () => { throw new Error('none'); }, onError: () => {} });
  const [a, b] = [new Group(), new Group()] as [Object3D, Object3D];
  const data = { rate: 50, lifetime: [1, 1] };
  particles.sync([{ object: a, data }, { object: b, data }]);
  const time = (object: Object3D) => particles.of(object)!.mesh.material.uniforms.time!.value as number;
  const only = (chosen: Object3D | null) => particles.preview(0.1, (object) => object === chosen);
  expect(only(a)).toBe(true);
  const still = time(b);
  expect(only(a)).toBe(true);
  expect([time(a), time(b)]).toEqual([0.2, still]);
  expect(only(null)).toBe(false);
  b.position.x = 9;
  only(null);
  expect(flying(particles.of(b)!)[0]!.at.x).toBeGreaterThan(8);
  b.visible = false;
  only(null);
  expect(particles.of(b)!.mesh.visible).toBe(false);
});

test('each particle is something between the least and the most, and the colors and sizes are what was drawn', async () => {
  const game = await start({ objects: [emitter('A', {
    rate: 200, lifetime: [1, 2], speed: [3, 5], size: [0.1, 0.4], angle: 0, colors: [{ at: 1, color: '#000000', alpha: 0 }, { at: 0, color: '#ffffff', alpha: 1 }],
    sizes: [{ at: 0, value: 0 }, { at: 0.5, value: 1 }, { at: 1, value: 0 }],
  }), emitter('Bad', { colors: [], sizes: 'big', lifetime: [1] })] });
  run(game, 1);
  const a = game.particles(game.find('A')!)!;
  const speeds = flying(a).map(({ way }) => way.length());
  expect([Math.min(...speeds) >= 3, Math.min(...speeds) < 3.3, Math.max(...speeds) <= 5, Math.max(...speeds) > 4.7]).toEqual([true, true, true, true]);
  const pixels = () => { const { data, width } = (a.mesh.material.uniforms.life!.value as DataTexture).image; return (row: number, at: number, k: number) => DataUtils.fromHalfFloat(data![(row * width + Math.round(at * (width - 1))) * 4 + k]!); };
  expect([pixels()(0, 0, 0), pixels()(0, 1, 0), pixels()(0, 0, 3), pixels()(1, 0, 0), pixels()(1, 1, 0)]).toEqual([1, 0, 1, 0, 0]);
  // Half way in the picture of the editor, which is darker as light
  expect(pixels()(0, 0.5, 0)).toBeCloseTo(0.21, 1);
  expect(pixels()(1, 0.5, 0)).toBeCloseTo(1, 1);
  a.values.sizes = [{ at: 0, value: 0.25 }];
  game.update(0.01);
  expect(pixels()(1, 0.7, 0)).toBe(0.25);
  expect(game.particles(game.find('Bad')!)!.values).toMatchObject({ colors: PARTICLE_DEFAULTS.colors, sizes: PARTICLE_DEFAULTS.sizes, lifetime: PARTICLE_DEFAULTS.lifetime });
  game.destroy();
});

test('several bursts in a round, and dust for the way an object goes', async () => {
  const game = await start({ objects: [emitter('Gun', { rate: 0, burst: 4, burstTimes: 3, burstEvery: 0.2, duration: 1, lifetime: 10 }), emitter('Car', { rate: 0, rateByDistance: 5, lifetime: 10, radius: 0 })] });
  const [gun, car] = ['Gun', 'Car'].map((name) => game.particles(game.find(name)!)!) as [ParticleSystem, ParticleSystem];
  const shots = [0.1, 0.2, 0.2, 0.4, 0.2].map((wait) => { run(game, wait); return flying(gun).length; });
  expect(shots).toEqual([4, 8, 12, 12, 16]);
  expect(flying(car)).toEqual([]);
  for (let i = 0; i < 20; i++) {
    car.object.position.x += 0.1;
    game.update(1 / 60);
  }
  const places = flying(car).map(({ at }) => at.x).sort((a, b) => a - b);
  expect(places.length).toBeGreaterThanOrEqual(9);
  for (let i = 1; i < places.length; i++) expect(Math.abs(places[i]! - places[i - 1]! - 0.2)).toBeLessThan(1e-3);
  game.destroy();
});

test('stops that make no sense are left out', () => {
  const { colors, sizes, size } = PARTICLES_SCHEMA.fields;
  expect(normalizeField(colors!, [{ at: 2, color: '#ff0000', alpha: -1 }, { at: 0, color: 'red', alpha: 1 }, 5])).toEqual([{ at: 1, color: '#ff0000', alpha: 0 }]);
  expect(normalizeField(sizes!, [{ at: 0.5 }, { at: 0.5, value: 0.5 }])).toEqual([{ at: 0.5, value: 0.5 }]);
  expect(normalizeField(sizes!, [])).toEqual(PARTICLE_DEFAULTS.sizes as never);
  expect(normalizeField(size!, [-1, 'x'])).toEqual([0, 0.3]);
});
