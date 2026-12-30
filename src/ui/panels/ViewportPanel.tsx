import { Box, Film, Globe, Grid3x3, Magnet, MousePointer2, Move, PanelsTopLeft, Rotate3d, Scaling } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import { CommandButton } from '../components/CommandButton';
import { useDevice } from '../components/DevicePicker';
import { Statistics } from '../components/Statistics';
import { aspectRatioValue } from '../../domain/cinema';
import { assetKind } from '../../domain/project';
import { UI_COMPONENT } from '../../domain/ui';
import { ASSET_DRAG_TYPE, PREFAB_DRAG_TYPE } from '../components/AssetPicture';
import { openPanel } from '../openPanel';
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
  const viewWidth = useSyncExternalStore(viewport.stats.subscribe, () => viewport.stats.getState().width);
  const viewHeight = useSyncExternalStore(viewport.stats.subscribe, () => viewport.stats.getState().height);
  const cinema = useSyncExternalStore(viewport.cinema.subscribe, () => viewport.cinema.getState());
  const [grid, setGrid] = useState(true);
  const [ui, setUi] = useState(true);
  useEffect(() => viewport.mount(container.current!), [viewport]);
  const panel = useRef<HTMLDivElement>(null);
  const device = useDevice(panel, playing);

  const targetAspect = aspectRatioValue(cinema.letterbox);
  const currentAspect = viewWidth > 0 && viewHeight > 0 ? viewWidth / viewHeight : 16 / 9;
  const barHeightPct = targetAspect && targetAspect > currentAspect
    ? Math.max(0, ((1 - currentAspect / targetAspect) / 2) * 100)
    : 0;
  const barWidthPct = targetAspect && targetAspect < currentAspect
    ? Math.max(0, ((1 - targetAspect / currentAspect) / 2) * 100)
    : 0;

  const onDrop = async (event: DragEvent) => {
    event.preventDefault();
    if (playing) return;
    const { clientX, clientY } = event;
    const url = event.dataTransfer.getData(ASSET_DRAG_TYPE);
    const files = [...event.dataTransfer.files];
    const point = viewport.pointAt(clientX, clientY);
    const target = viewport.entityAt(clientX, clientY);
    const ui = viewport.uiAt(event.target);
    const prefab = event.dataTransfer.getData(PREFAB_DRAG_TYPE);
    if (prefab) return editor.placePrefab(prefab, point);
    const asset = editor.state.assets.find((a) => a.url === url);
    for (const item of asset ? [asset] : await editor.importAssets(files)) {
      switch (assetKind(item.url)) {
        case 'model': await editor.placeModel(item, point); break;
        case 'sound': if (target) editor.setSound(target, item.url); break;
        case 'image': if (ui ?? target) editor.setTexture((ui ?? target)!, item.url); break;
        case 'font':
          if (ui) editor.select([ui]);
          editor.setComponentField(UI_COMPONENT, 'font', item.url);
      }
    }
  };

  return (
    <div ref={panel} className={`viewport ${playing ? 'playing' : ''}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => void onDrop(e)}>
      <div {...device.screen}>
        <div className="viewport-canvas" ref={container} />
        {barHeightPct > 0.2 && (
          <>
            <div className="viewport-letterbox top" style={{ height: `${barHeightPct}%` }} />
            <div className="viewport-letterbox bottom" style={{ height: `${barHeightPct}%` }} />
          </>
        )}
        {barWidthPct > 0.2 && (
          <>
            <div className="viewport-letterbox left" style={{ width: `${barWidthPct}%` }} />
            <div className="viewport-letterbox right" style={{ width: `${barWidthPct}%` }} />
          </>
        )}
        {cinema.guides && (
          <div
            className="viewport-guides"
            style={{ top: `${barHeightPct}%`, bottom: `${barHeightPct}%`, left: `${barWidthPct}%`, right: `${barWidthPct}%` }}
          >
            <div className="guide-v" style={{ left: '33.33%' }} />
            <div className="guide-v" style={{ left: '66.66%' }} />
            <div className="guide-h" style={{ top: '33.33%' }} />
            <div className="guide-h" style={{ top: '66.66%' }} />
            <div className="guide-safe" />
          </div>
        )}
        {device.cutout}
      </div>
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
          <button
            type="button"
            className={`icon-button ${cinema.previewActive ? 'active' : ''}`}
            title="Open Cinema Studio"
            aria-label="Cinema Studio"
            onClick={() => openPanel('cinema')}
          >
            <Film size={16} />
          </button>
        </div>
      </div>
      {(cinema.recording.status !== 'idle' || cinema.replayRecording || cinema.previewActive) && (
        <div className="viewport-cinema-badge">
          {cinema.recording.status === 'recording' && <span className="cinema-pill recording"><span className="cinema-dot" /> REC</span>}
          {cinema.recording.status === 'rendering' && <span className="cinema-pill rendering">RENDER {Math.round(cinema.recording.progress * 100)}%</span>}
          {cinema.replayRecording && <span className="cinema-pill recording"><span className="cinema-dot" /> REPLAY REC</span>}
          {cinema.previewActive && !cinema.recording.status.startsWith('r') && (
            <span className="cinema-pill director">{cinema.activeReplayId ? 'DIRECTOR REPLAY' : 'CINEMA PREVIEW'}</span>
          )}
        </div>
      )}
      <Statistics />
      {device.picker}
      {(loadingScene || loadingModels > 0) && (
        <p className="viewport-loading" role="status">{loadingScene ? 'Opening scene…' : `Loading ${loadingModels} models…`}</p>
      )}
    </div>
  );
}
