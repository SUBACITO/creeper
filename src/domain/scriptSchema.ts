import type { ComponentSchema, FieldSchema } from './schema';

const HINTS = ['label', 'min', 'max', 'step'] as const;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** `moveSpeed` -> `Move speed` */
function labelOf(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replaceAll('_', ' ').trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function describeField(key: string, value: unknown, hint: Record<string, unknown>): FieldSchema | null {
  const extra = Object.fromEntries(HINTS.flatMap((name) => (hint[name] === undefined ? [] : [[name, hint[name]]])));
  const base = { label: labelOf(key), ...extra };
  if (typeof value === 'boolean') return { ...base, type: 'boolean', default: value };
  if (typeof value === 'number') {
    return Number.isFinite(value) ? { step: Math.abs(value) >= 10 ? 1 : 0.1, ...base, type: 'number', default: value } : null;
  }
  if (typeof value === 'string') {
    const options = Array.isArray(hint.options) ? hint.options.map(String) : [];
    if (options.length) return { ...base, type: 'select', options, default: options.includes(value) ? value : options[0]! };
    return { ...base, type: /^#[0-9a-f]{6}$/i.test(value) ? 'color' : 'text', default: value };
  }
  if (!isObject(value)) return null;
  if (value.isColor && typeof value.getHexString === 'function') return { ...base, type: 'color', default: `#${value.getHexString()}` };
  const numbers = value.isVector3 ? [value.x, value.y, value.z] : value;
  if (Array.isArray(numbers) && numbers.length === 3 && numbers.every((n) => Number.isFinite(n))) {
    return { step: 0.1, ...base, type: 'vec3', default: numbers as [number, number, number] };
  }
  return null;
}

/** Describe a script from a fresh instance: every field with a value the Inspector can edit becomes a form field. */
export function describeScript(name: string, instance: object, hints: unknown): ComponentSchema {
  const hintOf = (key: string) => (isObject(hints) && isObject(hints[key]) ? hints[key] : {});
  const fields = Object.entries(instance).flatMap(([key, value]) => {
    const field = key.startsWith('_') ? null : describeField(key, value, hintOf(key));
    return field ? [[key, field] as const] : [];
  });
  return { label: labelOf(name), fields: Object.fromEntries(fields), script: true };
}

/** `player jump` becomes `PlayerJump`; null when nothing usable is left. */
export function scriptNameFrom(text: string): string | null {
  const name = text.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .split(/[^A-Za-z0-9_]+/).filter(Boolean).map((word) => word[0]!.toUpperCase() + word.slice(1)).join('');
  return /^[A-Z]/.test(name) && name !== 'Script' ? name : null;
}
