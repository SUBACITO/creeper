import { Boxes, CornerLeftUp, Folder } from 'lucide-react';
import { useEffect, useState, type KeyboardEvent } from 'react';
import type { FolderListing } from '../../domain/project';
import { useServices } from '../services';

interface FolderPickerProps {
  readonly path: string;
  readonly onChange: (path: string) => void;
  /** Called when a project is clicked. Without it, projects are ordinary folders. */
  readonly onProject?: (path: string) => void;
}

/** Folders of this computer. The browser's own picker does not tell a page where a folder is. */
export function FolderPicker({ path, onChange, onProject }: FolderPickerProps) {
  const { editor } = useServices();
  const [listing, setListing] = useState<FolderListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState(path);

  useEffect(() => {
    let current = true;
    setTyped(path);
    editor.listFolders(path).then(
      (result) => { if (current) { setListing(result); setError(null); } },
      (reason: Error) => { if (current) { setListing(null); setError(reason.message); } },
    );
    return () => { current = false; };
  }, [editor, path]);

  const commit = () => { if (typed.trim() !== path) onChange(typed.trim()); };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    commit();
  };
  return (
    <div className="folder-picker">
      <div className="folder-path">
        <button
          type="button" className="icon-button" title="Up one folder" aria-label="Up one folder"
          disabled={listing ? listing.parent === null : !path} onClick={() => onChange(listing?.parent ?? '')}
        >
          <CornerLeftUp size={15} />
        </button>
        <input className="input" aria-label="Folder" spellCheck={false} value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={onKeyDown} onBlur={commit} />
      </div>
      <div className="folder-list">
        {error && <p className="component-error">{error}</p>}
        {listing?.folders.map((folder) => {
          const project = folder.isProject && onProject;
          return (
            <button key={folder.path} type="button" className={project ? 'is-project' : ''} onClick={() => (project ? project(folder.path) : onChange(folder.path))}>
              {folder.isProject ? <Boxes size={15} /> : <Folder size={15} />} {folder.name}
            </button>
          );
        })}
        {listing?.folders.length === 0 && <p className="empty">No folders here.</p>}
      </div>
    </div>
  );
}
