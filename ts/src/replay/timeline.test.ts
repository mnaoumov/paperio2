import {
  describe,
  expect,
  it
} from 'vitest';

import {
  elapsedTimes,
  frameAt,
  LONGEST_FRAME_MILLISECONDS
} from './timeline.ts';

describe('elapsedTimes', () => {
  it('counts from the first frame', () => {
    expect(elapsedTimes([1000, 1016, 1050])).toEqual([0, 16, 50]);
    expect(elapsedTimes([])).toEqual([]);
  });

  it('lets a practice respawn, which puts the clock back, take no time', () => {
    expect(elapsedTimes([1000, 1100, 1020, 1040])).toEqual([0, 100, 100, 120]);
  });

  it('counts a gap for the longest frame the engine plays', () => {
    expect(elapsedTimes([0, 3_600_000, 3_600_010])).toEqual([0, LONGEST_FRAME_MILLISECONDS, LONGEST_FRAME_MILLISECONDS + 10]);
  });
});

describe('frameAt', () => {
  const elapsed = [0, 16, 50, 50, 70];

  it('finds the last frame at or before a time', () => {
    expect(frameAt(elapsed, 0)).toBe(0);
    expect(frameAt(elapsed, 15.9)).toBe(0);
    expect(frameAt(elapsed, 16)).toBe(1);
    expect(frameAt(elapsed, 50)).toBe(3);
    expect(frameAt(elapsed, 69)).toBe(3);
  });

  it('stays within the replay', () => {
    expect(frameAt(elapsed, -5)).toBe(0);
    expect(frameAt(elapsed, 1e9)).toBe(4);
    expect(frameAt([], 10)).toBe(0);
  });
});
