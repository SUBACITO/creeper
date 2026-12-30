import { isJsonObject } from './json';
import { SceneError, addEntity, childrenOf, pathOf, removeEntities, subtreeOf, type Entity, type EntityId, type SceneDocument } from './scene';

/** The prefabs of a project, by name. A prefab is a scene with one object at the top. */
export type Prefabs = ReadonlyMap<string, SceneDocument>;

export const rootOf = (prefab: SceneDocument): Entity | null => childrenOf(prefab, null)[0] ?? null;

/** Objects inside an instance have the id of the instance, a slash, and their id in the prefab. */
export const instanceIdOf = (id: EntityId): EntityId => id.split('/')[0]!;

function merge(base: Entity['components'], own: Entity['components']): Entity['components'] {
  const merged = { ...base };
  for (const [type, data] of Object.entries(own)) {
    const under = base[type];
    merged[type] = isJsonObject(under) && isJsonObject(data) ? { ...under, ...data } : data;
  }
  return merged;
}

/** The top object of the prefab with what the instance changes, the way the game sees it. */
function applyTo(root: Entity, instance: Entity): Entity {
  return {
    ...instance,
    kind: root.kind,
    assetUrl: root.assetUrl,
    prefab: null,
    tag: instance.tag !== 'Untagged' ? instance.tag : root.tag,
    layer: instance.layer !== 'Default' ? instance.layer : root.layer,
    ...(instance.isStatic || !root.isStatic ? {} : { isStatic: true, staticSelfOnly: root.staticSelfOnly }),
    components: merge(root.components, instance.components),
  };
}

function flatten(prefab: SceneDocument, prefabs: Prefabs, inside: readonly string[]): SceneDocument {
  if (![...prefab.entities.values()].some((e) => e.prefab)) return prefab;
  const entities = new Map<EntityId, Entity>();
  for (const entity of prefab.entities.values()) for (const part of partsOf(entity, prefabs, inside)) entities.set(part.id, part);
  return { ...prefab, entities };
}

/** What an instance stands for, itself first. Only the entity without a prefab when that is missing or contains itself. */
function partsOf(entity: Entity, prefabs: Prefabs, inside: readonly string[] = []): readonly Entity[] {
  if (!entity.prefab) return [entity];
  const source = inside.includes(entity.prefab) ? undefined : prefabs.get(entity.prefab);
  const content = source && flatten(source, prefabs, [...inside, entity.prefab]);
  const root = content && rootOf(content);
  if (!content || !root) return [{ ...entity, prefab: null }];
  const idOf = (id: EntityId) => (id === root.id ? entity.id : `${entity.id}/${id}`);
  return subtreeOf(content, root.id).map((part) =>
    (part === root ? applyTo(root, entity) : { ...part, id: idOf(part.id), parentId: idOf(part.parentId!) }));
}

const known = new WeakMap<Entity, { prefabs: Prefabs; parts: readonly Entity[] }>();

/** The scene with the content of its prefabs. Objects that did not change stay the same objects. */
export function expandPrefabs(scene: SceneDocument, prefabs: Prefabs): SceneDocument {
  if (![...scene.entities.values()].some((e) => e.prefab)) return scene;
  const entities = new Map<EntityId, Entity>();
  for (const entity of scene.entities.values()) {
    let found = known.get(entity);
    if (found?.prefabs !== prefabs) known.set(entity, found = { prefabs, parts: partsOf(entity, prefabs) });
    for (const part of found.parts) entities.set(part.id, part);
  }
  return { ...scene, entities };
}

/** Components of an object; those of an instance include what its prefab has. */
export function componentsOf(entity: Entity, prefabs: Prefabs): Entity['components'] {
  return partsOf(entity, prefabs)[0]!.components;
}

/** Whether a prefab uses another one, or is it. */
export function contains(prefabs: Prefabs, name: string, wanted: string, seen = new Set<string>()): boolean {
  if (name === wanted) return true;
  if (seen.has(name)) return false;
  seen.add(name);
  return [...prefabs.get(name)?.entities.values() ?? []].some((e) => e.prefab !== null && contains(prefabs, e.prefab, wanted, seen));
}

/** Make a prefab of an object and everything inside it. */
export function extractPrefab(scene: SceneDocument, id: EntityId, name: string): SceneDocument {
  const [root, ...rest] = subtreeOf(scene, id);
  if (!root) throw new SceneError('Object no longer exists');
  if (root.kind === 'override') throw new SceneError('A part of a model cannot be a prefab on its own');
  if (root.prefab) throw new SceneError(`"${root.name}" is already an instance of ${root.prefab}`);
  const path = `${pathOf(scene, id)}/`;
  const deletedPaths = scene.deletedPaths.filter((old) => old.startsWith(path)).map((old) => `${name}/${old.slice(path.length)}`);
  const top: Entity = { ...root, name, parentId: null, attachPath: [], transform: { ...root.transform, position: [0, 0, 0] } };
  return { name, version: scene.version, prefab: true, settings: {}, deletedPaths, entities: new Map([top, ...rest].map((e) => [e.id, e])) };
}

/** Put an instance in the place of the object a prefab was made of. */
export function replaceByInstance(scene: SceneDocument, id: EntityId, prefab: string): SceneDocument {
  const entity = scene.entities.get(id);
  if (!entity) return scene;
  const without = removeEntities(scene, childrenOf(scene, id).map((e) => e.id));
  const instance: Entity = { ...entity, kind: 'group', assetUrl: null, prefab, components: {}, tag: 'Untagged', layer: 'Default', extra: {} };
  const path = `${pathOf(scene, id)}/`;
  return { ...without, deletedPaths: scene.deletedPaths.filter((old) => !old.startsWith(path)), entities: new Map([...without.entities].map(([key, e]) => [key, key === id ? instance : e])) };
}

/** Turn an instance into ordinary objects. Instances inside it stay instances. */
export function unpackInstance(scene: SceneDocument, id: EntityId, prefabs: Prefabs, newId: () => EntityId): SceneDocument {
  const entity = scene.entities.get(id);
  const source = entity?.prefab ? prefabs.get(entity.prefab) : undefined;
  const root = source && rootOf(source);
  if (!entity || !source || !root) return scene;
  // An instance at the top of the prefab stays one, with the changes of both
  const top: Entity = root.prefab
    ? { ...entity, prefab: root.prefab, components: merge(root.components, entity.components) }
    : applyTo(root, entity);
  const inside = `${root.name}/`;
  const deletedPaths = [...scene.deletedPaths, ...source.deletedPaths.filter((old) => old.startsWith(inside)).map((old) => `${pathOf(scene, id)}/${old.slice(inside.length)}`)];
  let next: SceneDocument = { ...scene, deletedPaths, entities: new Map([...scene.entities].map(([key, e]) => [key, key === id ? top : e])) };
  const place = (parent: EntityId, target: EntityId) => {
    for (const child of childrenOf(source, parent)) {
      const copy = newId();
      next = addEntity(next, { ...child, id: copy, parentId: target });
      place(child.id, copy);
    }
  };
  place(root.id, id);
  return next;
}
