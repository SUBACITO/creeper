import type { SceneData, SceneEntry } from './game';

/** Prefab files by name. Each has one object at the top; the others are inside it. */
export type Prefabs = Readonly<Record<string, SceneData>>;

const pathOf = (entry: SceneEntry) => (entry.path || entry.name).replace(/^Scene\//, '');
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

type Components = Readonly<Record<string, unknown>>;

/** Components of a prefab with the fields one instance changes. */
export function mergeComponents(base: Components = {}, own: Components = {}): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...base };
  for (const [type, data] of Object.entries(own)) {
    const under = base[type];
    merged[type] = isObject(under) && isObject(data) ? { ...under, ...data } : data;
  }
  return merged;
}

/** Replace every instance of a prefab by the objects in the prefab's file. */
export function expandPrefabs(data: SceneData, prefabs: Prefabs, onError: (message: string) => void, inside: readonly string[] = []): SceneData {
  if (!data.objects.some((entry) => entry.prefab)) return data;
  const deleted = [...data.deleted ?? []];
  const objects = data.objects.flatMap((entry): SceneEntry[] => {
    const { prefab: name, ...own } = entry;
    if (!name) return [entry];
    const source = Object.hasOwn(prefabs, name) ? prefabs[name] : undefined;
    if (!source || inside.includes(name)) {
      onError(source ? `The prefab ${name} contains itself` : `Prefab not found: ${name}`);
      return [own];
    }
    const content = expandPrefabs(source, prefabs, onError, [...inside, name]);
    const root = content.objects.find((other) => pathOf(other) === other.name);
    if (!root) return [own];
    const path = pathOf(entry);
    const moved = (old: string) => (old.startsWith(`${root.name}/`) ? path + old.slice(root.name.length) : null);
    deleted.push(...(content.deleted ?? []).flatMap((old) => moved(old) ?? []));
    return [
      {
        ...root,
        ...own,
        path,
        isEmpty: root.isEmpty,
        assetUrl: root.assetUrl,
        tag: own.tag && own.tag !== 'Untagged' ? own.tag : root.tag,
        layer: own.layer && own.layer !== 'Default' ? own.layer : root.layer,
        ...(own.static || !root.static ? {} : { static: true, staticSelfOnly: root.staticSelfOnly }),
        components: mergeComponents(root.components, own.components),
      },
      ...content.objects.flatMap((other) => {
        const to = other === root ? null : moved(pathOf(other));
        return to === null ? [] : [{ ...other, path: to }];
      }),
    ];
  });
  return { ...data, objects, deleted };
}
