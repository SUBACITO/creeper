import { Box, ChevronRight, Clapperboard, CodeXml, File, Folder, FolderOpen, Image, Package, Plus, RefreshCw, Search, Type, Upload, Volume2, type LucideIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { assetKind, folderOf, nameOf, type ProjectEntry } from '../../domain/project';
import { UI_COMPONENT } from '../../domain/ui';
import { ASSET_DRAG_TYPE, AssetPicture, PREFAB_DRAG_TYPE } from '../components/AssetPicture';
import { Menu, type MenuItem } from '../components/Menu';
import { deleteAsset, editPrefab, newFolder, newScene, newScript, switchScene } from '../flows';
import { useEditorState, useServices } from '../services';

const ICONS: Record<ProjectEntry['kind'], LucideIcon> = { folder: Folder, scene: Clapperboard, prefab: Package, script: CodeXml, model: Box, image: Image, sound: Volume2, font: Type, file: File };

const KIND_LABELS: Record<ProjectEntry['kind'], string> = { folder: 'Folder', scene: 'Scene', prefab: 'Prefab', script: 'Script', model: 'Model', image: 'Picture', sound: 'Sound', font: 'Font', file: 'File' };

const formatSize = (bytes: number) => (bytes < 1e6 ? `${Math.ceil(bytes / 1e3)} KB` : `${(bytes / 1e6).toFixed(1)} MB`);

/** The folder of the open project: folders on the left, what is in the chosen one on the right. */
export function ProjectPanel() {
  const { editor, viewport } = useServices();
  const sound = useRef<{ url: string; stop: () => void } | null>(null);
  const project = useEditorState((s) => s.project);
  const files = useEditorState((s) => s.files);
  const opened = useEditorState((s) => s.scene && `${s.scene.prefab ? 'prefab' : 'scene'}:${s.scene.name}`);
  const [filter, setFilter] = useState('');
  const [chosen, setChosen] = useState('');
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  // The folder may have been deleted or renamed outside the editor
  const folder = files.some((f) => f.kind === 'folder' && f.path === chosen) ? chosen : '';
  const query = filter.trim().toLowerCase();
  const shown = useMemo(() => {
    const found = files.filter((f) => (query ? f.kind !== 'folder' && nameOf(f.path).toLowerCase().includes(query) : folderOf(f.path) === folder));
    return [...found.filter((f) => f.kind === 'folder'), ...found.filter((f) => f.kind !== 'folder')];
  }, [files, folder, query]);

  const goTo = (path: string) => { setFilter(''); setChosen(path); };
  /** Show a file that was just made. */
  const reveal = (kind: ProjectEntry['kind'], ref: string | null | undefined) => {
    const made = ref && editor.state.files.find((f) => f.kind === kind && f.ref === ref);
    if (made) goTo(folderOf(made.path));
  };
  const importFiles = async (list: readonly File[]) => {
    const [first] = await editor.importAssets(list, folder);
    if (first) reveal(assetKind(first.url)!, first.url);
  };

  const open = (entry: ProjectEntry) => {
    switch (entry.kind) {
      case 'folder': return goTo(entry.path);
      case 'scene': return void switchScene(editor, entry.ref!);
      case 'model': {
        const asset = editor.state.assets.find((a) => a.url === entry.ref);
        if (asset && editor.state.scene) void editor.placeModel(asset);
        return;
      }
      case 'prefab': return void editPrefab(editor, entry.ref!);
      case 'image': return putImage(entry);
      case 'sound': return listen(entry.ref!);
      case 'font': return editor.setComponentField(UI_COMPONENT, 'font', entry.ref!);
      default: return void editor.openFile(entry.path);
    }
  };

  /** On what is selected. */
  const putImage = ({ ref }: ProjectEntry) => { for (const id of editor.state.selection) editor.setTexture(id, ref!); };

  const putSound = ({ ref }: ProjectEntry) => { for (const id of editor.state.selection) editor.setSound(id, ref!); };
  /** Again to stop. */
  const listen = (url: string) => {
    const last = sound.current;
    sound.current = null;
    last?.stop();
    if (last?.url === url) return;
    const now = { url, stop: () => {} };
    sound.current = now;
    now.stop = viewport.listen(url, () => { if (sound.current === now) sound.current = null; });
  };

  const createItems = (): MenuItem[] => [
    { label: 'Folder…', run: () => void newFolder(editor, folder) },
    { label: 'Scene…', run: () => void newScene(editor).then((name) => reveal('scene', name)) },
    { label: 'Script…', run: () => void newScript(editor).then((name) => reveal('script', name)) },
  ];

  const openMenu = (event: MouseEvent, entry: ProjectEntry | null) => {
    event.preventDefault();
    event.stopPropagation();
    if (!project) return;
    const at = { x: event.clientX, y: event.clientY };
    if (!entry) {
      return setMenu({ ...at, items: [
        { label: 'Create', items: createItems() },
        { label: 'Import model, picture, sound or font…', run: () => picker.current!.click() },
        '-',
        { label: 'Refresh', run: () => void editor.refreshFiles() },
      ] });
    }
    const onSelected = entry.kind === 'image' || entry.kind === 'font';
    const asset = (onSelected || entry.kind === 'model' || entry.kind === 'sound') && editor.state.assets.find((a) => a.url === entry.ref);
    setMenu({ ...at, items: [
      ...(entry.kind === 'prefab' ? [{ label: 'Place in scene', disabled: !editor.state.scene, run: () => editor.placePrefab(entry.ref!) }] : []),
      ...(entry.kind === 'sound' ? [{ label: 'Put on selected object', disabled: !editor.state.selection.length, run: () => putSound(entry) }] : []),
      { label: entry.kind === 'sound' ? 'Listen / Stop' : onSelected ? 'Put on selected object' : asset ? 'Place in scene' : 'Open', disabled: onSelected ? !editor.state.selection.length : entry.kind === 'model' && !editor.state.scene, run: () => open(entry) },
      ...(query ? [{ label: 'Show in folder', run: () => goTo(folderOf(entry.path)) }] : []),
      { label: 'Copy path', run: () => void navigator.clipboard.writeText(entry.path) },
      ...(asset ? [
        { label: 'Copy URL', run: () => void navigator.clipboard.writeText(asset.url) },
        '-' as const,
        { label: 'Delete…', danger: true, run: () => void deleteAsset(editor, asset) },
      ] : []),
    ] });
  };

  const onDrop = (event: DragEvent) => {
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    void importFiles([...event.dataTransfer.files]);
  };

  return (
    <div className="panel" onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={onDrop}>
      <div className="panel-bar">
        <button
          type="button"
          className="button"
          title="Create"
          aria-label="Create file"
          aria-haspopup="menu"
          disabled={!project}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            setMenu({ x: rect.left, y: rect.bottom + 2, items: createItems() });
          }}
        >
          <Plus className="add" size={15} /> Add
        </button>
        <button type="button" className="button" disabled={!project} onClick={() => picker.current!.click()}><Upload size={14} /> Import</button>
        {project && <Path project={project.name} folder={folder} searching={query !== ''} onChoose={goTo} />}
        <label className="search">
          <Search size={14} />
          <input aria-label="Search project" placeholder="Search project" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </label>
        <button type="button" className="icon-button" title="Refresh" aria-label="Refresh" onClick={() => void editor.refreshFiles()}><RefreshCw size={15} /></button>
        <input ref={picker} type="file" accept=".glb,.png,.jpg,.jpeg,.webp,.mp3,.ogg,.wav,.ttf,.otf,.woff,.woff2" multiple hidden onChange={(e) => { void importFiles([...e.target.files!]); e.target.value = ''; }} />
      </div>
      {project && (
        <div className="files">
          <FolderTree name={project.name} files={files} folder={folder} onChoose={goTo} />
          <div className="files-content" onContextMenu={(e) => openMenu(e, null)}>
            <div className="asset-grid">
              {shown.map((entry) => (
                <EntryCard
                  key={`${project.id}:${entry.path}`}
                  entry={entry}
                  active={`${entry.kind}:${entry.ref}` === opened}
                  where={query ? folderOf(entry.path) || project.name : null}
                  onOpen={() => open(entry)}
                  onMenu={(e) => openMenu(e, entry)}
                />
              ))}
              {shown.length === 0 && <p className="empty">{query ? 'No file matches.' : 'This folder is empty.'}</p>}
            </div>
            <p className="files-foot">{shown.length} {shown.length === 1 ? 'item' : 'items'}</p>
          </div>
        </div>
      )}
      {menu && <Menu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

function Path({ project, folder, searching, onChoose }: { project: string; folder: string; searching: boolean; onChoose: (path: string) => void }) {
  const parts = folder ? folder.split('/') : [];
  return (
    <nav className="files-path" aria-label="Folder">
      {searching ? <span>Results in {project}</span> : [project, ...parts].map((part, i) => (
        <span key={i}>
          {i > 0 && <ChevronRight size={12} />}
          <button type="button" aria-current={i === parts.length} onClick={() => onChoose(parts.slice(0, i).join('/'))}>{part}</button>
        </span>
      ))}
    </nav>
  );
}

interface TreeProps {
  readonly name: string;
  readonly files: readonly ProjectEntry[];
  readonly folder: string;
  readonly onChoose: (path: string) => void;
}

function FolderTree({ name, files, folder, onChoose }: TreeProps) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const folders = useMemo(() => files.filter((f) => f.kind === 'folder').map((f) => f.path), [files]);
  const setOpen = (path: string, open: boolean) => setExpanded((old) => {
    const next = new Set(old);
    if (open) next.add(path);
    else next.delete(path);
    return next;
  });
  // Opening a folder on the right shows where it is
  useEffect(() => {
    const parts = folder.split('/');
    setExpanded((old) => new Set([...old, ...parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/'))]));
  }, [folder]);

  const rows: { path: string; depth: number; hasChildren: boolean }[] = [];
  const walk = (parent: string, depth: number) => {
    for (const path of folders) {
      if (folderOf(path) !== parent) continue;
      rows.push({ path, depth, hasChildren: folders.some((f) => folderOf(f) === path) });
      if (expanded.has(path)) walk(path, depth + 1);
    }
  };
  rows.push({ path: '', depth: 0, hasChildren: false });
  walk('', 1);

  const onKeyDown = (event: KeyboardEvent) => {
    const index = rows.findIndex((r) => r.path === folder);
    const next = { ArrowDown: rows[index + 1], ArrowUp: rows[index - 1] }[event.key];
    if (next) onChoose(next.path);
    else if (event.key === 'ArrowRight') setOpen(folder, true);
    else if (event.key === 'ArrowLeft') {
      if (expanded.has(folder)) setOpen(folder, false);
      else onChoose(folderOf(folder));
    } else return;
    event.preventDefault();
  };

  return (
    <div className="tree files-tree" role="tree" aria-label="Project folders" tabIndex={0} onKeyDown={onKeyDown}>
      {rows.map(({ path, depth, hasChildren }) => {
        const open = path === '' || expanded.has(path);
        const Icon = open && (hasChildren || path === '') ? FolderOpen : Folder;
        return (
          <div
            key={path}
            role="treeitem"
            aria-level={depth + 1}
            aria-selected={path === folder}
            aria-expanded={hasChildren ? open : undefined}
            className={`tree-row ${path === folder ? 'selected' : ''}`}
            style={{ paddingLeft: 4 + depth * 14 }}
            onClick={() => onChoose(path)}
            onDoubleClick={() => { if (hasChildren) setOpen(path, !open); }}
          >
            <button
              type="button"
              className={`twisty ${open ? 'open' : ''}`}
              tabIndex={-1}
              aria-label={open ? 'Collapse' : 'Expand'}
              style={{ visibility: hasChildren ? 'visible' : 'hidden' }}
              onClick={(e) => { e.stopPropagation(); setOpen(path, !open); }}
              onDoubleClick={(e) => e.stopPropagation()}
            >
              <ChevronRight size={14} />
            </button>
            <Icon size={14} className="kind" />
            <span className="tree-name">{path ? nameOf(path) : name}</span>
          </div>
        );
      })}
    </div>
  );
}

interface CardProps {
  readonly entry: ProjectEntry;
  /** The scene that is open. */
  readonly active: boolean;
  /** Folder to name under a search result. */
  readonly where: string | null;
  readonly onOpen: () => void;
  readonly onMenu: (event: MouseEvent) => void;
}

const HINTS: Record<ProjectEntry['kind'], string> = {
  folder: 'Double-click to open',
  scene: 'Double-click to open the scene',
  prefab: 'Drag into the viewport to place, or double-click to edit',
  script: 'Double-click to edit',
  sound: 'Drag onto an object, or double-click to listen',
  model: 'Drag into the viewport, or double-click to place',
  image: 'Drag onto an object, or double-click to put it on the selected one',
  font: 'Drag onto a text, or double-click to use it for the selected one',
  file: 'Double-click to open in your code editor',
};

function EntryCard({ entry, active, where, onOpen, onMenu }: CardProps) {
  const { kind, path, ref } = entry;
  const Icon = ICONS[kind];
  return (
    <button
      type="button"
      className={`asset ${kind} ${active ? 'active' : ''}`}
      title={`${path}\n${HINTS[kind]}`}
      draggable={kind === 'model' || kind === 'image' || kind === 'sound' || kind === 'font' || kind === 'prefab'}
      onDragStart={(e) => { if (ref) e.dataTransfer.setData(kind === 'prefab' ? PREFAB_DRAG_TYPE : ASSET_DRAG_TYPE, ref); }}
      onDoubleClick={onOpen}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); onOpen(); } }}
      onContextMenu={onMenu}
    >
      <span className="asset-picture">{kind === 'model' || kind === 'image' ? <AssetPicture url={ref!} fallback={<Icon size={24} />} /> : <Icon size={kind === 'folder' ? 52 : 28} />}</span>
      <span className="asset-name">{nameOf(path)}</span>
      <span className="asset-size">{where ?? (kind === 'folder' ? '' : `${KIND_LABELS[kind]} · ${active ? 'Open' : formatSize(entry.size)}`)}</span>
    </button>
  );
}
