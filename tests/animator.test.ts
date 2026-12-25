import { expect, test } from 'bun:test';
import { AnimationClip, Group, NumberKeyframeTrack } from 'three';
import { animatedPart, createGame, type Animator } from 'creeper';
import {
  ANY_STATE, addParameter, addState, addTransition, changeParameter, changeState, changeTransition, conditionOn, readController, removeState,
  type Controller,
} from '../src/domain/animator';

/** Each clip holds one axis at 1, so the position shows how much of each clip plays. */
const clip = (name: string, axis: number, duration: number) =>
  new AnimationClip(name, duration, [new NumberKeyframeTrack('.position', [0, duration], [0, 1].flatMap(() => [0, 1, 2].map((i) => (i === axis ? 1 : 0))))]);

function model() {
  const part = Object.assign(new Group(), { name: 'Rig' });
  part.animations = [clip('Idle', 0, 1), clip('Walk', 1, 2), clip('Run', 2, 1)];
  return new Group().add(part);
}

async function start(controller: object, errors: string[] = []) {
  const game = await createGame({ objects: [{ name: 'Hero', assetUrl: '/hero.glb', components: { Animator: { controller } } }] }, {
    scripts: {}, loadModel: async () => model(), onError: (message) => errors.push(message),
  });
  const hero = game.find('Hero')!;
  const pose = () => animatedPart(hero)!.position.toArray().map((v) => Math.round(v * 100) / 100);
  return { game, animator: game.animator(hero)!, pose };
}

const states = [{ name: 'Idle', clip: 'Idle' }, { name: 'Walk', clip: 'Walk' }, { name: 'Hit', clip: 'Run', loop: false }];
const controller = {
  states,
  parameters: [{ name: 'speed', type: 'number' }, { name: 'hit', type: 'trigger' }],
  transitions: [
    { from: 'Idle', to: 'Walk', duration: 1, when: [{ parameter: 'speed', is: '>', value: 0.1 }] },
    { from: 'Walk', to: 'Idle', duration: 0, when: [{ parameter: 'speed', is: '<', value: 0.1 }] },
    { from: '*', to: 'Hit', duration: 0, when: [{ parameter: 'hit', is: '=', value: true }] },
    { from: 'Hit', to: 'Idle', duration: 0, atEnd: true },
  ],
};

test('parameters lead from state to state, and two states mix on the way', async () => {
  const { game, animator, pose } = await start(controller);
  expect([animator.state, pose()]).toEqual(['Idle', [1, 0, 0]]);
  game.update(0.1);
  expect(animator.state).toBe('Idle');
  animator.set('speed', 1);
  game.update(0.25);
  expect([animator.state, pose()]).toEqual(['Walk', [0.75, 0.25, 0]]);
  game.update(0.25);
  expect(pose()).toEqual([0.5, 0.5, 0]);
  // Interrupted half way: no jump, and the parts still make a whole
  animator.play('Hit', 0.5);
  game.update(0.25);
  expect(pose()).toEqual([0.25, 0.25, 0.5]);
  game.update(0.25);
  expect(pose()).toEqual([0, 0, 1]);
});

test('a trigger works once, from any state, and a clip that ends leads on', async () => {
  const { game, animator } = await start(controller);
  animator.trigger('hit');
  game.update(0.1);
  expect([animator.state, animator.get('hit')]).toEqual(['Hit', false]);
  game.update(0.5);
  expect(animator.state).toBe('Hit');
  game.update(0.6);
  expect(animator.state).toBe('Idle');
  game.update(0.1);
  expect(animator.state).toBe('Idle');
  expect(() => animator.set('sped', 1)).toThrow('no parameter "sped"');
  expect(() => animator.play('Fly')).toThrow('no state "Fly"');
});

test('a blend mixes the two clips around the value', async () => {
  const blend = { parameter: 'speed', clips: [{ clip: 'Run', at: 4 }, { clip: 'Idle', at: 0 }, { clip: 'Walk', at: 2 }] };
  const { game, animator, pose } = await start({ parameters: controller.parameters, states: [{ name: 'Move', blend }] });
  const at = (speed: number) => {
    animator.set('speed', speed);
    game.update(0.1);
    return pose();
  };
  expect([at(-1), at(0.5), at(2), at(3), at(9)]).toEqual([[1, 0, 0], [0.75, 0.25, 0], [0, 1, 0], [0, 0.5, 0.5], [0, 0, 1]]);
});

test('mistakes are reported, and the game goes on', async () => {
  const errors: string[] = [];
  const { animator } = await start({ states: [{ name: 'Fly', clip: 'Fly' }] }, errors);
  expect(errors).toEqual(['Animator on Hero: the model has no clip Fly']);
  expect((animator as Animator).state).toBe('Fly');
  const empty = await createGame({ objects: [{ name: 'E', isEmpty: true, components: { Animator: {} } }] }, { scripts: {}, loadModel: async () => model(), onError: (m) => errors.push(m) });
  expect(empty.animator(empty.find('E')!)).toBeNull();
  expect(errors[1]).toContain('no model with animations');
});

test('editing: renames reach everything that uses the name', () => {
  let c: Controller = readController(undefined);
  c = addState(c, 'Idle', 'Idle', 0, 0);
  c = addState(c, 'Idle', 'Walk', 0, 0);
  expect([c.entry, c.states[1]!.name]).toEqual(['Idle', 'Idle 2']);
  c = addTransition(addTransition(addParameter(c, 'number'), 'Idle', 'Idle 2'), ANY_STATE, 'Idle');
  expect(c.transitions.map((t) => t.atEnd)).toEqual([true, false]);
  c = changeTransition(c, 0, { when: [conditionOn(c.parameters[0]!)] });
  c = changeState(c, 'Idle', { name: 'Stand', blend: { parameter: 'speed', clips: [] } });
  c = changeParameter(c, 0, { name: 'pace' });
  expect([c.entry, c.transitions[0]!.from, c.transitions[1]!.to]).toEqual(['Stand', 'Stand', 'Stand']);
  expect([c.transitions[0]!.when[0]!.parameter, c.states[0]!.blend!.parameter]).toEqual(['pace', 'pace']);
  expect(readController({ controller: JSON.parse(JSON.stringify(c)) })).toEqual(c);
  expect(removeState(c, 'Stand')).toMatchObject({ entry: 'Idle 2', transitions: [] });
});
