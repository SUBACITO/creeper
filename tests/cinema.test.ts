import { expect, test } from 'bun:test';
import { Group, Object3D, PerspectiveCamera, Vector3 } from 'three';
import {
  CAMERA, CINEMA, DOLLY_TRACK, ReplayRecorder, aimCamera, applyReplayFrame, createGame,
} from '../runtime';
import {
  addCameraClip, addTrack, aspectRatioValue, evaluateSequence, lensToFov, readSequence,
  sampleCatmullRom, setLensKeyframe, setTimeScaleKeyframe, setTransformKeyframe,
  setVisibilityKeyframe, writeSequence,
} from '../src/domain/cinema';

const noModels = async () => new Group();

test('lens presets convert to accurate 35mm full-frame vertical FOV and aspect ratios resolve', () => {
  expect(lensToFov('Custom', 72)).toBe(72);
  expect(lensToFov('50mm', 60)).toBeCloseTo(26.99, 1);
  expect(lensToFov('24mm', 60)).toBeCloseTo(53.13, 1);
  expect(aspectRatioValue('2.39:1')).toBeCloseTo(2.39, 2);
  expect(aspectRatioValue('16:9')).toBeCloseTo(16 / 9, 4);
  expect(aspectRatioValue('Free')).toBeNull();
});

test('Catmull-Rom dolly spline interpolates endpoints and midpoint smoothly', () => {
  const pts: [number, number, number][] = [[0, 0, 0], [0, 0, 10], [10, 0, 10], [10, 0, 0]];
  const start = sampleCatmullRom(pts, 0, false);
  const end = sampleCatmullRom(pts, 1, false);
  const mid = sampleCatmullRom(pts, 0.5, false);
  expect(start[0]).toBeCloseTo(0, 4);
  expect(start[2]).toBeCloseTo(0, 4);
  expect(end[0]).toBeCloseTo(10, 4);
  expect(end[2]).toBeCloseTo(0, 4);
  expect(mid[0]).toBeCloseTo(5, 1);
  expect(mid[2]).toBeGreaterThan(9);
});

test('domain Cinema sequence evaluates camera blends, transforms, lens, timeScale and visibility', () => {
  let seq = readSequence(undefined);
  seq = addTrack(seq, 'camera');
  const camTrackId = seq.tracks[0]!.id;
  seq = addCameraClip(seq, camTrackId, { start: 0, end: 2, cameraPath: 'CamA', blendDuration: 0, easing: 'linear' });
  seq = addCameraClip(seq, camTrackId, { start: 2, end: 5, cameraPath: 'CamB', blendDuration: 1, easing: 'linear' });

  seq = addTrack(seq, 'transform', 'Hero');
  const trTrackId = seq.tracks[1]!.id;
  seq = setTransformKeyframe(seq, trTrackId, { time: 0, position: [0, 0, 0], easing: 'linear' });
  seq = setTransformKeyframe(seq, trTrackId, { time: 4, position: [8, 4, 0], easing: 'linear' });

  seq = addTrack(seq, 'lens', 'CamA');
  const lensTrackId = seq.tracks[2]!.id;
  seq = setLensKeyframe(seq, lensTrackId, { time: 0, fov: 60, dollyPosition: 0, easing: 'linear' });
  seq = setLensKeyframe(seq, lensTrackId, { time: 2, fov: 30, dollyPosition: 1, easing: 'linear' });

  seq = addTrack(seq, 'timeScale');
  const tsTrackId = seq.tracks[3]!.id;
  seq = setTimeScaleKeyframe(seq, tsTrackId, { time: 0, value: 1, easing: 'linear' });
  seq = setTimeScaleKeyframe(seq, tsTrackId, { time: 2, value: 0.2, easing: 'linear' });

  seq = addTrack(seq, 'visibility', 'Prop');
  const visTrackId = seq.tracks[4]!.id;
  seq = setVisibilityKeyframe(seq, visTrackId, { time: 0, visible: true });
  seq = setVisibilityKeyframe(seq, visTrackId, { time: 2, visible: false });

  // Round-trip through JSON
  const roundTripped = readSequence({ sequence: writeSequence(seq) });
  const at1 = evaluateSequence(roundTripped, 1);
  expect(at1.camera?.cameraPath).toBe('CamA');
  expect(at1.camera?.blendAlpha).toBe(1);
  expect(at1.transforms.get('Hero')?.position).toEqual([2, 1, 0]);
  expect(at1.lenses.get('CamA')?.fov).toBeCloseTo(45, 3);
  expect(at1.lenses.get('CamA')?.dollyPosition).toBeCloseTo(0.5, 3);
  expect(at1.timeScale).toBeCloseTo(0.6, 3);
  expect(at1.visibility.get('Prop')).toBe(true);

  const at25 = evaluateSequence(roundTripped, 2.5);
  expect(at25.camera?.cameraPath).toBe('CamB');
  expect(at25.camera?.fromCameraPath).toBe('CamA');
  expect(at25.camera?.blendAlpha).toBeCloseTo(0.5, 3);
  expect(at25.visibility.get('Prop')).toBe(false);
});

test('runtime Cinema Camera supports Look-At, Smooth Follow, Dolly Track and Shake', () => {
  const root = new Group();
  const target = new Object3D();
  target.name = 'Hero';
  target.position.set(10, 0, 0);
  root.add(target);

  const track = new Object3D();
  track.name = 'Rail';
  track.userData.dollyTrack = {
    enabled: true,
    closed: false,
    waypoints: [[0, 2, 0], [0, 2, 5], [0, 2, 10]],
  };
  root.add(track);

  const camObj = new Object3D();
  camObj.name = 'CineCam';
  root.add(camObj);

  const camera = new PerspectiveCamera();
  const find = (p: string) => root.children.find((c) => c.name === p) ?? null;

  aimCamera(camera, camObj, {
    lens: '35mm',
    dollyTrack: 'Rail',
    dollyPosition: 0.5,
    lookAt: 'Hero',
    shake: 0,
  }, { find, dt: 0.016, time: 0 });

  expect(camera.fov).toBeCloseTo(lensToFov('35mm', 60), 2);
  expect(camera.position.z).toBeCloseTo(5, 2);
  const forward = new Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
  // Looking from (0, 2, 5) toward (10, 0, 0) -> +X, -Y, -Z
  expect(forward.x).toBeGreaterThan(0.7);
  expect(forward.z).toBeLessThan(-0.3);

  // Shake offsets the camera slightly at non-zero time
  const basePos = camera.position.clone();
  aimCamera(camera, camObj, {
    dollyTrack: 'Rail',
    dollyPosition: 0.5,
    lookAt: 'Hero',
    shake: 1.5,
    shakeSpeed: 10,
  }, { find, dt: 0.016, time: 1.25 });
  expect(camera.position.distanceTo(basePos)).toBeGreaterThan(0.01);
});

test('runtime Game plays a Cinema sequence with camera blending, transforms and timeScale', async () => {
  let seq = readSequence({ sequence: { duration: 4, fps: 30, tracks: [] } });
  seq = addTrack(seq, 'camera');
  seq = addCameraClip(seq, seq.tracks[0]!.id, { start: 0, end: 2, cameraPath: 'CamA', blendDuration: 0, easing: 'linear' });
  seq = addCameraClip(seq, seq.tracks[0]!.id, { start: 2, end: 4, cameraPath: 'CamB', blendDuration: 1, easing: 'linear' });
  seq = addTrack(seq, 'transform', 'Actor');
  seq = setTransformKeyframe(seq, seq.tracks[1]!.id, { time: 0, position: [0, 0, 0], easing: 'linear' });
  seq = setTransformKeyframe(seq, seq.tracks[1]!.id, { time: 2, position: [10, 0, 0], easing: 'linear' });
  seq = addTrack(seq, 'timeScale');
  seq = setTimeScaleKeyframe(seq, seq.tracks[2]!.id, { time: 0, value: 1, easing: 'linear' });
  seq = setTimeScaleKeyframe(seq, seq.tracks[2]!.id, { time: 2, value: 0.25, easing: 'linear' });

  const game = await createGame({
    objects: [
      { name: 'CamA', isEmpty: true, position: [0, 2, 10], components: { [CAMERA]: { enabled: true, fov: 60 } } },
      { name: 'CamB', isEmpty: true, position: [10, 2, 10], components: { [CAMERA]: { enabled: true, fov: 40 } } },
      { name: 'Actor', isEmpty: true, position: [0, 0, 0] },
      {
        name: 'Director',
        isEmpty: true,
        components: {
          [CINEMA]: { enabled: true, autoPlay: true, loop: false, sequence: writeSequence(seq) },
        },
      },
      {
        name: 'Rail',
        isEmpty: true,
        components: { [DOLLY_TRACK]: { enabled: true, closed: false, waypoints: [[0, 0, 0], [5, 0, 0]] } },
      },
    ],
  }, { loadModel: noModels, scripts: {} });

  const directorObj = game.find('Director')!;
  const cinema = game.cinema(directorObj)!;
  expect(cinema).not.toBeNull();
  expect(cinema.playing).toBe(true);

  let finished = false;
  cinema.onComplete = () => { finished = true; };

  game.update(1);
  expect(game.find('Actor')!.position.x).toBeCloseTo(5, 2);
  expect(game.timeScale).toBeCloseTo(0.625, 2);
  expect(game.camera.position.x).toBeCloseTo(0, 2);

  // At t = 2.5 we are halfway blending from CamA (x=0, fov=60) to CamB (x=10, fov=40)
  game.update(1.5);
  expect(game.camera.position.x).toBeCloseTo(5, 2);
  expect(game.camera.fov).toBeCloseTo(50, 2);

  game.update(2);
  expect(finished).toBe(true);
  expect(cinema.playing).toBe(false);
  game.destroy();
});

test('ReplayRecorder captures gameplay frames and applyReplayFrame interpolates poses smoothly', () => {
  const root = new Group();
  const car = new Object3D();
  car.name = 'Car';
  root.add(car);
  const camera = new PerspectiveCamera(60, 16 / 9, 0.1, 1000);

  const recorder = new ReplayRecorder(20, 60);
  recorder.start();
  for (let i = 0; i <= 10; i++) {
    car.position.set(i * 2, 0, 0);
    camera.position.set(i * 2, 3, 8);
    recorder.capture(0.05, root, camera);
  }
  const clip = recorder.stop('Test Take')!;
  expect(clip).not.toBeNull();
  expect(clip.frames.length).toBeGreaterThanOrEqual(10);
  expect(clip.duration).toBeCloseTo(0.5, 1);

  // Move car somewhere else, then scrub replay to midpoint
  car.position.set(999, 999, 999);
  const playbackCam = new PerspectiveCamera();
  applyReplayFrame(clip, clip.duration * 0.5, root, playbackCam);
  expect(car.position.x).toBeCloseTo(10, 1);
  expect(playbackCam.position.x).toBeCloseTo(10, 1);
  expect(playbackCam.position.y).toBeCloseTo(3, 2);
});
