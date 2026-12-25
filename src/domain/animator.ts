import { isJsonObject, type Json, type JsonObject } from './json';
import type { ComponentSchema } from './schema';

export const ANIMATOR_COMPONENT = 'Animator';

/** The states are edited in the Animator panel; they are the field `controller`. */
export const ANIMATOR_SCHEMA: ComponentSchema = {
  label: 'Animator',
  fields: { enabled: { type: 'boolean', label: 'Enabled', default: true } },
};

export const ANY_STATE = '*';

export interface Parameter {
  readonly name: string;
  readonly type: 'number' | 'boolean' | 'trigger';
  readonly value: number | boolean;
}

export interface BlendClip { readonly clip: string; readonly at: number }

export interface AnimationState {
  readonly name: string;
  readonly clip: string;
  /** Mixes clips by the value of a number parameter, instead of playing `clip`. */
  readonly blend: { readonly parameter: string; readonly clips: readonly BlendClip[] } | null;
  readonly speed: number;
  readonly loop: boolean;
  /** Place in the panel. */
  readonly x: number;
  readonly y: number;
}

export const COMPARISONS = ['>', '<', '=', '!='] as const;
export interface Condition { readonly parameter: string; readonly is: (typeof COMPARISONS)[number]; readonly value: number | boolean }

export interface Transition {
  readonly from: string;
  readonly to: string;
  /** Seconds the two states are mixed. */
  readonly duration: number;
  /** Wait until the clip has played once. */
  readonly atEnd: boolean;
  readonly when: readonly Condition[];
}

/** States of an animated model and what leads from one to another. */
export interface Controller {
  readonly entry: string;
  readonly parameters: readonly Parameter[];
  readonly states: readonly AnimationState[];
  readonly transitions: readonly Transition[];
}

const list = (value: Json | undefined): JsonObject[] => (Array.isArray(value) ? (value as readonly Json[]).filter(isJsonObject) : []);
const text = (value: Json | undefined): string => (typeof value === 'string' ? value : '');
const number = (value: Json | undefined, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const amount = (value: Json | undefined): number | boolean => (typeof value === 'number' || typeof value === 'boolean' ? value : 0);

/** Read the controller of an Animator component; what is missing gets its default. */
export function readController(data: Json | undefined): Controller {
  const source = isJsonObject(data) && isJsonObject(data.controller) ? data.controller : {};
  const states = list(source.states).map((state, i): AnimationState => ({
    name: text(state.name) || `State ${i + 1}`,
    clip: text(state.clip),
    blend: isJsonObject(state.blend)
      ? { parameter: text(state.blend.parameter), clips: list(state.blend.clips).map((c) => ({ clip: text(c.clip), at: number(c.at, 0) })) }
      : null,
    speed: number(state.speed, 1),
    loop: state.loop !== false,
    x: number(state.x, 40 + (i % 4) * 170),
    y: number(state.y, 90 + Math.floor(i / 4) * 80),
  }));
  return {
    entry: states.some((s) => s.name === source.entry) ? text(source.entry) : states[0]?.name ?? '',
    parameters: list(source.parameters).map((p): Parameter => {
      const type = p.type === 'boolean' || p.type === 'trigger' ? p.type : 'number';
      return { name: text(p.name), type, value: type === 'number' ? number(p.value, 0) : p.value === true };
    }),
    states,
    transitions: list(source.transitions).map((t) => ({
      from: text(t.from), to: text(t.to), duration: number(t.duration, 0.2), atEnd: t.atEnd === true,
      when: list(t.when).map((c): Condition => ({
        parameter: text(c.parameter), is: COMPARISONS.find((is) => is === c.is) ?? '=', value: amount(c.value),
      })),
    })),
  };
}

export const writeController = (controller: Controller): Json => controller as unknown as Json;

/** A name nothing in the list has yet. */
export function freeName(wanted: string, taken: readonly { readonly name: string }[]): string {
  const base = wanted.trim().replaceAll(ANY_STATE, '') || 'New';
  let name = base;
  for (let n = 2; taken.some((other) => other.name === name); n++) name = `${base} ${n}`;
  return name;
}

const replace = <T>(items: readonly T[], index: number, change: Partial<T>): T[] => items.map((item, i) => (i === index ? { ...item, ...change } : item));

export function addState(controller: Controller, name: string, clip: string, x: number, y: number): Controller {
  const state: AnimationState = { name: freeName(name, controller.states), clip, blend: null, speed: 1, loop: true, x, y };
  return { ...controller, entry: controller.entry || state.name, states: [...controller.states, state] };
}

export function changeState(controller: Controller, name: string, change: Partial<AnimationState>): Controller {
  const index = controller.states.findIndex((s) => s.name === name);
  if (index < 0) return controller;
  if (change.name === undefined || change.name === name) return { ...controller, states: replace(controller.states, index, change) };
  const to = freeName(change.name, controller.states.filter((_, i) => i !== index));
  const renamed = (old: string) => (old === name ? to : old);
  return {
    ...controller,
    entry: renamed(controller.entry),
    states: replace(controller.states, index, { ...change, name: to }),
    transitions: controller.transitions.map((t) => ({ ...t, from: renamed(t.from), to: renamed(t.to) })),
  };
}

export function removeState(controller: Controller, name: string): Controller {
  const states = controller.states.filter((s) => s.name !== name);
  return {
    ...controller,
    states,
    entry: controller.entry === name ? states[0]?.name ?? '' : controller.entry,
    transitions: controller.transitions.filter((t) => t.from !== name && t.to !== name),
  };
}

/** A new transition waits for the end of the clip until it gets a condition. */
export function addTransition(controller: Controller, from: string, to: string): Controller {
  return { ...controller, transitions: [...controller.transitions, { from, to, duration: 0.2, atEnd: from !== ANY_STATE, when: [] }] };
}

export function changeTransition(controller: Controller, index: number, change: Partial<Transition>): Controller {
  return { ...controller, transitions: replace(controller.transitions, index, change) };
}

export function removeTransition(controller: Controller, index: number): Controller {
  return { ...controller, transitions: controller.transitions.filter((_, i) => i !== index) };
}

export function addParameter(controller: Controller, type: Parameter['type']): Controller {
  const name = freeName({ number: 'speed', boolean: 'grounded', trigger: 'jump' }[type], controller.parameters);
  return { ...controller, parameters: [...controller.parameters, { name, type, value: type === 'number' ? 0 : false }] };
}

export function changeParameter(controller: Controller, index: number, change: Partial<Pick<Parameter, 'name' | 'value'>>): Controller {
  const old = controller.parameters[index];
  if (!old) return controller;
  const name = change.name === undefined ? old.name : freeName(change.name, controller.parameters.filter((_, i) => i !== index));
  const renamed = (parameter: string) => (parameter === old.name ? name : parameter);
  return {
    ...controller,
    parameters: replace(controller.parameters, index, { ...change, name }),
    states: controller.states.map((s) => (s.blend ? { ...s, blend: { ...s.blend, parameter: renamed(s.blend.parameter) } } : s)),
    transitions: controller.transitions.map((t) => ({ ...t, when: t.when.map((c) => ({ ...c, parameter: renamed(c.parameter) })) })),
  };
}

export function removeParameter(controller: Controller, index: number): Controller {
  const name = controller.parameters[index]?.name;
  return {
    ...controller,
    parameters: controller.parameters.filter((_, i) => i !== index),
    states: controller.states.map((s) => (s.blend?.parameter === name ? { ...s, blend: { ...s.blend!, parameter: '' } } : s)),
    transitions: controller.transitions.map((t) => ({ ...t, when: t.when.filter((c) => c.parameter !== name) })),
  };
}

/** A condition that makes sense for a parameter. */
export function conditionOn({ name, type }: Parameter): Condition {
  return type === 'number' ? { parameter: name, is: '>', value: 0 } : { parameter: name, is: '=', value: true };
}

/** Why a transition can never happen, or null. */
export function problemOf({ atEnd, when }: Transition): string | null {
  return atEnd || when.length ? null : 'Needs a condition, or to wait for the end of the clip';
}
