import type { Object3D } from 'three';
import type { Game } from './game';
import type { Input } from './input';

/** Extra details about a field for the Inspector. */
export interface FieldHint {
  readonly label?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  /** Turns a text field into a list to choose from. */
  readonly options?: readonly string[];
}

export interface ScriptClass<T extends Script = Script> {
  new (): T;
  readonly fields?: Readonly<Record<string, FieldHint>>;
}

/**
 * Behaviour of one object. Fields that have a value show in the Inspector.
 * The constructor also runs in the editor: use `start` for anything that needs the scene.
 */
export class Script {
  enabled = true;
  /** The object this script is on. */
  readonly object!: Object3D;
  readonly game!: Game;

  get input(): Input {
    return this.game.input;
  }

  /** Once, before the first update. Every script of the scene exists by then. */
  start(): void | Promise<void> {}

  /** Every frame. `dt` is the time since the last one, in seconds. */
  update(_dt: number): void {}

  /** Before every step of physics, always 1/60 second apart: for forces. May run several times a frame, or not at all. */
  fixedUpdate(_dt: number): void {}

  /** `other` started or stopped touching this object. One of the two has a Rigidbody. */
  onCollisionEnter(_other: Object3D): void {}
  onCollisionExit(_other: Object3D): void {}

  /** `other` came into or left a trigger; runs on both. One of the two has a Rigidbody or a Character Controller. */
  onTriggerEnter(_other: Object3D): void {}
  onTriggerExit(_other: Object3D): void {}

  /** When the object is removed or the game stops. */
  destroy(): void {}
}

/** Copy values from the scene file onto a script. Values of another type are ignored. */
export function assignFields(script: Script, values: Readonly<Record<string, unknown>>): void {
  const target = script as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(values)) {
    if (!Object.hasOwn(target, key)) continue;
    const current = target[key] as { isVector3?: boolean; isColor?: boolean; fromArray(v: unknown): void; set(v: unknown): void } | undefined;
    if (current?.isVector3) {
      if (Array.isArray(value)) current.fromArray(value);
    } else if (current?.isColor) {
      if (typeof value === 'string') current.set(value);
    } else if (Array.isArray(current)) {
      if (Array.isArray(value)) target[key] = [...value];
    } else if (typeof value === typeof current) target[key] = value;
  }
}
