import { expect, test } from 'bun:test';
import { AnimationMixer, BoxGeometry, InstancedMesh, Mesh, MeshBasicMaterial, PerspectiveCamera, Scene, SkinnedMesh, type WebGLRenderer } from 'three';
import { levelsOf } from '../src/infrastructure/three/AudioMeter';
import { DrawCounter } from '../src/infrastructure/three/DrawCounter';

test('draw calls are counted by what they draw, and still reach three.js', () => {
  let drawn = 0;
  const renderer = { renderBufferDirect: () => { drawn++; } } as Pick<WebGLRenderer, 'renderBufferDirect'>;
  const counter = new DrawCounter(renderer);
  const box = new BoxGeometry(); // 24 vertices
  const [red, blue, depth] = [new MeshBasicMaterial(), new MeshBasicMaterial(), new MeshBasicMaterial()];
  const camera = new PerspectiveCamera();
  const scene = new Scene();
  const mesh = Object.assign(new Mesh(box, red), { castShadow: true });
  const trees = new InstancedMesh(box, blue, 10);
  const hero = new SkinnedMesh(box, blue);
  // Two materials on one skinned mesh are two draw calls, but one mesh
  for (const [object, material, pass] of [[mesh, depth, null], [mesh, red, scene], [trees, blue, scene], [hero, blue, scene], [hero, red, scene]] as const) {
    renderer.renderBufferDirect(camera, pass as Scene, box, material, object, null as never);
  }
  const mixer = new AnimationMixer(hero);
  mixer.update(0.1);
  mixer.update(0.1);
  expect(drawn).toBe(5);
  expect([counter.vertices, counter.saved, counter.materialChanges, counter.shadowCasters]).toEqual([24 * 14, 9, 4, 1]);
  expect([counter.skinnedMeshes, counter.animations]).toEqual([1, 1]);
  counter.reset();
  expect([counter.vertices, counter.materialChanges, counter.skinnedMeshes, counter.animations]).toEqual([0, 0, 0, 0]);
});

test('sound levels: full scale is 0 dB, silence is -80 dB, cut-off samples count as clipping', () => {
  expect(levelsOf(new Float32Array([1, -1, 1, -1]))).toEqual({ audioLevel: 0, audioClipping: 1 });
  expect(levelsOf(new Float32Array(4))).toEqual({ audioLevel: -80, audioClipping: 0 });
  expect(levelsOf(new Float32Array([0.5, -0.5])).audioLevel).toBeCloseTo(-6.02, 2);
});
