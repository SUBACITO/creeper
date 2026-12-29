import { isJsonObject, type Json, type JsonObject } from './json';

interface FieldBase {
  readonly label: string;
  /** Shown only while other fields have one of these values. */
  readonly when?: Readonly<Record<string, readonly string[]>>;
}

export type FieldSchema =
  | (FieldBase & { readonly type: 'boolean'; readonly default: boolean })
  | (FieldBase & { readonly type: 'number'; readonly default: number; readonly min?: number; readonly max?: number; readonly step?: number })
  | (FieldBase & { readonly type: 'vec3'; readonly default: readonly [number, number, number]; readonly min?: number; readonly step?: number })
  | (FieldBase & { readonly type: 'text'; readonly default: string })
  /** URL of a picture of the project; empty for none. */
  | (FieldBase & { readonly type: 'image'; readonly default: string })
  /** URL of a sound of the project; empty for none. */
  | (FieldBase & { readonly type: 'sound'; readonly default: string })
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
   * `capsule` also `height`, `camera` reads `fov`, `dolly` reads `waypoints`, `probe` reads `center` and `size`, and `light` what a Light has.
   */
  readonly gizmo?: 'box' | 'sphere' | 'capsule' | 'marker' | 'camera' | 'light' | 'dolly' | 'probe';
  /** Made from a script file of the project. */
  readonly script?: boolean;
}

/** Whether the component has a size that can follow the model. */
export const hasSize = ({ gizmo }: ComponentSchema): boolean => gizmo === 'box' || gizmo === 'sphere' || gizmo === 'capsule';

function clamp(value: number, min = -Infinity, max = Infinity): number {
  return Math.min(max, Math.max(min, value));
}

export function normalizeField(field: FieldSchema, value: Json | undefined): Json {
  switch (field.type) {
    case 'boolean':
      return typeof value === 'boolean' ? value : field.default;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? clamp(value, field.min, field.max) : field.default;
    case 'vec3':
      return field.default.map((fallback, i) => {
        const n = Array.isArray(value) ? (value as readonly Json[])[i] : undefined;
        return typeof n === 'number' && Number.isFinite(n) ? clamp(n, field.min) : fallback;
      });
    case 'color':
      return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : field.default;
    case 'select':
      return typeof value === 'string' && field.options.includes(value) ? value : field.default;
    case 'text':
    case 'image':
    case 'sound':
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
