import {
  describe,
  expect,
  it
} from 'vitest';

import { AUTOPILOT_MODES } from '../autopilot/driver.ts';
import {
  ENEMY_COUNTS,
  ENEMY_LEVELS,
  ENEMY_MODES,
  ENEMY_VISIONS,
  KILLED_LANDS
} from '../entities/enemy-modes.ts';
import { nextOf } from './next-of.ts';

describe('nextOf', () => {
  it('wraps from 100% back to Ramp (original)', () => {
    expect(nextOf(ENEMY_LEVELS, 1)).toBeNull();
    expect(nextOf(ENEMY_LEVELS, null)).toBe(0);
  });

  it('wraps from 30 bots back to the original count', () => {
    expect(nextOf(ENEMY_COUNTS, ENEMY_COUNTS.at(-1) ?? null)).toBeNull();
  });

  it('wraps from To the killer back to Empty (original)', () => {
    expect(nextOf(KILLED_LANDS, 'killer')).toBeUndefined();
    expect(nextOf(KILLED_LANDS, undefined)).toBe('killer');
  });

  it('visits every value once and returns to the start, for every cycling setting', () => {
    for (const values of [AUTOPILOT_MODES, ENEMY_COUNTS, ENEMY_LEVELS, ENEMY_MODES, ENEMY_VISIONS, KILLED_LANDS] as const) {
      const [first] = values;
      const seen: unknown[] = [];
      let current: unknown = first;
      for (const _value of values) {
        seen.push(current);
        current = nextOf<unknown>(values, current);
      }
      expect(seen).toEqual(values);
      expect(current).toBe(first);
    }
  });

  it('keeps the current value only for an empty list', () => {
    expect(nextOf<null | number>([], null)).toBeNull();
    expect(nextOf<null | number>([], 3)).toBe(3);
  });
});
