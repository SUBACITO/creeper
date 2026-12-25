// Scene file format v1: a flat `objects` list where `path` encodes the hierarchy.
import { isJsonObject, type Json, type JsonObject } from '../../domain/json';
import { SceneError, createEntity, pathOf, type Entity, type EntityId, type EntityKind, type SceneDocument } from '../../domain/scene';
import type { Vec3 } from '../../domain/transform';

const ENTRY_KEYS = new Set([
  'name', 'path', 'isEmpty', 'static', 'staticSelfOnly', 'tag', 'layer', 'visible',
  'position', 'rotationDeg', 'scale', 'assetUrl', 'prefab', 'components',
]);
const SCENE_KEYS = new Set(['version', 'name', 'deleted', 'objects']);

function omit(source: JsonObject, keys: ReadonlySet<string>): JsonObject {
  return Object.fromEntries(Object.entries(source).filter(([key]) => !keys.has(key)));
}

function readVec3(value: Json | undefined, fallback: number): Vec3 {
  const list = Array.isArray(value) ? (value as readonly Json[]) : [];
  const at = (i: number) => (typeof list[i] === 'number' ? (list[i] as number) : fallback);
  return [at(0), at(1), at(2)];
}

function readText(value: Json | undefined, fallback: string): string {
  return typeof value === 'string' && value ? value : fallback;
}

function readEntry(entry: Json, index: number, id: EntityId): { entity: Entity; path: string } {
  if (!isJsonObject(entry) || typeof entry.name !== 'string' || !entry.name) {
    throw new SceneError(`Object #${index + 1} has no name`);
  }
  const assetUrl = typeof entry.assetUrl === 'string' ? entry.assetUrl : null;
  const prefab = typeof entry.prefab === 'string' && entry.prefab ? entry.prefab : null;
  const kind: EntityKind = entry.isEmpty === true || prefab ? 'group' : assetUrl ? 'model' : 'override';
  return {
    path: readText(entry.path, entry.name).replace(/^Scene\//, ''),
    entity: createEntity({
      id,
      kind,
      name: entry.name,
      assetUrl: prefab ? null : assetUrl,
      prefab,
      transform: {
        position: readVec3(entry.position, 0),
        rotation: readVec3(entry.rotationDeg, 0),
        scale: readVec3(entry.scale, 1),
      },
      visible: entry.visible !== false,
      isStatic: entry.static === true,
      staticSelfOnly: entry.staticSelfOnly === true,
      tag: readText(entry.tag, 'Untagged'),
      layer: readText(entry.layer, 'Default'),
      components: isJsonObject(entry.components) ? entry.components : {},
      extra: omit(entry, ENTRY_KEYS),
    }),
  };
}

export function parseScene(data: unknown, name: string, newId: () => EntityId): SceneDocument {
  if (!isJsonObject(data) || !Array.isArray(data.objects)) throw new SceneError(`"${name}" is not a scene file`);
  const entries = (data.objects as readonly Json[]).map((entry, i) => readEntry(entry, i, newId()));

  const idByPath = new Map<string, EntityId>();
  for (const { path, entity } of entries) if (!idByPath.has(path)) idByPath.set(path, entity.id);

  const entities = new Map<EntityId, Entity>();
  for (const { path, entity } of entries) {
    const parents = path.endsWith(`/${entity.name}`) ? path.slice(0, -entity.name.length - 1).split('/') : path.split('/').slice(0, -1);
    // Attach to the closest listed ancestor; nodes in between belong to a model
    let depth = parents.length;
    while (depth > 0 && !idByPath.has(parents.slice(0, depth).join('/'))) depth--;
    entities.set(entity.id, {
      ...entity,
      parentId: depth > 0 ? idByPath.get(parents.slice(0, depth).join('/'))! : null,
      attachPath: parents.slice(depth),
    });
  }

  return {
    name,
    version: typeof data.version === 'number' ? data.version : 1,
    entities,
    settings: omit(data, SCENE_KEYS),
    deletedPaths: Array.isArray(data.deleted) ? (data.deleted as readonly Json[]).filter((p) => typeof p === 'string') : [],
  };
}

function writeEntry(scene: SceneDocument, entity: Entity): JsonObject {
  const path = pathOf(scene, entity.id);
  const { originalPath, ...extra } = entity.extra;
  return {
    name: entity.name,
    ...(path !== entity.name ? { path } : {}),
    ...(originalPath !== undefined ? { originalPath } : {}),
    ...(entity.kind === 'group' ? { isEmpty: true } : {}),
    static: entity.isStatic,
    ...(entity.staticSelfOnly ? { staticSelfOnly: true } : {}),
    tag: entity.tag,
    layer: entity.layer,
    visible: entity.visible,
    position: entity.transform.position,
    rotationDeg: entity.transform.rotation,
    scale: entity.transform.scale,
    ...(entity.assetUrl ? { assetUrl: entity.assetUrl } : {}),
    ...(entity.prefab ? { prefab: entity.prefab } : {}),
    ...(Object.keys(entity.components).length ? { components: entity.components } : {}),
    ...extra,
  };
}

/** Entries keep their order, so a small change makes a small diff. */
export function serializeScene(scene: SceneDocument): JsonObject {
  return {
    version: scene.version,
    name: scene.name,
    ...(scene.deletedPaths.length ? { deleted: scene.deletedPaths } : {}),
    ...scene.settings,
    objects: [...scene.entities.values()].map((entity) => writeEntry(scene, entity)),
  };
}
