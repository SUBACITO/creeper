import { Boxes, FolderOpen, Plus, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { ProjectSummary } from '../domain/project';
import { FolderPicker } from './components/FolderPicker';
import { Logo } from './components/Logo';
import { useEditorState, useServices } from './services';

type Page = 'list' | 'new' | 'open';

/** Shown while no project is open: choose one, create one, or find one on disk. */
export function Hub() {
  const [page, setPage] = useState<Page>('list');
  const loading = useEditorState((s) => s.busy === 'loading');
  if (loading) return <main className="hub"><p className="empty">Opening…</p></main>;
  return (
    <main className="hub">
      <header className="hub-header">
        <Logo size={26} />
        <strong className="brand">Creeper</strong>
        {page === 'list' && (
          <>
            <button type="button" className="button" onClick={() => setPage('open')}><FolderOpen size={14} /> Open project</button>
            <button type="button" className="button primary" onClick={() => setPage('new')}><Plus size={14} /> New project</button>
          </>
        )}
      </header>
      <div className="hub-body">
        {page === 'list' && <Projects />}
        {page === 'new' && <NewProject onCancel={() => setPage('list')} />}
        {page === 'open' && <OpenProject onCancel={() => setPage('list')} />}
      </div>
    </main>
  );
}

function Projects() {
  const projects = useEditorState((s) => s.projects);
  if (!projects.length) return <p className="empty">No projects yet. Create one, or open a folder that has a creeper.json.</p>;
  return (
    <>
      <h2>Projects</h2>
      <ul className="project-list">{projects.map((project) => <ProjectCard key={project.id} project={project} />)}</ul>
    </>
  );
}

function ProjectCard({ project }: { project: ProjectSummary }) {
  const { editor } = useServices();
  const { id, name, path, error, lastOpened } = project;
  return (
    <li>
      <button type="button" className="project" disabled={error !== null} onClick={() => void editor.openProject(id)}>
        <span className="project-art"><Boxes size={40} strokeWidth={1.25} /></span>
        <span className="project-text">
          <strong>{name}</strong>
          <small className="project-path" title={path}>{path}</small>
          <time dateTime={new Date(lastOpened).toISOString()}>{new Date(lastOpened).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</time>
          {error && <small className="component-error">{error}</small>}
        </span>
      </button>
      <button
        type="button" className="icon-button" title="Remove from this list. The folder stays on disk." aria-label={`Remove ${name} from the list`}
        onClick={() => void editor.forgetProject(id)}
      >
        <X size={15} />
      </button>
    </li>
  );
}

function NewProject({ onCancel }: { onCancel: () => void }) {
  const { editor } = useServices();
  const [name, setName] = useState('');
  const [location, setLocation] = useState(editor.state.projectLocation);
  const separator = location.includes('\\') ? '\\' : '/';
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void editor.createProject(name.trim(), location);
  };
  return (
    <form className="hub-page" onSubmit={submit}>
      <h2>New project</h2>
      <label>Name<input className="input" autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
      <div className="hub-field">Location<FolderPicker path={location} onChange={setLocation} /></div>
      <p className="hub-result">{name.trim() && location ? <>Creates <b>{location.replace(/[\\/]$/, '')}{separator}{name.trim()}</b></> : 'Choose a name and a location.'}</p>
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onCancel}>Cancel</button>
        <button type="submit" className="button primary" disabled={!name.trim() || !location}>Create</button>
      </div>
    </form>
  );
}

function OpenProject({ onCancel }: { onCancel: () => void }) {
  const { editor } = useServices();
  const [path, setPath] = useState(editor.state.projectLocation);
  return (
    <div className="hub-page">
      <h2>Open project</h2>
      <p className="hub-result">Click a project, shown in blue. It is a folder with a creeper.json.</p>
      <FolderPicker path={path} onChange={setPath} onProject={(folder) => void editor.openFolder(folder)} />
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onCancel}>Cancel</button>
        <button type="button" className="button primary" disabled={!path} onClick={() => void editor.openFolder(path)}>Open this folder</button>
      </div>
    </div>
  );
}
