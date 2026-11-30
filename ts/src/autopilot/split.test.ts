import {
  describe,
  expect,
  it
} from 'vitest';

import type { Point } from './plane.ts';

import {
  measureLoss,
  splitStake
} from './split.ts';

const SQUARE: readonly Point[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];

describe('splitStake', () => {
  it('costs the far half when a trail runs straight across', () => {
    const trail = [{ x: -10, y: 50 }, { x: 110, y: 50 }];
    expect(splitStake(SQUARE, trail, { x: 50, y: 25 })).toBeCloseTo(5000, 6);
    expect(splitStake(SQUARE, trail, { x: 50, y: 75 })).toBeCloseTo(5000, 6);
  });

  it('costs only the corner of a bite, unless the owner stands in the corner', () => {
    const trail = [{ x: -10, y: 20 }, { x: 20, y: 20 }, { x: 20, y: -10 }];
    expect(splitStake(SQUARE, trail, { x: 50, y: 50 })).toBeCloseTo(400, 6);
    expect(splitStake(SQUARE, trail, { x: 10, y: 10 })).toBeCloseTo(9600, 6);
  });

  it('costs nothing while the trail is still inside or has not come in', () => {
    expect(splitStake(SQUARE, [{ x: -10, y: 50 }, { x: 50, y: 50 }], { x: 50, y: 25 })).toBe(0);
    expect(splitStake(SQUARE, [{ x: -10, y: -10 }, { x: -10, y: 110 }], { x: 50, y: 25 })).toBe(0);
  });

  it('costs everything past a narrow neck', () => {
    // Two 100 x 100 rooms joined by a corridor 10 wide and 20 long.
    const dumbbell: Point[] = [
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 45 },
      { x: 120, y: 45 },
      { x: 120, y: 0 },
      { x: 220, y: 0 },
      { x: 220, y: 100 },
      { x: 120, y: 100 },
      { x: 120, y: 55 },
      { x: 100, y: 55 },
      { x: 100, y: 100 },
      { x: 0, y: 100 }
    ];
    const trail = [{ x: 110, y: 30 }, { x: 110, y: 70 }];
    expect(splitStake(dumbbell, trail, { x: 50, y: 50 })).toBeCloseTo(100 * 100 + 10 * 10, 6);
  });

  it('enters and leaves through the same edge', () => {
    const trail = [{ x: 30, y: -10 }, { x: 30, y: 20 }, { x: 60, y: 20 }, { x: 60, y: -10 }];
    expect(splitStake(SQUARE, trail, { x: 50, y: 50 })).toBeCloseTo(600, 6);
    expect(splitStake(SQUARE, trail, { x: 45, y: 10 })).toBeCloseTo(9400, 6);
  });
});

describe('measureLoss', () => {
  it('splits a loss into the part another unit took and the part nobody did', () => {
    const after: Point[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }, { x: 0, y: 50 }];
    const taker: Point[] = [{ x: 0, y: 50 }, { x: 100, y: 50 }, { x: 100, y: 60 }, { x: 0, y: 60 }];
    const { lost, neutral } = measureLoss(SQUARE, after, [taker], 1);
    expect(Math.abs(lost - 5000)).toBeLessThan(200);
    expect(Math.abs(neutral - 4000)).toBeLessThan(200);
  });

  it('finds nothing when nothing was lost', () => {
    expect(measureLoss(SQUARE, SQUARE, [], 1)).toEqual({ lost: 0, neutral: 0 });
  });
});
