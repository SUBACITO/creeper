import { ChevronRight, Eye, EyeOff, Plus, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { ancestorsOf, canReparent, childrenOf, type Entity, type EntityId, type SceneDocument } from '../../domain/scene';
import { editPrefab } from '../flows';
import { createMenu } from '../createMenu';
import { entityLook } from '../entityLook';
import { Menu, type MenuItem } from '../components/Menu';
import { useEditorState, useServices } from '../services';

const DRAG_TYPE = 'application/x-creeper-entity';

interface Row {
  readonly entity: Entity;
  readonly depth: number;
  readonly hasChildren: boolean;
  readonly open: boolean;
  readonly hidden: boolean;
}

function buildRows(scene: SceneDocument, expanded: ReadonlySet<EntityId>, filter: string): Row[] {
  const rows: Row[] = [];
  let shown: Set<EntityId> | null = null;
  if (filter) {
    shown = new Set();
    for (const entity of scene.entities.values()) {
      if (!entity.name.toLowerCase().includes(filter)) continue;
      shown.add(entity.id);
      for (const ancestor of ancestorsOf(scene, entity.id)) shown.add(ancestor.id);
    }
  }
  const walk = (parentId: EntityId | null, depth: number, hidden: boolean) => {
    for (const entity of childrenOf(scene, parentId)) {
      if (shown && !shown.has(entity.id)) continue;
      const hasChildren = childrenOf(scene, entity.id).length > 0;
      const open = hasChildren && (shown !== null || expanded.has(entity.id));
      const isHidden = hidden || !entity.visible;
      rows.push({ entity, depth, hasChildren, open, hidden: isHidden });
      if (open) walk(entity.id, depth + 1, isHidden);
    }
  };
  walk(null, 0, false);
  return rows;
}

export function HierarchyPanel() {
  const { editor } = useServices();
  const scene = useEditorState((s) => s.scene);
  const selection = useEditorState((s) => s.selection);
  const [expanded, setExpanded] = useState<ReadonlySet<EntityId>>(new Set());
  const [filter, setFilter] = useState('');
  const [renaming, setRenaming] = useState<EntityId | null>(null);
  const [dropTarget, setDropTarget] = useState<EntityId | 'root' | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const anchor = useRef<EntityId | null>(null);
  const dragged = useRef<readonly EntityId[]>([]);
  const list = useRef<HTMLDivElement>(null);
  const selected = useMemo(() => new Set(selection), [selection]);
  const rows = useMemo(() => (scene ? buildRows(scene, expanded, filter.trim().toLowerCase()) : []), [scene, expanded, filter]);
  const primary = selection.at(-1);

  // Reveal what was selected in the viewport
  useEffect(() => {
    if (!scene || !primary) return;
    const parents = ancestorsOf(scene, primary).map((e) => e.id);
    setExpanded((old) => (parents.every((id) => old.has(id)) ? old : new Set([...old, ...parents])));
    requestAnimationFrame(() => list.current?.querySelector(`[data-id="${CSS.escape(primary)}"]`)?.scrollIntoView({ block: 'nearest' }));
  }, [primary]); // eslint-disable-line -- only when the selection moves

  const setOpen = (id: EntityId, open: boolean) => setExpanded((old) => {
    const next = new Set(old);
    if (open) next.add(id);
    else next.delete(id);
    return next;
  });

  const onRowClick = (event: MouseEvent, id: EntityId) => {
    if (event.shiftKey && anchor.current) {
      const ids = rows.map((r) => r.entity.id);
      const [from, to] = [ids.indexOf(anchor.current), ids.indexOf(id)].sort((a, b) => a - b) as [number, number];
      if (from >= 0) return editor.select([...ids.slice(from, to + 1).filter((other) => other !== id), id]);
    }
    anchor.current = id;
    if (event.ctrlKey || event.metaKey) editor.toggleSelected(id);
    else editor.select([id]);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target instanceof HTMLInputElement) return;
    const index = rows.findIndex((r) => r.entity.id === primary);
    const row = rows[index];
    const go = (next: Row | undefined) => next && editor.select([next.entity.id]);
    switch (event.key) {
      case 'ArrowDown': go(rows[index + 1]); break;
      case 'ArrowUp': go(rows[index < 0 ? rows.length - 1 : index - 1]); break;
      case 'ArrowRight': if (row?.hasChildren) setOpen(row.entity.id, true); break;
      case 'ArrowLeft':
        if (row?.open) setOpen(row.entity.id, false);
        else if (row?.entity.parentId) editor.select([row.entity.parentId]);
        break;
      case 'F2': if (row && row.entity.kind !== 'override') setRenaming(row.entity.id); break;
      default: return;
    }
    event.preventDefault();
  };

  const canDrop = (parentId: EntityId | null) =>
    scene !== null && dragged.current.length > 0 && dragged.current.every((id) => canReparent(scene, id, parentId));

  const onDragOver = (event: DragEvent, target: EntityId | null) => {
    if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
    event.stopPropagation();
    if (!canDrop(target)) return setDropTarget(null);
    event.preventDefault();
    setDropTarget(target ?? 'root');
  };

  const onDrop = (event: DragEvent, target: EntityId | null) => {
    if (!canDrop(target)) return;
    event.preventDefault();
    event.stopPropagation();
    editor.reparent(dragged.current, target);
    if (target) setOpen(target, true);
    setDropTarget(null);
  };

  const openMenu = (event: MouseEvent, entity: Entity | null) => {
    event.preventDefault();
    event.stopPropagation();
    if (!entity) return setMenu({ x: event.clientX, y: event.clientY, items: [...createMenu(editor), '-', 'paste'] });
    if (!selected.has(entity.id)) editor.select([entity.id]);
    const locked = entity.kind === 'override';
    const { prefab } = entity;
    setMenu({ x: event.clientX, y: event.clientY, items: [
      { label: 'Rename', disabled: locked, run: () => setRenaming(entity.id) },
      { label: 'Create inside', disabled: locked || prefab !== null, items: createMenu(editor, entity.id) },
      ...(prefab ? [{ label: `Open prefab ${prefab}`, run: () => void editPrefab(editor, prefab) }, 'unpackPrefab' as const] : ['createPrefab' as const]),
      'toRoot', '-', 'copy', 'paste', 'duplicate', '-', 'focus', 'remove',
    ] });
  };

  return (
    <div className="panel">
      <div className="panel-bar">
        <label className="search">
          <Search size={14} />
          <input aria-label="Search objects" placeholder="Search" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </label>
        <button type="button" className="icon-button create" title="Create object" aria-label="Create object" aria-haspopup="menu" disabled={!scene}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setMenu({ x: rect.left, y: rect.bottom + 2, items: createMenu(editor) });
          }}
        >
          <Plus size={16} />
        </button>
      </div>
      <div className="tree-head" aria-hidden><Eye size={13} /><span>Name</span><span className="tree-type">Type</span></div>
      <div
        ref={list}
        className={`tree outliner ${dropTarget === 'root' ? 'drop' : ''}`}
        role="tree"
        aria-label="Scene objects"
        aria-multiselectable
        tabIndex={0}
        onKeyDown={onKeyDown}
        onClick={(e) => { if (e.target === e.currentTarget) editor.select([]); }}
        onContextMenu={(e) => openMenu(e, null)}
        onDragEnter={(e) => onDragOver(e, null)}
        onDragOver={(e) => onDragOver(e, null)}
        onDragLeave={() => setDropTarget(null)}
        onDrop={(e) => onDrop(e, null)}
      >
        {rows.map(({ entity, depth, hasChildren, open, hidden }) => {
          const look = entityLook(entity);
          const Icon = look.icon;
          return (
            <div
              key={entity.id}
              data-id={entity.id}
              role="treeitem"
              aria-selected={selected.has(entity.id)}
              aria-expanded={hasChildren ? open : undefined}
              aria-level={depth + 1}
              className={`tree-row ${selected.has(entity.id) ? 'selected' : ''} ${hidden ? 'hidden-entity' : ''} ${dropTarget === entity.id ? 'drop' : ''}`}
              style={{ paddingLeft: 4 }}
              draggable={renaming !== entity.id}
              onClick={(e) => onRowClick(e, entity.id)}
              onDoubleClick={() => editor.focusSelection()}
              onContextMenu={(e) => openMenu(e, entity)}
              onDragStart={(e) => {
                dragged.current = selected.has(entity.id) ? selection : [entity.id];
                e.dataTransfer.setData(DRAG_TYPE, entity.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={() => { dragged.current = []; setDropTarget(null); }}
              onDragEnter={(e) => onDragOver(e, entity.id)}
              onDragOver={(e) => onDragOver(e, entity.id)}
              onDrop={(e) => onDrop(e, entity.id)}
            >
              <button
                type="button"
                className={`visibility ${entity.visible ? '' : 'off'}`}
                tabIndex={-1}
                title={entity.visible ? 'Hide' : 'Show'}
                aria-label={entity.visible ? 'Hide' : 'Show'}
                onClick={(e) => { e.stopPropagation(); editor.patch('Visibility', [entity.id], { visible: !entity.visible }); }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                {entity.visible ? <Eye size={14} /> : <EyeOff size={14} />}
              </button>
              <button
                type="button"
                className={`twisty ${open ? 'open' : ''}`}
                tabIndex={-1}
                aria-label={open ? 'Collapse' : 'Expand'}
                style={{ marginLeft: depth * 14, visibility: hasChildren ? 'visible' : 'hidden' }}
                onClick={(e) => { e.stopPropagation(); setOpen(entity.id, !open); }}
                onDoubleClick={(e) => e.stopPropagation()}
              >
                <ChevronRight size={14} />
              </button>
              <Icon size={14} className={`kind ${entity.prefab ? 'prefab' : entity.kind}`} />
              {renaming === entity.id ? (
                <input
                  className="rename"
                  aria-label="Name"
                  autoFocus
                  defaultValue={entity.name}
                  onFocus={(e) => e.target.select()}
                  onClick={(e) => e.stopPropagation()}
                  onDoubleClick={(e) => e.stopPropagation()}
                  onBlur={(e) => { setRenaming(null); if (e.target.value.trim()) editor.rename(entity.id, e.target.value); }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                    if (e.key === 'Escape') { e.stopPropagation(); e.currentTarget.value = entity.name; e.currentTarget.blur(); }
                  }}
                />
              ) : <span className="tree-name">{entity.name}</span>}
              <span className="tree-type">{look.label}</span>
            </div>
          );
        })}
        {scene && rows.length === 0 && <p className="empty">{filter ? 'No object matches.' : 'This scene is empty. Create an object with +, or drag a model from Project into the viewport.'}</p>}
      </div>
      {scene && <p className="tree-foot">{scene.entities.size} {scene.entities.size === 1 ? 'object' : 'objects'}{selection.length > 0 && ` (${selection.length} selected)`}</p>}
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}
