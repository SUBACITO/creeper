import type { Json, JsonObject } from './json';
import {
  IDENTITY, fromMatrix, invert, multiply, normalizeTransform, toMatrix, transformsEqual,
  type Matrix, type Transform,
} from './transform';

export type EntityId = string;

/**
 * - `group`: an empty object that holds others
 * - `model`: an instance of a model file
 * - `override`: changes to a node the scene file does not own (inside a model, or built by the game)
 */
export type EntityKind = 'group' | 'model' | 'override';

export interface Entity {
  readonly id: EntityId;
  readonly kind: EntityKind;
  readonly name: string;
  readonly parentId: EntityId | null;
  /** Names of the nodes between the parent entity and this one, when they are not entities themselves. */
  readonly attachPath: readonly string[];
  readonly assetUrl: string | null;
  /** Name of the prefab a group is an instance of. Its components are only the fields it changes. */
  readonly prefab: string | null;
  readonly transform: Transform;
  readonly visible: boolean;
  readonly isStatic: boolean;
  /** Static applies to this object only, not to its children. */
  readonly staticSelfOnly: boolean;
  readonly tag: string;
  readonly layer: string;
  readonly components: Readonly<Record<string, Json>>;
  /** Fields of the scene file this editor does not know; written back untouched. */
  readonly extra: JsonObject;
}

export interface SceneDocument {
  readonly name: string;
  /** The file is a prefab, not a scene. */
  readonly prefab?: boolean;
  readonly version: number;
  readonly entities: ReadonlyMap<EntityId, Entity>;
  /** Scene-level settings such as `sky`, by name. */
  readonly settings: JsonObject;
  /** Paths of game-built nodes that the scene removes. */
  readonly deletedPaths: readonly string[];
}

export class SceneError extends Error {}

export function createEntity(values: Pick<Entity, 'id' | 'kind' | 'name'> & Partial<Entity>): Entity {
  return {
    parentId: null,
    attachPath: [],
    assetUrl: null,
    prefab: null,
    transform: IDENTITY,
    visible: true,
    isStatic: false,
    staticSelfOnly: false,
    tag: 'Untagged',
    layer: 'Default',
    components: {},
    extra: {},
    ...values,
  };
}

// --- Queries ---------------------------------------------------------------

const childIndexes = new WeakMap<SceneDocument, Map<EntityId | null, Entity[]>>();

export function childrenOf(scene: SceneDocument, parentId: EntityId | null): readonly Entity[] {
  let index = childIndexes.get(scene);
  if (!index) {
    index = new Map();
    for (const entity of scene.entities.values()) {
      const siblings = index.get(entity.parentId);
      if (siblings) siblings.push(entity);
      else index.set(entity.parentId, [entity]);
    }
    childIndexes.set(scene, index);
  }
  return index.get(parentId) ?? [];
}

export function ancestorsOf(scene: SceneDocument, id: EntityId): Entity[] {
  const out: Entity[] = [];
  let current = scene.entities.get(id);
  while (current?.parentId) {
    current = scene.entities.get(current.parentId);
    if (current) out.push(current);
  }
  return out;
}

/** The entity followed by everything below it, parents first. */
export function subtreeOf(scene: SceneDocument, id: EntityId): Entity[] {
  const root = scene.entities.get(id);
  if (!root) return [];
  const out = [root];
  for (let i = 0; i < out.length; i++) out.push(...childrenOf(scene, out[i]!.id));
  return out;
}

/** Drop ids that are missing or already covered by a selected ancestor. */
export function topmost(scene: SceneDocument, ids: Iterable<EntityId>): EntityId[] {
  const set = new Set(ids);
  return [...set].filter((id) => scene.entities.has(id) && !ancestorsOf(scene, id).some((a) => set.has(a.id)));
}

export function pathOf(scene: SceneDocument, id: EntityId): string {
  const entity = scene.entities.get(id);
  if (!entity) throw new SceneError('Object no longer exists');
  const own = [...entity.attachPath, entity.name].join('/');
  return entity.parentId ? `${pathOf(scene, entity.parentId)}/${own}` : own;
}

function worldMatrix(scene: SceneDocument, id: EntityId | null): Matrix {
  if (!id) return toMatrix(IDENTITY);
  const chain = [scene.entities.get(id)!, ...ancestorsOf(scene, id)];
  return chain.reduceRight<Matrix>((world, entity) => multiply(world, toMatrix(entity.transform)), toMatrix(IDENTITY));
}

/** Names are path segments in scene files, so siblings must differ and `/` is not allowed. */
export function uniqueName(scene: SceneDocument, parentId: EntityId | null, wanted: string, selfId?: EntityId): string {
  const base = wanted.trim().replaceAll('/', '_') || 'Object';
  const taken = new Set(
    childrenOf(scene, parentId).filter((e) => e.id !== selfId && e.attachPath.length === 0).map((e) => e.name),
  );
  if (!taken.has(base)) return base;
  const stem = base.replace(/_\d+$/, '');
  let n = 1;
  while (taken.has(`${stem}_${n}`)) n++;
  return `${stem}_${n}`;
}

/** Paths used by more than one entity: the game would apply only one of them. */
export function duplicatePaths(scene: SceneDocument): string[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const id of scene.entities.keys()) {
    const path = pathOf(scene, id);
    if (seen.has(path)) duplicates.add(path);
    seen.add(path);
  }
  return [...duplicates];
}

// --- Changes: each returns a new document, or the same one when nothing changed ---

function requireEntity(scene: SceneDocument, id: EntityId): Entity {
  const entity = scene.entities.get(id);
  if (!entity) throw new SceneError('Object no longer exists');
  return entity;
}

function withEntities(scene: SceneDocument, changed: Iterable<Entity>): SceneDocument {
  const entities = new Map(scene.entities);
  for (const entity of changed) entities.set(entity.id, entity);
  return { ...scene, entities };
}

export type EntityPatch = Partial<Pick<Entity, 'visible' | 'isStatic' | 'staticSelfOnly' | 'tag' | 'layer' | 'components'>>;

export function patchEntities(scene: SceneDocument, ids: Iterable<EntityId>, patch: EntityPatch): SceneDocument {
  const changed = [...ids].map((id) => requireEntity(scene, id)).filter((entity) =>
    (Object.keys(patch) as (keyof EntityPatch)[]).some((key) => entity[key] !== patch[key]));
  return changed.length ? withEntities(scene, changed.map((entity) => ({ ...entity, ...patch }))) : scene;
}

export function setTransforms(scene: SceneDocument, transforms: ReadonlyMap<EntityId, Transform>): SceneDocument {
  const changed: Entity[] = [];
  for (const [id, next] of transforms) {
    const entity = requireEntity(scene, id);
    const transform = normalizeTransform(next);
    if (!transformsEqual(entity.transform, transform)) changed.push({ ...entity, transform });
  }
  return changed.length ? withEntities(scene, changed) : scene;
}

export function renameEntity(scene: SceneDocument, id: EntityId, wanted: string): SceneDocument {
  const entity = requireEntity(scene, id);
  if (entity.kind === 'override') throw new SceneError('This name comes from the model or the game and cannot be changed');
  const name = uniqueName(scene, entity.parentId, wanted, id);
  return name === entity.name ? scene : withEntities(scene, [{ ...entity, name }]);
}

export function addEntity(scene: SceneDocument, entity: Entity): SceneDocument {
  if (scene.entities.has(entity.id)) throw new SceneError(`Duplicate object id ${entity.id}`);
  if (entity.parentId) {
    const parent = requireEntity(scene, entity.parentId);
    if (parent.kind === 'override' && entity.kind !== 'override') throw new SceneError('Objects cannot be placed inside a model node');
    if (parent.prefab) throw new SceneError(`Open the prefab ${parent.prefab} to put something inside it`);
  }
  const name = entity.kind === 'override' ? entity.name : uniqueName(scene, entity.parentId, entity.name);
  return withEntities(scene, [{ ...entity, name }]);
}

export function removeEntities(scene: SceneDocument, ids: Iterable<EntityId>): SceneDocument {
  const doomed = new Set([...ids].flatMap((id) => subtreeOf(scene, id).map((e) => e.id)));
  if (doomed.size === 0) return scene;
  return { ...scene, entities: new Map([...scene.entities].filter(([id]) => !doomed.has(id))) };
}

export function canReparent(scene: SceneDocument, id: EntityId, parentId: EntityId | null): boolean {
  const entity = scene.entities.get(id);
  if (!entity || entity.kind === 'override' || id === parentId) return false;
  if (ancestorsOf(scene, id).some((a) => a.kind === 'override')) return false;
  if (parentId === null) return true;
  const parent = scene.entities.get(parentId);
  if (!parent) return false;
  return [parent, ...ancestorsOf(scene, parentId)].every((a) => a.kind !== 'override' && !a.prefab && a.id !== id);
}

/** Move entities under another parent without moving them in the world. */
export function reparentEntities(scene: SceneDocument, ids: Iterable<EntityId>, parentId: EntityId | null): SceneDocument {
  let next = scene;
  for (const id of topmost(scene, ids)) {
    const entity = requireEntity(next, id);
    if (entity.parentId === parentId && entity.attachPath.length === 0) continue;
    if (!canReparent(next, id, parentId)) throw new SceneError(`"${entity.name}" cannot be moved there`);
    const local = multiply(invert(worldMatrix(next, parentId)), worldMatrix(next, id));
    next = withEntities(next, [{
      ...entity,
      parentId,
      attachPath: [],
      name: uniqueName(next, parentId, entity.name, id),
      transform: normalizeTransform(fromMatrix(local)),
    }]);
  }
  return next;
}

/** Copy a subtree out of a document so it can be inserted again (duplicate, copy/paste). */
export function insertCopy(
  scene: SceneDocument, subtree: readonly Entity[], parentId: EntityId | null, newId: () => EntityId,
): { scene: SceneDocument; rootId: EntityId } {
  const root = subtree[0];
  if (!root) throw new SceneError('Nothing to copy');
  if (root.kind === 'override') throw new SceneError('Model nodes cannot be copied on their own');
  const ids = new Map(subtree.map((entity) => [entity.id, newId()]));
  let next = scene;
  for (const entity of subtree) {
    const isRoot = entity === root;
    next = addEntity(next, {
      ...entity,
      id: ids.get(entity.id)!,
      parentId: isRoot ? parentId : ids.get(entity.parentId!)!,
      attachPath: isRoot ? [] : entity.attachPath,
    });
  }
  return { scene: next, rootId: ids.get(root.id)! };
}

export function setComponent(scene: SceneDocument, ids: Iterable<EntityId>, type: string, data: Json): SceneDocument {
  return withEntities(scene, [...ids].map((id) => {
    const entity = requireEntity(scene, id);
    return { ...entity, components: { ...entity.components, [type]: data } };
  }));
}

export function removeComponent(scene: SceneDocument, ids: Iterable<EntityId>, type: string): SceneDocument {
  const changed = [...ids].map((id) => requireEntity(scene, id)).filter((entity) => type in entity.components);
  if (!changed.length) return scene;
  return withEntities(scene, changed.map((entity) => {
    const { [type]: _removed, ...components } = entity.components;
    return { ...entity, components };
  }));
}

export function setSetting(scene: SceneDocument, key: string, value: Json): SceneDocument {
  return { ...scene, settings: { ...scene.settings, [key]: value } };
}
