import { useEffect, useRef, useState, type PointerEvent } from 'react';

interface Props {
  /** null: the selected objects have different values. */
  readonly value: number | null;
  readonly label: string;
  readonly ariaLabel?: string;
  readonly axis?: 'x' | 'y' | 'z';
  readonly step?: number;
  readonly min?: number;
  readonly max?: number;
  /** `gesture` is the same for every change of one drag. */
  readonly onChange: (value: number, gesture?: string) => void;
}

let gestures = 0;

const format = (value: number | null) => (value === null ? '' : String(Number(value.toFixed(3))));

/** Type a value, or drag the label sideways. Shift drags faster, Alt slower. */
export function NumberField({ value, label, ariaLabel, axis, step = 0.1, min = -Infinity, max = Infinity, onChange }: Props) {
  const [text, setText] = useState(format(value));
  const editing = useRef(false);
  const drag = useRef<{ value: number; gesture: string } | null>(null);
  const dragged = useRef(false);

  useEffect(() => {
    if (!editing.current) setText(format(value));
  }, [value]);

  const clamp = (n: number) => Math.min(max, Math.max(min, n));
  const commit = () => {
    editing.current = false;
    const next = text.trim() === '' ? NaN : Number(text.replace(',', '.'));
    if (Number.isFinite(next) && format(clamp(next)) !== format(value)) onChange(clamp(next));
    else setText(format(value));
  };

  const onPointerDown = (event: PointerEvent) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragged.current = false;
    drag.current = { value: value ?? 0, gesture: `drag-${++gestures}` };
  };
  const onPointerMove = (event: PointerEvent) => {
    if (!drag.current || !event.movementX) return;
    dragged.current = true;
    const speed = event.shiftKey ? 10 : event.altKey ? 0.1 : 1;
    drag.current.value = clamp(drag.current.value + event.movementX * step * speed);
    onChange(Number(drag.current.value.toFixed(3)), drag.current.gesture);
  };
  const stop = () => { drag.current = null; };

  return (
    <label className="number-field">
      <span
        className={`scrub ${axis ?? ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={stop}
        onPointerCancel={stop}
        // A click focuses the input; the end of a drag must not, or it would swallow shortcuts
        onClick={(e) => { if (dragged.current) e.preventDefault(); }}
      >
        {label}
      </span>
      <input
        inputMode="decimal"
        aria-label={ariaLabel ?? label}
        placeholder={value === null ? 'Mixed' : undefined}
        value={text}
        onFocus={(e) => { editing.current = true; e.target.select(); }}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') {
            e.stopPropagation();
            setText(format(value));
            editing.current = false;
          }
        }}
      />
    </label>
  );
}

const AXES = ['x', 'y', 'z'] as const;

interface Vec3Props extends Pick<Props, 'step' | 'min' | 'label'> {
  readonly value: readonly (number | null)[];
  readonly onChange: (axis: 0 | 1 | 2, value: number, gesture?: string) => void;
}

interface RangeProps extends Pick<Props, 'step' | 'min' | 'label'> {
  readonly value: readonly [number, number];
  readonly onChange: (value: readonly [number, number], gesture?: string) => void;
}

/** The least and the most something can be. */
export function RangeField({ label, value: [low, high], onChange, ...rest }: RangeProps) {
  return (
    <div className="field" role="group" aria-label={label}>
      <span className="field-label">{label}</span>
      <div className="range">
        <NumberField {...rest} label="min" ariaLabel={`${label} at least`} value={low} onChange={(n, gesture) => onChange([n, Math.max(n, high)], gesture)} />
        <NumberField {...rest} label="max" ariaLabel={`${label} at most`} value={high} onChange={(n, gesture) => onChange([Math.min(n, low), n], gesture)} />
      </div>
    </div>
  );
}

export function Vec3Field({ label, value, onChange, ...rest }: Vec3Props) {
  return (
    <div className="field" role="group" aria-label={label}>
      <span className="field-label">{label}</span>
      <div className="vec3">
        {AXES.map((axis, i) => (
          <NumberField
            key={axis}
            {...rest}
            axis={axis}
            label={axis.toUpperCase()}
            ariaLabel={`${label} ${axis.toUpperCase()}`}
            value={value[i] ?? null}
            onChange={(n, gesture) => onChange(i as 0 | 1 | 2, n, gesture)}
          />
        ))}
      </div>
    </div>
  );
}
