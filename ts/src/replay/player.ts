/**
 * @file
 *
 * Plays a replay log (`format.ts`) straight through from its first frame to its last (`session.ts`), so a video can be
 * rendered from the log alone (attach a `VideoRecorder` in {@link PlayReplayOptions.beforeStart}).
 */

import type { Game } from '../engine.ts';
import type { ParsedReplay } from './format.ts';
import type { ReplayLook } from './session.ts';

import {
  ReplayMismatchError,
  ReplaySession
} from './session.ts';

export interface PlayReplayOptions {
  /**
   * Called once the replay game stands at the log's start, before its first frame: attach a video recorder here.
   *
   * @param game - The replay game.
   */
  readonly beforeStart?: (game: Game) => void;
  /** Where to draw. Without one the replay draws on a hidden canvas of its own, removed afterwards. */
  readonly canvas?: HTMLCanvasElement;
  /** {@link ReplayLook}; `screen` by default. */
  readonly look?: ReplayLook;
  /**
   * Called after every frame, with the live game's state back in place; the replay waits for a returned promise.
   *
   * @param index - The frame's index in the log.
   * @param game - The replay game.
   */
  readonly onFrame?: (index: number, game: Game) => Promise<void> | void;
  readonly signal?: AbortSignal;
  /** How long to wait for the skins to load before the first frame. */
  readonly skinTimeoutMilliseconds?: number;
}

export interface ReplayOutcome {
  /** How many frames threw, as they did in the recorded game. */
  readonly frameErrors: number;
  readonly frames: number;
  /** Frames where a skin was still loading in the recorded game, which the replay draws loaded. */
  readonly skinsLoadingFrames: number;
}

/**
 * How many frames the replay plays between two yields to the event loop. Without them a long replay held the page's
 * main thread for minutes: no progress was painted and no other page call could run until it ended.
 */
const YIELD_EVERY_FRAMES = 60;

/**
 * Plays a replay log back.
 *
 * @param replay - The log, from `parseReplay`.
 * @param live - The page's live game, whose assets the replay shares and which is paused meanwhile.
 * @param options - Where and how to draw, and what to do after each frame.
 * @returns How it went.
 */
export async function playReplay(replay: ParsedReplay, live: Game, options: PlayReplayOptions = {}): Promise<ReplayOutcome> {
  const { beforeStart, canvas, look, onFrame, signal, skinTimeoutMilliseconds } = options;
  const session = await ReplaySession.open(replay, live, {
    ...canvas ? { canvas } : {},
    ...look ? { look } : {},
    ...skinTimeoutMilliseconds === undefined ? {} : { skinTimeoutMilliseconds }
  });
  try {
    beforeStart?.(session.game);
    for (let index = 0; index < session.length; index++) {
      signal?.throwIfAborted();
      session.step();
      await onFrame?.(index, session.game);
      if ((index + 1) % YIELD_EVERY_FRAMES === 0) {
        await yieldToEventLoop();
      }
    }
    if (session.undrawnNumbers !== 0) {
      throw new ReplayMismatchError(`the log holds ${String(session.undrawnNumbers)} random number(s) the game never drew`, session.frame);
    }
    return { frameErrors: session.frameErrors, frames: session.length, skinsLoadingFrames: session.skinsLoadingFrames };
  } finally {
    session.close();
  }
}

/**
 * Lets the page run its tasks once. A message rather than `setTimeout`, which a page may slow down or (in the tests'
 * harness) run only on its own virtual clock.
 */
async function yieldToEventLoop(): Promise<void> {
  await new Promise<void>((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = (): void => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}
