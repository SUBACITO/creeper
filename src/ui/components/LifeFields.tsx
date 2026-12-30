import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { ColorStop, CurvePoint } from '../../domain/schema';
import { NumberField } from './NumberField';

let gestures = 0;

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const round = (n: number) => Number(n.toFixed(3));
const byTime = <T extends { readonly at: number }>(stops: readonly T[]) => [...stops].sort((a, b) => a.at - b.at);

/** Value at a moment, with straight lines between the points. */
function blend<T extends { readonly at: number }>(stops: readonly T[], at: number, mix: (a: T, b: T, t: number) => T): T {
  const sorted = byTime(stops);
  const next = sorted.findIndex((stop) => stop.at > at);
  if (next < 0) return { ...sorted.at(-1)!, at };
  if (next === 0) return { ...sorted[0]!, at };
  const [a, b] = [sorted[next - 1]!, sorted[next]!];
  return { ...mix(a, b, (at - a.at) / (b.at - a.at)), at };
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const channels = (color: string) => [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
const mixColors = (a: ColorStop, b: ColorStop, t: number): ColorStop => {
  const [from, to] = [channels(a.color), channels(b.color)];
  return { at: 0, color: `#${from.map((n, i) => Math.round(lerp(n, to[i]!, t)).toString(16).padStart(2, '0')).join('')}`, alpha: round(lerp(a.alpha, b.alpha, t)) };
};
const css = ({ color, alpha }: ColorStop) => `rgb(${channels(color).join(' ')} / ${alpha})`;

interface EditorProps<T> {
  readonly label: string;
  readonly value: readonly T[];
  readonly onChange: (value: readonly T[], gesture?: string) => void;
}

interface StopsProps<T> extends EditorProps<T> {
  readonly className: string;
  /** Where a stop is, from the top: 0 to 1. */
  readonly heightOf: (stop: T) => number;
  /** The stop after it was moved there. */
  readonly moved: (stop: T, at: number, height: number) => T;
  readonly added: (at: number, height: number) => T;
  readonly describe: (stop: T) => string;
  readonly look?: (stop: T) => string;
  readonly children: ReactNode;
  readonly details: (stop: T, change: (stop: T, gesture?: string) => void) => ReactNode;
}

/** Stops along the lifetime. Click for a new one, drag it, press Delete to take it away. */
function Stops<T extends { readonly at: number }>({ label, value, onChange, className, heightOf, moved, added, describe, look, children, details }: StopsProps<T>) {
  const area = useRef<HTMLDivElement>(null);
  const [picked, setPicked] = useState(0);
  const drag = useRef<{ index: number; gesture: string } | null>(null);
  const index = Math.min(picked, value.length - 1);
  const set = (i: number, stop: T, gesture?: string) => onChange(value.map((old, k) => (k === i ? stop : old)), gesture);
  const remove = (i: number) => {
    if (value.length === 1) return;
    onChange(value.filter((_, k) => k !== i));
    setPicked(Math.max(0, i - 1));
  };
  const place = (event: PointerEvent): [number, number] => {
    const box = area.current!.getBoundingClientRect();
    return [round(clamp((event.clientX - box.left) / box.width)), round(clamp((event.clientY - box.top) / box.height))];
  };
  const onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const grabbed = (event.target as HTMLElement).dataset.stop;
    if (grabbed !== undefined) drag.current = { index: Number(grabbed), gesture: `stop-${++gestures}` };
    else {
      drag.current = { index: value.length, gesture: `stop-${++gestures}` };
      onChange([...value, added(...place(event))], drag.current.gesture);
    }
    setPicked(drag.current.index);
  };
  const onPointerMove = (event: PointerEvent) => {
    const { index: i, gesture } = drag.current ?? {};
    if (i === undefined || !value[i] || (!event.movementX && !event.movementY)) return;
    set(i, moved(value[i], ...place(event)), gesture);
  };
  const onKeyDown = (event: KeyboardEvent, i: number) => {
    const stop = value[i]!;
    const [x, y] = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[event.key] ?? [];
    if (x !== undefined && y !== undefined) set(i, moved(stop, round(clamp(stop.at + x)), round(clamp(heightOf(stop) + y))), `keys-${label}-${i}`);
    else if (event.key === 'Delete' || event.key === 'Backspace') remove(i);
    else return;
    // The same keys move and delete the object
    event.preventDefault();
    event.stopPropagation();
  };
  const current = value[index]!;
  return (
    <div className="field life-field" role="group" aria-label={label}>
      <span className="field-label">{label}</span>
      <div>
        <div
          ref={area} className={`stops ${className}`} title="Click for a new point, drag to move it, Delete to take it away"
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
        >
          {children}
          {value.map((stop, i) => (
            <button
              key={i} type="button" data-stop={i} className={i === index ? 'stop picked' : 'stop'} aria-label={`${label}: ${describe(stop)}`} aria-pressed={i === index}
              style={{ left: `${stop.at * 100}%`, top: `${heightOf(stop) * 100}%`, ...(look ? { background: look(stop) } : {}) }}
              onFocus={() => setPicked(i)} onKeyDown={(event) => onKeyDown(event, i)}
            />
          ))}
        </div>
        <div className="stop-details">
          <NumberField label="At" ariaLabel={`${label} at`} value={current.at} step={0.01} min={0} max={1} onChange={(at, gesture) => set(index, { ...current, at }, gesture)} />
          {details(current, (stop, gesture) => set(index, stop, gesture))}
          <button type="button" className="icon-button small" title="Remove this point" aria-label={`${label}: remove this point`} disabled={value.length === 1} onClick={() => remove(index)}>×</button>
        </div>
      </div>
    </div>
  );
}

export function GradientField({ label, value, onChange }: EditorProps<ColorStop>) {
  return (
    <Stops
      label={label} value={value} onChange={onChange} className="gradient"
      heightOf={() => 1} moved={(stop, at) => ({ ...stop, at })} added={(at) => blend(value, at, mixColors)}
      describe={({ at, color, alpha }) => `${color} at ${at}, opacity ${alpha}`} look={({ color }) => color}
      details={(stop, change) => (
        <>
          <input type="color" aria-label={`${label} color`} value={stop.color} onChange={(e) => change({ ...stop, color: e.target.value }, `color-${label}-${stop.at}`)} />
          <NumberField label="◐" ariaLabel={`${label} opacity`} value={stop.alpha} step={0.01} min={0} max={1} onChange={(alpha, gesture) => change({ ...stop, alpha }, gesture)} />
        </>
      )}
    >
      <div className="gradient-picture" style={{ backgroundImage: `linear-gradient(to right, ${byTime([value[0]!, ...value]).map((stop) => `${css(stop)} ${stop.at * 100}%`).join(', ')})` }} />
    </Stops>
  );
}

export function CurveField({ label, value, onChange }: EditorProps<CurvePoint>) {
  const sorted = byTime(value);
  const line = [{ at: 0, value: sorted[0]!.value }, ...sorted, { at: 1, value: sorted.at(-1)!.value }].map((point) => `${point.at * 100},${(1 - point.value) * 100}`).join(' ');
  return (
    <Stops
      label={label} value={value} onChange={onChange} className="curve"
      heightOf={(point) => 1 - point.value} moved={(_, at, height) => ({ at, value: round(1 - height) })} added={(at, height) => ({ at, value: round(1 - height) })}
      describe={(point) => `${point.value} at ${point.at}`}
      details={(point, change) => <NumberField label="↕" ariaLabel={`${label} value`} value={point.value} step={0.01} min={0} max={1} onChange={(n, gesture) => change({ ...point, value: n }, gesture)} />}
    >
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <polygon points={`0,100 ${line} 100,100`} />
        <polyline points={line} />
      </svg>
    </Stops>
  );
}
