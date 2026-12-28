import {
  Camera, Clapperboard, Download, Eye, Film, Grid3x3, Layers, Pause, Play, Plus, Radio, Repeat,
  Scissors, Square, Trash2, Video, Volume2, VolumeX, Wand2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent } from 'react';
import type { ReplayCameraMode, VideoRenderOptions } from '../../application/ports';
import { CAMERA_COMPONENT } from '../../domain/builtIn';
import {
  ASPECT_RATIOS, CINEMA_COMPONENT, EASING_MODES, TRACK_KINDS,
  addAnimatorClip, addAudioClip, addCameraClip, addTrack, readSequence, removeClip, removeKeyframe,
  removeTrack, setLensKeyframe, setTimeScaleKeyframe, setTrackTarget, setTransformKeyframe,
  setVisibilityKeyframe, toggleTrackMute, updateAnimatorClip, updateAudioClip, updateCameraClip,
  writeSequence,
  type CinemaSequence, type CinemaTrack, type EasingMode, type TrackKind,
} from '../../domain/cinema';
import { componentsOf } from '../../domain/prefab';
import { pathOf, type Entity } from '../../domain/scene';
import { useEditorState, useServices } from '../services';

type StudioTab = 'timeline' | 'recorder' | 'replay';

type SelectedItem =
  | { readonly kind: 'clip'; readonly trackId: string; readonly clipId: string }
  | { readonly kind: 'keyframe'; readonly trackId: string; readonly index: number }
  | null;

const RESOLUTIONS = [
  { label: '720p HD (1280×720)', width: 1280, height: 720 },
  { label: '1080p Full HD (1920×1080)', width: 1920, height: 1080 },
  { label: '1440p QHD (2560×1440)', width: 2560, height: 1440 },
  { label: '4K UHD (3840×2160)', width: 3840, height: 2160 },
] as const;

const TRACK_LABELS: Record<TrackKind, string> = {
  camera: 'Camera Cuts',
  transform: 'Transform',
  lens: 'Camera Lens / Dolly',
  animator: 'Animator',
  audio: 'Audio',
  timeScale: 'Time Scale (Slow-Mo)',
  visibility: 'Visibility',
};

function formatTime(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(2).padStart(5, '0')}`;
}

export function CinemaPanel() {
  const { editor, viewport } = useServices();
  const scene = useEditorState((s) => s.scene);
  const selection = useEditorState((s) => s.selection);
  const prefabs = useEditorState((s) => s.prefabs);
  const playingGame = useEditorState((s) => s.play !== 'stopped');
  const cinemaView = useSyncExternalStore(viewport.cinema.subscribe, () => viewport.cinema.getState());

  const [tab, setTab] = useState<StudioTab>('timeline');
  const [activeEntityId, setActiveEntityId] = useState<string | null>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [lookThrough, setLookThrough] = useState(true);
  const [selectedItem, setSelectedItem] = useState<SelectedItem>(null);
  const [addTrackKind, setAddTrackKind] = useState<TrackKind>('camera');

  // Recorder settings
  const [resIndex, setResIndex] = useState(1);
  const [recFps, setRecFps] = useState<number>(30);
  const [recFormat, setRecFormat] = useState<'webm' | 'mp4'>('webm');
  const [recBitrate, setRecBitrate] = useState<number>(14);

  // Replay playback state
  const [replayTime, setReplayTime] = useState(0);
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState(1);
  const [replayUseDirectorCuts, setReplayUseDirectorCuts] = useState(false);

  const cinemaEntities = useMemo(() => {
    if (!scene) return [] as Entity[];
    return [...scene.entities.values()].filter((e) => CINEMA_COMPONENT in componentsOf(e, prefabs));
  }, [scene, prefabs]);

  const cameraPaths = useMemo(() => {
    if (!scene) return [] as string[];
    return [...scene.entities.values()]
      .filter((e) => CAMERA_COMPONENT in componentsOf(e, prefabs))
      .map((e) => pathOf(scene, e.id));
  }, [scene, prefabs]);

  const allEntityPaths = useMemo(() => {
    if (!scene) return [] as string[];
    return [...scene.entities.values()].map((e) => pathOf(scene, e.id));
  }, [scene]);

  // Pick selected cinema entity, or remember last, or first in scene
  const cinemaEntity = useMemo(() => {
    if (!scene) return null;
    const sel = selection.length === 1 ? scene.entities.get(selection[0]!) : null;
    if (sel && CINEMA_COMPONENT in componentsOf(sel, prefabs)) return sel;
    if (activeEntityId) {
      const found = cinemaEntities.find((e) => e.id === activeEntityId);
      if (found) return found;
    }
    return cinemaEntities[0] ?? null;
  }, [scene, selection, prefabs, activeEntityId, cinemaEntities]);

  const cinemaData = cinemaEntity ? componentsOf(cinemaEntity, prefabs)[CINEMA_COMPONENT] : undefined;
  const sequence = useMemo(() => readSequence(cinemaData), [cinemaData]);

  const updateSequence = (next: CinemaSequence, gesture?: string) => {
    if (!cinemaEntity) return;
    if (selection.length !== 1 || selection[0] !== cinemaEntity.id) editor.select([cinemaEntity.id]);
    editor.setComponentField(CINEMA_COMPONENT, 'sequence', writeSequence(next), gesture);
  };

  // Timeline playback loop in Editor
  useEffect(() => {
    if (!playing || !cinemaEntity || playingGame) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      setTime((prev) => {
        let next = prev + dt;
        if (next >= sequence.duration) {
          if (loop) next = next % sequence.duration;
          else {
            next = sequence.duration;
            setPlaying(false);
          }
        }
        viewport.previewCinema(sequence, next, { lookThrough });
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, cinemaEntity, playingGame, sequence, loop, lookThrough, viewport]);

  // Replay Director Mode playback loop
  const activeReplay = useMemo(
    () => cinemaView.replays.find((r) => r.id === cinemaView.activeReplayId) ?? null,
    [cinemaView.replays, cinemaView.activeReplayId],
  );

  useEffect(() => {
    if (!replayPlaying || !activeReplay || playingGame) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000) * replaySpeed;
      last = now;
      setReplayTime((prev) => {
        let next = prev + dt;
        if (next >= activeReplay.duration) next = 0;
        viewport.scrubReplay(next, replayUseDirectorCuts && cinemaEntity ? sequence : null);
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [replayPlaying, activeReplay, playingGame, replaySpeed, replayUseDirectorCuts, cinemaEntity, sequence, viewport]);

  const scrubTimeline = (nextTime: number) => {
    const clamped = Math.min(sequence.duration, Math.max(0, Math.round(nextTime * 100) / 100));
    setTime(clamped);
    if (cinemaEntity && !playingGame) {
      viewport.previewCinema(sequence, clamped, { lookThrough });
    }
  };

  const renderOptions: VideoRenderOptions = {
    width: RESOLUTIONS[resIndex]!.width,
    height: RESOLUTIONS[resIndex]!.height,
    fps: recFps,
    format: recFormat,
    bitrateMbps: recBitrate,
    hideGuides: true,
  };

  if (!scene) {
    return <div className="panel"><p className="empty">Open a scene to use Cinema Studio.</p></div>;
  }

  return (
    <div className="panel cinema-panel">
      <div className="cinema-header">
        <div className="cinema-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'timeline'} className={tab === 'timeline' ? 'active' : ''} onClick={() => setTab('timeline')}>
            <Film size={13} /> Timeline
          </button>
          <button type="button" role="tab" aria-selected={tab === 'recorder'} className={tab === 'recorder' ? 'active' : ''} onClick={() => setTab('recorder')}>
            <Radio size={13} /> Recorder
            {cinemaView.recording.status !== 'idle' && <span className="cinema-dot" />}
          </button>
          <button type="button" role="tab" aria-selected={tab === 'replay'} className={tab === 'replay' ? 'active' : ''} onClick={() => setTab('replay')}>
            <Clapperboard size={13} /> Replay ({cinemaView.replays.length})
          </button>
        </div>

        <div className="cinema-framing">
          <label className="cinema-inline-field" title="Letterbox aspect ratio">
            <span>Frame</span>
            <select
              className="input"
              value={cinemaView.letterbox}
              onChange={(e) => viewport.setViewportFraming(e.target.value, cinemaView.guides)}
            >
              {ASPECT_RATIOS.map((r) => <option key={r} value={r}>{r}</option>)}
            </select>
          </label>
          <button
            type="button"
            className={`icon-button small ${cinemaView.guides ? 'active' : ''}`}
            title="Rule of Thirds & Safe Frame guides"
            onClick={() => viewport.setViewportFraming(cinemaView.letterbox, !cinemaView.guides)}
          >
            <Grid3x3 size={13} />
          </button>
          {cinemaView.previewActive && (
            <button
              type="button"
              className="button small"
              onClick={() => { setPlaying(false); setReplayPlaying(false); viewport.stopCinemaPreview(); }}
            >
              Exit Preview
            </button>
          )}
        </div>
      </div>

      {tab === 'timeline' && (
        <TimelineView
          cinemaEntities={cinemaEntities}
          cinemaEntity={cinemaEntity}
          onPickEntity={(id) => { setActiveEntityId(id); setSelectedItem(null); }}
          onCreateCinema={() => editor.createCinema()}
          sequence={sequence}
          onChange={updateSequence}
          time={time}
          playing={playing}
          loop={loop}
          lookThrough={lookThrough}
          onPlayToggle={() => setPlaying((p) => !p)}
          onStop={() => { setPlaying(false); setTime(0); viewport.stopCinemaPreview(); }}
          onLoopToggle={() => setLoop((l) => !l)}
          onLookThroughToggle={() => {
            const next = !lookThrough;
            setLookThrough(next);
            if (cinemaEntity && cinemaView.previewActive) viewport.previewCinema(sequence, time, { lookThrough: next });
          }}
          onScrub={scrubTimeline}
          selectedItem={selectedItem}
          onSelectItem={setSelectedItem}
          addTrackKind={addTrackKind}
          onChangeAddTrackKind={setAddTrackKind}
          cameraPaths={cameraPaths}
          allEntityPaths={allEntityPaths}
          selectedEntityPath={selection.length === 1 && scene.entities.has(selection[0]!) ? pathOf(scene, selection[0]!) : ''}
          getTargetEntity={(targetPath) => [...scene.entities.values()].find((e) => pathOf(scene, e.id) === targetPath) ?? null}
        />
      )}

      {tab === 'recorder' && (
        <div className="cinema-body scroll">
          <div className="cinema-recorder-grid">
            <section className="cinema-card">
              <h4><Video size={14} /> Movie Render Settings</h4>
              <label className="field">
                <span className="field-label">Resolution</span>
                <select className="input" value={resIndex} onChange={(e) => setResIndex(Number(e.target.value))}>
                  {RESOLUTIONS.map((r, i) => <option key={r.label} value={i}>{r.label}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field-label">Frame rate</span>
                <select className="input" value={recFps} onChange={(e) => setRecFps(Number(e.target.value))}>
                  <option value={24}>24 fps (Cinema)</option>
                  <option value={30}>30 fps (Standard)</option>
                  <option value={60}>60 fps (Smooth)</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">Format</span>
                <select className="input" value={recFormat} onChange={(e) => setRecFormat(e.target.value as 'webm' | 'mp4')}>
                  <option value="webm">WebM (VP9 / VP8)</option>
                  <option value="mp4">MP4 (H.264 if supported)</option>
                </select>
              </label>
              <label className="field">
                <span className="field-label">Bitrate (Mbps)</span>
                <input className="input" type="number" min={2} max={60} step={2} value={recBitrate} onChange={(e) => setRecBitrate(Number(e.target.value) || 12)} />
              </label>
            </section>

            <section className="cinema-card">
              <h4><Download size={14} /> Capture &amp; Export</h4>
              {cinemaView.recording.status === 'idle' ? (
                <div className="cinema-actions-col">
                  <button
                    type="button"
                    className="button primary"
                    disabled={!cinemaEntity || playingGame}
                    onClick={() => void viewport.renderCinemaVideo(sequence, renderOptions)}
                  >
                    <Film size={14} /> Render Cinema Sequence ({sequence.duration}s)
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={!activeReplay || playingGame}
                    onClick={() => activeReplay && void viewport.renderReplayVideo(activeReplay.id, renderOptions, replayUseDirectorCuts && cinemaEntity ? sequence : null)}
                  >
                    <Clapperboard size={14} /> Render Active Replay
                  </button>
                  <button
                    type="button"
                    className="button"
                    onClick={() => viewport.startRealtimeRecording(renderOptions)}
                  >
                    <Radio size={14} /> Start Live Viewport Recording
                  </button>
                  <p className="cinema-hint">
                    Offline render steps frame-by-frame at exact {recFps} fps for smooth output even on heavy scenes.
                    Live recording captures the viewport in realtime (including while playing).
                  </p>
                </div>
              ) : (
                <div className="cinema-actions-col">
                  <p className="cinema-status-line">
                    <span className="cinema-dot" />
                    {cinemaView.recording.status === 'rendering'
                      ? `Rendering frame ${cinemaView.recording.frames} (${Math.round(cinemaView.recording.progress * 100)}%)`
                      : `Recording live… ${formatTime(cinemaView.recording.elapsed)}`}
                  </p>
                  {cinemaView.recording.status === 'rendering' && (
                    <div className="cinema-progress">
                      <div className="cinema-progress-bar" style={{ width: `${Math.round(cinemaView.recording.progress * 100)}%` }} />
                    </div>
                  )}
                  <div className="cinema-row">
                    {cinemaView.recording.status === 'recording' && (
                      <button type="button" className="button primary" onClick={() => void viewport.stopRecording(false)}>
                        <Square size={13} /> Stop &amp; Save Video
                      </button>
                    )}
                    <button type="button" className="button" onClick={() => void viewport.stopRecording(true)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              {cinemaView.recording.lastFile && (
                <p className="cinema-success">Saved: {cinemaView.recording.lastFile}</p>
              )}
              {cinemaView.recording.error && (
                <p className="cinema-error">{cinemaView.recording.error}</p>
              )}
            </section>
          </div>
        </div>
      )}

      {tab === 'replay' && (
        <div className="cinema-body scroll">
          <div className="cinema-replay-top">
            <label className="check">
              <input
                type="checkbox"
                checked={cinemaView.replayAutoRecord}
                onChange={(e) => viewport.setReplayAutoRecord(e.target.checked)}
              />
              Auto-record gameplay when pressing Play (Rockstar Replay)
            </label>
            {cinemaView.replayRecording && (
              <span className="cinema-pill recording"><span className="cinema-dot" /> Recording gameplay…</span>
            )}
          </div>

          {!cinemaView.replays.length ? (
            <p className="empty">
              No gameplay takes recorded yet. Press <b>Play</b>, move around in your game, then press <b>Stop</b> to capture a Replay take!
            </p>
          ) : (
            <div className="cinema-replay-layout">
              <div className="cinema-take-list">
                {cinemaView.replays.map((take) => {
                  const isActive = take.id === cinemaView.activeReplayId;
                  return (
                    <div key={take.id} className={`cinema-take ${isActive ? 'active' : ''}`}>
                      <div>
                        <strong>{take.name}</strong>
                        <div className="cinema-hint">{take.duration.toFixed(2)}s · {take.frameCount} frames @ {take.sampleRate}Hz</div>
                      </div>
                      <div className="cinema-row">
                        <button
                          type="button"
                          className={`button small ${isActive ? 'primary' : ''}`}
                          disabled={playingGame}
                          onClick={() => {
                            setReplayPlaying(false);
                            setReplayTime(0);
                            viewport.enterReplay(take.id);
                          }}
                        >
                          {isActive ? 'Active' : 'Direct'}
                        </button>
                        <button
                          type="button"
                          className="icon-button small"
                          title="Delete take"
                          onClick={() => viewport.deleteReplay(take.id)}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {activeReplay && (
                <div className="cinema-card">
                  <h4><Wand2 size={14} /> Director Controls — {activeReplay.name}</h4>
                  <div className="cinema-row">
                    <button type="button" className="button small" onClick={() => setReplayPlaying((p) => !p)}>
                      {replayPlaying ? <Pause size={13} /> : <Play size={13} />} {replayPlaying ? 'Pause' : 'Play'}
                    </button>
                    <span className="cinema-timecode">{formatTime(replayTime)} / {formatTime(activeReplay.duration)}</span>
                    <select className="input small" value={replaySpeed} onChange={(e) => setReplaySpeed(Number(e.target.value))}>
                      <option value={0.25}>0.25× Slow-Mo</option>
                      <option value={0.5}>0.5× Slow-Mo</option>
                      <option value={1}>1.0× Normal</option>
                      <option value={2}>2.0× Fast</option>
                    </select>
                  </div>

                  <input
                    type="range"
                    className="cinema-scrubber"
                    min={0}
                    max={activeReplay.duration}
                    step={0.01}
                    value={replayTime}
                    onChange={(e) => {
                      const next = Number(e.target.value);
                      setReplayPlaying(false);
                      setReplayTime(next);
                      viewport.scrubReplay(next, replayUseDirectorCuts && cinemaEntity ? sequence : null);
                    }}
                  />

                  <div className="cinema-row">
                    <label className="cinema-inline-field">
                      <span>Camera</span>
                      <select
                        className="input"
                        value={cinemaView.replayCameraMode}
                        onChange={(e) => {
                          const mode = e.target.value as ReplayCameraMode;
                          viewport.setReplayCamera(mode, cinemaView.replayFollowPath || activeReplay.objectPaths[0] || '');
                          viewport.scrubReplay(replayTime, replayUseDirectorCuts && cinemaEntity ? sequence : null);
                        }}
                      >
                        <option value="original">Recorded Gameplay Camera</option>
                        <option value="free">Free Director Camera (Orbit/WASD)</option>
                        <option value="follow">Follow Recorded Object</option>
                      </select>
                    </label>

                    {cinemaView.replayCameraMode === 'follow' && (
                      <select
                        className="input"
                        value={cinemaView.replayFollowPath}
                        onChange={(e) => {
                          viewport.setReplayCamera('follow', e.target.value);
                          viewport.scrubReplay(replayTime, replayUseDirectorCuts && cinemaEntity ? sequence : null);
                        }}
                      >
                        <option value="">Pick object…</option>
                        {activeReplay.objectPaths.map((p) => <option key={p} value={p}>{p}</option>)}
                      </select>
                    )}
                  </div>

                  {cinemaEntity && (
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={replayUseDirectorCuts}
                        onChange={(e) => {
                          setReplayUseDirectorCuts(e.target.checked);
                          viewport.scrubReplay(replayTime, e.target.checked ? sequence : null);
                        }}
                      />
                      Overlay Camera Cuts from "{cinemaEntity.name}"
                    </label>
                  )}

                  <div className="cinema-row">
                    <button
                      type="button"
                      className="button primary small"
                      disabled={cinemaView.recording.status !== 'idle'}
                      onClick={() => void viewport.renderReplayVideo(activeReplay.id, renderOptions, replayUseDirectorCuts && cinemaEntity ? sequence : null)}
                    >
                      <Download size={13} /> Export Replay Movie
                    </button>
                    <button type="button" className="button small" onClick={() => { setReplayPlaying(false); viewport.exitReplay(); }}>
                      Exit Director Mode
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// --- Timeline Sequencer Sub-View -------------------------------------------

interface TimelineViewProps {
  readonly cinemaEntities: readonly Entity[];
  readonly cinemaEntity: Entity | null;
  readonly onPickEntity: (id: string) => void;
  readonly onCreateCinema: () => void;
  readonly sequence: CinemaSequence;
  readonly onChange: (next: CinemaSequence, gesture?: string) => void;
  readonly time: number;
  readonly playing: boolean;
  readonly loop: boolean;
  readonly lookThrough: boolean;
  readonly onPlayToggle: () => void;
  readonly onStop: () => void;
  readonly onLoopToggle: () => void;
  readonly onLookThroughToggle: () => void;
  readonly onScrub: (time: number) => void;
  readonly selectedItem: SelectedItem;
  readonly onSelectItem: (item: SelectedItem) => void;
  readonly addTrackKind: TrackKind;
  readonly onChangeAddTrackKind: (kind: TrackKind) => void;
  readonly cameraPaths: readonly string[];
  readonly allEntityPaths: readonly string[];
  readonly selectedEntityPath: string;
  readonly getTargetEntity: (path: string) => Entity | null;
}

function TimelineView(props: TimelineViewProps) {
  const {
    cinemaEntities, cinemaEntity, onPickEntity, onCreateCinema, sequence, onChange,
    time, playing, loop, lookThrough, onPlayToggle, onStop, onLoopToggle, onLookThroughToggle, onScrub,
    selectedItem, onSelectItem, addTrackKind, onChangeAddTrackKind, cameraPaths, allEntityPaths,
    selectedEntityPath, getTargetEntity,
  } = props;
  const rulerRef = useRef<HTMLDivElement>(null);

  if (!cinemaEntity) {
    return (
      <div className="cinema-empty">
        <p className="empty">No Cinema Sequence in this scene yet.</p>
        <button type="button" className="button primary" onClick={onCreateCinema}>
          <Plus size={14} /> Create Cinema Sequence
        </button>
      </div>
    );
  }

  const timeFromClientX = (clientX: number) => {
    const rect = rulerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return time;
    return Math.min(sequence.duration, Math.max(0, ((clientX - rect.left) / rect.width) * sequence.duration));
  };

  const onRulerPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    onScrub(timeFromClientX(e.clientX));
  };

  const onRulerPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 1) return;
    onScrub(timeFromClientX(e.clientX));
  };

  const pct = (t: number) => `${Math.min(100, Math.max(0, (t / Math.max(0.1, sequence.duration)) * 100))}%`;

  const handleAddTrack = () => {
    const defaultTarget = addTrackKind === 'lens'
      ? (cameraPaths[0] ?? selectedEntityPath)
      : (selectedEntityPath || allEntityPaths[0] || '');
    onChange(addTrack(sequence, addTrackKind, defaultTarget));
  };

  const handleAddItemAtPlayhead = (track: CinemaTrack) => {
    const end = Math.min(sequence.duration, Math.round((time + 2.5) * 100) / 100);
    switch (track.kind) {
      case 'camera':
        onChange(addCameraClip(sequence, track.id, {
          start: time,
          end: Math.max(time + 0.5, end),
          cameraPath: cameraPaths[0] ?? '',
          blendDuration: 0.5,
          easing: 'easeInOut',
        }));
        break;
      case 'animator':
        onChange(addAnimatorClip(sequence, track.id, {
          start: time,
          end: Math.max(time + 0.5, end),
          state: 'Idle',
          fade: 0.2,
        }));
        break;
      case 'audio':
        onChange(addAudioClip(sequence, track.id, {
          start: time,
          end: Math.max(time + 0.5, end),
          assetUrl: '',
          volume: 1,
        }));
        break;
      case 'transform': {
        const entity = getTargetEntity(track.targetPath);
        const tr = entity?.transform ?? { position: [0, 0, 0], rotation: [0, 0, 0], scale: [1, 1, 1] };
        onChange(setTransformKeyframe(sequence, track.id, {
          time,
          position: [...tr.position],
          rotation: [...tr.rotation],
          scale: [...tr.scale],
          easing: 'easeInOut',
        }));
        break;
      }
      case 'lens':
        onChange(setLensKeyframe(sequence, track.id, {
          time,
          fov: 50,
          shake: 0,
          dollyPosition: Number((time / Math.max(1, sequence.duration)).toFixed(2)),
          easing: 'easeInOut',
        }));
        break;
      case 'timeScale':
        onChange(setTimeScaleKeyframe(sequence, track.id, { time, value: 0.35, easing: 'easeInOut' }));
        break;
      case 'visibility':
        onChange(setVisibilityKeyframe(sequence, track.id, { time, visible: true }));
        break;
    }
  };

  const ticks = Array.from({ length: Math.min(25, Math.ceil(sequence.duration) + 1) }, (_, i) => i);

  return (
    <div className="cinema-sequencer">
      <div className="cinema-transport">
        <select
          className="input small"
          aria-label="Cinema sequence"
          value={cinemaEntity.id}
          onChange={(e) => onPickEntity(e.target.value)}
        >
          {cinemaEntities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </select>

        <div className="cinema-row">
          <button type="button" className="icon-button small" title={playing ? 'Pause' : 'Play'} onClick={onPlayToggle}>
            {playing ? <Pause size={14} /> : <Play size={14} />}
          </button>
          <button type="button" className="icon-button small" title="Stop & restore scene" onClick={onStop}>
            <Square size={13} />
          </button>
          <button type="button" className={`icon-button small ${loop ? 'active' : ''}`} title="Loop" onClick={onLoopToggle}>
            <Repeat size={13} />
          </button>
          <button
            type="button"
            className={`icon-button small ${lookThrough ? 'active' : ''}`}
            title="Look through Cinema Camera in Viewport"
            onClick={onLookThroughToggle}
          >
            <Eye size={14} />
          </button>
        </div>

        <span className="cinema-timecode">{formatTime(time)} / {formatTime(sequence.duration)}</span>

        <label className="cinema-inline-field">
          <span>Len (s)</span>
          <input
            type="number"
            className="input small num"
            min={1}
            max={600}
            step={1}
            value={sequence.duration}
            onChange={(e) => onChange({ ...sequence, duration: Math.max(1, Number(e.target.value) || 10) })}
          />
        </label>

        <div className="cinema-add-track">
          <select className="input small" value={addTrackKind} onChange={(e) => onChangeAddTrackKind(e.target.value as TrackKind)}>
            {TRACK_KINDS.map((k) => <option key={k} value={k}>{TRACK_LABELS[k]}</option>)}
          </select>
          <button type="button" className="button small" onClick={handleAddTrack}>
            <Plus size={13} /> Track
          </button>
        </div>
      </div>

      <div className="cinema-workspace">
        <div className="cinema-tracks">
          <div className="cinema-ruler-row">
            <div className="cinema-track-head">Tracks ({sequence.tracks.length})</div>
            <div
              ref={rulerRef}
              className="cinema-ruler"
              onPointerDown={onRulerPointerDown}
              onPointerMove={onRulerPointerMove}
            >
              {ticks.map((sec) => (
                <span key={sec} className="cinema-tick" style={{ left: pct(sec) }}>{sec}s</span>
              ))}
              <div className="cinema-playhead-cap" style={{ left: pct(time) }} />
            </div>
          </div>

          <div className="cinema-track-list scroll">
            {!sequence.tracks.length && (
              <p className="empty">Add a <b>Camera Cuts</b>, <b>Transform</b>, or <b>Camera Lens</b> track to start directing.</p>
            )}
            {sequence.tracks.map((track) => (
              <div key={track.id} className={`cinema-track-row ${track.muted ? 'muted' : ''}`}>
                <div className="cinema-track-head">
                  <button
                    type="button"
                    className="icon-button small"
                    title={track.muted ? 'Unmute track' : 'Mute track'}
                    onClick={() => onChange(toggleTrackMute(sequence, track.id))}
                  >
                    {track.muted ? <VolumeX size={12} /> : <Volume2 size={12} />}
                  </button>
                  <span className="cinema-track-name" title={track.name}>{track.name}</span>
                  {'targetPath' in track && (
                    <select
                      className="input tiny"
                      value={track.targetPath}
                      title="Target object"
                      onChange={(e) => onChange(setTrackTarget(sequence, track.id, e.target.value))}
                    >
                      <option value="">Target…</option>
                      {(track.kind === 'lens' ? cameraPaths : allEntityPaths).map((p) => <option key={p} value={p}>{p}</option>)}
                    </select>
                  )}
                  <button
                    type="button"
                    className="icon-button small"
                    title={`Add ${'clips' in track ? 'clip' : 'keyframe'} at ${formatTime(time)}`}
                    onClick={() => handleAddItemAtPlayhead(track)}
                  >
                    <Plus size={12} />
                  </button>
                  <button
                    type="button"
                    className="icon-button small"
                    title="Delete track"
                    onClick={() => {
                      if (selectedItem?.trackId === track.id) onSelectItem(null);
                      onChange(removeTrack(sequence, track.id));
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>

                <div
                  className="cinema-lane"
                  onPointerDown={(e) => {
                    if (e.target === e.currentTarget) {
                      const rect = e.currentTarget.getBoundingClientRect();
                      onScrub(((e.clientX - rect.left) / rect.width) * sequence.duration);
                    }
                  }}
                >
                  <div className="cinema-playhead-line" style={{ left: pct(time) }} />
                  {'clips' in track && track.clips.map((clip) => {
                    const active = selectedItem?.kind === 'clip' && selectedItem.trackId === track.id && selectedItem.clipId === clip.id;
                    const label = track.kind === 'camera'
                      ? (clip as { cameraPath: string }).cameraPath || 'Camera'
                      : track.kind === 'animator'
                        ? (clip as { state: string }).state || 'State'
                        : (clip as { assetUrl: string }).assetUrl.split('/').at(-1) || 'Audio';
                    return (
                      <button
                        key={clip.id}
                        type="button"
                        className={`cinema-clip kind-${track.kind} ${active ? 'selected' : ''}`}
                        style={{ left: pct(clip.start), width: pct(Math.max(0.15, clip.end - clip.start)) }}
                        onClick={() => onSelectItem({ kind: 'clip', trackId: track.id, clipId: clip.id })}
                      >
                        <Scissors size={10} /> <span>{label}</span>
                      </button>
                    );
                  })}

                  {'keyframes' in track && track.keyframes.map((kf, idx) => {
                    const active = selectedItem?.kind === 'keyframe' && selectedItem.trackId === track.id && selectedItem.index === idx;
                    return (
                      <button
                        key={`${kf.time}_${idx}`}
                        type="button"
                        className={`cinema-keyframe ${active ? 'selected' : ''}`}
                        style={{ left: pct(kf.time) }}
                        title={`Keyframe @ ${formatTime(kf.time)}`}
                        onClick={() => {
                          onSelectItem({ kind: 'keyframe', trackId: track.id, index: idx });
                          onScrub(kf.time);
                        }}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {selectedItem && (
          <ItemInspector
            sequence={sequence}
            selected={selectedItem}
            cameraPaths={cameraPaths}
            onChange={onChange}
            onClose={() => onSelectItem(null)}
          />
        )}
      </div>
    </div>
  );
}

function ItemInspector({
  sequence, selected, cameraPaths, onChange, onClose,
}: {
  sequence: CinemaSequence;
  selected: NonNullable<SelectedItem>;
  cameraPaths: readonly string[];
  onChange: (next: CinemaSequence) => void;
  onClose: () => void;
}) {
  const track = sequence.tracks.find((t) => t.id === selected.trackId);
  if (!track) return null;

  if (selected.kind === 'clip' && 'clips' in track) {
    const clip = track.clips.find((c) => c.id === selected.clipId);
    if (!clip) return null;
    return (
      <aside className="cinema-inspector scroll">
        <div className="cinema-inspector-head">
          <strong>{track.kind === 'camera' ? <Camera size={13} /> : <Layers size={13} />} Clip</strong>
          <button type="button" className="icon-button small" title="Delete clip" onClick={() => { onChange(removeClip(sequence, track.id, clip.id)); onClose(); }}>
            <Trash2 size={12} />
          </button>
        </div>

        <label className="field">
          <span className="field-label">Start (s)</span>
          <input
            type="number"
            className="input"
            step={0.1}
            min={0}
            value={clip.start}
            onChange={(e) => {
              const start = Math.max(0, Number(e.target.value) || 0);
              if (track.kind === 'camera') onChange(updateCameraClip(sequence, track.id, clip.id, { start }));
              else if (track.kind === 'animator') onChange(updateAnimatorClip(sequence, track.id, clip.id, { start }));
              else if (track.kind === 'audio') onChange(updateAudioClip(sequence, track.id, clip.id, { start }));
            }}
          />
        </label>
        <label className="field">
          <span className="field-label">End (s)</span>
          <input
            type="number"
            className="input"
            step={0.1}
            min={0.1}
            value={clip.end}
            onChange={(e) => {
              const end = Math.max(clip.start + 0.1, Number(e.target.value) || clip.start + 1);
              if (track.kind === 'camera') onChange(updateCameraClip(sequence, track.id, clip.id, { end }));
              else if (track.kind === 'animator') onChange(updateAnimatorClip(sequence, track.id, clip.id, { end }));
              else if (track.kind === 'audio') onChange(updateAudioClip(sequence, track.id, clip.id, { end }));
            }}
          />
        </label>

        {track.kind === 'camera' && 'cameraPath' in clip && (
          <>
            <label className="field">
              <span className="field-label">Camera</span>
              <select
                className="input"
                value={clip.cameraPath}
                onChange={(e) => onChange(updateCameraClip(sequence, track.id, clip.id, { cameraPath: e.target.value }))}
              >
                <option value="">Choose camera…</option>
                {cameraPaths.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field-label">Blend (s)</span>
              <input
                type="number"
                className="input"
                min={0}
                max={10}
                step={0.1}
                value={clip.blendDuration}
                onChange={(e) => onChange(updateCameraClip(sequence, track.id, clip.id, { blendDuration: Math.max(0, Number(e.target.value) || 0) }))}
              />
            </label>
            <label className="field">
              <span className="field-label">Easing</span>
              <select
                className="input"
                value={clip.easing}
                onChange={(e) => onChange(updateCameraClip(sequence, track.id, clip.id, { easing: e.target.value as EasingMode }))}
              >
                {EASING_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
          </>
        )}

        {track.kind === 'animator' && 'state' in clip && (
          <>
            <label className="field">
              <span className="field-label">State</span>
              <input className="input" value={clip.state} onChange={(e) => onChange(updateAnimatorClip(sequence, track.id, clip.id, { state: e.target.value }))} />
            </label>
            <label className="field">
              <span className="field-label">Fade (s)</span>
              <input type="number" className="input" step={0.05} min={0} value={clip.fade} onChange={(e) => onChange(updateAnimatorClip(sequence, track.id, clip.id, { fade: Number(e.target.value) || 0 }))} />
            </label>
          </>
        )}

        {track.kind === 'audio' && 'assetUrl' in clip && (
          <>
            <label className="field">
              <span className="field-label">Sound URL</span>
              <input className="input" value={clip.assetUrl} placeholder="/models/sounds/music.mp3" onChange={(e) => onChange(updateAudioClip(sequence, track.id, clip.id, { assetUrl: e.target.value }))} />
            </label>
            <label className="field">
              <span className="field-label">Volume</span>
              <input type="number" className="input" step={0.1} min={0} max={1} value={clip.volume} onChange={(e) => onChange(updateAudioClip(sequence, track.id, clip.id, { volume: Math.min(1, Math.max(0, Number(e.target.value) || 0)) }))} />
            </label>
          </>
        )}
      </aside>
    );
  }

  if (selected.kind === 'keyframe' && 'keyframes' in track) {
    const kf = track.keyframes[selected.index];
    if (!kf) return null;
    return (
      <aside className="cinema-inspector scroll">
        <div className="cinema-inspector-head">
          <strong>Keyframe @ {formatTime(kf.time)}</strong>
          <button type="button" className="icon-button small" title="Delete keyframe" onClick={() => { onChange(removeKeyframe(sequence, track.id, selected.index)); onClose(); }}>
            <Trash2 size={12} />
          </button>
        </div>

        {track.kind === 'lens' && 'fov' in kf && (
          <>
            <label className="field">
              <span className="field-label">FOV</span>
              <input type="number" className="input" min={10} max={150} step={1} value={kf.fov ?? 60} onChange={(e) => onChange(setLensKeyframe(sequence, track.id, { ...kf, fov: Number(e.target.value) }))} />
            </label>
            <label className="field">
              <span className="field-label">Shake</span>
              <input type="number" className="input" min={0} max={2} step={0.05} value={kf.shake ?? 0} onChange={(e) => onChange(setLensKeyframe(sequence, track.id, { ...kf, shake: Number(e.target.value) }))} />
            </label>
            <label className="field">
              <span className="field-label">Dolly (0–1)</span>
              <input type="number" className="input" min={0} max={1} step={0.02} value={kf.dollyPosition ?? 0} onChange={(e) => onChange(setLensKeyframe(sequence, track.id, { ...kf, dollyPosition: Number(e.target.value) }))} />
            </label>
            <label className="field">
              <span className="field-label">Easing</span>
              <select className="input" value={kf.easing} onChange={(e) => onChange(setLensKeyframe(sequence, track.id, { ...kf, easing: e.target.value as EasingMode }))}>
                {EASING_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
          </>
        )}

        {track.kind === 'timeScale' && 'value' in kf && (
          <>
            <label className="field">
              <span className="field-label">Time Scale</span>
              <input type="number" className="input" min={0.05} max={4} step={0.05} value={kf.value} onChange={(e) => onChange(setTimeScaleKeyframe(sequence, track.id, { ...kf, value: Number(e.target.value) || 1 }))} />
            </label>
            <label className="field">
              <span className="field-label">Easing</span>
              <select className="input" value={kf.easing} onChange={(e) => onChange(setTimeScaleKeyframe(sequence, track.id, { ...kf, easing: e.target.value as EasingMode }))}>
                {EASING_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
          </>
        )}

        {track.kind === 'visibility' && 'visible' in kf && (
          <label className="check">
            <input type="checkbox" checked={kf.visible} onChange={(e) => onChange(setVisibilityKeyframe(sequence, track.id, { ...kf, visible: e.target.checked }))} />
            Visible
          </label>
        )}

        {track.kind === 'transform' && 'position' in kf && (
          <>
            <p className="cinema-hint">Pos: {kf.position?.map((n) => n.toFixed(2)).join(', ')}</p>
            <p className="cinema-hint">Rot: {kf.rotation?.map((n) => n.toFixed(1)).join(', ')}</p>
            <label className="field">
              <span className="field-label">Easing</span>
              <select className="input" value={kf.easing} onChange={(e) => onChange(setTransformKeyframe(sequence, track.id, { ...kf, easing: e.target.value as EasingMode }))}>
                {EASING_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
            </label>
          </>
        )}
      </aside>
    );
  }

  return null;
}
