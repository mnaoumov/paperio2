/**
 * @file
 *
 * The replay log's full-game proof: a demo pilot plays one game to its end (or to `--max-minutes`) with the replay
 * log recording, every frame's canvas pixels are hashed as it is drawn, and then the log alone is played back and
 * every replayed frame's pixels are hashed and compared. Prints the frames that differ (with how many pixels), and the
 * log's size per minute of game time against the in-game recorder's video. Then it opens the log as the replay player
 * does, plays it to the end without drawing and goes back to frames all over the run, timing each seek and comparing
 * the pixels it arrives at.
 *
 * Run from `ts/`: `npm run benchmark:replay-proof -- --seed 65 --max-minutes 15`. Frames alternate in length
 * (`--steady` makes every frame 1/60 s), so long frames split into updates whose lengths draw `Math.random`, as in a
 * real browser.
 */

/* eslint-disable no-magic-numbers -- page.evaluate serializes its functions, so the page side spells its frame length and FNV-1a constants out, and the report's units are the measurement's own. */
import { parseArgs } from 'node:util';

import type { Scenario } from '../differential/harness.ts';
import type { PageReplaySession } from '../differential/page-instrumentation.ts';

import {
  launchBrowser,
  openVariant
} from '../differential/harness.ts';
import { buildBenchmark } from './build.ts';

const { values } = parseArgs({
  options: {
    'max-minutes': { default: '15', type: 'string' },
    'mode': { default: 'whitebox', type: 'string' },
    'seed': { default: '65', type: 'string' },
    'steady': { default: false, type: 'boolean' }
  }
});

const BOOT_FRAMES = 120;
const CHUNK_FRAMES = 600;
const SKIN_WAIT_FRAMES = 600;
/** Frames after the death, enough for the death delay to end the game. */
const AFTER_DEATH_FRAMES = 300;
const FRAMES_PER_MINUTE = 3600;
const STEADY_PATTERN: readonly number[] = [1000 / 60];
const UNEVEN_PATTERN: readonly number[] = [16.7, 16.6, 33.4, 16.7, 50.1, 16.7, 8.3, 16.7];
/** The in-game recorder's measured rate at 720p30 (docs/agents/video-recorder.md, Bitrate). */
const VIDEO_BYTES_PER_MINUTE = 9.3 * 1024 * 1024;
const BYTES_PER_KILOBYTE = 1024;
const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
/** How many differing frames the report names. */
const LISTED_DIFFERENCES = 20;
/** How many undrawn frames one page call plays, well inside puppeteer's page-call timeout. */
const SEEK_CHUNK_FRAMES = 1800;
/** Where the timed seeks go, as shares of the run, in this order. */
const SEEK_SHARES: readonly number[] = [0.5, 0.95, 0.3, 0.77, 0.12, 0.61, 0.88, 0.04, 0.43, 0.99];
const BYTES_PER_MEGABYTE = 1024 * 1024;
/** How many of the first live frames are kept whole, so a difference there can be counted in pixels. */
const KEPT_FRAMES = 2;

interface FrameDifference {
  readonly frame: number;
  readonly pixels: number;
}

/** A frame line of the log, read only for its game time. */
interface LogLine {
  readonly t?: number;
}

interface ProofResult {
  readonly differences: readonly FrameDifference[];
  readonly differingFrames: number;
  readonly frameErrors: number;
  readonly gzipBytes: number;
  readonly liveFrames: number;
  readonly logBytes: number;
  readonly logFrames: number;
  readonly minutes: number;
  readonly skinsLoadingFrames: number;
}

/** How the replay running in the page is getting on. */
interface ProofStatus {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by replay-proof.ts (the page's onFrame).
  done: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by replay-proof.ts (the page's run).
  error: null | string;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by replay-proof.ts (the page's run).
  result: null | ProofResult;
}

/** A seek the proof timed. */
interface SeekRecord {
  readonly frame: number;
  readonly matches: boolean;
  readonly milliseconds: number;
}

const seed = Number(values.seed);
const maxFrames = Number(values['max-minutes']) * FRAMES_PER_MINUTE;
const pattern = values.steady ? STEADY_PATTERN : UNEVEN_PATTERN;
const mode = values.mode === 'blackbox' ? 'blackbox' : 'whitebox';
const build = await buildBenchmark();
const browser = await launchBrowser();
try {
  const scenario: Scenario = { expectedCoverage: {}, frames: 0, keys: [], name: `replay proof ${String(seed)}`, seed, startFrame: 0 };
  const page = await openVariant(browser, 'reconstruction', scenario, { bundle: build.bundle, traceCanvas: false });
  await page.evaluate(
    async (bootFrames: number, skinWaitFrames: number) => {
      for (let frame = 0; frame < bootFrames; frame++) {
        await window.__differential.step(1000 / 60);
      }
      // Every skin loaded first: the replay draws them all loaded, and a skin still loading draws differently.
      const assets = Object.values(window.paperio2api.game.skinManager?.assets ?? {}).map((entry) => entry.asset);
      for (const asset of assets) {
        asset.load();
      }
      for (let frame = 0; frame < skinWaitFrames && assets.some((asset) => !asset.ready); frame++) {
        await window.__differential.step(1000 / 60);
      }
    },
    BOOT_FRAMES,
    SKIN_WAIT_FRAMES
  );
  await page.evaluate(
    (pilot: string, keptFrames: number) => {
      const api = window.paperio2api;
      const frames: ImageData[] = [];
      const hashes: string[] = [];
      Reflect.set(window, '__liveHashes', hashes);
      Reflect.set(window, '__liveFrames', frames);
      const { attachAutopilot, createReplayRecorder, game, start } = api;
      if (!attachAutopilot || !createReplayRecorder || !start || !game.frameObservers) {
        throw new Error('This build has no replay log.');
      }
      start('Autopilot', '', undefined, undefined, undefined, true);
      createReplayRecorder(pilot);
      Reflect.set(window, '__autopilot', attachAutopilot(pilot === 'blackbox' ? 'blackbox' : 'whitebox'));
      game.frameObservers.push(() => {
        if (game.replayTap === null) {
          return;
        }
        const pixels = game.view.getContext('2d')?.getImageData(0, 0, game.view.width, game.view.height);
        if (!pixels) {
          hashes.push('no-context');
          return;
        }
        let hash = 2166136261;
        for (const pixel of new Uint32Array(pixels.data.buffer)) {
          // eslint-disable-next-line no-bitwise -- FNV-1a over the pixels.
          hash = Math.imul(hash ^ pixel, 16777619) >>> 0;
        }
        hashes.push(`${String(pixels.width)}x${String(pixels.height)}:${String(hash)}`);
        if (frames.length < keptFrames) {
          frames.push(pixels);
        }
      });
    },
    mode,
    KEPT_FRAMES
  );
  async function readHeap(): Promise<number> {
    const client = await page.createCDPSession();
    await client.send('HeapProfiler.collectGarbage');
    const { usedSize } = await client.send('Runtime.getHeapUsage');
    await client.detach();
    return usedSize;
  }

  /**
   * Sends the open replay to a frame. The page reads a virtual clock, so it is timed here.
   *
   * @param frame - The frame.
   * @returns How long it took, and whether it has the live run's pixels.
   */
  async function seek(frame: number): Promise<SeekRecord> {
    const started = performance.now();
    await page.evaluate((target: number) => {
      const session = Reflect.get(window, '__session') as PageReplaySession;
      session.seekTo(target);
      session.runTowards(Infinity);
    }, frame);
    const milliseconds = performance.now() - started;
    const matches = await page.evaluate((target: number) => {
      const { game: { view } } = Reflect.get(window, '__session') as PageReplaySession;
      const pixels = view.getContext('2d')?.getImageData(0, 0, view.width, view.height);
      let hash = 2166136261;
      for (const pixel of new Uint32Array(pixels?.data.buffer ?? new ArrayBuffer(0))) {
        // eslint-disable-next-line no-bitwise -- FNV-1a over the pixels.
        hash = Math.imul(hash ^ pixel, 16777619) >>> 0;
      }
      return `${String(view.width)}x${String(view.height)}:${String(hash)}` === (Reflect.get(window, '__liveHashes') as string[])[target];
    }, frame);
    return { frame, matches, milliseconds };
  }

  let played = 0;
  let deadAt: null | number = null;
  while (played < maxFrames && (deadAt === null || played < deadAt + AFTER_DEATH_FRAMES)) {
    const state = await page.evaluate(
      async (frames: number, from: number, lengths: readonly number[]) => {
        const { game } = window.paperio2api;
        for (let frame = 0; frame < frames; frame++) {
          await window.__differential.step(lengths[(from + frame) % lengths.length] ?? 1000 / 60);
        }
        return { dead: game.player === null || !game.units.includes(game.player), percent: game.player?.percent ?? 0 };
      },
      CHUNK_FRAMES,
      played,
      pattern
    );
    played += CHUNK_FRAMES;
    if (state.dead && deadAt === null) {
      deadAt = played;
    }
    process.stdout.write(`played ${String(played)} frames, ${(100 * state.percent).toFixed(2)}%${state.dead ? ', dead' : ''}\n`);
  }
  // The page reads a virtual clock, so the replay is timed here.
  const replayStarted = performance.now();
  // The replay outlasts puppeteer's page-call timeout, so it runs in the page on its own and is polled.
  await page.evaluate((listed: number): void => {
    const status: ProofStatus = { done: 0, error: null, result: null };
    Reflect.set(window, '__proof', status);
    async function run(): Promise<ProofResult> {
      const api = window.paperio2api;
      const text = await api.replayRecorder?.finish() ?? '';
      const gzipped = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
      const liveHashes = Reflect.get(window, '__liveHashes') as string[];
      const liveFrames = Reflect.get(window, '__liveFrames') as ImageData[];
      const differences: FrameDifference[] = [];
      let differingFrames = 0;
      if (!api.replay) {
        throw new Error('This build has no replay log.');
      }
      const outcome = await api.replay(text, {
        onFrame: (index, game): void => {
          status.done = index + 1;
          const pixels = game.view.getContext('2d')?.getImageData(0, 0, game.view.width, game.view.height);
          let hash = 2166136261;
          for (const pixel of new Uint32Array(pixels?.data.buffer ?? new ArrayBuffer(0))) {
            // eslint-disable-next-line no-bitwise -- FNV-1a over the pixels.
            hash = Math.imul(hash ^ pixel, 16777619) >>> 0;
          }
          if (`${String(pixels?.width)}x${String(pixels?.height)}:${String(hash)}` === liveHashes[index]) {
            return;
          }
          differingFrames++;
          if (differences.length >= listed) {
            return;
          }
          const live = liveFrames[index];
          let count = -1;
          if (live && pixels?.data.length === live.data.length) {
            count = 0;
            for (let at = 0; at < live.data.length; at += 4) {
              if (live.data[at] !== pixels.data[at] || live.data[at + 1] !== pixels.data[at + 1] || live.data[at + 2] !== pixels.data[at + 2] || live.data[at + 3] !== pixels.data[at + 3]) {
                count++;
              }
            }
          }
          differences.push({ frame: index, pixels: count });
        }
      });
      const lines = text.trim().split('\n');
      const first = JSON.parse(lines[1] ?? '{}') as LogLine;
      const last = JSON.parse(lines[lines.length - 1] ?? '{}') as LogLine;
      return {
        differences,
        differingFrames,
        frameErrors: outcome.frameErrors,
        gzipBytes: gzipped.byteLength,
        liveFrames: liveHashes.length,
        logBytes: text.length,
        logFrames: outcome.frames,
        minutes: ((last.t ?? 0) - (first.t ?? 0)) / 60_000,
        skinsLoadingFrames: outcome.skinsLoadingFrames
      };
    }
    run().then((result) => {
      status.result = result;
    }, (error: unknown) => {
      status.error = String(error);
    });
  }, LISTED_DIFFERENCES);
  let result: null | ProofResult = null;
  while (!result) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 10_000);
    });
    const status = await page.evaluate(() => Reflect.get(window, '__proof') as ProofStatus);
    if (status.error !== null) {
      throw new Error(`The replay failed: ${status.error}`);
    }
    result = status.result;
    process.stdout.write(`replayed ${String(status.done)} frames\n`);
  }
  const replayMilliseconds = performance.now() - replayStarted;
  const perMinute = result.gzipBytes / result.minutes;
  const listedDifferences = result.differences.map(({ frame, pixels }) => `${String(frame)} (${pixels === -1 ? 'pixels not kept' : `${String(pixels)} px`})`).join(', ');
  process.stdout.write(`${
    [
      `seed ${String(seed)}, ${mode}: ${String(result.logFrames)} logged frames (${String(result.liveFrames)} live), ${result.minutes.toFixed(2)} min of game time`,
      `frames whose pixels differ: ${String(result.differingFrames)}${listedDifferences ? `: ${listedDifferences}` : ''}`,
      `frames that threw: ${String(result.frameErrors)}; frames with a skin loading: ${String(result.skinsLoadingFrames)}`,
      `log ${(result.logBytes / BYTES_PER_KILOBYTE).toFixed(0)} KB, gzipped ${(result.gzipBytes / BYTES_PER_KILOBYTE).toFixed(0)} KB, ${(perMinute / BYTES_PER_KILOBYTE).toFixed(0)} KB per minute gzipped (${(100 * perMinute / VIDEO_BYTES_PER_MINUTE).toFixed(1)}% of a 720p30 take's 9.3 MB)`,
      `replay took ${(replayMilliseconds / MILLISECONDS_PER_SECOND).toFixed(1)} s for ${(result.minutes * SECONDS_PER_MINUTE).toFixed(0)} s of play`
    ].join('\n')
  }\n`);
  const heapBefore = await readHeap();
  await page.evaluate(async () => {
    const session = await window.paperio2api.openReplay?.(await window.paperio2api.replayRecorder?.text() ?? '', { isSeekable: true });
    Reflect.set(window, '__session', session);
  });
  const last = result.logFrames - 1;
  let undrawnMilliseconds = 0;
  for (let frame = Math.min(SEEK_CHUNK_FRAMES, last);; frame = Math.min(frame + SEEK_CHUNK_FRAMES, last)) {
    undrawnMilliseconds += (await seek(frame)).milliseconds;
    if (frame === last) {
      break;
    }
  }
  const heapAfter = await readHeap();
  const seeks: SeekRecord[] = [];
  for (const share of SEEK_SHARES) {
    seeks.push(await seek(Math.round(last * share)));
  }
  const back = await seek(Math.round(last * 0.99) - 1);
  const secondBack = await seek(Math.round(last * 0.99) - 2);
  const times = seeks.map(({ milliseconds }) => milliseconds).sort((a, b) => a - b);
  const wrongSeeks = [...seeks, back, secondBack].filter(({ matches }) => !matches);
  process.stdout.write(`${
    [
      `undrawn: ${(undrawnMilliseconds / MILLISECONDS_PER_SECOND).toFixed(1)} s to the end, ${(undrawnMilliseconds / result.logFrames).toFixed(2)} ms a frame; the kept states and the log hold ${((heapAfter - heapBefore) / BYTES_PER_MEGABYTE).toFixed(0)} MB of heap`,
      `${String(seeks.length)} seeks: median ${((times[Math.trunc(times.length / 2)] ?? 0) / MILLISECONDS_PER_SECOND).toFixed(2)} s, longest ${((times.at(-1) ?? 0) / MILLISECONDS_PER_SECOND).toFixed(2)} s; one frame back ${back.milliseconds.toFixed(0)} ms, then ${secondBack.milliseconds.toFixed(0)} ms`,
      `seeks whose pixels differ: ${String(wrongSeeks.length)}${wrongSeeks.length > 0 ? `: ${wrongSeeks.map(({ frame }) => String(frame)).join(', ')}` : ''}`
    ].join('\n')
  }\n`);
  if (wrongSeeks.length > 0) {
    process.exitCode = 1;
  }

  // The live canvas's first recorded frame can differ by antialiasing alone (docs/agents/replay-logs.md); any later frame fails.
  const laterDifferences = result.differingFrames - (result.differences.some(({ frame }) => frame === 0) ? 1 : 0);
  if (laterDifferences > 0 || result.logFrames !== result.liveFrames) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
/* eslint-enable no-magic-numbers -- end of the proof. */
