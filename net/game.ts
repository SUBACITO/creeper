// What the server knows of a game: its server scripts, scenes and prefabs, and not what players say about them.
import { MathUtils, Object3D, Quaternion, Vector3 } from 'three';
import type { SceneData, SceneEntry } from '../runtime/game';
import { NETWORK_ANIMATOR, NETWORK_MANAGER, NETWORK_OBJECT, NETWORK_TRANSFORM, readManager, type ManagerSettings } from '../runtime/net';
import { expandPrefabs } from '../runtime/prefab';
import type { ServerClass } from '../runtime/server';
import type { Store } from './store';

export interface NetScene {
  /** The Network Manager, and where it stands. */
  readonly manager: (ManagerSettings & { readonly position: readonly number[]; readonly quaternion: readonly number[] }) | null;
  /** Objects of the scene that all players share. */
  readonly objects: readonly { readonly path: string; readonly t: readonly number[] }[];
}

export interface NetGame {
  readonly name: string;
  /** What is kept of it: accounts, players and what server scripts store. */
  readonly store: Store;
  readonly scripts: readonly ServerClass[];
  readonly start: string;
  readonly scenes: ReadonlyMap<string, NetScene>;
  /** Scale of the object at the top, by name. */
  readonly prefabs: ReadonlyMap<string, readonly number[]>;
}

/** A game as it is on disk. */
export interface GameFiles {
  readonly name: string;
  readonly start: string;
  readonly scenes: Readonly<Record<string, SceneData>>;
  readonly prefabs: Readonly<Record<string, SceneData>>;
}

const pathOf = (entry: SceneEntry) => (entry.path || entry.name).replace(/^Scene\//, '');

export function readScene(data: SceneData, prefabs: Readonly<Record<string, SceneData>>): NetScene {
  const { objects, deleted = [] } = expandPrefabs(data, prefabs, () => {});
  const nodes = new Map<string, Object3D>();
  const present = objects.filter((entry) => !deleted.includes(pathOf(entry)));
  for (const entry of present) {
    const node = new Object3D();
    node.position.fromArray(entry.position ?? [0, 0, 0]);
    const [x, y, z] = (entry.rotationDeg ?? [0, 0, 0]).map(MathUtils.degToRad) as [number, number, number];
    node.rotation.set(x, y, z, 'XYZ');
    node.scale.fromArray(entry.scale ?? [1, 1, 1]);
    nodes.set(pathOf(entry), node);
  }
  for (const [at, node] of nodes) nodes.get(at.slice(0, Math.max(0, at.lastIndexOf('/'))))?.add(node);

  let manager: NetScene['manager'] = null;
  const shared: { path: string; t: number[] }[] = [];
  for (const entry of present) {
    const components = entry.components ?? {};
    const node = nodes.get(pathOf(entry))!;
    if (NETWORK_MANAGER in components) {
      const settings = readManager(components[NETWORK_MANAGER]);
      if (settings.enabled) {
        manager = { ...settings, position: node.getWorldPosition(new Vector3()).toArray(), quaternion: node.getWorldQuaternion(new Quaternion()).toArray() };
      }
    }
    if ([NETWORK_OBJECT, NETWORK_TRANSFORM, NETWORK_ANIMATOR].some((type) => type in components)) {
      shared.push({ path: pathOf(entry), t: [...node.position.toArray(), ...node.quaternion.toArray(), ...node.scale.toArray()] });
    }
  }
  return { manager, objects: shared };
}

export function makeNetGame({ name, start, scenes, prefabs }: GameFiles, scripts: readonly ServerClass[], store: Store): NetGame {
  return {
    name, start, scripts, store,
    scenes: new Map(Object.entries(scenes).map(([scene, data]) => [scene, readScene(data, prefabs)])),
    prefabs: new Map(Object.entries(prefabs).map(([prefab, { objects }]) => [prefab, objects.find((entry) => pathOf(entry) === entry.name)?.scale ?? [1, 1, 1]])),
  };
}
