import { expect, test } from 'bun:test';
import { Group } from 'three';
import { Input, POST_DEFAULTS, Script, TONE_MAPPINGS, createGame, readPost, type SceneData } from 'creeper';
import { POST_SCHEMA } from '../src/domain/builtIn';
import { createDefaults } from '../src/domain/schema';

const start = (data: SceneData, scripts = {}, scenes: Record<string, SceneData> = {}) => createGame(data, {
  input: new Input(), scripts, loadModel: async () => new Group(), loadScene: async (name) => scenes[name]!,
});

test('the editor and the runtime agree on the effects', () => {
  expect(createDefaults(POST_SCHEMA)).toEqual(POST_DEFAULTS);
  expect(POST_SCHEMA.fields.toneMapping).toMatchObject({ options: [...TONE_MAPPINGS] });
});

test('values of the wrong type fall back to the defaults', () => {
  expect(readPost({ bloom: '2', grain: NaN, toneMapping: 'Best', vignette: 0.9 })).toEqual({ ...POST_DEFAULTS, vignette: 0.9 });
  expect(readPost(null)).toEqual(POST_DEFAULTS);
});

test('the effects follow the camera in use, and scripts can change them', async () => {
  class Hurt extends Script {
    override update() { this.game.postProcessing()!.vignetteColor = '#ff0000'; }
  }
  const file = { vignette: 0.5 };
  const game = await start({
    objects: [
      { name: 'Player', isEmpty: true, components: { Hurt: {} } },
      { name: 'Eyes', path: 'Player/Eyes', isEmpty: true, components: { Camera: {}, PostProcessing: file } },
      { name: 'Drone', isEmpty: true, components: { Camera: {}, PostProcessing: { grain: 1 } } },
      { name: 'Plain', isEmpty: true, components: { Camera: {} } },
    ],
  }, { Hurt }, { next: { objects: [] } });
  expect(game.postProcessing()!.vignette).toBe(0.5);
  game.update(1 / 60);
  expect(game.postProcessing()!.vignetteColor).toBe('#ff0000');
  expect(file).toEqual({ vignette: 0.5 });

  const drone = game.find('Drone')!;
  expect(game.postProcessing(drone)!.vignetteColor).toBe('#000000');
  game.remove(game.find('Player')!);
  expect(game.postProcessing()).toBeNull();
  game.cameraObject = drone;
  expect(game.postProcessing()!.grain).toBe(1);
  game.cameraObject = game.find('Plain');
  expect(game.postProcessing()).toBeNull();
  await game.loadScene('next');
  expect(game.postProcessing(drone)).toBeNull();
  game.destroy();
});
