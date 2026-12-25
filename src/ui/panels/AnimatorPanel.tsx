import { ArrowRight, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type PointerEvent, type ReactNode } from 'react';
import {
  ANIMATOR_COMPONENT, ANY_STATE, COMPARISONS, addParameter, addState, addTransition, changeParameter, changeState, changeTransition,
  conditionOn, problemOf, readController, removeParameter, removeState, removeTransition, writeController,
  type AnimationState, type Condition, type Controller, type Parameter, type Transition,
} from '../../domain/animator';
import { componentsOf } from '../../domain/prefab';
import type { Entity } from '../../domain/scene';
import { Menu, type MenuItem } from '../components/Menu';
import { NumberField } from '../components/NumberField';
import { useEditorState, useServices } from '../services';

const NODE = { width: 140, height: 34 };
const ANY = { x: 20, y: 20 };

type Chosen = { readonly state: string } | { readonly transition: number } | null;
type Change = (next: Controller, gesture?: string) => void;
interface Point { readonly x: number; readonly y: number }

/** States of the selected object's Animator, and what leads from one to another. */
export function AnimatorPanel() {
  const { editor, viewport } = useServices();
  const entity = useEditorState((s) => (s.selection.length === 1 ? s.scene?.entities.get(s.selection[0]!) ?? null : null));
  const prefabs = useEditorState((s) => s.prefabs);
  // The clips are known once the model is there
  useSyncExternalStore(viewport.stats.subscribe, () => viewport.stats.getState().loadingModels);
  if (!entity) return <div className="panel"><p className="empty">Select an object with an Animator.</p></div>;
  const data = componentsOf(entity, prefabs)[ANIMATOR_COMPONENT];
  const clips = viewport.clipsOf(entity.id);
  if (data === undefined) {
    return (
      <div className="panel">
        <p className="empty">{clips.length ? `${entity.name} has ${clips.length} animations.` : `${entity.name} has no model with animations.`}</p>
        <button type="button" className="button add-animator" onClick={() => editor.addComponent(ANIMATOR_COMPONENT)}><Plus className="add" size={15} /> Add Animator</button>
      </div>
    );
  }
  return (
    <Graph
      key={entity.id}
      entity={entity}
      controller={readController(data)}
      clips={clips}
      onChange={(next, gesture) => editor.setComponentField(ANIMATOR_COMPONENT, 'controller', writeController(next), gesture)}
    />
  );
}

interface GraphProps {
  readonly entity: Entity;
  readonly controller: Controller;
  readonly clips: readonly string[];
  readonly onChange: Change;
}

function Graph({ entity, controller, clips, onChange }: GraphProps) {
  const [chosen, setChosen] = useState<Chosen>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  /** A state being moved, or a transition being drawn. */
  const [drag, setDrag] = useState<{ readonly kind: 'move' | 'link'; readonly name: string; readonly start: Point; readonly now: Point } | null>(null);
  const area = useRef<HTMLDivElement>(null);
  const { states, transitions } = controller;

  const pointOf = (event: { clientX: number; clientY: number }): Point => {
    const rect = area.current!.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };
  const placeOf = (name: string): Point => {
    if (name === ANY_STATE) return ANY;
    const state = states.find((s) => s.name === name);
    if (!state) return ANY;
    if (drag?.kind !== 'move' || drag.name !== name) return state;
    return { x: Math.max(0, state.x + drag.now.x - drag.start.x), y: Math.max(0, state.y + drag.now.y - drag.start.y) };
  };
  const stateAt = ({ x, y }: Point) => states.find((s) => x >= s.x && x <= s.x + NODE.width && y >= s.y && y <= s.y + NODE.height);

  const link = (from: string, to: string) => {
    if (from === to) return;
    onChange(addTransition(controller, from, to));
    setChosen({ transition: transitions.length });
  };
  const create = (clip: string, at?: Point) => {
    // Next to the others, in rows of three
    const { x, y } = at ?? { x: 210 + (states.length % 3) * 170, y: 20 + Math.floor(states.length / 3) * 80 };
    const next = addState(controller, clip.split('|').at(-1) || 'State', clip, Math.round(x), Math.round(y));
    onChange(next);
    setChosen({ state: next.states.at(-1)!.name });
  };
  const createItems = (at?: Point): MenuItem[] => [
    ...clips.map((clip) => ({ label: clip, run: () => create(clip, at) })),
    ...(clips.length ? ['-' as const] : []),
    { label: 'Empty state', run: () => create('', at) },
  ];
  const remove = () => {
    if (!chosen) return;
    onChange('state' in chosen ? removeState(controller, chosen.state) : removeTransition(controller, chosen.transition));
    setChosen(null);
  };

  const begin = (event: PointerEvent, kind: 'move' | 'link', name: string) => {
    if (event.button !== 0) return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const start = pointOf(event);
    if (name !== ANY_STATE) setChosen({ state: name });
    if (kind === 'link' || name !== ANY_STATE) setDrag({ kind, name, start, now: start });
  };
  const move = (event: PointerEvent) => { if (drag) setDrag({ ...drag, now: pointOf(event) }); };
  const end = () => {
    if (!drag) return;
    setDrag(null);
    if (drag.kind === 'link') {
      const target = stateAt(drag.now);
      if (target) link(drag.name, target.name);
    } else if (Math.hypot(drag.now.x - drag.start.x, drag.now.y - drag.start.y) > 2) {
      const { x, y } = placeOf(drag.name);
      onChange(changeState(controller, drag.name, { x: Math.round(x), y: Math.round(y) }));
    }
  };

  const size = {
    width: Math.max(0, ...states.map((s) => placeOf(s.name).x)) + NODE.width + 60,
    height: Math.max(0, ...states.map((s) => placeOf(s.name).y)) + NODE.height + 40,
  };
  const node = (name: string, text: string, detail: string, extra: string) => {
    const { x, y } = placeOf(name);
    const active = chosen !== null && 'state' in chosen && chosen.state === name;
    return (
      <div key={name} className={`state ${extra} ${active ? 'selected' : ''}`} style={{ left: x, top: y, width: NODE.width, height: NODE.height }}>
        <button
          type="button" className="state-body" aria-pressed={active} title={detail}
          onPointerDown={(e) => begin(e, 'move', name)} onPointerMove={move} onPointerUp={end} onPointerCancel={() => setDrag(null)}
          onClick={() => { if (name !== ANY_STATE) setChosen({ state: name }); }}
        >
          <b>{text}</b><small>{detail}</small>
        </button>
        <span
          className="state-link" title="Drag to another state to make a transition"
          onPointerDown={(e) => begin(e, 'link', name)} onPointerMove={move} onPointerUp={end} onPointerCancel={() => setDrag(null)}
        >
          <ArrowRight size={12} />
        </span>
      </div>
    );
  };
  const describe = (s: AnimationState) => (s.blend ? `Blend by ${s.blend.parameter || '…'}` : s.clip || 'No clip');

  return (
    <div
      className="panel animator"
      onKeyDown={(e) => {
        // Otherwise the object in the scene would be deleted
        if (e.key !== 'Delete' || (e.target as HTMLElement).matches('input, select')) return;
        e.stopPropagation();
        remove();
      }}
    >
      <Parameters controller={controller} onChange={onChange} />
      <div className="animator-graph" onContextMenu={(e) => { e.preventDefault(); setMenu({ x: e.clientX, y: e.clientY, items: createItems(pointOf(e)) }); }}>
        <div className="panel-bar">
          <button
            type="button" className="button" aria-haspopup="menu"
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              setMenu({ x: rect.left, y: rect.bottom + 2, items: createItems() });
            }}
          >
            <Plus className="add" size={15} /> State
          </button>
          <span className="grow">{entity.name}{clips.length ? '' : ' · its model has no animations'}</span>
        </div>
        <div className="graph-scroll" onPointerDown={() => setChosen(null)}>
          <div className="graph" ref={area} style={{ minWidth: size.width, minHeight: size.height }}>
            <svg aria-hidden>
              <defs>
                {['', '-selected', '-broken'].map((kind) => (
                  <marker key={kind} id={`arrow${kind}`} className={`arrow${kind}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto"><path d="M0 0 8 4 0 8z" /></marker>
                ))}
              </defs>
              {transitions.map((transition, i) => {
                const twins = transitions.slice(0, i).filter((t) => t.from === transition.from && t.to === transition.to).length;
                const line = arrow(placeOf(transition.from), placeOf(transition.to), 7 + twins * 12);
                const kind = chosen && 'transition' in chosen && chosen.transition === i ? '-selected' : problemOf(transition) ? '-broken' : '';
                return (
                  <g key={i} className={`transition${kind}`} onPointerDown={(e) => { e.stopPropagation(); setChosen({ transition: i }); }}>
                    <path className="hit" d={line} />
                    <path className="line" d={line} markerEnd={`url(#arrow${kind})`} />
                  </g>
                );
              })}
              {drag?.kind === 'link' && <path className="line drawing" d={`M${drag.start.x} ${drag.start.y}L${drag.now.x} ${drag.now.y}`} />}
            </svg>
            {node(ANY_STATE, 'Any state', 'From whichever is playing', 'any')}
            {states.map((s) => node(s.name, s.name, describe(s), s.name === controller.entry ? 'entry' : ''))}
            {!states.length && <p className="empty graph-hint">Add a state for each animation, then drag the arrow of one onto another.</p>}
          </div>
        </div>
      </div>
      <Details {...{ controller, clips, chosen, onChange, setChosen, remove, link }} />
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

/** From the edge of one box to the edge of the other, beside the line between their centres so that a way back has room. */
function arrow(from: Point, to: Point, side: number): string {
  const [dx, dy] = [to.x - from.x, to.y - from.y];
  const length = Math.hypot(dx, dy) || 1;
  const [ox, oy] = [(-dy / length) * side, (dx / length) * side];
  const [w, h] = [NODE.width / 2, NODE.height / 2];
  const edge = (sign: number, gap: number) => {
    const along = Math.min(...[
      dx ? (w - Math.sign(dx) * sign * ox) / Math.abs(dx) : Infinity,
      dy ? (h - Math.sign(dy) * sign * oy) / Math.abs(dy) : Infinity,
    ]) + gap / length;
    return along * sign;
  };
  const [a, b] = [edge(1, 0), 1 + edge(-1, 2)];
  if (a >= b) return '';
  const at = (t: number) => `${from.x + w + ox + dx * t} ${from.y + h + oy + dy * t}`;
  return `M${at(a)}L${at(b)}`;
}

/** Applied when the field is left or Enter is pressed. */
function NameInput({ value, label, onChange }: { value: string; label: string; onChange: (value: string) => void }) {
  return (
    <input
      key={value} className="input" aria-label={label} defaultValue={value}
      onBlur={(e) => { if (e.target.value.trim() && e.target.value !== value) onChange(e.target.value.trim()); else e.target.value = value; }}
      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
    />
  );
}

const TYPE_LABELS: Record<Parameter['type'], string> = { number: 'Number', boolean: 'On / off', trigger: 'Trigger' };

function Parameters({ controller, onChange }: { controller: Controller; onChange: Change }) {
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  return (
    <aside className="animator-side" aria-label="Parameters">
      <header>
        <h3>Parameters</h3>
        <button
          type="button" className="icon-button small create" title="Add parameter" aria-label="Add parameter" aria-haspopup="menu"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setMenu({ x: rect.left, y: rect.bottom + 2, items: (['number', 'boolean', 'trigger'] as const).map((type) => (
              { label: TYPE_LABELS[type], run: () => onChange(addParameter(controller, type)) })) });
          }}
        >
          <Plus size={14} />
        </button>
      </header>
      {controller.parameters.map((parameter, i) => (
        <div className="parameter" key={i}>
          <NameInput label="Parameter name" value={parameter.name} onChange={(name) => onChange(changeParameter(controller, i, { name }))} />
          {parameter.type === 'number' && (
            <NumberField label="" ariaLabel={`${parameter.name} at the start`} value={Number(parameter.value)} step={0.1} onChange={(value, gesture) => onChange(changeParameter(controller, i, { value }), gesture)} />
          )}
          {parameter.type === 'boolean' && (
            <input type="checkbox" title="At the start" aria-label={`${parameter.name} at the start`} checked={parameter.value === true} onChange={(e) => onChange(changeParameter(controller, i, { value: e.target.checked }))} />
          )}
          {parameter.type === 'trigger' && <span className="parameter-type">Trigger</span>}
          <button type="button" className="icon-button small" title="Remove parameter" aria-label={`Remove ${parameter.name}`} onClick={() => onChange(removeParameter(controller, i))}><X size={13} /></button>
        </div>
      ))}
      {!controller.parameters.length && <p className="hint">Values your scripts set, such as the speed. Transitions and blends read them.</p>}
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
    </aside>
  );
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="field"><span className="field-label">{label}</span>{children}</div>
);

interface DetailsProps {
  readonly controller: Controller;
  readonly clips: readonly string[];
  readonly chosen: Chosen;
  readonly onChange: Change;
  readonly setChosen: (chosen: Chosen) => void;
  readonly remove: () => void;
  readonly link: (from: string, to: string) => void;
}

function Details({ chosen, ...props }: DetailsProps) {
  const { controller, setChosen, remove } = props;
  const state = chosen && 'state' in chosen ? controller.states.find((s) => s.name === chosen.state) : undefined;
  const transition = chosen && 'transition' in chosen ? controller.transitions[chosen.transition] : undefined;
  // Undo may have taken it away
  useEffect(() => { if (chosen && !state && !transition) setChosen(null); });
  if (!state && !transition) return <aside className="animator-side details"><p className="hint">Select a state or an arrow to edit it.</p></aside>;
  return (
    <aside className="animator-side details" aria-label={state ? 'State' : 'Transition'}>
      <header>
        <h3>{state ? 'State' : `${transition!.from === ANY_STATE ? 'Any state' : transition!.from} → ${transition!.to}`}</h3>
        <button type="button" className="icon-button small" title="Delete" aria-label={state ? 'Delete state' : 'Delete transition'} onClick={remove}><Trash2 size={13} /></button>
      </header>
      {state ? <StateDetails state={state} {...props} /> : <TransitionDetails transition={transition!} index={(chosen as { transition: number }).transition} {...props} />}
    </aside>
  );
}

function ClipSelect({ value, clips, label, onChange }: { value: string; clips: readonly string[]; label: string; onChange: (clip: string) => void }) {
  return (
    <select className="input" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">None</option>
      {value && !clips.includes(value) && <option value={value}>{value} (not found)</option>}
      {clips.map((clip) => <option key={clip}>{clip}</option>)}
    </select>
  );
}

function StateDetails({ state, controller, clips, onChange, setChosen, link }: Omit<DetailsProps, 'chosen' | 'remove'> & { state: AnimationState }) {
  const change = (next: Partial<AnimationState>, gesture?: string) => onChange(changeState(controller, state.name, next), gesture);
  const numbers = controller.parameters.filter((p) => p.type === 'number');
  const { blend } = state;
  return (
    <>
      <Field label="Name">
        <NameInput label="State name" value={state.name} onChange={(name) => {
          const next = changeState(controller, state.name, { name });
          onChange(next);
          setChosen({ state: next.states[controller.states.indexOf(state)]!.name });
        }}
        />
      </Field>
      <Field label="Plays">
        <select
          className="input" aria-label="Plays" value={blend ? 'blend' : 'clip'}
          onChange={(e) => change(e.target.value === 'clip'
            ? { blend: null, clip: state.clip || blend?.clips[0]?.clip || '' }
            : { blend: { parameter: numbers[0]?.name ?? '', clips: [{ clip: state.clip, at: 0 }, { clip: '', at: 1 }] } })}
        >
          <option value="clip">One clip</option>
          <option value="blend">Blend of clips</option>
        </select>
      </Field>
      {blend ? (
        <>
          <Field label="By">
            <select className="input" aria-label="Blend parameter" value={blend.parameter} onChange={(e) => change({ blend: { ...blend, parameter: e.target.value } })}>
              <option value="">{numbers.length ? 'Choose a parameter' : 'Add a number parameter first'}</option>
              {numbers.map((p) => <option key={p.name}>{p.name}</option>)}
            </select>
          </Field>
          {blend.clips.map((item, i) => {
            const set = (next: Partial<typeof item>, gesture?: string) => change({ blend: { ...blend, clips: blend.clips.map((c, j) => (j === i ? { ...c, ...next } : c)) } }, gesture);
            return (
              <div className="blend-clip" key={i}>
                <ClipSelect label={`Clip ${i + 1}`} value={item.clip} clips={clips} onChange={(clip) => set({ clip })} />
                <NumberField label="at" ariaLabel={`Value of clip ${i + 1}`} value={item.at} step={0.1} onChange={(at, gesture) => set({ at }, gesture)} />
                <button type="button" className="icon-button small" title="Remove clip" aria-label={`Remove clip ${i + 1}`} onClick={() => change({ blend: { ...blend, clips: blend.clips.filter((_, j) => j !== i) } })}><X size={13} /></button>
              </div>
            );
          })}
          <button type="button" className="button wide" onClick={() => change({ blend: { ...blend, clips: [...blend.clips, { clip: '', at: (blend.clips.at(-1)?.at ?? -1) + 1 }] } })}><Plus size={14} /> Clip</button>
        </>
      ) : <Field label="Clip"><ClipSelect label="Clip" value={state.clip} clips={clips} onChange={(clip) => change({ clip })} /></Field>}
      <Field label="Speed"><NumberField label="↔" ariaLabel="Speed" value={state.speed} step={0.05} onChange={(speed, gesture) => change({ speed }, gesture)} /></Field>
      <Field label="Loop"><input type="checkbox" aria-label="Loop" checked={state.loop} onChange={(e) => change({ loop: e.target.checked })} /></Field>
      <Field label="Go to">
        <select className="input" aria-label="Add a transition to" value="" onChange={(e) => link(state.name, e.target.value)}>
          <option value="">Add transition…</option>
          {controller.states.filter((s) => s !== state).map((s) => <option key={s.name}>{s.name}</option>)}
        </select>
      </Field>
      <button type="button" className="button wide" disabled={controller.entry === state.name} onClick={() => onChange({ ...controller, entry: state.name })}>
        {controller.entry === state.name ? 'The game starts here' : 'Start here'}
      </button>
    </>
  );
}

function TransitionDetails({ transition, index, controller, onChange }: Omit<DetailsProps, 'chosen' | 'remove'> & { transition: Transition; index: number }) {
  const change = (next: Partial<Transition>, gesture?: string) => onChange(changeTransition(controller, index, next), gesture);
  const { parameters } = controller;
  const { when } = transition;
  const setCondition = (i: number, next: Condition, gesture?: string) => change({ when: when.map((c, j) => (j === i ? next : c)) }, gesture);
  const problem = problemOf(transition);
  return (
    <>
      {problem && <p className="component-error">{problem}</p>}
      {when.map((condition, i) => {
        const type = parameters.find((p) => p.name === condition.parameter)?.type;
        return (
          <div className="condition" key={i}>
            <select className="input" aria-label="Parameter" value={condition.parameter} onChange={(e) => setCondition(i, conditionOn(parameters.find((p) => p.name === e.target.value)!))}>
              {!type && <option value={condition.parameter}>{condition.parameter} (missing)</option>}
              {parameters.map((p) => <option key={p.name}>{p.name}</option>)}
            </select>
            {type === 'number' && (
              <>
                <select className="input" aria-label="Comparison" value={condition.is} onChange={(e) => setCondition(i, { ...condition, is: e.target.value as Condition['is'] })}>
                  {COMPARISONS.map((is) => <option key={is}>{is}</option>)}
                </select>
                <NumberField label="" ariaLabel="Value" value={Number(condition.value)} step={0.1} onChange={(value, gesture) => setCondition(i, { ...condition, value }, gesture)} />
              </>
            )}
            {type === 'boolean' && (
              <select className="input" aria-label="Value" value={String(condition.value === true)} onChange={(e) => setCondition(i, { ...condition, is: '=', value: e.target.value === 'true' })}>
                <option value="true">is on</option>
                <option value="false">is off</option>
              </select>
            )}
            {type === 'trigger' && <span className="parameter-type">is triggered</span>}
            <button type="button" className="icon-button small" title="Remove condition" aria-label="Remove condition" onClick={() => change({ when: when.filter((_, j) => j !== i) })}><X size={13} /></button>
          </div>
        );
      })}
      <button
        type="button" className="button wide" disabled={!parameters.length} title={parameters.length ? undefined : 'Add a parameter first'}
        // With a condition, a game rarely wants to wait for the end as well
        onClick={() => change({ when: [...when, conditionOn(parameters[0]!)], ...(when.length ? {} : { atEnd: false }) })}
      >
        <Plus size={14} /> Condition
      </button>
      <Field label="After the clip"><input type="checkbox" aria-label="Wait for the end of the clip" title="Wait until the clip has played once" checked={transition.atEnd} onChange={(e) => change({ atEnd: e.target.checked })} /></Field>
      <Field label="Mix, seconds"><NumberField label="↔" ariaLabel="Mix, seconds" value={transition.duration} step={0.05} min={0} onChange={(duration, gesture) => change({ duration }, gesture)} /></Field>
    </>
  );
}
