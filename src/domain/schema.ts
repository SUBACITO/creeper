import { isJsonObject, type Json, type JsonObject } from './json';

interface FieldBase {
  readonly label: string;
  /** Fields with the same one that follow each other are under a title that opens and closes. */
  readonly group?: string;
  /** Shown only while other fields have one of these values. */
  readonly when?: Readonly<Record<string, readonly string[]>>;
}

/** `at` is a moment of a lifetime, 0 to 1; so is `alpha`. */
export type ColorStop = { readonly at: number; readonly color: string; readonly alpha: number };
export type CurvePoint = { readonly at: number; readonly value: number };

export type FieldSchema =
  | (FieldBase & { readonly type: 'boolean'; readonly default: boolean })
  | (FieldBase & { readonly type: 'number'; readonly default: number; readonly min?: number; readonly max?: number; readonly step?: number })
  | (FieldBase & { readonly type: 'vec3'; readonly default: readonly [number, number, number]; readonly min?: number; readonly step?: number })
  /** Something between two numbers. */
  | (FieldBase & { readonly type: 'range'; readonly default: readonly [number, number]; readonly min?: number; readonly step?: number })
  | (FieldBase & { readonly type: 'gradient'; readonly default: readonly ColorStop[] })
  /** Values from 0 to 1. */
  | (FieldBase & { readonly type: 'curve'; readonly default: readonly CurvePoint[] })
  | (FieldBase & { readonly type: 'text'; readonly default: string })
  /** URL of a picture of the project; empty for none. */
  | (FieldBase & { readonly type: 'image'; readonly default: string })
  /** URL of a sound of the project; empty for none. */
  | (FieldBase & { readonly type: 'sound'; readonly default: string })
  /** URL of a font file. */
  | (FieldBase & { readonly type: 'font'; readonly default: string })
  | (FieldBase & { readonly type: 'color'; readonly default: string })
  | (FieldBase & { readonly type: 'select'; readonly default: string; readonly options: readonly string[] });

/** A described JSON object: used for components and for scene settings. */
export interface ObjectSchema {
  readonly label: string;
  readonly fields: Readonly<Record<string, FieldSchema>>;
}

export interface ComponentSchema extends ObjectSchema {
  /**
   * How the viewport draws the component. `box` reads `center` and `size`, `sphere` reads `center` and `radius`,
   * `capsule` also `height`, `camera` reads `fov`, `dolly` reads `waypoints`, `probe` reads `center` and `size`, `emitter` where particles come from, and `light` what a Light has.
   */
  readonly gizmo?: 'box' | 'sphere' | 'capsule' | 'marker' | 'camera' | 'light' | 'dolly' | 'probe' | 'emitter';
  /** Made from a script file of the project. */
  readonly script?: boolean;
}

/** Whether the component has a size that can follow the model. */
export const hasSize = ({ gizmo }: ComponentSchema): boolean => gizmo === 'box' || gizmo === 'sphere' || gizmo === 'capsule';

function clamp(value: number, min = -Infinity, max = Infinity): number {
  return Math.min(max, Math.max(min, value));
}

const COLOR = /^#[0-9a-f]{6}$/i;

/** The stops that make sense, or the default when there are none. */
function readStops<T extends JsonObject>(value: Json | undefined, fallback: readonly T[], read: (stop: JsonObject, part: (key: string) => number) => T | null): readonly T[] {
  const stops = (Array.isArray(value) ? (value as readonly Json[]) : []).flatMap((stop) => {
    if (!isJsonObject(stop)) return [];
    const result = read(stop, (key) => (typeof stop[key] === 'number' ? clamp(stop[key], 0, 1) : NaN));
    return result && !Object.values(result).some(Number.isNaN) ? [result] : [];
  });
  return stops.length ? stops : fallback;
}

export function normalizeField(field: FieldSchema, value: Json | undefined): Json {
  switch (field.type) {
    case 'boolean':
      return typeof value === 'boolean' ? value : field.default;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? clamp(value, field.min, field.max) : field.default;
    case 'range':
    case 'vec3':
      return field.default.map((fallback, i) => {
        const n = Array.isArray(value) ? (value as readonly Json[])[i] : undefined;
        return typeof n === 'number' && Number.isFinite(n) ? clamp(n, field.min) : fallback;
      });
    case 'color':
      return typeof value === 'string' && COLOR.test(value) ? value : field.default;
    case 'gradient':
      return readStops(value, field.default, ({ color }, part) => (typeof color === 'string' && COLOR.test(color) ? { at: part('at'), color, alpha: part('alpha') } : null));
    case 'curve':
      return readStops(value, field.default, (_, part) => ({ at: part('at'), value: part('value') }));
    case 'select':
      return typeof value === 'string' && field.options.includes(value) ? value : field.default;
    case 'text':
    case 'image':
    case 'sound':
    case 'font':
      return typeof value === 'string' ? value : field.default;
  }
}

export function createDefaults(schema: ObjectSchema): JsonObject {
  return Object.fromEntries(Object.entries(schema.fields).map(([key, field]) => [key, normalizeField(field, undefined)]));
}

/** Read a field for display, falling back to its default. */
export function readField(schema: ObjectSchema, data: Json | undefined, key: string): Json {
  return normalizeField(schema.fields[key]!, isJsonObject(data) ? data[key] : undefined);
}

export function isFieldShown(schema: ObjectSchema, data: Json | undefined, key: string): boolean {
  return Object.entries(schema.fields[key]!.when ?? {}).every(([other, values]) => values.includes(String(readField(schema, data, other))));
}
