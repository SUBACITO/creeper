import type { ReactNode } from 'react';
import type { Json } from '../../domain/json';
import { isFieldShown, readField, type ColorStop, type CurvePoint, type FieldSchema, type ObjectSchema } from '../../domain/schema';
import { AssetField } from './AssetField';
import { CurveField, GradientField } from './LifeFields';
import { NumberField, RangeField, Vec3Field } from './NumberField';

interface Props {
  readonly schema: ObjectSchema;
  readonly data: Json | undefined;
  readonly skip?: string;
  readonly onChange: (key: string, value: Json, gesture?: string) => void;
}

/** Form built from the schema a project declares for a component or a scene setting. */
export function SchemaFields({ schema, data, skip, onChange }: Props) {
  const show = ([key, field]: [string, FieldSchema]): ReactNode => {
    const value = readField(schema, data, key);
    if (field.type === 'vec3') {
      const vec = value as readonly number[];
      return (
        <Vec3Field
          key={key}
          label={field.label}
          value={vec}
          step={field.step}
          min={field.min}
          onChange={(axis, n, gesture) => onChange(key, vec.map((old, i) => (i === axis ? n : old)), gesture)}
        />
      );
    }
    if (field.type === 'range') {
      return <RangeField key={key} label={field.label} value={value as unknown as [number, number]} step={field.step} min={field.min} onChange={(range, gesture) => onChange(key, range, gesture)} />;
    }
    if (field.type === 'gradient') {
      return <GradientField key={key} label={field.label} value={value as unknown as readonly ColorStop[]} onChange={(stops, gesture) => onChange(key, stops, gesture)} />;
    }
    if (field.type === 'curve') {
      return <CurveField key={key} label={field.label} value={value as unknown as readonly CurvePoint[]} onChange={(points, gesture) => onChange(key, points, gesture)} />;
    }
    if (field.type === 'number') {
      return (
        <div className="field" key={key}>
          <span className="field-label">{field.label}</span>
          <NumberField label="↔" ariaLabel={field.label} value={value as number} step={field.step} min={field.min} max={field.max} onChange={(n, gesture) => onChange(key, n, gesture)} />
        </div>
      );
    }
    if (field.type === 'image' || field.type === 'sound' || field.type === 'font') return <AssetField key={key} kind={field.type} label={field.label} value={value as string} onChange={(url) => onChange(key, url)} />;
    return (
      <label className="field" key={key}>
        <span className="field-label">{field.label}</span>
        {field.type === 'boolean' && <input type="checkbox" checked={value as boolean} onChange={(e) => onChange(key, e.target.checked)} />}
        {field.type === 'color' && <input type="color" value={value as string} onChange={(e) => onChange(key, e.target.value, `color-${key}`)} />}
        {field.type === 'text' && (
          <input className="input" key={value as string} defaultValue={value as string} onBlur={(e) => e.target.value !== value && onChange(key, e.target.value)} />
        )}
        {field.type === 'select' && (
          <select className="input" value={value as string} onChange={(e) => onChange(key, e.target.value)}>
            {field.options.map((option) => <option key={option}>{option}</option>)}
          </select>
        )}
      </label>
    );
  };
  const groups: { title: string | undefined; fields: [string, FieldSchema][] }[] = [];
  for (const entry of Object.entries(schema.fields)) {
    if (entry[0] === skip || !isFieldShown(schema, data, entry[0])) continue;
    const { group } = entry[1];
    if (groups.length && groups.at(-1)!.title === group) groups.at(-1)!.fields.push(entry);
    else groups.push({ title: group, fields: [entry] });
  }
  return groups.map(({ title, fields }) => (title ? (
    <details key={title} className="field-group">
      <summary>{title}</summary>
      {fields.map(show)}
    </details>
  ) : fields.map(show)));
}
