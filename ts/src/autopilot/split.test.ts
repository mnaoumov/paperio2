import {
  describe,
  expect,
  it
} from 'vitest';

import type { Point } from './plane.ts';

import { measureLoss } from './split.ts';

const SQUARE: readonly Point[] = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];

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
