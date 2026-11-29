import {
  afterEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import { statsFileName } from '../stats/store.ts';
import { recordingFileName } from '../video/export.ts';
import {
  localStamp,
  localTimeZone
} from './local-time.ts';

// The owner's winning game of 2026-11-25: 23:28 in Mexico City (UTC-6) is 05:28 the next day in UTC.
const STARTED_AT = Date.parse('2026-11-26T05:28:00.386Z');
const MEXICO_OFFSET_MINUTES = -360;

function useTimeZone(timeZone: string): void {
  vi.stubEnv('TZ', timeZone);
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('localStamp', () => {
  it('stamps a moment just past midnight UTC with the local date and time', () => {
    useTimeZone('America/Mexico_City');
    expect(localStamp(STARTED_AT)).toBe('2026-11-25-2328');
  });

  it('stamps by the UTC clock when the page reports UTC', () => {
    useTimeZone('UTC');
    expect(localStamp(STARTED_AT)).toBe('2026-11-26-0528');
  });
});

describe('download names', () => {
  it('names a recording and its stats log by the local start time', () => {
    useTimeZone('America/Mexico_City');
    expect(recordingFileName(STARTED_AT)).toBe('paperio2-2026-11-25-2328.mp4');
    expect(statsFileName(STARTED_AT)).toBe('paperio2-2026-11-25-2328.jsonl');
  });
});

describe('localTimeZone', () => {
  it('reports the zone and its offset from UTC', () => {
    useTimeZone('America/Mexico_City');
    expect(localTimeZone(STARTED_AT)).toEqual({ timeZone: 'America/Mexico_City', utcOffsetMinutes: MEXICO_OFFSET_MINUTES });
  });

  it('reports a zero offset, not a negative zero, for UTC', () => {
    useTimeZone('UTC');
    const zone = localTimeZone(STARTED_AT);
    expect(zone.timeZone).toBe('UTC');
    expect(Object.is(zone.utcOffsetMinutes, 0)).toBe(true);
  });
});
