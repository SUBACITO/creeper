import { CodeXml, Maximize, RotateCcw, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { entityLook } from '../entityLook';
import { AddComponent } from '../components/AddComponent';
import { Vec3Field } from '../components/NumberField';
import { SchemaFields } from '../components/SchemaFields';
import { useEditorState, useServices } from '../services';
import { isJsonObject } from '../../domain/json';
import { hasSize } from '../../domain/schema';
import { pathOf, type Entity, type EntityPatch } from '../../domain/scene';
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
  const entities = selection.flatMap((id) => scene?.entities.get(id) ?? []);
  if (!scene || !entities.length) return <div className="panel"><p className="empty">Select an object to edit it.</p></div>;
  return (
    <div className="panel scroll">
      <Header entities={entities} path={entities.length === 1 ? pathOf(scene, entities[0]!.id) : null} />
      <TransformSection entities={entities} />
      <Components entities={entities} />
    </div>
  );
}

function Section({ title, actions, children }: { title: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <section className="section">
      <header><h3>{title}</h3>{actions}</header>
      {children}
    </section>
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
    <section className="section">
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
      {single && <p className="path" title={path ?? ''}>{entityLook(single).label} · {single.assetUrl ?? path}</p>}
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
  const primary = entities.at(-1)!;
  const common = Object.keys(primary.components).filter((type) => entities.every((e) => type in e.components));
  const available = Object.entries(project.components).filter(([type]) => !common.includes(type));
  return (
    <>
      {common.map((type) => {
        const schema = project.components[type];
        const data = primary.components[type]!;
        const script = scripts.find((s) => s.name === type);
        const toggle = schema?.fields.enabled?.type === 'boolean';
        return (
          <Section
            key={type}
            title={toggle ? (
              <label className="check">
                <input type="checkbox" checked={!isJsonObject(data) || data.enabled !== false} onChange={(e) => editor.setComponentField(type, 'enabled', e.target.checked)} />
                {schema.label}
              </label>
            ) : schema?.label ?? type}
            actions={(
              <span>
                {script && (
                  <button type="button" className="icon-button small" title="Edit script" aria-label={`Edit ${type}`} onClick={() => void editor.openScript(type)}><CodeXml size={14} /></button>
                )}
                {schema && hasSize(schema) && (
                  <button type="button" className="icon-button small" title="Fit to model" aria-label="Fit to model" onClick={() => editor.fitComponent(type)}><Maximize size={13} /></button>
                )}
                <button type="button" className="icon-button small" title="Remove component" aria-label={`Remove ${schema?.label ?? type}`} onClick={() => editor.removeComponent(type)}><X size={14} /></button>
              </span>
            )}
          >
            {script?.error && <p className="component-error">{script.error}</p>}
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
