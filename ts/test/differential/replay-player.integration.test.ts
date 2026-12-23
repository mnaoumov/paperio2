/**
 * @file
 *
 * Proves the replay player: a run is played in a real page with every frame's canvas pixels hashed, and then
 *
 * 1. its log is opened and sent back and forth, and every frame arrived at must hash as it did live, so seeking lands
 *    where straight play does. A practice run long enough for a kept state in the middle does it too, over its
 *    respawns;
 * 2. through the page's own buttons, the log is watched, sent to a frame and taken over with **Play from here**: the
 *    live game must stand paused at that frame's state, go on from it, log itself as a branch of that replay, and its
 *    own log must play back frame for frame;
 * 3. a log from another build is refused with both builds named.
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
import type { PaperIo2PageGame } from './page-instrumentation.ts';

import { INTEGRATION_TEST_TIMEOUT_MILLISECONDS } from '../../scripts/integration-timeout.ts';
import {
  launchBrowser,
  openVariant,
  stepPage,
  TS_ROOT
} from './harness.ts';

const TIMEOUT_MILLISECONDS = INTEGRATION_TEST_TIMEOUT_MILLISECONDS;
const MAX_WAIT_FRAMES = 900;
/** Frame lengths, cycled: the 50 ms one splits into updates whose lengths draw `Math.random`. */
const FRAME_PATTERN: readonly number[] = [16.7, 16.6, 33.4, 16.7, 50.1, 16.7, 8.3, 16.7];
const KEY_LEFT = 37;
const KEY_UP = 38;
const KEY_RIGHT = 39;
const KEY_DOWN = 40;
const PLAYED_FRAMES = 480;
/** Past the first kept state on the grid, 600 frames in. */
const PRACTICE_FRAMES = 760;
const RESIZE_FRAME = 60;
const CHECKPOINT_FRAME = 10;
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
/** The death is near frame 200, so this order crosses it both ways, steps back one by one, and returns to the ends. */
const RUN_SEEKS: readonly number[] = [150, 40, 39, 38, 70, 215, 160, 0, 1, 190, 5];
/** The kept state at 600 is passed on the way to 720, then used from both sides. */
const PRACTICE_SEEKS: readonly number[] = [120, 720, 610, 609, 300, 640, 210, 230, 5, 700];
/** The player is outside its base with a trail, before the death. */
const TAKEOVER_FRAME = 140;
const TAKEN_OVER_FRAMES = 240;
/** The live game redraws its standings and shows its own best score, so a small part of the screen may differ. */
const MAX_TAKEOVER_DIFFERENCE = 0.005;
const SCENARIO: Scenario = { expectedCoverage: {}, frames: 0, keys: [], name: 'replay-player', seed: 11, startFrame: 0 };
const OTHER_BUILD = '0000000';

interface LogBranch {
  readonly commit: null | string;
  readonly frame: number;
  readonly seconds: number;
  readonly startedAt: string;
}

interface LogHeader {
  readonly branch: LogBranch | null;
  readonly commit: null | string;
  readonly startedAt: string;
}

/** What a game's state comes to, for comparing two games. */
interface StateRecord {
  readonly time: number;
  readonly trail: number;
  readonly units: readonly (readonly [x: number, y: number, percent: number, trail: number])[];
}

describe('the replay player', () => {
  let browser: Browser | undefined;

  beforeAll(async () => {
    await promisify(execFile)(process.execPath, ['build.mjs'], { cwd: TS_ROOT });
    browser = await launchBrowser();
  }, TIMEOUT_MILLISECONDS);

  afterAll(async () => {
    await browser?.close();
  });

  it('arrives at any frame with the pixels straight play has there', async () => {
    await withRun(ensureBrowser(browser), {}, PLAYED_FRAMES, async (page: Page) => {
      expect(await seekThrough(page, RUN_SEEKS)).toEqual([]);
    });
  }, TIMEOUT_MILLISECONDS);

  it('does so in a practice run, over its checkpoint and respawns', async () => {
    await withRun(ensureBrowser(browser), { 'paperio2.practice': 'on' }, PRACTICE_FRAMES, async (page: Page) => {
      expect(await seekThrough(page, PRACTICE_SEEKS)).toEqual([]);
    });
  }, TIMEOUT_MILLISECONDS);

  it('hands the moment on screen to the player, whose run replays in turn', async () => {
    await withRun(ensureBrowser(browser), {}, PLAYED_FRAMES, async (page: Page) => {
      const source = await readLog(page);
      const expected = await page.evaluate(
        async (text: string, frame: number) => {
          const session = await window.paperio2api.openReplay?.(text, { isSeekable: true });
          if (!session) {
            throw new Error('This build has no replay player.');
          }
          session.seekTo(frame);
          session.runTowards(Infinity);
          const state = (Reflect.get(window, '__readState') as (game: PaperIo2PageGame) => StateRecord)(session.game);
          const seconds = (session.elapsed[frame] ?? 0) / 1000;
          session.close();
          return { seconds, state };
        },
        source,
        TAKEOVER_FRAME
      );

      await openExtras(page);
      await stepUntil(page, async () => page.evaluate(() => document.querySelector('.run-watch') !== null), 'the Watch button');
      await page.evaluate(() => {
        (Reflect.get(window, '__click') as (selector: string) => void)('.run-watch');
      });
      await stepUntil(page, async () => page.evaluate(() => document.querySelector<HTMLInputElement>('#replay-seek')?.disabled === false), 'the replay');
      await page.evaluate((seconds: number) => {
        // Pause, then drag the bar there.
        (Reflect.get(window, '__click') as (selector: string) => void)('#replay-play');
        const bar = document.querySelector<HTMLInputElement>('#replay-seek');
        if (bar) {
          bar.value = String(Math.ceil(seconds * 1000));
          bar.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }, expected.seconds);
      await stepPage(page);
      await stepPage(page);
      await stepPage(page);
      const watched = await page.evaluate((frame: number) => {
        const canvas = document.querySelector<HTMLCanvasElement>('#replay-view');
        const pixels = canvas?.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height);
        Reflect.set(window, '__watchedPixels', new Uint32Array(pixels?.data.buffer ?? new ArrayBuffer(0)));
        const hash = canvas && (Reflect.get(window, '__hashCanvas') as (view: HTMLCanvasElement) => string)(canvas);
        return { live: (Reflect.get(window, '__liveHashes') as string[])[frame], shown: hash };
      }, TAKEOVER_FRAME);
      expect(watched.shown).toBe(watched.live);

      await page.evaluate(() => {
        Reflect.set(window, '__liveHashes', []);
        (Reflect.get(window, '__click') as (selector: string) => void)('#replay-take-over');
      });
      await stepUntil(page, async () => page.evaluate(() => document.getElementById('replay-viewer') === null && window.paperio2api.replayRecorder?.started === true && window.paperio2api.game.paused), 'the taken-over game');
      expect(await readState(page), 'the live game stands at the replayed moment').toEqual(expected.state);
      const difference = await page.evaluate(() => {
        const { view } = window.paperio2api.game;
        const pixels = new Uint32Array(view.getContext('2d')?.getImageData(0, 0, view.width, view.height).data.buffer ?? new ArrayBuffer(0));
        const shown = Reflect.get(window, '__watchedPixels') as Uint32Array;
        return shown.length === pixels.length ? shown.reduce((count, pixel, index) => count + (pixel === pixels[index] ? 0 : 1), 0) / shown.length : 1;
      });
      process.stdout.write(`taken over: ${(100 * difference).toFixed(3)}% of the pixels differ from the replay's\n`);
      expect(difference, 'and shows it').toBeLessThan(MAX_TAKEOVER_DIFFERENCE);
      for (let frame = 0; frame < 10; frame++) {
        await stepPage(page);
      }
      expect(await readState(page), 'it waits, paused').toEqual(expected.state);
      await page.keyboard.press('KeyP');
      await key(page, KEY_UP, true);
      await stepFrames(page, TAKEN_OVER_FRAMES / 2);
      await key(page, KEY_UP, false);
      await key(page, KEY_LEFT, true);
      await stepFrames(page, TAKEN_OVER_FRAMES / 2);
      await key(page, KEY_LEFT, false);
      const played = await readState(page);
      expect(played.time).toBeGreaterThan(expected.state.time);
      await page.evaluate(() => window.paperio2api.game.practice?.end());
      await stepUntil(page, async () => page.evaluate(() => document.getElementById('menu') !== null), 'the results screen');

      const log = await readLog(page);
      const sourceHeader = readHeader(source);
      const branch = { commit: sourceHeader.commit, frame: TAKEOVER_FRAME, seconds: expected.seconds, startedAt: sourceHeader.startedAt };
      expect(sourceHeader.branch).toBeNull();
      expect(readHeader(log).branch).toEqual(branch);
      const replayed = await page.evaluate(async (text: string) => {
        const hashes: string[] = [];
        const hashCanvas = Reflect.get(window, '__hashCanvas') as (view: HTMLCanvasElement) => string;
        await window.paperio2api.replay?.(text, {
          onFrame: (_index, game): void => {
            hashes.push(hashCanvas(game.view));
          }
        });
        const live = Reflect.get(window, '__liveHashes') as string[];
        return { different: live.flatMap((hash, index) => hash === hashes[index] ? [] : [index]), live: live.length, replayed: hashes.length };
      }, log);
      expect(replayed.live).toBeGreaterThan(TAKEN_OVER_FRAMES - 1);
      expect(replayed).toEqual({ different: [], live: replayed.live, replayed: replayed.live });

      await openExtras(page);
      await stepUntil(page, async () => page.evaluate(() => document.querySelector('.run-branch') !== null), 'the branch on its row');
      expect(await page.evaluate(() => document.querySelector('.run-branch')?.textContent)).toContain('Played on from the replay of');
    });
  }, TIMEOUT_MILLISECONDS);

  it('refuses a log from another build with both builds named', async () => {
    await withRun(ensureBrowser(browser), {}, 30, async (page: Page) => {
      const log = await readLog(page);
      const { commit } = readHeader(log);
      const [header, ...frames] = log.split('\n');
      const foreign = [JSON.stringify({ ...JSON.parse(header ?? '{}') as object, commit: OTHER_BUILD }), ...frames].join('\n');
      await openExtras(page);
      await stepUntil(page, async () => page.evaluate(() => document.getElementById('replay-open-file') !== null), 'the Watch a game log button');
      await page.evaluate((text: string) => {
        const input = document.querySelector<HTMLInputElement>('#replay-open-file');
        const files = new DataTransfer();
        files.items.add(new File([text], 'foreign.replay.jsonl'));
        if (input) {
          input.files = files.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        }
      }, foreign);
      await stepUntil(page, async () => page.evaluate(() => document.getElementById('runs-error') !== null), 'the refusal');
      const refusal = await page.evaluate(() => document.getElementById('runs-error')?.textContent ?? '');
      expect(refusal).toContain('The replay could not be opened');
      expect(refusal).toContain(OTHER_BUILD);
      expect(refusal).toContain(String(commit));
      expect(await page.evaluate(() => document.getElementById('replay-viewer'))).toBeNull();
    });
  }, TIMEOUT_MILLISECONDS);
});

function ensureBrowser(browser: Browser | undefined): Browser {
  if (!browser) {
    throw new Error('The browser did not start');
  }
  return browser;
}

/** Installs what the page side of the test uses: the canvas hash, the state reader and the live run's hashes. */
function installPage(): void {
  const { game } = window.paperio2api;
  if (!game.frameObservers) {
    throw new Error('This build has no frame observers.');
  }
  Reflect.set(window, '__liveHashes', []);
  Reflect.set(window, '__click', (selector: string): void => {
    const element = document.querySelector(selector);
    if (element instanceof HTMLElement) {
      element.click();
    }
  });
  Reflect.set(window, '__hashCanvas', (canvas: HTMLCanvasElement): string => {
    const context = canvas.getContext('2d');
    if (!context) {
      return 'no-context';
    }
    let hash = 2166136261;
    for (const pixel of new Uint32Array(context.getImageData(0, 0, canvas.width, canvas.height).data.buffer)) {
      // eslint-disable-next-line no-bitwise -- FNV-1a over the pixels.
      hash = Math.imul(hash ^ pixel, 16777619) >>> 0;
    }
    return `${String(canvas.width)}x${String(canvas.height)}:${String(hash)}`;
  });
  Reflect.set(window, '__readState', (state: PaperIo2PageGame): StateRecord => ({
    // The game clock is the page's real time less an offset, so two pages round its last bits differently.
    time: Number(state.clock.now().toFixed(6)),
    trail: state.player?.track.length ?? 0,
    units: state.units.map((unit) => [unit.position.x, unit.position.y, unit.percent ?? 0, unit.track.length] as const)
  }));
  game.frameObservers.push(() => {
    if (game.replayTap !== null && window.paperio2api.replayRecorder?.started === true) {
      const hashes = Reflect.get(window, '__liveHashes') as string[];
      hashes.push((Reflect.get(window, '__hashCanvas') as (canvas: HTMLCanvasElement) => string)(game.view));
    }
  });
  window.paperio2api.startGame();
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

async function openExtras(page: Page): Promise<void> {
  // The results screen's `#menu` button goes back to the menu first.
  await stepUntil(page, async () =>
    page.evaluate(() => {
      if (document.getElementById('extras-panel') !== null) {
        return true;
      }
      (Reflect.get(window, '__click') as (selector: string) => void)(document.getElementById('extras-toggle') ? '#extras-toggle' : '#menu');
      return false;
    }), 'the Extras panel');
}

function readHeader(log: string): LogHeader {
  return JSON.parse(log.slice(0, log.indexOf('\n'))) as LogHeader;
}

async function readLog(page: Page): Promise<string> {
  return page.evaluate(async () => await window.paperio2api.replayRecorder?.text() ?? '');
}

async function readState(page: Page): Promise<StateRecord> {
  return page.evaluate(() => (Reflect.get(window, '__readState') as (game: PaperIo2PageGame) => StateRecord)(window.paperio2api.game));
}

/**
 * Sends the current run's replay to one frame after another.
 *
 * @param page - The page.
 * @param seeks - The frames, in order.
 * @returns The seeks whose pixels were not the live run's.
 */
async function seekThrough(page: Page, seeks: readonly number[]): Promise<number[]> {
  return page.evaluate(async (order: readonly number[]) => {
    const api = window.paperio2api;
    const live = Reflect.get(window, '__liveHashes') as string[];
    const hashCanvas = Reflect.get(window, '__hashCanvas') as (canvas: HTMLCanvasElement) => string;
    const session = await api.openReplay?.(await api.replayRecorder?.text() ?? '', { isSeekable: true });
    if (session?.length !== live.length) {
      throw new Error(`The replay holds ${String(session?.length)} frames, the run had ${String(live.length)}`);
    }
    const wrong: number[] = [];
    for (const frame of [...order, live.length - 1, 0, live.length - 1]) {
      session.seekTo(frame);
      session.runTowards(Infinity);
      if (session.frame !== frame || hashCanvas(session.game.view) !== live[frame]) {
        wrong.push(frame);
      }
    }
    session.close();
    return wrong;
  }, seeks);
}

async function stepFrames(page: Page, frames: number): Promise<void> {
  for (let frame = 0; frame < frames; frame++) {
    await stepPage(page, FRAME_PATTERN[frame % FRAME_PATTERN.length]);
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

/**
 * Plays a run to its results screen, hashing every frame, and does something with the page after it.
 *
 * @param browser - The browser.
 * @param storage - The page's `localStorage`.
 * @param frames - How many frames to play.
 * @param check - What to do then.
 */
async function withRun(browser: Browser, storage: Readonly<Record<string, string>>, frames: number, check: (page: Page) => Promise<void>): Promise<void> {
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
    await page.evaluate(installPage);
    await stepUntil(page, async () => page.evaluate(() => window.paperio2api.replayRecorder?.started === true && window.paperio2api.game.player !== null), 'the run');
    for (let frame = 0; frame < frames; frame++) {
      for (const [at, keyCode, isDown] of TRAIL_CROSSING) {
        if (at === frame) {
          await key(page, keyCode, isDown);
        }
      }
      if (frame === CHECKPOINT_FRAME) {
        await page.evaluate(() => window.paperio2api.game.practice?.add());
      }
      if (frame === RESIZE_FRAME) {
        await page.setViewport({ height: 600, width: 1000 });
      }
      await stepPage(page, FRAME_PATTERN[frame % FRAME_PATTERN.length]);
    }
    await page.evaluate(() => {
      const { game } = window.paperio2api;
      if (game.practice) {
        game.practice.end();
      } else if (game.player && game.units.includes(game.player)) {
        // KILL_REASON_WALL: ends a run that is still going.
        game.kill(game.player, null, 2);
      }
    });
    await stepUntil(page, async () => page.evaluate(() => document.getElementById('menu') !== null), 'the results screen');
    await check(page);
  } finally {
    await page.browserContext().close();
  }
}
