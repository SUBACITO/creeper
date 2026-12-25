import { useState, useSyncExternalStore, type ReactNode } from 'react';
import { useServices } from '../services';

const count = (n: number) => (n < 10_000 ? String(n) : n < 1e6 ? `${(n / 1000).toFixed(1)}k` : `${(n / 1e6).toFixed(1)}M`);

function Row({ title, children }: { title?: string; children: ReactNode }) {
  return <p title={title}>{children}</p>;
}

/** The statistics window of a game engine, in the corner of the scene. Shows only the speed until it is clicked. */
export function Statistics() {
  const { viewport } = useServices();
  const [open, setOpen] = useState(false);
  const s = useSyncExternalStore(viewport.stats.subscribe, viewport.stats.getState);
  // Creeper draws only when something changes, so there is not always a speed
  const speed = s.fps === null ? 'Idle' : `${s.fps.toFixed(1)} FPS (${(1000 / s.fps).toFixed(1)}ms)`;
  const load = s.audioRunning ? 'n/a' : '0.0%';
  return (
    <div
      className="viewport-stats" role="button" tabIndex={0} aria-expanded={open} aria-label="Statistics"
      onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen(!open)}
      onKeyDown={(e) => { if (e.key === 'Enter') setOpen(!open); }}
    >
      {!open ? <b>{speed}</b> : (
        <>
          <h3>Statistics</h3>
          <h4>Audio:</h4>
          <Row title="Loudness of the running game">Level: {s.audioLevel.toFixed(1)} dB</Row>
          <Row title={s.audioRunning ? 'Browsers do not tell this' : undefined}>DSP load: {load}</Row>
          <Row title="Part of the sound that is too loud and gets cut off">Clipping: {(s.audioClipping * 100).toFixed(1)}%</Row>
          <Row title={s.audioRunning ? 'Browsers do not tell this' : undefined}>Stream load: {load}</Row>
          <h4>Graphics:</h4>
          <Row title="Browsers draw at most as often as the screen refreshes"><b>{speed}</b></Row>
          <p className="wide" title="Time the page works on a frame, and the part of it spent on drawing. The graphics card's own time is not included">
            CPU: main <b>{s.frameMs.toFixed(1)}</b>ms &nbsp;render {s.renderMs.toFixed(1)}ms
          </p>
          <Row title="Draw calls">Batches: <b>{count(s.drawCalls)}</b></Row>
          <Row title="Draw calls avoided with InstancedMesh and BatchedMesh">Saved by batching: {count(s.savedCalls)}</Row>
          <Row>Tris: {count(s.triangles)}</Row>
          <Row>Verts: {count(s.vertices)}</Row>
          <p className="wide" title="Estimated memory of the picture">Screen: {s.width}x{s.height} - {(s.screenBytes / 1048576).toFixed(1)} MB</p>
          <Row title="Times the graphics card had to switch to another material">SetPass calls: {count(s.materialChanges)}</Row>
          <Row>Shadow casters: {count(s.shadowCasters)}</Row>
          <Row>Visible skinned meshes: {count(s.skinnedMeshes)}</Row>
          <Row title="AnimationMixers that moved in this frame">Animations: {count(s.animations)}</Row>
        </>
      )}
    </div>
  );
}
