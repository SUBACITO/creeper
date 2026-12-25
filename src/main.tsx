import { createRoot } from 'react-dom/client';
import { colyseus } from '../net/client';
import { Editor } from './application/editor';
import { HttpProjectGateway, assetHref } from './infrastructure/http/httpProjectGateway';
import { ViteScriptCatalog } from './infrastructure/scripts/viteScriptCatalog';
import { ThreeViewport } from './infrastructure/three/ThreeViewport';
import { ThumbnailRenderer } from './infrastructure/three/ThumbnailRenderer';
import { App } from './ui/App';
import { PlayWindow } from './ui/PlayWindow';

/** Scene to play at once: this window is one more player, not an editor. */
const sceneToPlay = new URLSearchParams(location.search).get('play');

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
}, () => scripts.classes, sceneToPlay ? { ...colyseus, memory: sessionStorage } : colyseus);
editor.attachView(viewport);
editor.attachScripts(scripts);

// The address names the open project, so reloading the page returns to it
const projectInAddress = decodeURIComponent(location.hash.slice(1));
if (!sceneToPlay) editor.store.subscribe(() => {
  const { project, scene, busy } = editor.state;
  document.title = project ? `${project.name} – Creeper` : 'Creeper';
  const hash = project ? `#${encodeURIComponent(project.id)}` : '';
  if (busy !== 'loading' && location.hash !== hash) history.replaceState(null, '', location.pathname + hash);
  if (project && scene && !scene.prefab) {
    const last = readLastScenes();
    if (last[project.id] !== scene.name) localStorage.setItem(LAST_SCENES, JSON.stringify({ ...last, [project.id]: scene.name }));
  }
});
window.addEventListener('beforeunload', (event) => {
  if (editor.hasUnsavedChanges()) event.preventDefault();
});

// Files may have changed in another program
if (!sceneToPlay) window.addEventListener('focus', () => void editor.refreshFiles());

const services = { editor, viewport, thumbnails: new ThumbnailRenderer(viewport.models) };
createRoot(document.getElementById('root')!).render(sceneToPlay ? <PlayWindow services={services} /> : <App services={services} />);
await editor.start({ project: projectInAddress, scene: sceneToPlay ?? readLastScenes()[projectInAddress] });
if (sceneToPlay) {
  document.title = `${editor.state.project?.name ?? 'Game'} – Player`;
  await editor.play();
}
