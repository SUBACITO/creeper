import { Box, Globe, Grid3x3, Magnet, MousePointer2, Move, PanelsTopLeft, Rotate3d, Scaling } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import { CommandButton } from '../components/CommandButton';
import { Statistics } from '../components/Statistics';
import { isImage, isSound } from '../../domain/project';
import { ASSET_DRAG_TYPE, PREFAB_DRAG_TYPE } from '../components/AssetPicture';
import { useEditorState, useServices } from '../services';

export function ViewportPanel() {
  const { editor, viewport } = useServices();
  const container = useRef<HTMLDivElement>(null);
  const tool = useEditorState((s) => s.tool);
  const space = useEditorState((s) => s.space);
  const snap = useEditorState((s) => s.snap);
  const playing = useEditorState((s) => s.play !== 'stopped');
  const loadingScene = useEditorState((s) => s.busy === 'loading');
  const loadingModels = useSyncExternalStore(viewport.stats.subscribe, () => viewport.stats.getState().loadingModels);
  const [grid, setGrid] = useState(true);
  const [ui, setUi] = useState(true);
  useEffect(() => viewport.mount(container.current!), [viewport]);

  const onDrop = async (event: DragEvent) => {
    event.preventDefault();
    if (playing) return;
    const { clientX, clientY } = event;
    const url = event.dataTransfer.getData(ASSET_DRAG_TYPE);
    const files = [...event.dataTransfer.files];
    const point = viewport.pointAt(clientX, clientY);
    const target = viewport.entityAt(clientX, clientY);
    const prefab = event.dataTransfer.getData(PREFAB_DRAG_TYPE);
    if (prefab) return editor.placePrefab(prefab, point);
    const asset = editor.state.assets.find((a) => a.url === url);
    for (const item of asset ? [asset] : await editor.importAssets(files)) {
      if (isSound(item.url)) {
        if (target) editor.setSound(target, item.url);
      } else if (!isImage(item.url)) await editor.placeModel(item, point);
      else if (target) editor.setTexture(target, item.url);
    }
  };

  return (
    <div className={`viewport ${playing ? 'playing' : ''}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => void onDrop(e)}>
      <div className="viewport-canvas" ref={container} />
      {/* Keep the keyboard on the scene, so the arrow keys still move the camera after picking a tool */}
      <div className="viewport-tools" inert={playing} role="toolbar" aria-label="Viewport tools" onMouseDown={(e) => e.preventDefault()}>
        <div>
          <CommandButton command="select" icon={MousePointer2} active={tool === 'select'} />
          <CommandButton command="translate" icon={Move} active={tool === 'translate'} />
          <CommandButton command="rotate" icon={Rotate3d} active={tool === 'rotate'} />
          <CommandButton command="scale" icon={Scaling} active={tool === 'scale'} />
        </div>
        <div>
          <CommandButton command="toggleSpace" icon={space === 'world' ? Globe : Box} active={space === 'local'} />
          <CommandButton command="toggleSnap" icon={Magnet} active={snap} />
          <button
            type="button"
            className={`icon-button ${grid ? 'active' : ''}`}
            title="Grid"
            aria-label="Grid"
            aria-pressed={grid}
            onClick={() => { viewport.setGridVisible(!grid); setGrid(!grid); }}
          >
            <Grid3x3 size={16} />
          </button>
          <button
            type="button"
            className={`icon-button ${ui ? 'active' : ''}`}
            title="Show the game's UI"
            aria-label="Game UI"
            aria-pressed={ui}
            onClick={() => { viewport.setUiVisible(!ui); setUi(!ui); }}
          >
            <PanelsTopLeft size={16} />
          </button>
        </div>
      </div>
      <Statistics />
      {(loadingScene || loadingModels > 0) && (
        <p className="viewport-loading" role="status">{loadingScene ? 'Opening scene…' : `Loading ${loadingModels} models…`}</p>
      )}
    </div>
  );
}
