import {
  describe,
  expect,
  it
} from 'vitest';

import {
  assertSameBuild,
  base64ToGunzip,
  decodeReplayNumber,
  describeBuildMismatch,
  encodeReplayNumber,
  gzipToBase64,
  parseReplay,
  readReplayHeader,
  REPLAY_FORMAT,
  REPLAY_FORMAT_VERSION,
  serializeReplay
} from './format.ts';

const HEADER = JSON.stringify({ format: REPLAY_FORMAT, start: 'gz:', version: REPLAY_FORMAT_VERSION });
const FRAMES = [
  JSON.stringify({ r: [0.25, 0.5], t: 1000 }),
  JSON.stringify({ d: [[0, 1, '-0']], e: [['timer', 1016.5, 1010]], s: [15, 'NaN', 2.5], t: 1016.75, v: [1280, 720, 1] })
];

describe('replay numbers', () => {
  it('keep every double JSON cannot hold', () => {
    for (const value of [0, -0, 1.5, -2.25e-7, Number.MAX_VALUE, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      const encoded = encodeReplayNumber(value);
      const decoded = decodeReplayNumber(JSON.parse(JSON.stringify(encoded)) as typeof encoded);
      expect(Object.is(decoded, value)).toBe(true);
    }
  });

  it('write a finite number as itself', () => {
    expect(encodeReplayNumber(0.1)).toBe(0.1);
    expect(encodeReplayNumber(-0)).toBe('-0');
  });
});

describe('parseReplay', () => {
  it('reads a log and writes it back byte for byte', () => {
    const text = `${[HEADER, ...FRAMES].join('\n')}\n`;
    const replay = parseReplay(text);
    expect(replay.frames).toHaveLength(FRAMES.length);
    expect(replay.frames[1]?.e).toEqual([['timer', 1016.5, 1010]]);
    expect(serializeReplay(replay.header, replay.frames)).toBe(text);
  });

  it('refuses what is not a replay log', () => {
    expect(() => parseReplay('')).toThrow('The replay log is empty');
    expect(() => parseReplay(JSON.stringify({ format: 'paperio2-stats', start: 'gz:', version: 1 }))).toThrow('This is not a replay log');
  });

  it('refuses another format version', () => {
    const header = JSON.stringify({ format: REPLAY_FORMAT, start: 'gz:', version: REPLAY_FORMAT_VERSION + 1 });
    expect(() => parseReplay(header)).toThrow(`this page reads ${String(REPLAY_FORMAT_VERSION)}`);
    const named = JSON.stringify({ commit: 'abc1234', format: REPLAY_FORMAT, start: 'gz:', version: REPLAY_FORMAT_VERSION + 1 });
    expect(() => parseReplay(named)).toThrow('recorded by build abc1234');
  });

  it('names the line of a frame it cannot read', () => {
    expect(() => parseReplay([HEADER, FRAMES[0], '{"x":1}'].join('\n'))).toThrow('Line 3 of the replay log is not a frame');
  });
});

describe('assertSameBuild', () => {
  it('refuses a log from another commit, and lets an unknown commit through', () => {
    const header = parseReplay(`${JSON.stringify({ commit: 'abc1234', format: REPLAY_FORMAT, start: 'gz:', version: REPLAY_FORMAT_VERSION })}\n`).header;
    expect(() => {
      assertSameBuild(header, 'def5678');
    }).toThrow('recorded by build abc1234');
    expect(() => {
      assertSameBuild(header, 'abc1234');
    }).not.toThrow();
    expect(() => {
      assertSameBuild(header, null);
    }).not.toThrow();
  });
});

describe('gzipToBase64', () => {
  it('round-trips bytes longer than one base64 chunk', async () => {
    const bytes = new Uint8Array(100_000);
    for (let index = 0; index < bytes.length; index++) {
      bytes[index] = (index * 7919) % 251;
    }
    expect(await base64ToGunzip(await gzipToBase64(bytes))).toEqual(bytes);
  });
});

describe('readReplayHeader', () => {
  it('reads the first line only', () => {
    expect(readReplayHeader(`${HEADER}\nnot json\n`).format).toBe(REPLAY_FORMAT);
  });

  it('refuses a file that is not a replay log', () => {
    expect(() => readReplayHeader('')).toThrow('empty');
    expect(() => readReplayHeader('PK\u0003\u0004')).toThrow('not a replay log');
    expect(() => readReplayHeader('{"format":"paperio2-stats"}\n')).toThrow('not a replay log');
  });

  it('refuses another format version', () => {
    const other = JSON.stringify({ format: REPLAY_FORMAT, start: 'gz:', version: REPLAY_FORMAT_VERSION + 1 });
    expect(() => readReplayHeader(other)).toThrow(`format ${String(REPLAY_FORMAT_VERSION + 1)}`);
  });
});

describe('describeBuildMismatch', () => {
  it('passes the same build, and a build made outside a checkout', () => {
    expect(describeBuildMismatch('abc1234', 'abc1234')).toBeNull();
    expect(describeBuildMismatch(null, 'abc1234')).toBeNull();
    expect(describeBuildMismatch('abc1234', null)).toBeNull();
  });

  it('names both builds when they differ', () => {
    const message = describeBuildMismatch('abc1234', 'def5678');
    expect(message).toContain('abc1234');
    expect(message).toContain('def5678');
  });
});
