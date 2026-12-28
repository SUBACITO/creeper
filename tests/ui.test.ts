import { pictureHref } from '../runtime/ui';
import { expect, test } from 'bun:test';
import { CANVAS_DEFAULTS, Script, UI_DEFAULTS, createGame, readUi, styleOf, type SceneData } from 'creeper';
import { createDefaults, isFieldShown } from '../src/domain/schema';
import { CANVAS_SCHEMA, UI_KINDS, UI_SCHEMA, createUi, isLaidOut } from '../src/domain/ui';

test('the Inspector and the game agree on what a missing value is', () => {
  expect(createDefaults(UI_SCHEMA) as unknown).toEqual(UI_DEFAULTS);
  expect(createDefaults(CANVAS_SCHEMA) as unknown).toEqual(CANVAS_DEFAULTS);
  expect(readUi({ text: 5, width: 10 })).toEqual({ ...UI_DEFAULTS, width: 10 });
  for (const kind of UI_KINDS) expect(readUi(createUi(kind)) as unknown).toEqual(createUi(kind));
});

test('an element keeps to its anchor', () => {
  const place = (anchor: string, placement: 'free' | 'row' = 'free') => {
    const { left, top, transform, width } = styleOf({ ...UI_DEFAULTS, anchor, x: 10, y: -20 }, placement);
    return [left, top, transform, width];
  };
  expect(place('Top Left')).toEqual(['calc(0% + 10px)', 'calc(0% + -20px)', 'translate(0%, 0%)', '200px'].map((s) => s.replace('translate(0%, 0%)', `translate(${-0}%, ${-0}%)`)));
  expect(place('Bottom')).toEqual(['calc(50% + 10px)', 'calc(100% + -20px)', 'translate(-50%, -100%)', '200px']);
  expect(place('Right').slice(0, 3)).toEqual(['calc(100% + 10px)', 'calc(50% + -20px)', 'translate(-100%, -50%)']);
  expect(place('Stretch')).toEqual(['0', '0', 'none', '100%']);
  expect(place('Bottom', 'row').slice(0, 3)).toEqual(['auto', 'auto', 'none']);
});

test('only buttons and panels one can see take clicks from the game', () => {
  const takes = (kind: string, backgroundOpacity: number) => styleOf(readUi({ kind, backgroundOpacity }), 'free')['pointer-events'];
  expect([takes('Button', 0), takes('Panel', 0.5), takes('Panel', 0), takes('Text', 1)]).toEqual(['auto', 'auto', 'none', 'none']);
  expect(styleOf(readUi({ background: '#102030', backgroundOpacity: 0.5, width: 0 }), 'free')).toMatchObject({ 'background-color': '#10203080', width: 'max-content' });
});

test('the Inspector shows what suits the element', () => {
  expect(isFieldShown(UI_SCHEMA, createUi('Bar'), 'value')).toBe(true);
  expect(isFieldShown(UI_SCHEMA, createUi('Text'), 'goTo')).toBe(false);
  expect([isLaidOut({ UI: {} }), isLaidOut({ Canvas: {} }), isLaidOut({ Canvas: { space: 'World' } }), isLaidOut({})]).toEqual([true, true, false, false]);
});

test('scripts change the UI, removed objects lose theirs, and a pause stops time', async () => {
  const steps: number[] = [];
  class Clock extends Script { override update(dt: number) { steps.push(dt); } }
  const data: SceneData = { objects: [
    { name: 'Menu', isEmpty: true, components: { UI: {}, Clock: {} } },
    { name: 'Score', path: 'Menu/Score', isEmpty: true, components: { UI: { kind: 'Text', text: '0' } } },
    { name: 'Off', isEmpty: true, components: { UI: { enabled: false } } },
  ] };
  const game = await createGame(data, { scripts: { Clock }, loadModel: async () => { throw new Error('unused'); }, loadScene: async () => ({ objects: [] }) });
  const score = game.ui(game.find('Menu/Score')!)!;
  score.text = '12';
  expect([score.text, game.ui(game.find('Off')!)]).toEqual(['12', null]);
  game.timeScale = 0;
  game.update(0.1);
  game.timeScale = 0.5;
  game.update(0.1);
  expect([steps, game.time]).toEqual([[0, 0.05], 0.05]);
  const menu = game.find('Menu')!;
  game.remove(menu);
  expect([game.ui(menu), game.ui(score.object)]).toEqual([null, null]);
  await game.loadScene('next');
  expect(game.timeScale).toBe(1);
});

test('a picture that a script drew is shown as it is, a file goes through the project', () => {
  const inProject = (url: string) => (url === '/models/a.png' ? '/files/a.png' : null);
  expect(['data:image/png;base64,AA', 'blob:http://x/1', '/models/a.png', '/gone.png', ''].map((url) => pictureHref(url, inProject)))
    .toEqual(['data:image/png;base64,AA', 'blob:http://x/1', '/files/a.png', null, null]);
  expect(pictureHref('/models/a.png')).toBe('/models/a.png');
});
