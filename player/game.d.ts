/** Written by `server/build.ts` for the game being built. */
declare module 'virtual:creeper-game' {
  import type { ScriptClass } from 'creeper';
  import type { Object3D } from 'three';
  import type { ObjectSchema } from '../src/domain/schema';

  export const config: {
    readonly name: string;
    readonly start: string;
    /** How scene files spell the folder of the models. */
    readonly assetsUrl: string;
    readonly sky: ObjectSchema | null;
  };
  export const scripts: Readonly<Record<string, ScriptClass>>;
  /** Objects the project builds in code, by component. */
  export const previews: Readonly<Record<string, () => Promise<Object3D | { group?: Object3D }>>>;
}
