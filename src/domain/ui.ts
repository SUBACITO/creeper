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

const SHOWS_TEXT = ['Text', 'Button', 'Input', 'Bar'];
const ANCHORS = [
  'Top Left', 'Top', 'Top Right', 'Left', 'Center', 'Right', 'Bottom Left', 'Bottom', 'Bottom Right', 'Stretch',
];
const units = (label: string, value: number, when?: FieldSchema['when']): FieldSchema => ({ type: 'number', label, default: value, step: 1, when });
const size = (label: string, value: number): FieldSchema => ({ type: 'number', label, default: value, min: 0, step: 1 });

export const UI_SCHEMA: ComponentSchema = {
  label: 'UI',
  fields: {
    enabled: { type: 'boolean', label: 'Enabled', default: true },
    kind: { type: 'select', label: 'Type', default: 'Panel', options: ['Panel', 'Text', 'Button', 'Input', 'Image', 'Bar'] },
    text: { type: 'text', label: 'Text', default: '', when: { kind: SHOWS_TEXT } },
    goTo: { type: 'text', label: 'Go to scene', default: '', when: { kind: ['Button'] } },
    placeholder: { type: 'text', label: 'Placeholder', default: '', when: { kind: ['Input'] } },
    maxLength: { type: 'number', label: 'Max length', default: 0, min: 0, step: 1, when: { kind: ['Input'] } },
    secret: { type: 'boolean', label: 'Password', default: false, when: { kind: ['Input'] } },
    value: { type: 'number', label: 'Value', default: 1, min: 0, max: 1, step: 0.05, when: { kind: ['Bar'] } },
    barColor: { type: 'color', label: 'Bar color', default: '#4caf50', when: { kind: ['Bar'] } },
    anchor: { type: 'select', label: 'Anchor', default: 'Center', options: ANCHORS },
    x: units('X', 0),
    y: units('Y', 0),
    width: size('Width', 200),
    height: size('Height', 60),
    fontSize: { type: 'number', label: 'Font size', default: 24, min: 1, step: 1, when: { kind: SHOWS_TEXT } },
    bold: { type: 'boolean', label: 'Bold', default: false, when: { kind: SHOWS_TEXT } },
    align: { type: 'select', label: 'Align', default: 'Center', options: ['Left', 'Center', 'Right'], when: { kind: SHOWS_TEXT } },
    textColor: { type: 'color', label: 'Text color', default: '#ffffff', when: { kind: SHOWS_TEXT } },
    background: { type: 'color', label: 'Background', default: '#000000' },
    backgroundOpacity: { type: 'number', label: 'Opacity', default: 0.5, min: 0, max: 1, step: 0.05 },
    radius: { type: 'number', label: 'Round corners', default: 8, min: 0, step: 1 },
    image: { type: 'image', label: 'Picture', default: '', when: { kind: ['Panel', 'Button', 'Image'] } },
    fit: { type: 'select', label: 'Picture fit', default: 'Stretch', options: ['Stretch', 'Contain', 'Cover'], when: { kind: ['Panel', 'Button', 'Image'] } },
    arrange: { type: 'select', label: 'Arrange', default: 'Free', options: ['Free', 'Column', 'Row'], when: { kind: ['Panel'] } },
    gap: { type: 'number', label: 'Gap', default: 12, min: 0, step: 1, when: { kind: ['Panel'], arrange: ['Column', 'Row'] } },
    padding: { type: 'number', label: 'Padding', default: 16, min: 0, step: 1, when: { kind: ['Panel'], arrange: ['Column', 'Row'] } },
  },
};

/** What a new one starts with, where that is not the default. */
const NEW = {
  Text: { text: 'Text', backgroundOpacity: 0, width: 0, height: 0 },
  Button: { text: 'Button', background: '#0070e0', backgroundOpacity: 1 },
  Input: { width: 280, height: 48, fontSize: 20, align: 'Left', placeholder: 'Type here', backgroundOpacity: 0.7 },
  Image: { width: 100, height: 100, backgroundOpacity: 0, radius: 0, fit: 'Contain' },
  Bar: { width: 240, height: 24, fontSize: 14, backgroundOpacity: 0.6 },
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
