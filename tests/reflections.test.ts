import { expect, test } from 'bun:test';
import { Box3, BoxGeometry, Group, Mesh, MeshStandardMaterial, ShaderChunk, ShaderLib, Texture, Vector3 } from 'three';
import { Input, PROBE_DEFAULTS, PROBE_REFRESH, PROBE_RESOLUTIONS, createGame, type SceneData } from 'creeper';
import { PROBE_SCHEMA } from '../src/domain/looks';
import { createDefaults } from '../src/domain/schema';

const start = (data: SceneData, scenes: Record<string, SceneData> = {}) => createGame(data, {
  input: new Input(), scripts: {}, loadModel: async () => new Group(), loadScene: async (name) => scenes[name]!,
});
const probe = (name: string, x: number, data: object = {}) => ({ name, isEmpty: true, position: [x, 0, 0] as const, components: { ReflectionProbe: { size: [4, 4, 4], ...data } } });
const cube = (name: string, x: number) => ({ name, isEmpty: true, position: [x, 0, 0] as const, components: { Shape: {} } });

test('the editor and the runtime agree on probes', () => {
  expect(createDefaults(PROBE_SCHEMA)).toEqual(PROBE_DEFAULTS);
  expect(PROBE_SCHEMA.fields.refresh).toMatchObject({ options: [...PROBE_REFRESH] });
  expect(PROBE_SCHEMA.fields.resolution).toMatchObject({ options: [...PROBE_RESOLUTIONS] });
});

test('an object reflects the probe it is in the most, unless another is more important', async () => {
  const game = await start({
    objects: [
      probe('Left', 0), probe('Right', 3), probe('Hall', 20), probe('Niche', 20, { size: [1, 1, 1], importance: 2 }), probe('Off', 40, { enabled: false }),
      cube('A', 1), cube('B', 2.2), cube('C', 20), cube('D', 40), cube('E', 100),
    ],
  });
  const place = () => {
    game.root.updateMatrixWorld(true);
    game.reflections.gather();
  };
  const seen = (name: string) => game.reflections.probeFor(game.find(name)!.children[0]!)?.object.name ?? null;
  place();
  expect(['A', 'B', 'C', 'D', 'E'].map(seen)).toEqual(['Left', 'Right', 'Niche', null, null]);
  game.find('E')!.position.x = 0;
  place();
  expect(seen('E')).toBe('Left');
  game.find('Left')!.visible = false;
  place();
  expect(seen('E')).toBeNull();
  game.destroy();
});

test('the box follows how its object is turned and scaled, and touches a flat floor on its edge', async () => {
  const game = await start({
    objects: [{ name: 'P', isEmpty: true, position: [0, 1, 0], rotationDeg: [0, 90, 0], scale: [2, 1, 1], components: { ReflectionProbe: { size: [4, 2, 1], center: [1, 0, 0] } } }],
  });
  const it = game.reflectionProbe(game.find('P')!)!;
  it.place();
  const at = (x: number, y: number, z: number) => it.overlap(new Box3().setFromCenterAndSize(new Vector3(x, y, z), new Vector3(0.1, 0.1, 0.1)));
  expect(at(0, 1, -5.5)).toBeCloseTo(0.001);
  expect([at(0, 1, 2.5), at(1, 1, 0)]).toEqual([null, null]);
  expect(at(0, -0.04, 0)).not.toBeNull();
  game.destroy();
});

test('probes go with their object and with the scene', async () => {
  const game = await start({ objects: [probe('P', 0), probe('Q', 0), probe('Bad', 0, { size: 'big', refresh: 'Never' })] }, { next: { objects: [] } });
  const [p, q] = [game.find('P')!, game.find('Q')!];
  expect(game.reflectionProbe(game.find('Bad')!)!.values).toMatchObject({ size: PROBE_DEFAULTS.size, refresh: 'On start' });
  game.remove(p);
  expect([game.reflectionProbe(p), game.reflectionProbe(q)?.object]).toEqual([null, q]);
  await game.loadScene('next');
  expect([game.reflectionProbe(q), game.reflections.due]).toEqual([null, false]);
  game.destroy();
});

test('the look of a material follows the original and goes away with it', async () => {
  const game = await start({ objects: [probe('P', 0)] });
  const it = game.reflectionProbe(game.find('P')!)!;
  Object.assign(it, { blurred: { texture: new Texture(), dispose() {} } });
  const material = new MeshStandardMaterial();
  const mesh = new Mesh(new BoxGeometry(), material);
  const look = it.lookOf(material) as MeshStandardMaterial;
  mesh.material.color.set('#ff0000');
  material.roughness = 0.25;
  material.needsUpdate = true;
  expect(look.isMeshStandardMaterial).toBe(true);
  expect([look.color.getHexString(), look.roughness, look.version]).toEqual(['ff0000', 0.25, material.version]);
  expect([look.id === material.id, material.envMap, look.envMap === null]).toEqual([false, null, false]);
  expect(it.lookOf(material)).toBe(look);
  let gone = 0;
  look.addEventListener('dispose', () => gone++);
  material.dispose();
  expect(gone).toBe(1);
  expect(it.lookOf(material)).not.toBe(look);
  game.destroy();
});

test('three.js still has the shader code that probes change', async () => {
  const game = await start({ objects: [probe('P', 0)] });
  const it = game.reflectionProbe(game.find('P')!)!;
  Object.assign(it, { blurred: { texture: new Texture(), dispose() {} } });
  const shader = { uniforms: {}, fragmentShader: ShaderLib.physical.fragmentShader };
  it.lookOf(new MeshStandardMaterial()).onBeforeCompile(shader as never, null as never);
  expect(ShaderLib.physical.fragmentShader).toContain('varying vec3 vViewPosition;');
  expect(ShaderChunk.envmap_physical_pars_fragment).not.toContain('probe');
  const code = shader.fragmentShader;
  expect(code.match(/probeDirection\( envMapRotation/g)).toHaveLength(2);
  expect(code.match(/envMapIntensity \* probeIntensity/g)).toHaveLength(2);
  expect(code).not.toContain('PI * envMapColor');
  expect(Object.keys(shader.uniforms)).toEqual(['probeBox', 'probePosition', 'probeProjects', 'probeIntensity']);
  game.destroy();
});

test('only what changes the picture takes a new one, and every frame only for what is in view', async () => {
  const game = await start({ objects: [probe('P', 0), cube('A', 0)] });
  const object = game.find('P')!;
  const it = game.reflectionProbe(object)!;
  const set = (data: object) => {
    it.due = false;
    game.reflections.sync([{ object, data }]);
    return game.reflections.due;
  };
  expect(game.reflections.due).toBe(true);
  expect(set({ size: [4, 4, 4], intensity: 2, importance: 3, boxProjection: false })).toBe(false);
  expect(set({ size: [4, 4, 4], hiddenLayer: 'Car' })).toBe(true);
  expect(set({ size: [4, 4, 4], hiddenLayer: 'Car', refresh: 'Every frame' })).toBe(false);
  game.root.updateMatrixWorld(true);
  expect(game.reflections.probeFor(game.find('A')!.children[0]!)).toBe(it);
  expect(game.reflections.due).toBe(true);
  it.render();
  it.values.enabled = false;
  expect(game.reflections.due).toBe(false);
  game.destroy();
});
