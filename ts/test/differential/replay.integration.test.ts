/**
 * @file
 *
 * Proves the replay log frame for frame: a run is played in a real page with the log recording (as every run on the
 * `game` route is), every frame's canvas pixels are hashed as it is drawn, and then the log alone is played back in
 * the same page, in a game of its own, and every replayed frame's pixels must hash the same.
 *
 * The run is built to reach what a log must carry: frames of uneven length (a long one splits into updates whose
 * lengths draw `Math.random`), turning keys, a window resize, a death and its delay (a game-clock timer), and in
 * practice mode a manual checkpoint, a respawn after a death, a removal and End practice.
 */

import type {
  Browser,
  Page
} from 'puppeteer-core';

import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from 'vitest';

import type { Scenario } from './harness.ts';

import { INTEGRATION_TEST_TIMEOUT_MILLISECONDS } from '../../scripts/integration-timeout.ts';
import {
  launchBrowser,
  openVariant,
  stepPage,
  TS_ROOT
} from './harness.ts';

const TIMEOUT_MILLISECONDS = INTEGRATION_TEST_TIMEOUT_MILLISECONDS;
const MAX_WAIT_FRAMES = 900;
/** Frame lengths, cycled: a 50 ms frame is past two update lengths, so the engine splits it with `Math.random`. */
const FRAME_PATTERN: readonly number[] = [16.7, 16.6, 33.4, 16.7, 50.1, 16.7, 8.3, 16.7];
const KEY_LEFT = 37;
const KEY_UP = 38;
const KEY_RIGHT = 39;
const KEY_DOWN = 40;
const PLAYED_FRAMES = 480;
const RESIZE_FRAME = 60;
const CHECKPOINT_FRAME = 10;
/** Past the respawn, which comes a death delay after the death near frame 200. */
const REMOVE_FRAME = 440;
/** North out of the base, east, a short way south, then west across the northbound trail: a death in play. */
const TRAIL_CROSSING: readonly (readonly [frame: number, keyCode: number, isDown: boolean])[] = [
  [20, KEY_UP, true],
  [110, KEY_UP, false],
  [110, KEY_RIGHT, true],
  [150, KEY_RIGHT, false],
  [150, KEY_DOWN, true],
  [175, KEY_DOWN, false],
  [175, KEY_LEFT, true],
  [300, KEY_LEFT, false]
];
const SCENARIO: Scenario = { expectedCoverage: {}, frames: 0, keys: [], name: 'replay', seed: 11, startFrame: 0 };

/** A frame line of the log, read only for its game time. */
interface LogLine {
  readonly t?: number;
}

interface ReplayCheck {
  /** Player deaths the live run counted. */
  readonly deaths: number;
  readonly frameErrors: number;
  readonly gzipBytes: number;
  readonly liveHashes: readonly string[];
  readonly logBytes: number;
  readonly logFrames: number;
  readonly replayHashes: readonly string[];
  readonly seconds: number;
}

describe('the replay log', () => {
  let browser: Browser | undefined;

  beforeAll(async () => {
    await promisify(execFile)(process.execPath, ['build.mjs'], { cwd: TS_ROOT });
    browser = await launchBrowser();
  }, TIMEOUT_MILLISECONDS);

  afterAll(async () => {
    await browser?.close();
  });

  it('replays a run frame for frame', async () => {
    const result = await playAndReplay(ensureBrowser(browser), {}, async (page: Page, frame: number) => {
      await steerAcrossOwnTrail(page, frame);
      if (frame === RESIZE_FRAME) {
        await page.setViewport({ height: 600, width: 1000 });
      }
    });
    expectSameFrames(result);
  }, TIMEOUT_MILLISECONDS);

  it('replays a practice run with a checkpoint, a respawn, a removal and End practice', async () => {
    const result = await playAndReplay(ensureBrowser(browser), { 'paperio2.practice': 'on' }, async (page: Page, frame: number) => {
      if (frame === CHECKPOINT_FRAME) {
        await page.evaluate(() => window.paperio2api.game.practice?.add());
      }
      await steerAcrossOwnTrail(page, frame);
      if (frame === REMOVE_FRAME) {
        await page.evaluate(() => window.paperio2api.game.practice?.removeLatest());
      }
    }, async (page: Page) => {
      await page.evaluate(() => {
        window.paperio2api.game.practice?.end();
      });
    });
    expect(result.deaths).toBeGreaterThan(0);
    expectSameFrames(result);
  }, TIMEOUT_MILLISECONDS);
});

function ensureBrowser(browser: Browser | undefined): Browser {
  if (!browser) {
    throw new Error('The browser did not start');
  }
  return browser;
}

function expectSameFrames(result: ReplayCheck): void {
  process.stdout.write(`replay log: ${String(result.logFrames)} frames, ${result.seconds.toFixed(1)} s of game time, ${String(result.logBytes)} bytes (${String(result.gzipBytes)} gzipped)\n`);
  expect(result.logFrames).toBe(result.liveHashes.length);
  expect(result.replayHashes.length).toBe(result.liveHashes.length);
  const firstDifference = result.liveHashes.findIndex((hash: string, index: number) => hash !== result.replayHashes[index]);
  expect(firstDifference).toBe(-1);
  expect(result.frameErrors).toBe(0);
}

async function key(page: Page, keyCode: number, isDown: boolean): Promise<void> {
  await page.evaluate(
    (code: number, down: boolean) => {
      window.__differential.key(code, down);
    },
    keyCode,
    isDown
  );
}

async function playAndReplay(browser: Browser, storage: Readonly<Record<string, string>>, act: (page: Page, frame: number) => Promise<void>, end?: (page: Page) => Promise<void>): Promise<ReplayCheck> {
  const page = await openVariant(browser, 'reconstruction', SCENARIO, { storage, traceCanvas: false });
  try {
    await stepUntil(page, async () => page.evaluate(() => Reflect.get(window.paperio2api, 'game') as unknown !== undefined), 'the game');
    // Every skin loaded first: the replay draws them all loaded, and a skin still loading draws differently.
    await page.evaluate(() => {
      for (const entry of Object.values(window.paperio2api.game.skinManager?.assets ?? {})) {
        entry.asset.load();
      }
    });
    await stepUntil(page, async () => page.evaluate(() => Object.values(window.paperio2api.game.skinManager?.assets ?? {}).every((entry) => entry.asset.ready)), 'every skin');
    await page.evaluate(() => {
      const hashes: string[] = [];
      Reflect.set(window, '__liveHashes', hashes);
      const { game } = window.paperio2api;
      if (!game.frameObservers) {
        throw new Error('This build has no frame observers.');
      }
      game.frameObservers.push(() => {
        if (game.replayTap !== null && window.paperio2api.replayRecorder?.started === true) {
          hashes.push((Reflect.get(window, '__hashCanvas') as (canvas: HTMLCanvasElement) => string)(game.view));
        }
      });
      Reflect.set(window, '__hashCanvas', (canvas: HTMLCanvasElement): string => {
        const context = canvas.getContext('2d');
        if (!context) {
          return 'no-context';
        }
        const pixels = new Uint32Array(context.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
        let hash = 2166136261;
        for (const pixel of pixels) {
          // eslint-disable-next-line no-bitwise -- FNV-1a over the pixels.
          hash = Math.imul(hash ^ pixel, 16777619) >>> 0;
        }
        return `${String(canvas.width)}x${String(canvas.height)}:${String(hash)}`;
      });
      window.paperio2api.startGame();
    });
    await stepUntil(page, async () => page.evaluate(() => window.paperio2api.replayRecorder?.started === true && window.paperio2api.game.player !== null), 'the run');
    for (let frame = 0; frame < PLAYED_FRAMES; frame++) {
      await act(page, frame);
      await stepPage(page, FRAME_PATTERN[frame % FRAME_PATTERN.length]);
    }
    const deaths = await page.evaluate(() => window.paperio2api.game.practice?.deaths ?? 0);
    if (end) {
      await end(page);
    }
    await stepUntil(page, async () => page.evaluate(() => document.getElementById('menu') !== null), 'the results screen');
    const checked = await page.evaluate(async (): Promise<ReplayCheck> => {
      const api = window.paperio2api;
      const text = await api.replayRecorder?.text() ?? '';
      const gzipped = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
      const replayHashes: string[] = [];
      const hashCanvas = Reflect.get(window, '__hashCanvas') as (canvas: HTMLCanvasElement) => string;
      if (!api.replay) {
        throw new Error('This build has no replay log.');
      }
      const outcome = await api.replay(text, {
        onFrame: (_index, game): void => {
          replayHashes.push(hashCanvas(game.view));
        }
      });
      const lines = text.trim().split('\n');
      const first = JSON.parse(lines[1] ?? '{}') as LogLine;
      const last = JSON.parse(lines[lines.length - 1] ?? '{}') as LogLine;
      return {
        deaths: 0,
        frameErrors: outcome.frameErrors,
        gzipBytes: gzipped.byteLength,
        liveHashes: Reflect.get(window, '__liveHashes') as string[],
        logBytes: text.length,
        logFrames: outcome.frames,
        replayHashes,
        seconds: ((last.t ?? 0) - (first.t ?? 0)) / 1000
      };
    });
    return { ...checked, deaths };
  } finally {
    await page.browserContext().close();
  }
}

async function steerAcrossOwnTrail(page: Page, frame: number): Promise<void> {
  for (const [at, keyCode, isDown] of TRAIL_CROSSING) {
    if (at === frame) {
      await key(page, keyCode, isDown);
    }
  }
}

async function stepUntil(page: Page, done: () => Promise<boolean>, what: string): Promise<void> {
  for (let frame = 0; !await done(); frame++) {
    if (frame > MAX_WAIT_FRAMES) {
      throw new Error(`No ${what} within ${String(MAX_WAIT_FRAMES)} frames`);
    }
    await stepPage(page);
  }
}
