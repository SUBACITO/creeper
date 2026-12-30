import { Download, PackageOpen, RefreshCw, Trash2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { removePackage } from '../flows';
import { useEditorState, useServices } from '../services';

/** Models, prefabs and scripts others share as a git repository. */
export function PackagesPanel() {
  const { editor } = useServices();
  const packages = useEditorState((s) => s.project?.packages);
  const busy = useEditorState((s) => s.busy);
  const [url, setUrl] = useState('');
  const installed = Object.entries(packages ?? {});

  const install = async (event: FormEvent) => {
    event.preventDefault();
    if (await editor.installPackage(url)) setUrl('');
  };

  return (
    <div className="panel scroll">
      <form className="package-install" onSubmit={(e) => void install(e)}>
        <input className="input" aria-label="Link of a git repository" placeholder="https://github.com/someone/fluffy-tree" spellCheck={false} value={url} onChange={(e) => setUrl(e.target.value)} />
        <button type="submit" className="button primary" disabled={!url.trim() || busy !== null}>
          <Download size={14} /> {busy === 'installing' ? 'Installing…' : 'Install'}
        </button>
      </form>
      <p className="package-hint">Add # and a tag or branch for one version. Scripts of a package run in Creeper and in your game: install only what you trust.</p>
      {installed.map(([name, { url: link, commit }]) => (
        <div key={name} className="package">
          <PackageOpen size={18} />
          <div><b>{name}</b><span title={link}>{commit.slice(0, 7)} · {link}</span></div>
          <button type="button" className="button" disabled={busy !== null} onClick={() => void editor.installPackage(link)}><RefreshCw size={14} /> Update</button>
          <button type="button" className="icon-button" title={`Remove ${name}`} aria-label={`Remove ${name}`} disabled={busy !== null} onClick={() => void removePackage(editor, name)}><Trash2 size={15} /></button>
        </div>
      ))}
      {!installed.length && <p className="empty">No packages yet. Paste the link of a public git repository.</p>}
    </div>
  );
}
