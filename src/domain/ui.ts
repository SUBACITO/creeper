import type { Json, JsonObject } from './json';
import { createDefaults, readField, type ComponentSchema, type FieldSchema } from './schema';

export const UI_COMPONENT = 'UI';
export const CANVAS_COMPONENT = 'Canvas';

export const CANVAS_SCHEMA: ComponentSchema = {
  label: 'Canvas',
  fields: {
    enabled: { type: 'boolean', label: 'Enabled', default: true },
    space: { type: 'select', label: 'Space', default: 'Screen', options: ['Screen', 'World'] },
    units: { type: 'number', label: 'Short side', default: 720, min: 1, step: 10 },
    order: { type: 'number', label: 'Order', default: 0, step: 1 },
  },
};

const SHOWS_TEXT = ['Text', 'Button', 'Input', 'Bar', 'Toggle', 'Dropdown'];
const HAS_PICTURE = ['Panel', 'Button', 'Input', 'Image', 'Bar', 'Slider', 'Toggle', 'Dropdown'];
const ANCHORS = [
  'Top Left', 'Top', 'Top Right', 'Left', 'Center', 'Right', 'Bottom Left', 'Bottom', 'Bottom Right', 'Stretch',
  // Across the whole width, then from top to bottom
  'Stretch Top', 'Stretch Middle', 'Stretch Bottom', 'Stretch Left', 'Stretch Center', 'Stretch Right',
];
const WIDE = ['Stretch', 'Stretch Top', 'Stretch Middle', 'Stretch Bottom'];
const TALL = ['Stretch', 'Stretch Left', 'Stretch Center', 'Stretch Right'];
const ARRANGED = { kind: ['Panel'], arrange: ['Column', 'Row', 'Grid'] };
const units = (label: string, value: number, when?: FieldSchema['when']): FieldSchema => ({ type: 'number', label, default: value, step: 1, when });
const size = (label: string, value: number): FieldSchema => ({ type: 'number', label, default: value, min: 0, step: 1 });

const DETAILS = { group: 'Text details', when: { kind: SHOWS_TEXT } };
const letters = (label: string, value: number, min?: number) => ({ ...DETAILS, type: 'number', label, default: value, min, step: 1 }) as const;

const FRAME = { group: 'Border and shadow' };

export const UI_SCHEMA: ComponentSchema = {
  label: 'UI',
  fields: {
    enabled: { type: 'boolean', label: 'Enabled', default: true },
    kind: { type: 'select', label: 'Type', default: 'Panel', options: ['Panel', 'Text', 'Button', 'Input', 'Image', 'Bar', 'Slider', 'Toggle', 'Dropdown'] },
    text: { type: 'text', label: 'Text', default: '', when: { kind: ['Text', 'Button', 'Input', 'Bar', 'Toggle'] } },
    choices: { type: 'text', label: 'Choices (a, b, c)', default: '', when: { kind: ['Dropdown'] } },
    choice: { type: 'number', label: 'Chosen, from 0', default: 0, min: 0, step: 1, when: { kind: ['Dropdown'] } },
    on: { type: 'boolean', label: 'On', default: false, when: { kind: ['Toggle'] } },
    goTo: { type: 'text', label: 'Go to scene', default: '', when: { kind: ['Button'] } },
    placeholder: { type: 'text', label: 'Placeholder', default: '', when: { kind: ['Input'] } },
    maxLength: { type: 'number', label: 'Max length', default: 0, min: 0, step: 1, when: { kind: ['Input'] } },
    secret: { type: 'boolean', label: 'Password', default: false, when: { kind: ['Input'] } },
    value: { type: 'number', label: 'Value', default: 1, step: 0.05, when: { kind: ['Bar', 'Slider'] } },
    min: { type: 'number', label: 'Least', default: 0, step: 1, when: { kind: ['Slider'] } },
    max: { type: 'number', label: 'Most', default: 1, step: 1, when: { kind: ['Slider'] } },
    step: { type: 'number', label: 'Step', default: 0, min: 0, step: 0.1, when: { kind: ['Slider'] } },
    barColor: { type: 'color', label: 'Bar color', default: '#4caf50', when: { kind: ['Bar', 'Slider', 'Toggle'] } },
    barImage: { type: 'image', label: 'Bar picture', default: '', when: { kind: ['Bar', 'Slider', 'Toggle', 'Dropdown'] } },
    knobSize: { type: 'number', label: 'Knob size', default: 28, min: 1, step: 1, when: { kind: ['Slider'] } },
    knobColor: { type: 'color', label: 'Knob color', default: '#ffffff', when: { kind: ['Slider'] } },
    knobImage: { type: 'image', label: 'Knob picture', default: '', when: { kind: ['Slider'] } },
    anchor: { type: 'select', label: 'Anchor', default: 'Center', options: ANCHORS },
    x: units('X', 0),
    y: units('Y', 0),
    width: size('Width', 200),
    height: size('Height', 60),
    left: units('Space left', 0, { anchor: WIDE }),
    right: units('Space right', 0, { anchor: WIDE }),
    top: units('Space above', 0, { anchor: TALL }),
    bottom: units('Space below', 0, { anchor: TALL }),
    rotation: { type: 'number', label: 'Rotation', default: 0, step: 5 },
    font: { type: 'font', label: 'Font', default: '', when: { kind: SHOWS_TEXT } },
    fontSize: { type: 'number', label: 'Font size', default: 24, min: 1, step: 1, when: { kind: SHOWS_TEXT } },
    bold: { type: 'boolean', label: 'Bold', default: false, when: { kind: SHOWS_TEXT } },
    italic: { type: 'boolean', label: 'Italic', default: false, when: { kind: SHOWS_TEXT } },
    align: { type: 'select', label: 'Align', default: 'Center', options: ['Left', 'Center', 'Right'], when: { kind: SHOWS_TEXT } },
    alignY: { type: 'select', label: 'Align up/down', default: 'Middle', options: ['Top', 'Middle', 'Bottom'], when: { kind: ['Text', 'Button', 'Bar'] } },
    textColor: { type: 'color', label: 'Text color', default: '#ffffff', when: { kind: SHOWS_TEXT } },
    textPadding: letters('Text padding', 0, 0),
    letterSpacing: letters('Letter spacing', 0),
    lineHeight: { ...letters('Line height', 1.25, 0.1), step: 0.05 },
    outline: { ...letters('Outline', 0, 0), step: 0.5 },
    outlineColor: { ...DETAILS, type: 'color', label: 'Outline color', default: '#000000' },
    shadowX: letters('Shadow X', 0),
    shadowY: letters('Shadow Y', 0),
    shadowBlur: letters('Shadow blur', 0, 0),
    shadowColor: { ...DETAILS, type: 'color', label: 'Shadow color', default: '#000000' },
    background: { type: 'color', label: 'Background', default: '#000000' },
    backgroundOpacity: { type: 'number', label: 'Opacity', default: 0.5, min: 0, max: 1, step: 0.05 },
    radius: { type: 'number', label: 'Round corners', default: 8, min: 0, step: 1 },
    border: { ...FRAME, type: 'number', label: 'Border', default: 0, min: 0, step: 1 },
    borderColor: { ...FRAME, type: 'color', label: 'Border color', default: '#ffffff' },
    boxShadowX: { ...FRAME, type: 'number', label: 'Shadow X', default: 0, step: 1 },
    boxShadowY: { ...FRAME, type: 'number', label: 'Shadow Y', default: 0, step: 1 },
    boxShadowBlur: { ...FRAME, type: 'number', label: 'Shadow blur', default: 0, min: 0, step: 1 },
    boxShadowColor: { ...FRAME, type: 'color', label: 'Shadow color', default: '#000000' },
    boxShadowOpacity: { ...FRAME, type: 'number', label: 'Shadow opacity', default: 0.5, min: 0, max: 1, step: 0.05 },
    image: { type: 'image', label: 'Picture', default: '', when: { kind: HAS_PICTURE } },
    tint: { type: 'color', label: 'Picture tint', default: '#ffffff', when: { kind: HAS_PICTURE } },
    fit: { type: 'select', label: 'Picture fit', default: 'Stretch', options: ['Stretch', 'Contain', 'Cover', 'Sliced'], when: { kind: HAS_PICTURE } },
    slice: { type: 'number', label: 'Corner size', default: 16, min: 0, step: 1, when: { kind: HAS_PICTURE, fit: ['Sliced'] } },
    states: { type: 'select', label: 'Under the mouse', default: 'Automatic', options: ['Automatic', 'Colors', 'Pictures'], when: { kind: ['Button'] } },
    ...Object.fromEntries((['Hover', 'Pressed', 'Disabled'] as const).map((name, i) => [`${name.toLowerCase()}Color`, {
      type: 'color', label: `${name} color`, default: ['#3a8fea', '#0058b0', '#6b6b6b'][i]!, when: { kind: ['Button'], states: ['Colors'] },
    } as const])),
    ...Object.fromEntries((['Hover', 'Pressed', 'Disabled'] as const).map((name) => [`${name.toLowerCase()}Image`, {
      type: 'image', label: `${name} picture`, default: '', when: { kind: ['Button'], states: ['Pictures'] },
    } as const])),
    arrange: { type: 'select', label: 'Arrange', default: 'Free', options: ['Free', 'Column', 'Row', 'Grid'], when: { kind: ['Panel'] } },
    columns: { type: 'number', label: 'Columns', default: 3, min: 1, step: 1, when: { kind: ['Panel'], arrange: ['Grid'] } },
    scroll: { type: 'select', label: 'Scroll', default: 'Off', options: ['Off', 'Up/down', 'Sideways'], when: { kind: ['Panel'] } },
    gap: { type: 'number', label: 'Gap', default: 12, min: 0, step: 1, when: ARRANGED },
    padding: { type: 'number', label: 'Padding', default: 16, min: 0, step: 1, when: ARRANGED },
    contentX: { type: 'select', label: 'Align', default: 'Center', options: ['Left', 'Center', 'Right'], when: ARRANGED },
    contentY: { type: 'select', label: 'Align up/down', default: 'Middle', options: ['Top', 'Middle', 'Bottom'], when: ARRANGED },
  },
};

/** What a new one starts with, where that is not the default. */
const NEW = {
  Text: { text: 'Text', backgroundOpacity: 0, width: 0, height: 0 },
  Button: { text: 'Button', background: '#0070e0', backgroundOpacity: 1 },
  Input: { width: 280, height: 48, fontSize: 20, align: 'Left', placeholder: 'Type here', backgroundOpacity: 0.7 },
  Image: { width: 100, height: 100, backgroundOpacity: 0, radius: 0, fit: 'Contain' },
  Bar: { width: 240, height: 24, fontSize: 14, backgroundOpacity: 0.6 },
  Slider: { width: 240, height: 12, radius: 6, value: 0.5, backgroundOpacity: 0.6 },
  Toggle: { width: 200, height: 36, text: 'Toggle', fontSize: 20, align: 'Left', on: true, backgroundOpacity: 0.6 },
  Dropdown: { width: 220, height: 48, fontSize: 20, align: 'Left', choices: 'Low, Medium, High', background: '#202020', backgroundOpacity: 0.9 },
  Panel: { width: 360, height: 280, arrange: 'Column' },
} as const satisfies Record<string, JsonObject>;

export type UiKind = keyof typeof NEW;
export const UI_KINDS = Object.keys(NEW) as UiKind[];

export const createUi = (kind: UiKind): JsonObject => ({ ...createDefaults(UI_SCHEMA), kind, ...NEW[kind] });

type Components = Readonly<Record<string, Json>>;

/** A canvas, or something that is on one. */
export const isUi = (components: Components): boolean => UI_COMPONENT in components || CANVAS_COMPONENT in components;

/** Its place on the screen comes from the canvas, so that of the object in the scene means nothing. */
export const isLaidOut = (components: Components): boolean => UI_COMPONENT in components || isScreenCanvas(components);

export const isScreenCanvas = (components: Components): boolean =>
  CANVAS_COMPONENT in components && readField(CANVAS_SCHEMA, components[CANVAS_COMPONENT], 'space') === 'Screen';
