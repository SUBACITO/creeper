import { Object3D, Vector3, type Camera } from 'three';

/** Component of a scene file that shows something in front of the game. */
export const UI = 'UI';

/** Component of a scene file that holds UI. */
export const CANVAS = 'Canvas';

export const CANVAS_DEFAULTS = {
  enabled: true,
  space: 'Screen' as 'Screen' | 'World',
  /** Units on the shorter side of the screen, so a layout fits a phone as well as a monitor. */
  units: 720,
  order: 0,
};

export const UI_DEFAULTS = {
  enabled: true,
  kind: 'Panel' as 'Panel' | 'Text' | 'Button' | 'Input' | 'Image' | 'Bar' | 'Slider' | 'Toggle' | 'Dropdown',
  anchor: 'Center',
  x: 0,
  y: 0,
  width: 200,
  height: 60,
  /** Space it leaves to the sides that it stretches to. */
  left: 0,
  right: 0,
  top: 0,
  bottom: 0,
  /** Degrees, clockwise. */
  rotation: 0,
  text: '',
  fontSize: 24,
  /** A font file of the project; empty is the font of the player's device. */
  font: '',
  bold: false,
  italic: false,
  align: 'Center',
  alignY: 'Middle',
  textColor: '#ffffff',
  /** Between the text and the sides. */
  textPadding: 0,
  letterSpacing: 0,
  /** Part of the font size. */
  lineHeight: 1.25,
  /** Width around the letters. */
  outline: 0,
  outlineColor: '#000000',
  /** There is a shadow when any of these is not 0. */
  shadowX: 0,
  shadowY: 0,
  shadowBlur: 0,
  shadowColor: '#000000',
  background: '#000000',
  backgroundOpacity: 0.5,
  radius: 8,
  /** Around the background. */
  border: 0,
  borderColor: '#ffffff',
  /** The shadow of the whole element; there is one when any of these is not 0. */
  boxShadowX: 0,
  boxShadowY: 0,
  boxShadowBlur: 0,
  boxShadowColor: '#000000',
  boxShadowOpacity: 0.5,
  image: '',
  /** Its colors are multiplied with this one. */
  tint: '#ffffff',
  fit: 'Stretch',
  /** Pixels of the picture that keep their size at each side, for the fit Sliced. */
  slice: 16,
  /** How full a Bar is, 0 to 1, or where a Slider is, from `min` to `max`. */
  value: 1,
  min: 0,
  max: 1,
  /** A Slider goes in steps of this; 0 is any value. */
  step: 0,
  knobSize: 28,
  knobColor: '#ffffff',
  /** A picture instead of the round knob. */
  knobImage: '',
  /** Whether a Toggle is on. */
  on: false,
  /** What a Dropdown offers, with commas or, for texts that have commas, line breaks between them. */
  choices: '',
  /** Which one it has, from 0. */
  choice: 0,
  barColor: '#4caf50',
  /** A picture for the part that is full, instead of the color. */
  barImage: '',
  goTo: '',
  /** What a Button does under the mouse: gets lighter and darker, or has the colors or pictures below. */
  states: 'Automatic',
  hoverColor: '#3a8fea',
  pressedColor: '#0058b0',
  disabledColor: '#6b6b6b',
  hoverImage: '',
  pressedImage: '',
  disabledImage: '',
  /** Shown in an Input while it is empty. */
  placeholder: '',
  /** Most characters an Input takes; 0 is no limit. */
  maxLength: 0,
  /** For passwords: shows dots. */
  secret: false,
  arrange: 'Free',
  /** Which way a Panel scrolls when it holds more than fits. */
  scroll: 'Off',
  /** Of a Grid. */
  columns: 3,
  gap: 12,
  padding: 16,
  /** Where a panel that arranges puts all it holds. */
  contentX: 'Center',
  contentY: 'Middle',
};

export type UiValues = typeof UI_DEFAULTS;

/** Values of another type than expected are ignored. */
function read<T extends object>(defaults: T, data: unknown): T {
  const given = (data ?? {}) as Record<string, unknown>;
  return Object.fromEntries(Object.entries(defaults).map(([key, fallback]) =>
    [key, typeof given[key] === typeof fallback ? given[key] : fallback])) as T;
}

export const readUi = (data: unknown): UiValues => read(UI_DEFAULTS, data);

const SIDES: Readonly<Record<string, number>> = { Top: 0, Left: 0, Bottom: 100, Right: 100 };

/** Where an element is in its parent, in percent; 50 when the anchor does not say. */
function anchorOf(anchor: string): readonly [number, number] {
  const words = anchor.split(' ');
  const of = (...sides: string[]) => SIDES[words.find((word) => sides.includes(word)) ?? ''] ?? 50;
  return [of('Left', 'Right'), of('Top', 'Bottom')];
}

const alpha = (color: string, opacity: number) =>
  color + Math.round(Math.min(Math.max(opacity, 0), 1) * 255).toString(16).padStart(2, '0');

const FLEX: Readonly<Record<string, string>> = { Left: 'flex-start', Top: 'flex-start', Center: 'center', Middle: 'center', Right: 'flex-end', Bottom: 'flex-end' };
/** CSS that fills a layer with a picture. */
export function pictureStyle({ fit, slice }: Pick<UiValues, 'fit' | 'slice'>, href: string | null): Record<string, string> {
  const url = href ? `url(${JSON.stringify(href)})` : 'none';
  const sliced = href !== null && fit === 'Sliced';
  const side = Math.max(slice, 0);
  return {
    'background-image': sliced ? 'none' : url,
    'background-size': FITS[fit] ?? '100% 100%',
    'background-position': 'center',
    'background-repeat': 'no-repeat',
    // A browser only draws it for an element that has a border
    border: sliced ? '1px solid transparent' : 'none',
    'border-image': sliced ? `${url} ${side} fill / round(${side}px * var(--scale, 1), 1px) stretch` : 'none',
    // In pixels of the screen, not of the canvas: its parts would have thin gaps between them
    width: sliced ? 'round(100% * var(--scale, 1), 1px)' : '100%',
    height: sliced ? 'round(100% * var(--scale, 1), 1px)' : '100%',
    'transform-origin': '0 0',
    transform: sliced ? 'scale(calc(1 / var(--scale, 1)))' : 'none',
    // Drawn on its own first, so a place between two pixels makes no gaps either
    'will-change': sliced ? 'transform' : 'auto',
  };
}

/** The sides an anchor such as `Stretch` or `Stretch Top` keeps to on both ends: across, and up and down. */
export function stretchOf(anchor: string): readonly [boolean, boolean] {
  const [first, side] = anchor.split(' ');
  if (first !== 'Stretch') return [false, false];
  return [side === undefined || side === 'Top' || side === 'Middle' || side === 'Bottom', side === undefined || side === 'Left' || side === 'Center' || side === 'Right'];
}

/** Kinds the player uses. */
const TAKES_CLICKS = new Set(['Button', 'Input', 'Slider', 'Toggle', 'Dropdown']);
/** A picture on these is all that shows. */
const PICTURE_ONLY = new Set(['Bar', 'Input', 'Slider', 'Toggle', 'Dropdown']);

/** What a Dropdown offers. */
export const choicesOf = ({ choices }: Pick<UiValues, 'choices'>): string[] =>
  choices.split(choices.includes('\n') ? '\n' : ',').map((text) => text.trim()).filter(Boolean);

/** How far a Bar or Slider is, 0 to 1. */
export function partOf({ kind, value, min, max }: Pick<UiValues, 'kind' | 'value' | 'min' | 'max'>): number {
  const part = kind === 'Slider' ? (max > min ? (value - min) / (max - min) : 0) : value;
  return Math.min(Math.max(part, 0), 1);
}

/** With a picture and no background, the picture is the shape. */
const isShaped = (v: UiValues, hasPicture: boolean): boolean => hasPicture && (v.fit === 'Sliced' || PICTURE_ONLY.has(v.kind));
const isSeeThrough = (v: UiValues, hasPicture: boolean): boolean => isShaped(v, hasPicture) || (hasPicture && v.backgroundOpacity <= 0);

const hasShadow = (v: UiValues): boolean => v.boxShadowX !== 0 || v.boxShadowY !== 0 || v.boxShadowBlur > 0;

export type ButtonState = 'normal' | 'hover' | 'pressed' | 'disabled';

/** The values of a Button while it is hovered, pressed or disabled. */
export function inState(v: UiValues, state: ButtonState): UiValues {
  if (v.kind !== 'Button' || state === 'normal') return v;
  if (v.states === 'Pictures') return { ...v, image: v[`${state}Image`] || v.image };
  if (v.states !== 'Colors') return v;
  const color = v[`${state}Color`];
  return isSeeThrough(v, v.image !== '') ? { ...v, tint: color } : { ...v, background: color };
}

const FITS: Readonly<Record<string, string>> = { Stretch: '100% 100%', Contain: 'contain', Cover: 'cover' };

const families = new Map<string, string>();

/** Name for CSS of the font in a file, which starts to load. Until then, and when it cannot, the text has the font of the device. */
function familyOf(href: string): string {
  let family = families.get(href);
  if (!family) {
    families.set(href, family = `creeper-font-${families.size + 1}`);
    const face = new FontFace(family, `url(${JSON.stringify(href)})`);
    document.fonts.add(face);
    face.load().catch(() => console.warn(`Could not load the font ${href}`));
  }
  return family;
}

const NO_TEXT = new Set(['Panel', 'Image', 'Slider']);

/** CSS for how a panel puts what it holds. */
const ARRANGES = ['display', 'flex-direction', 'gap', 'align-items', 'justify-content', 'justify-items', 'align-content', 'grid-template-columns'];

const isFilled = (v: UiValues): boolean => v.kind === 'Bar' || v.kind === 'Slider' || v.kind === 'Dropdown' || (v.kind === 'Toggle' && v.on);

const CHECK = 'polygon(14% 52%, 25% 41%, 42% 57%, 75% 22%, 86% 33%, 42% 79%)';
const ARROW = 'polygon(0 25%, 100% 25%, 50% 80%)';

/** The part of the fill that shows. It is cut off, so that a picture is not squeezed. */
export function clipOf(v: UiValues, hasPicture: boolean): string {
  if (v.kind === 'Toggle') return hasPicture ? 'none' : CHECK;
  if (v.kind === 'Dropdown') return hasPicture ? 'none' : ARROW;
  const rest = 1 - partOf(v);
  // The middle of the knob stops half of its size before each end
  return `inset(0 ${v.kind === 'Slider' ? `calc((100% - ${v.knobSize}px) * ${rest} + ${v.knobSize / 2}px)` : `${rest * 100}%`} 0 0)`;
}

let tints = 0;

const preloaded = new Map<string, HTMLImageElement>();

/** So that a button does not flicker the first time it is hovered. */
function preload(href: string | null): void {
  if (!href || preloaded.has(href)) return;
  const image = new Image();
  image.src = href;
  preloaded.set(href, image);
}

/** The shadow of a picture that is the shape. A sliced one is drawn in pixels of the screen. */
function shadowOf(v: UiValues): string {
  if (!hasShadow(v) || !isSeeThrough(v, true)) return '';
  const lengths = [v.boxShadowX, v.boxShadowY, Math.max(v.boxShadowBlur, 0) / 2].map((n) => (v.fit === 'Sliced' ? `calc(${n}px * var(--scale, 1))` : `${n}px`));
  return `drop-shadow(${lengths.join(' ')} ${alpha(v.boxShadowColor, v.boxShadowOpacity)})`;
}

/** What the letters take over from their element, as nothing does by itself in the UI. */
const LETTERS = ['font', 'color', 'text-align', 'letter-spacing', 'text-shadow', '-webkit-text-stroke', 'paint-order'];

const LAYER = { position: 'absolute', inset: '0', 'pointer-events': 'none' };

export type Placement = 'free' | 'row';

/** CSS of an element. `row` is for one that its parent arranges. */
export function styleOf(v: UiValues, placement: Placement, href: string | null = v.image || null, family: string | null = null): Record<string, string> {
  const size = (units: number) => (units > 0 ? `${units}px` : 'max-content');
  const [px, py] = anchorOf(v.anchor);
  const [wide, tall] = placement === 'free' ? stretchOf(v.anchor) : [false, false];
  const arranged = v.kind === 'Panel' && v.arrange !== 'Free';
  const column = arranged && v.arrange === 'Column';
  // One line to type in is always in the middle
  const [x, y] = v.kind === 'Panel' ? [v.contentX, v.contentY] : [v.align, v.kind === 'Input' || v.kind === 'Dropdown' ? 'Middle' : v.alignY];
  // The picture is the shape then, with nothing behind it
  const shaped = isShaped(v, href !== null);
  const box = isSeeThrough(v, href !== null) ? [] : [
    ...(v.border > 0 ? [`0 0 0 ${v.border}px ${v.borderColor}`] : []),
    ...(hasShadow(v) ? [`${v.boxShadowX}px ${v.boxShadowY}px ${Math.max(v.boxShadowBlur, 0)}px ${Math.max(v.border, 0)}px ${alpha(v.boxShadowColor, v.boxShadowOpacity)}`] : []),
  ];
  const moves = [
    ...(placement === 'free' && !(wide && tall) ? [`translate(${wide ? 0 : -px}%, ${tall ? 0 : -py}%)`] : []),
    ...(v.rotation ? [`rotate(${v.rotation}deg)`] : []),
  ];
  const grid = arranged && v.arrange === 'Grid';
  const [across, down] = [FLEX[x] ?? 'center', FLEX[y] ?? 'center'];
  return {
    display: grid ? 'grid' : 'flex',
    position: placement === 'row' ? 'relative' : 'absolute',
    flex: 'none',
    left: placement !== 'free' ? 'auto' : wide ? `${v.left}px` : `calc(${px}% + ${v.x}px)`,
    top: placement !== 'free' ? 'auto' : tall ? `${v.top}px` : `calc(${py}% + ${v.y}px)`,
    transform: moves.join(' ') || 'none',
    width: wide ? `calc(100% - ${v.left + v.right}px)` : size(v.width),
    height: tall ? `calc(100% - ${v.top + v.bottom}px)` : size(v.height),
    'grid-template-columns': grid ? `repeat(${Math.max(Math.round(v.columns), 1)}, max-content)` : 'none',
    'flex-direction': column ? 'column' : 'row',
    gap: arranged ? `${v.gap}px` : '0',
    padding: arranged ? `${v.padding}px` : '0',
    // Of a grid, what is smaller than its cell is in the middle of it
    'align-items': grid ? 'center' : column ? across : down,
    'justify-items': 'center',
    'align-content': grid ? down : 'normal',
    'justify-content': column ? down : across,
    'text-align': v.align.toLowerCase(),
    font: `${v.italic ? 'italic ' : ''}${v.bold ? 700 : 400} ${v.fontSize}px/${v.lineHeight} ${family ? `${family}, ` : ''}system-ui, sans-serif`,
    'letter-spacing': `${v.letterSpacing}px`,
    // Half of a stroke is under the letters
    '-webkit-text-stroke': `${Math.max(v.outline, 0) * 2}px ${v.outlineColor}`,
    'paint-order': 'stroke fill',
    'text-shadow': v.shadowX || v.shadowY || v.shadowBlur ? `${v.shadowX}px ${v.shadowY}px ${Math.max(v.shadowBlur, 0)}px ${v.shadowColor}` : 'none',
    color: v.textColor,
    'background-color': shaped ? 'transparent' : alpha(v.background, v.backgroundOpacity),
    'border-radius': shaped ? '0' : `${v.radius}px`,
    // Not a border, which takes from the space inside
    'box-shadow': box.join(', ') || 'none',
    overflow: v.kind === 'Bar' && !shaped ? 'hidden' : 'visible',
    // What only shows something lets clicks through to the game
    'pointer-events': TAKES_CLICKS.has(v.kind) || (v.kind === 'Panel' && (v.backgroundOpacity > 0 || v.scroll !== 'Off')) ? 'auto' : 'none',
  };
}

/** Address of a picture or font. One that a script drew carries itself and is no file of the project. */
export const fileHref = (url: string, hrefOf?: (url: string) => string | null): string | null =>
  !url ? null : /^(data|blob):/.test(url) || !hrefOf ? url : hrefOf(url);

/** The part of the UI that belongs to one object. */
export class UiElement {
  /** @internal */
  values: UiValues;
  /** @internal */
  placement: Placement = 'free';
  /** @internal Null for one outside every canvas. */
  canvas: Canvas | null = null;
  /** @internal */
  node: HTMLElement | null = null;
  /** @internal Its children come after this. */
  label: HTMLElement | null = null;
  /** Its picture, behind all else. */
  private skin: HTMLElement | null = null;
  private fill: HTMLElement | null = null;
  /** What the player types in. */
  private field: HTMLInputElement | null = null;
  private visible = true;
  /** What the player uses of a Slider or Dropdown: the browser knows keys, fingers and screen readers. */
  private control: HTMLInputElement | HTMLSelectElement | null = null;
  /** The square of a Toggle. */
  private box: HTMLElement | null = null;
  /** Holds what is inside a Panel that scrolls. */
  private content: HTMLElement | null = null;
  /** What it was made for. */
  private dressed = '';
  private display = 'flex';
  private wantsFocus = false;
  private off = false;
  private hovered = false;
  private pressed = false;
  private filter: SVGElement | null = null;

  /** @internal */
  constructor(readonly object: Object3D, public data: unknown, private readonly options: OverlayOptions) {
    this.values = readUi(data);
    if (typeof document === 'undefined') return;
    const isButton = (this.values.kind === 'Button' || this.values.kind === 'Toggle') && !options.editing;
    this.node = document.createElement(isButton ? 'button' : 'div');
    this.fill = document.createElement('div');
    this.label = document.createElement('span');
    this.skin = document.createElement('div');
    this.node.append(this.skin, this.fill, this.label);
    if (this.values.kind === 'Input' && !options.editing) this.makeField();
    if (!isButton) return;
    // The keys keep going to the game
    this.node.addEventListener('pointerdown', (event) => event.preventDefault());
    const follow = (type: string, change: () => void) => this.node!.addEventListener(type, () => {
      change();
      if (this.values.states !== 'Automatic') this.draw();
    });
    follow('pointerenter', () => { this.hovered = true; });
    follow('pointerdown', () => { this.pressed = true; });
    follow('pointerup', () => { this.pressed = false; });
    for (const type of ['pointerleave', 'pointercancel']) follow(type, () => { this.hovered = this.pressed = false; });
    this.node.addEventListener('mousedown', (event) => event.preventDefault());
    this.node.addEventListener('click', () => {
      if (this.off) return;
      if (this.values.kind !== 'Toggle') return options.onClick?.(this);
      this.change({ on: !this.values.on });
      options.onChange?.(this);
    });
  }

  /** The HTML element, for what the Inspector does not offer. */
  get element(): HTMLElement {
    if (!this.node) throw new Error('there is no page to show a UI on');
    return this.node;
  }

  get text(): string {
    return this.values.text;
  }

  set text(value: string) {
    this.change({ text: String(value) });
  }

  /** Let the player type in this Input, as if they clicked it. */
  focus(): void {
    // One that was just shown can only take it once it is drawn
    this.wantsFocus = true;
  }

  blur(): void {
    this.wantsFocus = false;
    this.field?.blur();
  }

  /** Whether the player types in this Input now. */
  get focused(): boolean {
    return this.wantsFocus || (this.field !== null && document.activeElement === this.field);
  }

  /** @internal After it was shown or hidden. */
  settle(visible: boolean): void {
    if (this.node && visible !== this.visible) {
      this.visible = visible;
      this.node.style.display = visible ? this.display : 'none';
    }
    if (!this.wantsFocus || !visible) return;
    this.wantsFocus = false;
    this.field?.focus();
  }

  /** How full a Bar is, 0 to 1, or where a Slider is. */
  get value(): number {
    return this.values.value;
  }

  set value(value: number) {
    this.change({ value });
  }

  /** Whether a Toggle is on. */
  get on(): boolean {
    return this.values.on;
  }

  set on(value: boolean) {
    this.change({ on: value });
  }

  /** What a Dropdown offers. */
  get choices(): string[] {
    return choicesOf(this.values);
  }

  set choices(texts: readonly string[]) {
    // The last break says that commas are part of the texts
    this.change({ choices: texts.map((text) => `${text}\n`).join('') });
  }

  /** Which of its choices a Dropdown has, from 0. */
  get choice(): number {
    return this.values.choice;
  }

  set choice(index: number) {
    this.change({ choice: index });
  }

  get image(): string {
    return this.values.image;
  }

  set image(url: string) {
    this.change({ image: url });
  }

  /** A font file of the project, such as `/models/fonts/title.ttf`. */
  get font(): string {
    return this.values.font;
  }

  set font(url: string) {
    this.change({ font: url });
  }

  /** @internal What its children are in. */
  get container(): HTMLElement | null {
    return this.scrolls ? this.content : this.node;
  }

  private get scrolls(): boolean {
    return this.values.kind === 'Panel' && this.values.scroll !== 'Off';
  }

  /** Something that cannot be used now. */
  get disabled(): boolean {
    return this.off;
  }

  set disabled(value: boolean) {
    if (this.off === value) return;
    this.off = value;
    // A disabled button does not hear that the mouse left
    this.hovered = this.pressed = false;
    this.draw();
  }

  private makeField(): void {
    const field = this.field = document.createElement('input');
    field.autocomplete = 'off';
    field.spellcheck = false;
    field.addEventListener('input', () => {
      this.values = { ...this.values, text: field.value };
      this.options.onInput?.(this);
    });
    field.addEventListener('keydown', (event) => {
      // Enter also ends a word of an input method, such as Vietnamese or Japanese
      if (event.key === 'Enter' && !event.isComposing) this.options.onSubmit?.(this);
      if (event.key === 'Escape') field.blur();
    });
    this.node!.insertBefore(field, this.label);
  }

  /** Make the parts that only some kinds have. In the editor an element can become another kind. */
  private dress(): void {
    const { kind } = this.values;
    if (this.scrolls && !this.content) this.node!.insertBefore(this.content = document.createElement('div'), this.label!.nextSibling);
    if (this.content) this.content.style.display = 'none';
    if (this.dressed === kind) return;
    this.dressed = kind;
    this.control?.remove();
    this.control = null;
    this.node!.prepend(this.skin!, this.fill!);
    this.box?.remove();
    this.box = null;
    if (kind === 'Toggle') {
      this.box = document.createElement('div');
      this.box.append(this.skin!, this.fill!);
      this.node!.prepend(this.box);
      if (!this.options.editing) this.node!.setAttribute('role', 'checkbox');
    }
    if (kind !== 'Slider' && kind !== 'Dropdown') return;
    const control = this.control = document.createElement(kind === 'Slider' ? 'input' : 'select');
    if (control instanceof HTMLInputElement) control.type = 'range';
    if (this.options.editing) control.tabIndex = -1;
    control.addEventListener('input', () => {
      this.change(kind === 'Slider' ? { value: Number(control.value) } : { choice: (control as HTMLSelectElement).selectedIndex });
      this.options.onChange?.(this);
      if (kind === 'Dropdown') control.blur();
    });
    // The keys go back to the game
    if (kind === 'Slider') control.addEventListener('pointerdown', () => window.addEventListener('pointerup', () => control.blur(), { once: true }));
    control.addEventListener('keydown', (event) => { if ((event as KeyboardEvent).key === 'Escape') control.blur(); });
    this.node!.insertBefore(control, this.label!.nextSibling);
  }

  private drawControl(values: UiValues): void {
    const { control } = this;
    if (!control) return;
    control.disabled = this.off;
    control.setAttribute('aria-label', values.text || this.object.name);
    Object.assign(control.style, { position: 'absolute', left: '0', width: '100%', cursor: 'pointer', 'pointer-events': this.options.editing ? 'none' : 'auto' });
    if (control instanceof HTMLSelectElement) {
      Object.assign(control.style, { top: '0', height: '100%', opacity: '0', font: 'inherit' });
      const texts = choicesOf(values);
      if (texts.join('\n') !== [...control.options].map((option) => option.text).join('\n')) control.replaceChildren(...texts.map((text) => new Option(text)));
      for (const option of control.options) Object.assign(option.style, { display: 'block', font: 'inherit', color: values.textColor, 'background-color': values.background });
      if (control.selectedIndex !== values.choice) control.selectedIndex = values.choice;
      return;
    }
    const knob = fileHref(values.knobImage, this.options.hrefOf);
    Object.assign(control.style, { top: '50%', height: `max(100%, ${values.knobSize}px)`, transform: 'translateY(-50%)' });
    for (const [name, value] of Object.entries({
      size: `${values.knobSize}px`, color: knob ? 'transparent' : values.knobColor, image: knob ? `url(${JSON.stringify(knob)})` : 'none', radius: knob ? '0' : '50%',
    })) control.style.setProperty(`--knob-${name}`, value);
    // A value outside the limits it had before would be cut off
    control.min = String(values.min);
    control.max = String(values.max);
    control.step = values.step > 0 ? String(values.step) : 'any';
    if (Number(control.value) !== values.value) control.value = String(values.value);
  }

  private change(values: Partial<UiValues>): void {
    // Scripts set these every frame
    if (Object.entries(values).every(([key, value]) => this.values[key as keyof UiValues] === value)) return;
    this.values = { ...this.values, ...values };
    this.draw();
  }

  /** CSS that multiplies the picture with a color. */
  private tinted(color: string): string {
    if (!/^#[0-9a-f]{6}$/i.test(color) || color.toLowerCase() === '#ffffff') return '';
    if (!this.filter) {
      const [svg, filter, matrix] = ['svg', 'filter', 'feColorMatrix'].map((name) => document.createElementNS('http://www.w3.org/2000/svg', name)) as [SVGElement, SVGElement, SVGElement];
      svg.style.cssText = 'position: absolute; width: 0; height: 0';
      filter.id = `creeper-tint-${++tints}`;
      // As a style: the style sheet undoes attributes
      matrix.style.setProperty('color-interpolation-filters', 'sRGB');
      filter.append(matrix);
      svg.append(filter);
      this.node!.insertBefore(svg, this.label);
      this.filter = filter;
    }
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255);
    this.filter.firstElementChild!.setAttribute('values', `${r} 0 0 0 0  0 ${g} 0 0 0  0 0 ${b} 0 0  0 0 0 1 0`);
    return `url(#${this.filter.id})`;
  }

  private get state(): ButtonState {
    return this.off ? 'disabled' : this.pressed ? 'pressed' : this.hovered ? 'hover' : 'normal';
  }

  /** @internal */
  draw(): void {
    const { node, skin, fill, label } = this;
    if (!node || !skin || !fill || !label) return;
    const values = inState(this.values, this.state);
    this.dress();
    const automatic = values.kind !== 'Button' || values.states === 'Automatic';
    if (values.kind === 'Button' && values.states === 'Pictures') {
      for (const url of [values.hoverImage, values.pressedImage, values.disabledImage]) preload(fileHref(url, this.options.hrefOf));
    }
    const font = fileHref(values.font, this.options.hrefOf);
    const picture = fileHref(values.image, this.options.hrefOf);
    const barPicture = fileHref(values.barImage, this.options.hrefOf);
    const style = styleOf(values, this.placement, picture, font && familyOf(font));
    if (this.scrolls) {
      // Its picture and frame stay where they are
      const along = values.scroll === 'Sideways' ? 'x' : 'y';
      const inner = Object.fromEntries(ARRANGES.map((name) => [name, style[name]!]));
      // What is centered in too little space would begin above the top, where nobody can scroll to
      for (const name of ['justify-content', 'align-content', 'align-items']) if (/center|flex-end/.test(inner[name]!)) inner[name] = `safe ${inner[name]}`;
      this.content!.style.cssText = Object.entries({
        ...inner, position: 'absolute', inset: style.padding!, [`overflow-${along}`]: 'auto', [`overflow-${along === 'x' ? 'y' : 'x'}`]: 'hidden',
        'overscroll-behavior': 'contain', 'scrollbar-width': 'thin', 'scrollbar-color': '#ffffff80 transparent',
      }).map(([name, value]) => `${name}: ${value}`).join('; ');
      Object.assign(style, { display: 'flex', padding: '0' });
    }
    const { box } = this;
    if (box) {
      // It is the square that has the look, not the text beside it
      box.style.cssText = 'display: block; position: relative; flex: none; height: 100%; aspect-ratio: 1';
      for (const [name, none] of Object.entries({ 'background-color': 'transparent', 'border-radius': '0', 'box-shadow': 'none' })) {
        box.style.setProperty(name, style[name]!);
        style[name] = none;
      }
      node.setAttribute('aria-checked', String(values.on));
    }
    this.display = style.display!;
    for (const [name, value] of Object.entries(style)) node.style.setProperty(name, value);
    if (this.options.editing) node.style.setProperty('pointer-events', values.anchor === 'Stretch' && this.placement === 'free' ? 'none' : 'auto');
    node.style.opacity = this.off && automatic ? '0.5' : '1';
    // The style sheet makes buttons lighter and darker
    node.style.filter = automatic ? '' : 'none';
    if (!this.visible) node.style.display = 'none';
    if (node instanceof HTMLButtonElement) node.disabled = this.off;
    const { field } = this;
    if (field) {
      // Setting it, even to the same, moves the cursor to the end
      if (field.value !== values.text) field.value = values.text;
      field.type = values.secret ? 'password' : 'text';
      field.placeholder = values.placeholder;
      field.disabled = this.off;
      if (values.maxLength > 0) field.maxLength = values.maxLength;
      else field.removeAttribute('maxlength');
      Object.assign(field.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', padding: `0 calc(0.5em + ${values.textPadding}px)`, borderRadius: 'inherit' });
    }
    this.drawControl(values);
    const shown = values.kind === 'Dropdown' ? choicesOf(values)[values.choice] ?? '' : values.kind === 'Input' ? (field ? '' : (values.secret ? '•'.repeat(values.text.length) : values.text) || values.placeholder) : values.text;
    label.textContent = NO_TEXT.has(values.kind) ? '' : shown;
    Object.assign(label.style, { position: 'relative', width: values.width > 0 ? '100%' : 'auto', whiteSpace: values.width > 0 ? 'pre-wrap' : 'pre', display: label.textContent ? 'block' : 'none', pointerEvents: 'none', padding: values.kind === 'Input' ? `0 calc(0.5em + ${values.textPadding}px)` : `${values.textPadding}px`, opacity: values.kind === 'Input' && !values.text ? '0.6' : '1' });
    if (box) Object.assign(label.style, { flex: '1 1 0', width: 'auto', 'padding-left': `calc(0.5em + ${values.textPadding}px)` });
    if (values.kind === 'Dropdown') Object.assign(label.style, { padding: `0 ${values.fontSize * 1.5}px 0 calc(0.5em + ${values.textPadding}px)`, overflow: 'hidden', 'white-space': 'pre', 'text-overflow': 'ellipsis' });
    for (const part of [label, field]) for (const name of LETTERS) part?.style.setProperty(name, 'inherit');
    Object.assign(fill.style, {
      ...LAYER, display: isFilled(values) ? 'block' : 'none', 'background-color': barPicture ? 'transparent' : values.barColor,
      'clip-path': clipOf(values, barPicture !== null), 'border-radius': values.kind === 'Slider' ? 'inherit' : '0', ...pictureStyle(values, barPicture),
    });
    if (values.kind === 'Dropdown') {
      const side = values.fontSize * 0.6;
      Object.assign(fill.style, { inset: `calc(50% - ${side / 2}px) ${side}px auto auto`, width: `${side}px`, height: `${side}px`, 'background-color': barPicture ? 'transparent' : values.textColor });
    }
    Object.assign(skin.style, { ...LAYER, display: picture ? 'block' : 'none', 'border-radius': 'inherit', ...pictureStyle(values, picture), filter: [picture && this.tinted(values.tint), picture && shadowOf(values)].filter(Boolean).join(' ') || 'none' });
  }
}

/** Holds the elements of the objects inside its own. */
export class Canvas {
  readonly node: HTMLElement | null = typeof document === 'undefined' ? null : document.createElement('div');
  values = CANVAS_DEFAULTS;
  /** Pixels in a unit. */
  scale = 1;

  constructor(readonly object: Object3D) {
    if (this.node) this.node.style.cssText = 'position: absolute; left: 0; top: 0; transform-origin: 0 0; pointer-events: none; outline-offset: -3px';
  }

  set data(data: unknown) {
    this.values = read(CANVAS_DEFAULTS, data);
    // One in the world is behind one on the screen: a menu covers the health bars
    if (this.node) this.node.style.zIndex = String(this.values.order * 2 - (this.values.space === 'World' ? 1 : 0));
  }
}

export interface UiEntry {
  readonly object: Object3D;
  readonly data: unknown;
}

export interface OverlayOptions {
  /** Address of a picture or font; null when there is none. */
  hrefOf?(url: string): string | null;
  onClick?(element: UiElement): void;
  /** The player typed. */
  onInput?(element: UiElement): void;
  /** The player moved a Slider, clicked a Toggle or chose from a Dropdown. */
  onChange?(element: UiElement): void;
  /** The player pressed Enter in it. */
  onSubmit?(element: UiElement): void;
  /** Everything can be picked with the mouse, and buttons do nothing. */
  readonly editing?: boolean;
}

const STYLE = `
.creeper-ui, .creeper-ui * { all: initial; box-sizing: border-box; user-select: none; -webkit-user-select: none; }
.creeper-ui button { cursor: pointer; transition: filter 0.1s; }
.creeper-ui button:hover { filter: brightness(1.2); }
.creeper-ui button:active { filter: brightness(0.85); }
.creeper-ui button:disabled { cursor: default; filter: none; }
.creeper-ui *:has(> input[type=range]:focus-visible), .creeper-ui *:has(> select:focus-visible) { outline: 3px solid #fff; outline-offset: 2px; }
.creeper-ui input[type=range]::-webkit-slider-thumb { -webkit-appearance: none; width: var(--knob-size); height: var(--knob-size); border-radius: var(--knob-radius); background: var(--knob-image) center / contain no-repeat var(--knob-color); }
.creeper-ui input[type=range]::-moz-range-thumb { border: 0; width: var(--knob-size); height: var(--knob-size); border-radius: var(--knob-radius); background: var(--knob-image) center / contain no-repeat var(--knob-color); }
.creeper-ui input:not([type=range]) { cursor: text; user-select: text; -webkit-user-select: text; }
.creeper-ui input:not([type=range]):focus { outline: 2px solid currentColor; }
.creeper-ui input::placeholder { color: inherit; opacity: 0.6; }
.creeper-ui button:focus-visible { outline: 3px solid #fff; outline-offset: 2px; }
`;

/** All UI of a scene, as HTML in front of the canvas. */
export class Overlay {
  /** Null where there is no page, such as in tests. */
  readonly root: HTMLElement | null = null;
  /** For elements outside every canvas. */
  private readonly stage: Canvas;
  private readonly canvases = new Map<Object3D, Canvas>();
  private readonly elements = new Map<Object3D, UiElement>();
  private readonly point = new Vector3();

  constructor(private readonly options: OverlayOptions = {}) {
    this.stage = new Canvas(new Object3D());
    if (typeof document === 'undefined') return;
    if (!document.getElementById('creeper-ui')) document.head.append(Object.assign(document.createElement('style'), { id: 'creeper-ui', textContent: STYLE }));
    this.root = Object.assign(document.createElement('div'), { className: 'creeper-ui' });
    this.root.style.cssText = 'display: block; position: absolute; inset: 0; overflow: hidden; isolation: isolate; pointer-events: none';
    // Not a space inside it: `update` reads it to keep screen canvases clear of a notch and rounded corners
    this.root.style.padding = 'env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
    this.root.append(this.stage.node!);
  }

  of(object: Object3D): UiElement | null {
    return this.elements.get(object) ?? null;
  }

  /** Pixels in a unit of an element. */
  scaleOf(element: UiElement): number {
    return (element.canvas ?? this.stage).scale;
  }

  all(): Iterable<UiElement | Canvas> {
    return [...this.elements.values(), ...this.canvases.values()];
  }

  /** The element under a point of the page, from the target of an event. */
  from(target: EventTarget | null): UiElement | null {
    for (let node = target as Node | null; node && node !== this.root; node = node.parentNode) {
      for (const element of this.elements.values()) if (element.node === node) return element;
    }
    return null;
  }

  /** Show exactly these. An element is inside the element or canvas of the closest object above its own. */
  sync(entries: readonly UiEntry[], canvases: readonly UiEntry[]): void {
    const kept = new Set(canvases.map(({ object }) => object));
    for (const [object, canvas] of [...this.canvases]) {
      if (kept.has(object)) continue;
      canvas.node?.remove();
      this.canvases.delete(object);
    }
    for (const { object, data } of canvases) {
      let canvas = this.canvases.get(object);
      if (!canvas) this.canvases.set(object, canvas = new Canvas(object));
      canvas.data = data;
      if (canvas.node && !canvas.node.parentNode) this.root?.append(canvas.node);
    }
    const shown = entries.filter(({ data }) => readUi(data).enabled);
    const objects = new Set(shown.map(({ object }) => object));
    for (const [object, element] of [...this.elements]) {
      if (objects.has(object)) continue;
      element.node?.remove();
      this.elements.delete(object);
    }
    for (const { object, data } of shown) {
      const old = this.elements.get(object);
      if (!old) this.elements.set(object, new UiElement(object, data, this.options));
      else if (old.data !== data) {
        old.data = data;
        old.values = readUi(data);
      }
    }
    const next = new Map<Node, ChildNode | null>();
    for (const { object } of shown) {
      const element = this.elements.get(object)!;
      let parent: UiElement | undefined;
      element.canvas = null;
      for (let above = object.parent; above && !parent && !element.canvas; above = above.parent) {
        parent = this.elements.get(above);
        element.canvas = parent?.canvas ?? this.canvases.get(above) ?? null;
      }
      const arranged = parent?.values.kind === 'Panel' && parent.values.arrange !== 'Free';
      element.placement = arranged ? 'row' : 'free';
      element.draw();
      const container = parent?.container ?? (element.canvas ?? this.stage).node;
      if (!container || !element.node) continue;
      // Moving a node that is in place already would take the focus from a button
      const place = next.has(container) ? next.get(container)! : parent && container === parent.node ? parent.label!.nextSibling : container.firstChild;
      if (place !== element.node) container.insertBefore(element.node, place);
      next.set(container, element.node.nextSibling);
    }
  }

  /** Follow the size of the screen, hidden objects, and those that move in the world. */
  update(camera: Camera): void {
    const { root } = this;
    if (!root || !this.elements.size) return;
    const { clientWidth: width, clientHeight: height } = root;
    if (!width || !height) return;
    camera.updateMatrixWorld();
    // What is in the world keeps the whole screen, as the picture behind it does
    const padding = getComputedStyle(root);
    const inset = (side: string) => parseFloat(side) || 0;
    const [top, right, bottom, left] = [inset(padding.paddingTop), inset(padding.paddingRight), inset(padding.paddingBottom), inset(padding.paddingLeft)];
    for (const canvas of [this.stage, ...this.canvases.values()]) {
      const { values, object, node } = canvas;
      const scale = canvas.scale = Math.min(width, height) / Math.max(values.units, 1);
      node!.style.setProperty('--scale', String(scale));
      if (values.space === 'Screen') {
        Object.assign(node!.style, { display: values.enabled ? 'block' : 'none', left: `${left}px`, top: `${top}px`, width: `${(width - left - right) / scale}px`, height: `${(height - top - bottom) / scale}px`, transform: `scale(${scale})` });
        continue;
      }
      // It has no size: its elements are around the place of the object
      object.updateWorldMatrix(true, false);
      const { x, y, z } = this.point.setFromMatrixPosition(object.matrixWorld).project(camera);
      Object.assign(node!.style, {
        display: values.enabled && z > -1 && z < 1 ? 'block' : 'none', width: '0', height: '0',
        transform: `translate(${((x + 1) / 2) * width}px, ${((1 - y) / 2) * height}px) scale(${scale})`,
      });
    }
    for (const element of this.elements.values()) {
      const { object, node } = element;
      if (!node) continue;
      let visible = true;
      for (let above: Object3D | null = object; above; above = above.parent) visible &&= above.visible;
      element.settle(visible);
    }
  }

  dispose(): void {
    this.sync([], []);
    this.root?.remove();
  }
}
