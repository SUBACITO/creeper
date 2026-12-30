import { choicesOf, clipOf, fileHref, inState, partOf, pictureStyle } from '../runtime/ui';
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
  expect(place('Stretch')).toEqual(['0px', '0px', 'none', 'calc(100% - 0px)']);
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
  expect(['data:image/png;base64,AA', 'blob:http://x/1', '/models/a.png', '/gone.png', ''].map((url) => fileHref(url, inProject)))
    .toEqual(['data:image/png;base64,AA', 'blob:http://x/1', '/files/a.png', null, null]);
  expect(fileHref('/models/a.png')).toBe('/models/a.png');
});

test('text goes to any side of its element, and a panel puts what it holds there', () => {
  const flex = (data: object) => { const style = styleOf(readUi(data), 'free'); return [style['flex-direction'], style['justify-content'], style['align-items']]; };
  expect(flex({ kind: 'Text' })).toEqual(['row', 'center', 'center']);
  expect(flex({ kind: 'Text', align: 'Right', alignY: 'Top' })).toEqual(['row', 'flex-end', 'flex-start']);
  expect(flex({ kind: 'Input', align: 'Left', alignY: 'Bottom' })).toEqual(['row', 'flex-start', 'center']);
  expect(flex({ kind: 'Panel', arrange: 'Column', contentX: 'Left', contentY: 'Bottom' })).toEqual(['column', 'flex-end', 'flex-start']);
  expect(flex({ kind: 'Panel', arrange: 'Row', contentX: 'Left', contentY: 'Bottom' })).toEqual(['row', 'flex-start', 'flex-end']);
  // What scenes from before had: the text settings of a panel did nothing
  expect(flex({ kind: 'Panel', arrange: 'Column', align: 'Left' })).toEqual(['column', 'center', 'center']);
});

test('letters have a font, spacing, outline and shadow', () => {
  const plain = styleOf(readUi({ kind: 'Text' }), 'free');
  expect(plain).toMatchObject({ font: '400 24px/1.25 system-ui, sans-serif', 'letter-spacing': '0px', 'text-shadow': 'none', '-webkit-text-stroke': '0px #000000' });
  const style = styleOf(readUi({ kind: 'Text', bold: true, italic: true, lineHeight: 1, letterSpacing: 2, outline: 1.5, outlineColor: '#ff0000', shadowY: 3, shadowColor: '#0000ff' }), 'free', null, 'title');
  expect(style).toMatchObject({ font: 'italic 700 24px/1 title, system-ui, sans-serif', 'letter-spacing': '2px', 'text-shadow': '0px 3px 0px #0000ff', '-webkit-text-stroke': '3px #ff0000' });
  expect(isFieldShown(UI_SCHEMA, createUi('Panel'), 'font')).toBe(false);
});

test('a picture is the shape of an element, and keeps its corners when sliced', () => {
  const style = (data: object) => styleOf(readUi({ background: '#102030', backgroundOpacity: 1, radius: 8, ...data }), 'free');
  const shape = (data: object) => [style(data)['background-color'], style(data)['border-radius']];
  expect(shape({ kind: 'Bar' })).toEqual(['#102030ff', '8px']);
  expect(shape({ kind: 'Bar', image: '/models/a.png' })).toEqual(['transparent', '0']);
  expect(shape({ kind: 'Button', image: '/models/a.png', fit: 'Sliced' })).toEqual(['transparent', '0']);
  // As in scenes from before
  expect(shape({ kind: 'Button', image: '/models/a.png' })).toEqual(['#102030ff', '8px']);
  expect(pictureStyle({ fit: 'Sliced', slice: 12 }, '/a.png')).toMatchObject({ 'background-image': 'none', 'border-image': 'url("/a.png") 12 fill / round(12px * var(--scale, 1), 1px) stretch' });
  expect(pictureStyle({ fit: 'Contain', slice: 12 }, '/a.png')).toMatchObject({ 'background-image': 'url("/a.png")', 'background-size': 'contain', 'border-image': 'none' });
});

test('an element stretches one way and leaves space at the sides', () => {
  const place = (data: object) => { const { left, top, transform, width, height } = styleOf(readUi({ x: 5, y: 7, left: 10, right: 20, top: 30, bottom: 40, ...data }), 'free'); return [left, top, transform, width, height]; };
  expect(place({ anchor: 'Stretch' })).toEqual(['10px', '30px', 'none', 'calc(100% - 30px)', 'calc(100% - 70px)']);
  expect(place({ anchor: 'Stretch Bottom' })).toEqual(['10px', 'calc(100% + 7px)', 'translate(0%, -100%)', 'calc(100% - 30px)', '60px']);
  expect(place({ anchor: 'Stretch Middle' })[1]).toBe('calc(50% + 7px)');
  expect(place({ anchor: 'Stretch Right', rotation: 90 })).toEqual(['calc(100% + 5px)', '30px', 'translate(-100%, 0%) rotate(90deg)', '200px', 'calc(100% - 70px)']);
  // In a column its panel says where it is
  expect(styleOf(readUi({ anchor: 'Stretch Top' }), 'row')).toMatchObject({ width: '200px', transform: 'none' });
  expect(isFieldShown(UI_SCHEMA, { anchor: 'Stretch Top' }, 'left')).toBe(true);
  expect(isFieldShown(UI_SCHEMA, { anchor: 'Stretch Top' }, 'bottom')).toBe(false);
});

test('a panel arranges in a grid', () => {
  expect(styleOf(readUi({ kind: 'Panel', arrange: 'Grid', columns: 4, contentX: 'Left', contentY: 'Top' }), 'free'))
    .toMatchObject({ display: 'grid', 'grid-template-columns': 'repeat(4, max-content)', 'justify-content': 'flex-start', 'align-content': 'flex-start', gap: '12px' });
  expect(styleOf(readUi({ kind: 'Panel', arrange: 'Row' }), 'free').display).toBe('flex');
});

test('a border and shadow are around the background, not around a picture that is the shape', () => {
  const box = (data: object) => styleOf(readUi({ border: 2, borderColor: '#ff0000', boxShadowY: 4, ...data }), 'free')['box-shadow'];
  expect(box({ kind: 'Panel' })).toBe('0 0 0 2px #ff0000, 0px 4px 0px 2px #00000080');
  expect(box({ kind: 'Panel', border: 0, boxShadowY: 0 })).toBe('none');
  expect(box({ kind: 'Image', image: '/a.png', backgroundOpacity: 0 })).toBe('none');
  expect(box({ kind: 'Panel', image: '/a.png', fit: 'Sliced' })).toBe('none');
});

test('a button has its own look while it is hovered, pressed or disabled', () => {
  const button = readUi({ kind: 'Button', background: '#111111', image: '', hoverColor: '#222222', pressedImage: '/down.png' });
  expect(inState(button, 'hover')).toBe(button);
  expect(inState({ ...button, states: 'Colors' }, 'hover')).toMatchObject({ background: '#222222', tint: '#ffffff' });
  expect(inState({ ...button, states: 'Colors', image: '/a.png', fit: 'Sliced' }, 'hover')).toMatchObject({ background: '#111111', tint: '#222222' });
  const pictures = { ...button, states: 'Pictures', image: '/a.png' };
  expect((['normal', 'hover', 'pressed'] as const).map((state) => inState(pictures, state).image)).toEqual(['/a.png', '/a.png', '/down.png']);
});

test('a slider goes from its least to its most, and what is full ends under the knob', () => {
  const slider = readUi({ kind: 'Slider', min: -80, max: 0, value: -20, knobSize: 20 });
  expect(partOf(slider)).toBe(0.75);
  expect(clipOf(slider, false)).toBe('inset(0 calc((100% - 20px) * 0.25 + 10px) 0 0)');
  expect([partOf({ ...slider, value: 5 }), partOf({ ...slider, value: -90 }), partOf({ ...slider, max: -80 })]).toEqual([1, 0, 0]);
  expect(clipOf(readUi({ kind: 'Bar', value: 0.25 }), false)).toBe('inset(0 75% 0 0)');
});

test('a dropdown has what is between its commas, and scripts can give texts with commas', async () => {
  expect(choicesOf({ choices: 'Low, Medium,,High ' })).toEqual(['Low', 'Medium', 'High']);
  expect(choicesOf({ choices: '' })).toEqual([]);
  const data: SceneData = { objects: [{ name: 'City', isEmpty: true, components: { UI: createUi('Dropdown') } }] };
  const game = await createGame(data, { scripts: {}, loadModel: async () => { throw new Error('unused'); } });
  const city = game.ui(game.find('City')!)!;
  city.choices = ['Paris, France'];
  city.choice = 0;
  expect([city.choices, city.choice]).toEqual([['Paris, France'], 0]);
  game.destroy();
});

test('what the player uses keeps its clicks from the game, also a panel that scrolls', () => {
  const takes = (data: object) => styleOf(readUi({ backgroundOpacity: 0, ...data }), 'free')['pointer-events'];
  expect(['Slider', 'Toggle', 'Dropdown'].map((kind) => takes({ kind }))).toEqual(['auto', 'auto', 'auto']);
  expect([takes({ kind: 'Panel' }), takes({ kind: 'Panel', scroll: 'Up/down' })]).toEqual(['none', 'auto']);
});
