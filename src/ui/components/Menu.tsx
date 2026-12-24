import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight } from 'lucide-react';
import { COMMANDS, shortcutLabel, type Command, type CommandId } from '../commands';
import { useServices } from '../services';

export type MenuItem =
  | CommandId
  | '-'
  | { readonly label: string; readonly run: () => void; readonly checked?: boolean; readonly danger?: boolean; readonly disabled?: boolean }
  | { readonly label: string; readonly items: readonly MenuItem[]; readonly disabled?: boolean };

/** How a menu hangs on the menu that opened it. */
interface Nesting {
  /** Where its right side goes when there is no room to the right. */
  readonly flipX: number;
  /** Opened with a click or a key, not by pointing at it. */
  readonly focus: boolean;
  readonly onEnter: () => void;
  readonly onBack: () => void;
}

/** Time to cross other items on the way to an open submenu. */
const HOVER_DELAY = 180;

interface MenuProps {
  readonly items: readonly MenuItem[];
  readonly x: number;
  readonly y: number;
  readonly nested?: Nesting;
  /** Closes the whole menu, submenus included. */
  readonly onClose: () => void;
}

export function Menu({ items, x, y, nested, onClose }: MenuProps) {
  const { editor } = useServices();
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });
  const [sub, setSub] = useState<{ index: number; x: number; y: number; flipX: number; focus: boolean } | null>(null);
  const hover = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(hover.current), []);

  const openSub = (index: number, button: HTMLElement, focus: boolean) => {
    clearTimeout(hover.current);
    const rect = button.getBoundingClientRect();
    setSub({ index, x: rect.right + 2, y: rect.top - 5, flipX: rect.left - 2, focus });
  };

  useLayoutEffect(() => {
    const { width, height } = ref.current!.getBoundingClientRect();
    const fits = x + width + 4 <= innerWidth;
    const left = fits ? x : nested ? nested.flipX - width : innerWidth - width - 4;
    setPosition({ left: Math.max(4, left), top: Math.max(4, Math.min(y, innerHeight - height - 4)) });
    if (nested) {
      if (nested.focus) ref.current!.querySelector<HTMLElement>('button:enabled')?.focus();
      return;
    }
    const previous = document.activeElement as HTMLElement | null;
    ref.current!.querySelector<HTMLElement>('button:enabled')?.focus();
    return () => previous?.focus?.({ preventScroll: true });
  }, [x, y, nested?.focus]); // eslint-disable-line -- the other values follow from x and y

  useEffect(() => {
    const onDown = (e: PointerEvent) => { if (!(e.target as Element).closest('.menu')) onClose(); };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', onClose);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', onClose);
    };
  }, [onClose]);

  const onKeyDown = (event: KeyboardEvent) => {
    event.stopPropagation();
    if (event.key === 'Escape') return nested ? nested.onBack() : onClose();
    if (event.key === 'ArrowLeft') return nested?.onBack();
    if (event.key === 'ArrowRight') {
      const focused = document.activeElement as HTMLElement;
      if (focused.ariaHasPopup) focused.click();
      return;
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    setSub(null);
    const buttons = [...ref.current!.querySelectorAll<HTMLElement>('button:enabled')];
    const step = event.key === 'ArrowDown' ? 1 : -1;
    buttons.at((buttons.indexOf(document.activeElement as HTMLElement) + step) % buttons.length)?.focus();
  };

  return createPortal(
    <div ref={ref} className="menu" role="menu" style={position} onPointerEnter={nested?.onEnter} onKeyDown={onKeyDown} onContextMenu={(e) => e.preventDefault()}>
      {items.map((item, i) => {
        if (item === '-') return <hr key={i} />;
        const command: Command | null = typeof item === 'string' ? COMMANDS[item] : null;
        const custom = typeof item === 'string' ? null : item;
        const submenu = custom && 'items' in custom ? custom.items : null;
        return (
          <button
            key={i}
            type="button"
            role="menuitem"
            className={`${(custom && 'danger' in custom && custom.danger) || item === 'remove' ? 'danger' : ''} ${sub?.index === i ? 'open' : ''}`}
            aria-haspopup={submenu ? 'menu' : undefined}
            aria-expanded={submenu ? sub?.index === i : undefined}
            disabled={custom ? custom.disabled : !(command!.enabled?.(editor.state) ?? true)}
            onPointerEnter={(e) => {
              const button = e.currentTarget;
              // Only one item is lit, whether the pointer or the keys moved last
              button.focus({ preventScroll: true });
              clearTimeout(hover.current);
              if (sub?.index === i || (!sub && !submenu)) return;
              hover.current = setTimeout(() => (submenu && !button.disabled ? openSub(i, button, false) : setSub(null)), HOVER_DELAY);
            }}
            onClick={(e) => {
              if (submenu) return openSub(i, e.currentTarget, true);
              onClose();
              if (custom && 'run' in custom) custom.run();
              else command!.run(editor);
            }}
          >
            <span className="menu-check">{custom && 'checked' in custom && custom.checked ? '✓' : ''}</span>
            <span>{custom?.label ?? command!.label}</span>
            {submenu && <ChevronRight className="menu-more" size={14} />}
            {command?.shortcut && <kbd>{shortcutLabel(command.shortcut)}</kbd>}
          </button>
        );
      })}
      {sub && (
        <Menu
          key={sub.index}
          items={(items[sub.index] as { items: readonly MenuItem[] }).items}
          x={sub.x}
          y={sub.y}
          nested={{
            flipX: sub.flipX,
            focus: sub.focus,
            onEnter: () => clearTimeout(hover.current),
            onBack: () => {
              setSub(null);
              ref.current!.querySelector<HTMLElement>('button.open')?.focus();
            },
          }}
          onClose={onClose}
        />
      )}
    </div>,
    document.body,
  );
}

export function MenuButton({ children, items }: { children: ReactNode; items: () => readonly MenuItem[] }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  return (
    <>
      <button
        type="button"
        className={`menu-button ${at ? 'active' : ''}`}
        aria-haspopup="menu"
        aria-expanded={at !== null}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          setAt({ x: rect.left, y: rect.bottom + 2 });
        }}
      >
        {children}
      </button>
      {at && <Menu {...at} items={items()} onClose={() => setAt(null)} />}
    </>
  );
}
