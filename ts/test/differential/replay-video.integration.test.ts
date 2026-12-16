/**
 * @file
 *
 * Proves **Video from a game log**: a short run is played in one page and its replay log taken, then a second page
 * (the same build, freshly opened on the menu) is given the log through the runs list's file input, as a player would
 * pick a shared file. The page must refuse the log once its header names another build, and render the real one into
 * a stored take that is listed as a run and downloaded. Every frame of that take, decoded, must match the replay's own
 * canvas at the same game time.
 *
 * The harness serves `http://paperio2.test/`, which is not a secure page, and recording (WebCodecs, the Web Locks the
 * recorder holds) needs one, so this file starts its own browser with the origin treated as secure.
 */

import type {
  Browser,
  ElementHandle,
  Page
} from 'puppeteer-core';

import { execFile } from 'node:child_process';
import {
  mkdtemp,
  readFile,
  rm,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  DEFAULT_HOST,
  launchBrowser,
  openVariant,
  stepPage,
  TS_ROOT
} from './harness.ts';

const TIMEOUT_MILLISECONDS = INTEGRATION_TEST_TIMEOUT_MILLISECONDS;
const MAX_WAIT_FRAMES = 900;
/** Steps while a render runs: its encoder waits on the page's (virtual) timers. */
const MAX_RENDER_STEPS = 20_000;
const RENDER_POLL_MILLISECONDS = 2;
const PLAYED_FRAMES = 150;
const KEY_UP = 38;
const KEY_RIGHT = 39;
const TURNS: readonly (readonly [frame: number, keyCode: number, isDown: boolean])[] = [
  [10, KEY_UP, true],
  [70, KEY_UP, false],
  [70, KEY_RIGHT, true],
  [130, KEY_RIGHT, false]
];
/** The size both the decoded video and the replay's canvas are scaled to before they are compared. */
const COMPARE_WIDTH = 320;
const COMPARE_HEIGHT = 180;
/** A lossy encoding of the same frame, scaled down, is far above this; another frame of the run is far below. */
const MIN_FRAME_PSNR = 28;
/** How many frames later the "wrong frame" control compares against. */
const CONTROL_OFFSET_FRAMES = 30;
const SCENARIO: Scenario = { expectedCoverage: {}, frames: 0, keys: [], name: 'replay-video', seed: 11, startFrame: 0 };
const OTHER_BUILD = '0000000';

interface BuildInfo {
  readonly commit?: null | string;
}

/** A frame scaled down for the comparison: a decoded one with its timestamp, or a replayed one with its video time. */
interface ComparedFrame {
  readonly pixels: Uint8ClampedArray;
  readonly time: number;
}

interface StoredChunk {
  readonly data: ArrayBuffer;
  readonly recordingId: string;
  readonly seq: number;
  readonly timestamp: number;
  readonly type: 'delta' | 'key';
}

interface StoredTake {
  readonly codec: string;
  readonly decoderConfig: null | VideoDecoderConfig;
  readonly height: number;
  readonly id: string;
  readonly runId?: string;
  readonly width: number;
}

interface VideoCheck {
  readonly codec: string;
  /** Each decoded frame's PSNR against the replay frame {@link CONTROL_OFFSET_FRAMES} later. */
  readonly control: readonly number[];
  /** Each decoded frame's best PSNR against the replay frames around its time. */
  readonly matched: readonly number[];
  readonly replayFrames: number;
  readonly size: string;
}

describe('a video from a game log', () => {
  let browser: Browser | undefined;
  let folder = '';

  beforeAll(async () => {
    await promisify(execFile)(process.execPath, ['build.mjs'], { cwd: TS_ROOT });
    browser = await launchBrowser(undefined, [`--unsafely-treat-insecure-origin-as-secure=http://${DEFAULT_HOST}`]);
    folder = await mkdtemp(join(tmpdir(), 'paperio2-replay-video-'));
  }, TIMEOUT_MILLISECONDS);

  afterAll(async () => {
    await browser?.close();
    if (folder) {
      await rm(folder, { force: true, recursive: true });
    }
  });

  it('is refused from another build, and rendered, listed and downloaded from this one, matching the replay frame for frame', async () => {
    const ready = ensureBrowser(browser);
    const log = await recordLog(ready);
    const page = await openVariant(ready, 'reconstruction', SCENARIO, { traceCanvas: false });
    try {
      await page.evaluate(() => {
        const downloads: string[] = [];
        Reflect.set(window, '__downloads', downloads);
        HTMLAnchorElement.prototype.click = function click(this: HTMLAnchorElement): void {
          downloads.push(this.download);
        };
      });
      await stepUntil(page, async () => page.evaluate(() => document.getElementById('extras-toggle') !== null && Reflect.get(window.paperio2api, 'game') as unknown !== undefined), 'the menu and its game');
      await page.evaluate(() => {
        const toggle = document.getElementById('extras-toggle');
        if (document.getElementById('extras-panel') === null && toggle instanceof HTMLButtonElement) {
          toggle.click();
        }
      });
      await stepUntil(page, async () => page.evaluate(() => document.getElementById('replay-import') !== null), 'the Video from a game log button');
      // The page's commit is an esbuild define, not a global; build.mjs writes the same one beside the bundle.
      const pageCommit = (JSON.parse(await readFile(join(TS_ROOT, 'dist', 'build.json'), 'utf8')) as BuildInfo).commit ?? null;
      expect(pageCommit, 'a build made in a checkout names its commit').not.toBeNull();
      if (pageCommit !== null) {
        const [header, ...frames] = log.split('\n');
        const foreign = [JSON.stringify({ ...JSON.parse(header ?? '{}') as object, commit: OTHER_BUILD }), ...frames].join('\n');
        await pickFile(page, folder, 'foreign.replay.jsonl', foreign);
        await stepUntil(page, async () => page.evaluate(() => document.getElementById('runs-error') !== null), 'the refusal');
        const refusal = await page.evaluate(() => document.getElementById('runs-error')?.textContent ?? '');
        expect(refusal).toContain(OTHER_BUILD);
        expect(refusal).toContain(pageCommit);
      }

      await pickFile(page, folder, 'run.replay.jsonl', log);
      await stepUntil(page, async () => page.evaluate(() => document.getElementById('render-progress') !== null), 'the progress bar');
      for (let step = 0; await page.evaluate(() => (Reflect.get(window, '__downloads') as string[]).length === 0); step++) {
        const failure = await page.evaluate(() => document.getElementById('runs-error')?.textContent ?? null);
        if (failure !== null) {
          throw new Error(failure);
        }
        if (step > MAX_RENDER_STEPS) {
          throw new Error(`The video was not rendered and downloaded within ${String(MAX_RENDER_STEPS)} steps`);
        }
        await stepPage(page);
        await delay(RENDER_POLL_MILLISECONDS);
      }
      const downloads = await page.evaluate(() => Reflect.get(window, '__downloads') as string[]);
      expect(downloads).toHaveLength(1);
      expect(downloads[0]).toMatch(/^paperio2-.*\.mp4$/);
      await stepUntil(page, async () => page.evaluate(() => document.querySelector('.run-row[data-id^="import:"] .run-video-details') !== null), 'the run row');

      const check = await compareFrames(page, log);
      process.stdout.write(`video from a log: ${check.codec} ${check.size}, ${String(check.matched.length)} video frames from ${String(check.replayFrames)} replay frames; PSNR min ${Math.min(...check.matched).toFixed(1)} dB, mean ${mean(check.matched).toFixed(1)} dB; ${String(CONTROL_OFFSET_FRAMES)} frames off: mean ${mean(check.control).toFixed(1)} dB\n`);
      expect(check.matched.length).toBeGreaterThan(1);
      expect(Math.min(...check.matched)).toBeGreaterThan(MIN_FRAME_PSNR);
      expect(mean(check.control)).toBeLessThan(mean(check.matched) - 3);
    } finally {
      await page.browserContext().close();
    }
  }, TIMEOUT_MILLISECONDS);
});

/**
 * Decodes the stored take and compares each of its frames with the replay's canvas at the same video time.
 *
 * @param page - The page that rendered the take.
 * @param log - The replay log.
 * @returns The comparison.
 */
async function compareFrames(page: Page, log: string): Promise<VideoCheck> {
  return page.evaluate(
    async (text: string, width: number, height: number, controlOffset: number): Promise<VideoCheck> => {
      function request<T>(value: IDBRequest<T>): Promise<T> {
        return new Promise<T>((resolve, reject) => {
          value.onsuccess = (): void => {
            resolve(value.result);
          };
          value.onerror = (): void => {
            reject(value.error ?? new Error('IndexedDB failed'));
          };
        });
      }
      function scaled(source: CanvasImageSource): Uint8ClampedArray {
        const canvas = new OffscreenCanvas(width, height);
        const context = canvas.getContext('2d');
        if (!context) {
          throw new Error('No 2D context');
        }
        context.drawImage(source, 0, 0, width, height);
        return context.getImageData(0, 0, width, height).data;
      }
      function psnr(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
        let sum = 0;
        let count = 0;
        for (let index = 0; index < a.length; index++) {
          if (index % 4 === 3) {
            continue;
          }
          const difference = (a[index] ?? 0) - (b[index] ?? 0);
          sum += difference * difference;
          count++;
        }
        const meanSquare = sum / count;
        return meanSquare === 0 ? 99 : 10 * Math.log10(255 * 255 / meanSquare);
      }

      const opened = indexedDB.open('paperio2-video');
      const database = await request(opened);
      const records = await request(database.transaction('recordings').objectStore('recordings').getAll()) as StoredTake[];
      const record = records.find((candidate) => candidate.runId?.startsWith('import:') === true);
      if (!record?.decoderConfig) {
        throw new Error('No finished take from the log');
      }
      const chunks = (await request(database.transaction('chunks').objectStore('chunks').getAll()) as StoredChunk[])
        .filter((chunk) => chunk.recordingId === record.id)
        .sort((a, b) => a.seq - b.seq);
      database.close();

      const decoded: ComparedFrame[] = [];
      const decoder = new VideoDecoder({
        error: (error: DOMException): void => {
          throw error;
        },
        output: (frame: VideoFrame): void => {
          decoded.push({ pixels: scaled(frame), time: frame.timestamp / 1000 });
          frame.close();
        }
      });
      decoder.configure(record.decoderConfig);
      for (const chunk of chunks) {
        decoder.decode(new EncodedVideoChunk({ data: chunk.data, timestamp: chunk.timestamp, type: chunk.type }));
      }
      await decoder.flush();
      decoder.close();

      const replayed: ComparedFrame[] = [];
      let firstClock: null | number = null;
      if (!window.paperio2api.replay) {
        throw new Error('This build has no replay log.');
      }
      await window.paperio2api.replay(text, {
        onFrame: (_index, game): void => {
          const now = game.clock.now();
          firstClock ??= now;
          replayed.push({ pixels: scaled(game.view), time: now - firstClock });
        }
      });

      const matched: number[] = [];
      const control: number[] = [];
      for (const frame of decoded) {
        const milliseconds = frame.time;
        let at = replayed.findIndex((candidate) => candidate.time >= milliseconds - 0.5);
        if (at === -1) {
          at = replayed.length - 1;
        }
        const around = [replayed[at - 1], replayed[at], replayed[at + 1]].filter((candidate) => candidate !== undefined);
        matched.push(Math.max(...around.map((candidate) => psnr(frame.pixels, candidate.pixels))));
        const other = replayed[Math.min(at + controlOffset, replayed.length - 1)];
        if (other && at + controlOffset < replayed.length) {
          control.push(psnr(frame.pixels, other.pixels));
        }
      }
      return { codec: record.codec, control, matched, replayFrames: replayed.length, size: `${String(record.width)}x${String(record.height)}` };
    },
    log,
    COMPARE_WIDTH,
    COMPARE_HEIGHT,
    CONTROL_OFFSET_FRAMES
  );
}

async function delay(milliseconds: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

function ensureBrowser(browser: Browser | undefined): Browser {
  if (!browser) {
    throw new Error('The browser did not start');
  }
  return browser;
}

function mean(values: readonly number[]): number {
  return values.reduce((sum: number, value: number) => sum + value, 0) / values.length;
}

/**
 * Picks a file in the runs list's hidden file input, as the player's file dialog would.
 *
 * @param page - The page.
 * @param folder - Where the file is written.
 * @param name - Its name.
 * @param text - Its text.
 */
async function pickFile(page: Page, folder: string, name: string, text: string): Promise<void> {
  const path = join(folder, name);
  await writeFile(path, text, 'utf8');
  await page.evaluate(() => {
    document.getElementById('runs-error')?.remove();
  });
  const input = await page.$('#replay-import-file') as ElementHandle<HTMLInputElement> | null;
  if (!input) {
    throw new Error('No #replay-import-file');
  }
  await input.uploadFile(path);
}

/**
 * Plays a short run with every skin loaded and returns its replay log.
 *
 * @param browser - The browser.
 * @returns The log.
 */
async function recordLog(browser: Browser): Promise<string> {
  const page = await openVariant(browser, 'reconstruction', SCENARIO, { traceCanvas: false });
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
      window.paperio2api.startGame();
    });
    await stepUntil(page, async () => page.evaluate(() => window.paperio2api.replayRecorder?.started === true && window.paperio2api.game.player !== null), 'the run');
    for (let frame = 0; frame < PLAYED_FRAMES; frame++) {
      for (const [at, keyCode, isDown] of TURNS) {
        if (at === frame) {
          await page.evaluate(
            (code: number, down: boolean) => {
              window.__differential.key(code, down);
            },
            keyCode,
            isDown
          );
        }
      }
      await stepPage(page);
    }
    const text = await page.evaluate(async () => await window.paperio2api.replayRecorder?.text() ?? '');
    if (text === '') {
      throw new Error('The run kept no replay log');
    }
    return text;
  } finally {
    await page.browserContext().close();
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
