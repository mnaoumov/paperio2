import {
  describe,
  expect,
  it
} from 'vitest';

import { formatDuration } from './duration.ts';

const SECOND = 1000;

describe('formatDuration', () => {
  it('reads minutes and seconds under an hour', () => {
    expect(formatDuration((59 * 60 + 59) * SECOND)).toBe('59:59');
    expect(formatDuration(392 * SECOND)).toBe('6:32');
    expect(formatDuration(0)).toBe('0:00');
  });

  it('pads the minutes under an hour when asked, as the original results screen does', () => {
    expect(formatDuration(392 * SECOND, { padMinutes: true })).toBe('06:32');
    expect(formatDuration((59 * 60 + 59) * SECOND, { padMinutes: true })).toBe('59:59');
  });

  it('keeps the hours from an hour on', () => {
    expect(formatDuration(3600 * SECOND)).toBe('1:00:00');
    expect(formatDuration(3992 * SECOND)).toBe('1:06:32');
    expect(formatDuration(3992 * SECOND, { padMinutes: true })).toBe('1:06:32');
    expect(formatDuration((10 * 3600 + 5) * SECOND)).toBe('10:00:05');
  });

  it('reads under an hour exactly as the original results screen did, so the differential test sees the same text', () => {
    function originalResultsTime(milliseconds: number): string {
      return new Date(milliseconds).toISOString().slice(14, -5);
    }
    for (let milliseconds = 0; milliseconds < 3600 * SECOND; milliseconds += 997) {
      expect(formatDuration(milliseconds, { padMinutes: true })).toBe(originalResultsTime(milliseconds));
    }
    expect(originalResultsTime(3992 * SECOND)).toBe('06:32');
  });

  it('rounds down to whole seconds and reads a negative duration as zero', () => {
    expect(formatDuration(3992 * SECOND + 999)).toBe('1:06:32');
    expect(formatDuration(-5 * SECOND)).toBe('0:00');
  });
});
