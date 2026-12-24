import { expect, test } from 'bun:test';
import { Mesh, Vector3 } from 'three';
import { ConsoleCapture, formatValue, type ScriptMessage } from '../src/infrastructure/scripts/consoleCapture';

test('what scripts log reaches the listener in order, until the game stops', () => {
  const native = console.log;
  const quiet = () => {};
  console.log = quiet;
  try {
    const got: ScriptMessage[] = [];
    const capture = new ConsoleCapture((messages) => got.push(...messages));
    console.log('Hello', 2, new Vector3(1, 0.12345, 0));
    capture.stop();
    expect(console.log).toBe(quiet);
    console.log('after');
    expect(got).toEqual([{ level: 'info', message: 'Hello 2 Vector3(1, 0.123, 0)' }]);
  } finally {
    console.log = native;
  }
});

test('logged objects become short text', () => {
  const mesh = Object.assign(new Mesh(), { name: 'Door' });
  const loop: Record<string, unknown> = { mesh, name: 'a' };
  loop.self = loop;
  expect(formatValue(loop)).toBe('{ mesh: Mesh "Door", name: "a", self: { mesh: Mesh "Door", name: "a", self: Object {…} } }');
  expect(formatValue([1, null, undefined, new Error('no')])).toBe('[1, null, undefined, Error: no]');
});
