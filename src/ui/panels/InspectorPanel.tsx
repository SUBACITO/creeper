import { CodeXml, Maximize, Package, RotateCcw, X } from 'lucide-react';
import { entityLook } from '../entityLook';
import { AddComponent } from '../components/AddComponent';
import { Vec3Field } from '../components/NumberField';
import { SchemaFields } from '../components/SchemaFields';
import { Section } from '../components/Section';
import { editPrefab } from '../flows';
import { openPanel } from '../openPanel';
import { useEditorState, useServices } from '../services';
import { isJsonObject } from '../../domain/json';
import { CAMERA_COMPONENT, POST_COMPONENT } from '../../domain/builtIn';
import { ANIMATOR_COMPONENT } from '../../domain/animator';
import { CINEMA_COMPONENT, DOLLY_TRACK_COMPONENT, readWaypoints, writeWaypoints } from '../../domain/cinema';
import { componentsOf } from '../../domain/prefab';
import { hasSize } from '../../domain/schema';
import { pathOf, type Entity, type EntityPatch } from '../../domain/scene';
import { isLaidOut } from '../../domain/ui';
import type { Transform } from '../../domain/transform';

const TRANSFORM_ROWS = [
  { key: 'position', label: 'Position', step: 0.1 },
  { key: 'rotation', label: 'Rotation', step: 1 },
  { key: 'scale', label: 'Scale', step: 0.01 },
] as const;

/** The value all entities share, or null. */
function shared<T>(entities: readonly Entity[], read: (entity: Entity) => T): T | null {
  const first = read(entities[0]!);
  return entities.every((e) => read(e) === first) ? first : null;
}

export function InspectorPanel() {
  const scene = useEditorState((s) => s.scene);
  const selection = useEditorState((s) => s.selection);
  const prefabs = useEditorState((s) => s.prefabs);
  const entities = selection.flatMap((id) => scene?.entities.get(id) ?? []);
  if (!scene || !entities.length) return <div className="panel"><p className="empty">Select an object to edit it.</p></div>;
  return (
    <div className="panel scroll">
      <Header entities={entities} path={entities.length === 1 ? pathOf(scene, entities[0]!.id) : null} />
      {!entities.every((e) => isLaidOut(componentsOf(e, prefabs))) && <TransformSection entities={entities} />}
      <Components entities={entities} />
    </div>
  );
}

function Checkbox({ label, value, onChange }: { label: string; value: boolean | null; onChange: (value: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={value ?? false} ref={(el) => { if (el) el.indeterminate = value === null; }} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

function Header({ entities, path }: { entities: readonly Entity[]; path: string | null }) {
  const { editor } = useServices();
  const project = useEditorState((s) => s.project)!;
  const single = entities.length === 1 ? entities[0]! : null;
  const Icon = single && entityLook(single).icon;
  const ids = entities.map((e) => e.id);
  const patch = (label: string, change: EntityPatch) => editor.patch(label, ids, change);
  const choice = (key: 'tag' | 'layer', label: string, options: readonly string[]) => {
    const value = shared(entities, (e) => e[key]);
    return (
      <label className="field">
        <span className="field-label">{label}</span>
        <select className="input" value={value ?? ''} onChange={(e) => patch(label, { [key]: e.target.value })}>
          {value === null && <option value="" disabled>Mixed</option>}
          {/* A scene may use a value the project does not list */}
          {[...new Set(value === null ? options : [...options, value])].map((option) => <option key={option}>{option}</option>)}
        </select>
      </label>
    );
  };
  return (
    <section className="object-header">
      <div className="object-title">
        {Icon && <Icon size={18} />}
        {single ? (
          <input
            key={`${single.id}:${single.name}`}
            className="input name"
            aria-label="Name"
            defaultValue={single.name}
            disabled={single.kind === 'override'}
            onBlur={(e) => { if (e.target.value.trim()) editor.rename(single.id, e.target.value); else e.target.value = single.name; }}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          />
        ) : <p className="multi">{entities.length} objects selected</p>}
      </div>
      {single && <p className="path" title={path ?? ''}>{entityLook(single).label} · {single.assetUrl ?? path}</p>}
      {single?.prefab && (
        <div className="prefab-bar">
          <Package size={15} /> <span title={single.prefab}>{single.prefab}</span>
          <button type="button" className="button" onClick={() => void editPrefab(editor, single.prefab!)}>Open</button>
          <button type="button" className="button" title="Make ordinary objects of it, which no longer follow the prefab" onClick={() => editor.unpackPrefabs([single.id])}>Unpack</button>
        </div>
      )}
      <div className="checks">
        <Checkbox label="Visible" value={shared(entities, (e) => e.visible)} onChange={(visible) => patch('Visibility', { visible })} />
        <Checkbox label="Static" value={shared(entities, (e) => e.isStatic)} onChange={(isStatic) => patch('Static', isStatic ? { isStatic } : { isStatic, staticSelfOnly: false })} />
        {entities.every((e) => e.isStatic) && (
          <Checkbox label="This object only" value={shared(entities, (e) => e.staticSelfOnly)} onChange={(staticSelfOnly) => patch('Static', { staticSelfOnly })} />
        )}
      </div>
      {choice('tag', 'Tag', project.tags)}
      {choice('layer', 'Layer', project.layers)}
    </section>
  );
}

function TransformSection({ entities }: { entities: readonly Entity[] }) {
  const { editor } = useServices();
  const live = useEditorState((s) => s.liveTransforms);
  const read = (entity: Entity): Transform => live?.get(entity.id) ?? entity.transform;
  return (
    <Section
      id="transform"
      title="Transform"
      actions={<button type="button" className="icon-button small" title="Reset transform" aria-label="Reset transform" onClick={() => editor.resetTransform()}><RotateCcw size={13} /></button>}
    >
      {TRANSFORM_ROWS.map(({ key, label, step }) => (
        <Vec3Field
          key={key}
          label={label}
          step={step}
          value={[0, 1, 2].map((axis) => shared(entities, (e) => read(e)[key][axis]!))}
          onChange={(axis, value, gesture) => editor.setTransformAxis(key, axis, value, gesture)}
        />
      ))}
    </Section>
  );
}

function Components({ entities }: { entities: readonly Entity[] }) {
  const { editor } = useServices();
  const project = useEditorState((s) => s.project)!;
  const scripts = useEditorState((s) => s.scripts);
  const prefabs = useEditorState((s) => s.prefabs);
  const primary = entities.at(-1)!;
  const components = componentsOf(primary, prefabs);
  const common = Object.keys(components).filter((type) => entities.every((e) => type in componentsOf(e, prefabs)));
  const available = Object.entries(project.components).filter(([type]) => !common.includes(type));
  return (
    <>
      {common.map((type) => {
        const schema = project.components[type];
        const data = components[type]!;
        // From the prefab: only the changes to it can be taken away
        const own = !primary.prefab || (type in primary.components && !(type in componentsOf({ ...primary, components: {} }, prefabs)));
        const script = scripts.find((s) => s.name === type);
        const toggle = schema?.fields.enabled?.type === 'boolean';
        return (
          <Section
            key={type}
            id={type}
            title={schema?.label ?? type}
            lead={toggle && (
              <input
                type="checkbox" title="Enabled" aria-label={`${schema.label} enabled`}
                checked={!isJsonObject(data) || data.enabled !== false} onChange={(e) => editor.setComponentField(type, 'enabled', e.target.checked)}
              />
            )}
            actions={(
              <span>
                {script && (
                  <button type="button" className="icon-button small" title="Edit script" aria-label={`Edit ${type}`} onClick={() => void editor.openScript(type)}><CodeXml size={14} /></button>
                )}
                {schema && hasSize(schema) && (
                  <button type="button" className="icon-button small" title="Fit to model" aria-label="Fit to model" onClick={() => editor.fitComponent(type)}><Maximize size={13} /></button>
                )}
                {own ? (
                  <button type="button" className="icon-button small" title="Remove component" aria-label={`Remove ${schema?.label ?? type}`} onClick={() => editor.removeComponent(type)}><X size={14} /></button>
                ) : (
                  <button type="button" className="icon-button small" title="Back to what the prefab has" aria-label={`Reset ${schema?.label ?? type} to the prefab`} disabled={!(type in primary.components)} onClick={() => editor.removeComponent(type)}><RotateCcw size={13} /></button>
                )}
              </span>
            )}
          >
            {script?.error && <p className="component-error">{script.error}</p>}
            {type === POST_COMPONENT && !(CAMERA_COMPONENT in components) && <p className="component-error">This works only on an object with a Camera.</p>}
            {type === ANIMATOR_COMPONENT && <button type="button" className="button wide" onClick={() => openPanel('animator')}>Edit states</button>}
            {type === CINEMA_COMPONENT && <button type="button" className="button wide" onClick={() => openPanel('cinema')}>Open Cinema Studio</button>}
            {type === DOLLY_TRACK_COMPONENT && (
              <DollyWaypointsEditor
                data={data}
                onChange={(waypoints, gesture) => editor.setComponentField(DOLLY_TRACK_COMPONENT, 'waypoints', writeWaypoints(waypoints), gesture)}
              />
            )}
            {schema
              ? <SchemaFields schema={schema} data={data} skip={toggle ? 'enabled' : undefined} onChange={(key, value, gesture) => editor.setComponentField(type, key, value, gesture)} />
              : <pre className="raw">{JSON.stringify(data, null, 2)}</pre>}
          </Section>
        );
      })}
      <AddComponent available={available} taken={[...Object.keys(project.components), ...scripts.map((script) => script.name)]} />
    </>
  );
}

function DollyWaypointsEditor({ data, onChange }: { data: unknown; onChange: (waypoints: [number, number, number][], gesture?: string) => void }) {
  const waypoints = readWaypoints(data as never);
  const update = (idx: number, axis: 0 | 1 | 2, val: number, gesture?: string) => {
    const next = waypoints.map((pt, i) => (i === idx ? pt.map((n, a) => (a === axis ? val : n)) as [number, number, number] : [...pt] as [number, number, number]));
    onChange(next, gesture);
  };
  const addPoint = () => {
    const last = waypoints.at(-1) ?? [0, 1.5, 0];
    onChange([...waypoints.map((p) => [...p] as [number, number, number]), [last[0] + 2, last[1], last[2]]]);
  };
  const removePoint = (idx: number) => {
    if (waypoints.length <= 2) return;
    onChange(waypoints.filter((_, i) => i !== idx).map((p) => [...p] as [number, number, number]));
  };
  return (
    <div className="dolly-waypoints">
      <div className="dolly-waypoints-head">
        <span>Waypoints ({waypoints.length})</span>
        <button type="button" className="button small" onClick={addPoint}>+ Point</button>
      </div>
      {waypoints.map((pt, idx) => (
        <div key={idx} className="dolly-waypoint-row">
          <Vec3Field
            label={`P${idx + 1}`}
            step={0.25}
            value={[pt[0], pt[1], pt[2]]}
            onChange={(axis, val, gesture) => update(idx, axis, val, gesture)}
          />
          {waypoints.length > 2 && (
            <button type="button" className="icon-button small" title="Remove waypoint" onClick={() => removePoint(idx)}><X size={12} /></button>
          )}
        </div>
      ))}
    </div>
  );
}
