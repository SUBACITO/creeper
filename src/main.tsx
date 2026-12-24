import { createRoot } from 'react-dom/client';
import { Editor } from './application/editor';
import { HttpProjectGateway, assetHref } from './infrastructure/http/httpProjectGateway';
import { ViteScriptCatalog } from './infrastructure/scripts/viteScriptCatalog';
import { ThreeViewport } from './infrastructure/three/ThreeViewport';
import { ThumbnailRenderer } from './infrastructure/three/ThumbnailRenderer';
import { App } from './ui/App';

const LAST_SCENES = 'creeper.lastScenes';

/** Last opened scene of each project. */
function readLastScenes(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(LAST_SCENES) ?? '{}') ?? {};
  } catch {
    return {};
  }
}

const editor = new Editor(new HttpProjectGateway());
const scripts = new ViteScriptCatalog();
const viewport = new ThreeViewport(editor, (url) => {
  const { project, assets } = editor.state;
  return project && assetHref(project, assets, url);
}, () => scripts.classes);
editor.attachView(viewport);
editor.attachScripts(scripts);

// The address names the open project, so reloading the page returns to it
const projectInAddress = decodeURIComponent(location.hash.slice(1));
editor.store.subscribe(() => {
  const { project, scene, busy } = editor.state;
  document.title = project ? `${project.name} – Creeper` : 'Creeper';
  const hash = project ? `#${encodeURIComponent(project.id)}` : '';
  if (busy !== 'loading' && location.hash !== hash) history.replaceState(null, '', location.pathname + hash);
  if (project && scene) {
    const last = readLastScenes();
    if (last[project.id] !== scene.name) localStorage.setItem(LAST_SCENES, JSON.stringify({ ...last, [project.id]: scene.name }));
  }
});
window.addEventListener('beforeunload', (event) => {
  if (editor.hasUnsavedChanges()) event.preventDefault();
});

// Files may have changed in another program
window.addEventListener('focus', () => void editor.refreshFiles());

createRoot(document.getElementById('root')!).render(
  <App services={{ editor, viewport, thumbnails: new ThumbnailRenderer(viewport.models) }} />,
);
void editor.start({ project: projectInAddress, scene: readLastScenes()[projectInAddress] });
