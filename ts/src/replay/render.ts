/**
 * @file
 *
 * Renders a run's video from its replay log, on demand: the log is played back (`player.ts`) into a take of the
 * in-game recorder (`video/recorder.ts`), which stores it beside the run like a take recorded live. The replay steps as
 * fast as the encoder keeps up, so a minute of play takes seconds to a minute to render.
 */

import type { Game } from '../engine.ts';
import type { GameApi } from '../game-api.ts';
import type {
  CodecChoice,
  StopReason,
  VideoSettings
} from '../video/recorder.ts';
import type { RecordingRecord } from '../video/store.ts';

import {
  findCodec,
  outputSize,
  VideoRecorder
} from '../video/recorder.ts';
import { ReplayCues } from './cues.ts';
import { parseReplay } from './format.ts';

export interface RenderReplayVideoOptions {
  /** Told after each frame, with the frames done and the frames in the log. */
  readonly onProgress?: (done: number, total: number) => void;
  /** The run the video belongs to, so the runs list shows it on that run's row. */
  readonly runId: null | string;
  /** The video's size, frame rate and sound, as the Recordings panel sets them. */
  readonly settings: VideoSettings;
  readonly signal?: AbortSignal;
}

/** The encoder's queue a render waits to drain below, so no frame is dropped. */
const MAX_RENDER_QUEUE = 4;
/** How often a render looks at the encoder's queue while it waits. */
const QUEUE_POLL_MILLISECONDS = 5;

/**
 * Renders a replay log into a stored take.
 *
 * @param api - The game API (its live game is paused while the replay runs).
 * @param text - The replay log.
 * @param options - How to render.
 * @returns The take, or `null` when it was stopped before it held a frame.
 */
export async function renderReplayVideo(api: GameApi, text: string, options: RenderReplayVideoOptions): Promise<null | RecordingRecord> {
  const replay = parseReplay(text);
  const { devicePixelRatio, height, width } = replay.header.viewport;
  const size = outputSize(Math.round(width * devicePixelRatio), Math.round(height * devicePixelRatio), options.settings.height);
  const choice: CodecChoice | null = await findCodec(size.width, size.height, Number(options.settings.fps));
  if (!choice) {
    throw new Error(`this browser cannot encode ${String(size.width)}x${String(size.height)} video`);
  }
  let recorder: null | VideoRecorder = null;
  let stopped: null | string = null;
  const total = replay.frames.length;
  try {
    await api.replay(text, {
      beforeStart: (game): void => {
        sizeViewForFirstFrame(game);
        game.sounds = new ReplayCues(game);
        recorder = VideoRecorder.start(
          game,
          choice,
          options.settings,
          {
            onAutoStop: (reason: StopReason, message: string) => {
              stopped = `${reason}: ${message}`;
            }
          },
          false,
          options.runId
        );
      },
      onFrame: async (index: number): Promise<void> => {
        if (stopped !== null) {
          throw new Error(`the recording stopped (${stopped})`);
        }
        options.onProgress?.(index + 1, total);
        await drainEncoder(recorder);
      },
      ...options.signal ? { signal: options.signal } : {}
    });
  } catch (error) {
    await discardTake(recorder);
    throw error;
  }
  return finishTake(recorder);
}

async function discardTake(recorder: null | VideoRecorder): Promise<void> {
  await recorder?.discard();
}

async function drainEncoder(recorder: null | VideoRecorder): Promise<void> {
  if (!recorder) {
    return;
  }
  while (recorder.encodeQueueSize > MAX_RENDER_QUEUE) {
    await new Promise<void>((resolve) => {
      window.setTimeout(resolve, QUEUE_POLL_MILLISECONDS);
    });
  }
}

async function finishTake(recorder: null | VideoRecorder): Promise<null | RecordingRecord> {
  return recorder ? recorder.stop('user') : null;
}

/**
 * Gives the replay's canvas the pixel size its first frame will give it (`Game.getRenderContext`), before the take
 * starts. The recorder sizes its video from the canvas when it starts, and a fresh canvas is 300x150 until the game's
 * first render resizes it, so without this every rendered video came out 300x150. The render then finds the size
 * already right and leaves the canvas alone, so the replay draws the same pixels.
 *
 * @param game - The replay's game.
 */
function sizeViewForFirstFrame(game: Game): void {
  const { view } = game;
  const width = Math.trunc(view.clientWidth * game.quality);
  const height = Math.trunc(view.clientHeight * game.quality);
  if (view.width !== width || view.height !== height) {
    view.width = width;
    view.height = height;
  }
}
