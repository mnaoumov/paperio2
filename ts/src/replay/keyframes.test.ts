import {
  describe,
  expect,
  it
} from 'vitest';

import { Keyframes } from './keyframes.ts';

const INTERVAL = 10;
const CAPACITY = 4;

function play(frames: number): Keyframes<string> {
  const keyframes = new Keyframes<string>(INTERVAL, CAPACITY);
  for (let position = 0; position <= frames; position++) {
    if (keyframes.isDue(position)) {
      keyframes.add(position, `at ${String(position)}`);
    }
  }
  return keyframes;
}

describe('Keyframes', () => {
  it('keeps one state a grid step and finds the latest one at or before a position', () => {
    const keyframes = play(35);
    expect(keyframes.size).toBe(4);
    expect(keyframes.nearest(35)).toEqual({ position: 30, state: 'at 30' });
    expect(keyframes.nearest(29)?.position).toBe(20);
    expect(keyframes.nearest(9)?.position).toBe(0);
  });

  it('coarsens the grid rather than pass its capacity, and always keeps the start', () => {
    const keyframes = play(1000);
    expect(keyframes.size).toBeLessThanOrEqual(CAPACITY);
    expect(keyframes.nearest(5)?.position).toBe(0);
    expect(keyframes.nearest(1000)?.position).toBeGreaterThan(500);
  });

  it('holds a single extra state beside the grid', () => {
    const keyframes = play(35);
    keyframes.setExtra(17, 'extra 17');
    expect(keyframes.nearest(19)?.state).toBe('extra 17');
    keyframes.setExtra(26, 'extra 26');
    expect(keyframes.nearest(19)?.position).toBe(10);
    expect(keyframes.nearest(29)?.state).toBe('extra 26');
  });

  it('finds nothing before the first state', () => {
    expect(new Keyframes<string>(INTERVAL, CAPACITY).nearest(100)).toBeNull();
  });
});
