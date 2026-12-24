import { ChevronLeft, ChevronRight, CodeXml, Plus, Search } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { ComponentSchema } from '../../domain/schema';
import { scriptNameFrom } from '../../domain/scriptSchema';
import { newScript } from '../flows';
import { useServices } from '../services';

interface Props {
  /** Components the selected objects do not have yet, by type. */
  readonly available: readonly (readonly [string, ComponentSchema])[];
  /** Names a new script cannot have. */
  readonly taken: readonly string[];
}

export function AddComponent(props: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return (
    <div className="add-component">
      <button ref={button} type="button" className={`menu-button ${open ? 'active' : ''}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Plus size={14} /> Add component
      </button>
      {open && <Picker {...props} anchor={button.current!} onClose={() => setOpen(false)} />}
    </div>
  );
}

interface Row {
  readonly key: string;
  readonly label: string;
  readonly script?: boolean;
  /** Opens another list instead of closing this one. */
  readonly more?: boolean;
  readonly run: () => void;
}

function Picker({ available, taken, anchor, onClose }: Props & { anchor: HTMLElement; onClose: () => void }) {
  const { editor } = useServices();
  const ref = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [inScripts, setInScripts] = useState(false);
  const [index, setIndex] = useState(0);
  const [place, setPlace] = useState({ left: 0, top: 0, width: 0 });

  useLayoutEffect(() => {
    const { left, top, bottom, width } = anchor.getBoundingClientRect();
    const { height } = ref.current!.getBoundingClientRect();
    const below = bottom + 2;
    setPlace({ left, width, top: below + height + 4 <= innerHeight ? below : Math.max(4, top - height - 2) });
  }, [anchor]);

  useEffect(() => {
    const onDown = (e: PointerEvent) => { if (!ref.current!.contains(e.target as Node) && !anchor.contains(e.target as Node)) onClose(); };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', onClose);
    };
  }, [anchor, onClose]);

  const words = query.trim().toLowerCase();
  const show = (scripts: boolean) => { setInScripts(scripts); setIndex(0); };
  const toRow = ([type, { label, script }]: Props['available'][number]): Row => ({ key: type, label, script, run: () => editor.addComponent(type) });
  const askForScript: Row = { key: '+', label: 'New script…', run: () => void newScript(editor) };

  let rows: Row[];
  if (words) {
    // What starts with the words comes first
    const rank = (label: string) => Number(!label.toLowerCase().startsWith(words));
    rows = available
      .filter(([type, { label }]) => [type, label].some((text) => text.toLowerCase().includes(words)))
      .sort(([, a], [, b]) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label))
      .map(toRow);
    const name = scriptNameFrom(query);
    if (name && !taken.some((other) => other.toLowerCase() === name.toLowerCase())) {
      rows.push({ key: '+', label: `New script “${name}”`, run: () => void editor.createScript(name) });
    }
  } else if (inScripts) {
    rows = [...available.filter(([, { script }]) => script).map(toRow), askForScript];
  } else {
    rows = [
      ...available.filter(([, { script }]) => !script).map(toRow),
      { key: '/scripts', label: 'Scripts', more: true, run: () => show(true) },
      askForScript,
    ];
  }

  const choose = (row: Row | undefined) => {
    if (!row) return;
    if (!row.more) onClose();
    row.run();
  };
  const back = () => { show(false); };

  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation();
    const nested = inScripts && !words;
    switch (event.key) {
      case 'ArrowDown': setIndex((index + 1) % Math.max(1, rows.length)); break;
      case 'ArrowUp': setIndex((index - 1 + rows.length) % Math.max(1, rows.length)); break;
      case 'Enter': choose(rows[index]); break;
      case 'ArrowRight':
        if (!rows[index]?.more) return;
        choose(rows[index]);
        break;
      case 'ArrowLeft':
        if (!nested) return;
        back();
        break;
      case 'Escape':
        if (nested) back();
        else {
          onClose();
          anchor.focus();
        }
        break;
      default: return;
    }
    event.preventDefault();
  };

  return createPortal(
    <div ref={ref} className="menu component-picker" role="dialog" aria-label="Add component" style={place} onKeyDown={onKeyDown}>
      <label className="search">
        <Search size={14} />
        <input
          autoFocus
          role="combobox"
          aria-expanded
          aria-controls="component-list"
          aria-activedescendant={rows[index] ? `component-${index}` : undefined}
          aria-label="Search components and scripts"
          placeholder="Search"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setIndex(0); }}
        />
      </label>
      {/* Keeps the keyboard in the search box */}
      <div onMouseDown={(e) => e.preventDefault()}>
        {inScripts && !words
          ? <button type="button" className="picker-title" tabIndex={-1} onClick={back}><ChevronLeft size={14} /> Scripts</button>
          : <p className="picker-title">{words ? 'Results' : 'Component'}</p>}
        <div id="component-list" className="picker-list" role="listbox">
          {rows.map((row, i) => (
            <button
              key={row.key}
              id={`component-${i}`}
              ref={i === index ? (el) => el?.scrollIntoView({ block: 'nearest' }) : undefined}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={i === index}
              className={i === index ? 'open' : ''}
              onPointerMove={() => setIndex(i)}
              onClick={() => choose(row)}
            >
              <span className="menu-check">{row.script && <CodeXml size={13} />}</span>
              <span className="tree-name">{row.label}</span>
              {row.more && <ChevronRight className="menu-more" size={14} />}
            </button>
          ))}
          {rows.length === 0 && <p className="empty">Already on the object.</p>}
        </div>
      </div>
    </div>,
    document.body,
  );
}
