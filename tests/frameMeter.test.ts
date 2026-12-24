import { expect, test } from 'bun:test';
import { FrameMeter, type FrameRate } from '../src/infrastructure/three/FrameMeter';

test('speed is measured while frames follow each other; a pause is not a slow frame', async () => {
  const got: FrameRate[] = [];
  const meter = new FrameMeter((rate) => got.push(rate));
  for (let t = 0; t <= 500; t += 20) meter.frame(t, 4, 1, t < 500);
  for (let t = 9000; t <= 9500; t += 10) meter.frame(t, 2, 0, true);
  expect(got).toEqual([{ fps: 50, frameMs: 4, renderMs: 1 }, { fps: 100, frameMs: 2, renderMs: 0 }]);
  await Bun.sleep(1050);
  expect(got.at(-1)).toEqual({ fps: null, frameMs: 0, renderMs: 0 });
});

test('a very slow game still shows its speed', () => {
  const got: FrameRate[] = [];
  const meter = new FrameMeter((rate) => got.push(rate));
  for (const t of [0, 400, 800]) meter.frame(t, 390, 300, true);
  expect(got).toEqual([{ fps: 2.5, frameMs: 390, renderMs: 300 }]);
});
