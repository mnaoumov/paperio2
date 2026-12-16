/**
 * @file
 *
 * Plays a replay log (`format.ts`) back frame for frame, in a game of its own on its own canvas, so a video can be
 * rendered from the log alone (attach a `VideoRecorder` in {@link PlayReplayOptions.beforeStart}).
 *
 * The replay game shares the page's assets (`SkinManager.fork`) but nothing that plays: its clock is a manual one
 * whose host always reads 0, so `setNow(t)` makes it read exactly `t`, and its timers fire only where the log says
 * they fired. The engine keeps some state at module level (the id counter, the vector pool, `Vector.space`), and the
 * render reads `window.devicePixelRatio`, so around every replay frame those are swapped in and the live game's put
 * back after; the live game is paused for the whole replay. `Math.random` hands out the recorded draws, and running
 * out of them, or a check frame whose units differ, stops the replay with a {@link ReplayMismatchError}.
 */

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import type {
  Config,
  FrameRecorder
} from '../engine.ts';
import type { LeaderboardCache } from '../game-render.ts';
import type { Checkpoint } from '../practice.ts';
import type {
  ParsedReplay,
  ReplayEvent,
  ReplayFrame,
  ReplayLeaderboard,
  ReplayNumber
} from './format.ts';

import { BOT_NAMES } from '../bot-names.ts';
import { Controller } from '../controller.ts';
import {
  Game,
  HALF_DIVISOR,
  PARTICLE_CLEANUP_INTERVAL_MS
} from '../engine.ts';
import { applyEnemySettings } from '../entities/enemy-modes.ts';
import { NamePool } from '../entities/units.ts';
import {
  dropLeaderboardCache,
  renderGame,
  swapLeaderboardCache
} from '../game-render.ts';
import {
  Border,
  BORDER_RADIUS_FACTOR
} from '../geometry/border.ts';
import { SpatialGrid } from '../geometry/spatial-grid.ts';
import { Vector } from '../geometry/vector.ts';
import { Practice } from '../practice.ts';
import { decodeSave } from '../save-format.ts';
import {
  AchievementStore,
  BotScoreLabel,
  SchemeCycler
} from '../scoring.ts';
import { GameClock } from '../shared/game-clock.ts';
import {
  peekNextId,
  setNextId
} from '../shared/ids.ts';
import { noop } from '../shared/noop.ts';
import { restoreSnapshot } from '../snapshot.ts';
import {
  base64ToGunzip,
  decodeReplayNumber,
  REPLAY_FLAG_DEBUG,
  REPLAY_FLAG_DEBUG_GRAPH,
  REPLAY_FLAG_LOOKS_ORIGINAL,
  REPLAY_FLAG_VISIBLE
} from './format.ts';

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

/** How the replay draws: as the page's screen showed it, or as the original game would (an in-game take's look). */
export type ReplayLook = 'original' | 'screen';

export interface ReplayOutcome {
  /** How many frames threw, as they did in the recorded game. */
  readonly frameErrors: number;
  readonly frames: number;
  /** Frames where a skin was still loading in the recorded game, which the replay draws loaded. */
  readonly skinsLoadingFrames: number;
}

class ReplayAchievementStore extends AchievementStore {
  public override save(): void {
    noop();
  }
}

/** The replay and the log parted: the build differs, or the log missed something the game did. */
export class ReplayMismatchError extends Error {
  public constructor(message: string, public readonly frame: number) {
    super(`The replay parted from its log at frame ${String(frame)}: ${message}`);
    this.name = 'ReplayMismatchError';
  }
}

/** Satisfies `looksOriginal` when no real recorder is attached. */
const LOOK_ONLY_RECORDER: FrameRecorder = {
  afterFrame: noop,
  onCheckpoint: (_checkpoint: Checkpoint): void => {
    noop();
  },
  onRespawn: (_checkpoint: Checkpoint): void => {
    noop();
  },
  onSound: noop
};

const DEFAULT_SKIN_TIMEOUT_MILLISECONDS = 30_000;
const SKIN_POLL_MILLISECONDS = 50;
/**
 * How many frames the replay plays between two yields to the event loop. Without them a long replay held the page's
 * main thread for minutes: no progress was painted and no other page call could run until it ended.
 */
const YIELD_EVERY_FRAMES = 60;

interface HostTimer {
  readonly callback: () => void;
  readonly due: number;
}

interface ModuleState {
  readonly nextId: number;
  readonly pool: readonly Vector[];
  readonly space: null | SpatialGrid;
}

interface PlayFrameParams {
  readonly clock: GameClock;
  readonly frame: ReplayFrame;
  readonly game: Game;
  readonly index: number;
  readonly input: ReplayInput;
  readonly look: ReplayLook;
  readonly timers: Map<number, HostTimer>;
}

/** What steers the replay game's updates in the current frame. */
interface ReplayInput {
  /** The direction each update index takes, as the log holds it. */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by player.ts (playFrame).
  directions: ReadonlyMap<number, readonly [ReplayNumber, ReplayNumber]>;
  /** The next update's index in the frame. */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by player.ts (playFrame, playReplay).
  next: number;
}

/**
 * Plays a replay log back.
 *
 * @param replay - The log, from `parseReplay`.
 * @param live - The page's live game, whose assets the replay shares and which is paused meanwhile.
 * @param options - Where and how to draw, and what to do after each frame.
 * @returns How it went.
 */
export async function playReplay(replay: ParsedReplay, live: Game, options: PlayReplayOptions = {}): Promise<ReplayOutcome> {
  const { frames, header } = replay;
  const look = options.look ?? 'screen';
  const ownCanvas = !options.canvas;
  const canvas = options.canvas ?? createHiddenCanvas();
  let devicePixelRatio = header.viewport.devicePixelRatio;
  setCanvasSize(canvas, header.viewport.width, header.viewport.height);

  const pausedLive = live.pause();
  const liveState = readModuleState();
  const liveRandom = Math.random;
  let replayState: ModuleState = { nextId: 1, pool: [], space: null };
  let replayCache = await createLeaderboardCache(header.leaderboard);
  let liveCache: LeaderboardCache | null = null;
  const draws: number[] = [];
  let drawIndex = 0;
  let frameIndex = -1;
  function replayRandom(): number {
    if (drawIndex >= draws.length) {
      throw new ReplayMismatchError('the game drew more random numbers than the log holds', frameIndex);
    }
    return ensureNonNullable(draws[drawIndex++]);
  }
  function swapIn(): void {
    writeModuleState(replayState);
    liveCache = swapLeaderboardCache(replayCache);
    Math.random = replayRandom;
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: (): number => devicePixelRatio });
  }
  function swapOut(): void {
    replayState = readModuleState();
    writeModuleState(liveState);
    replayCache = swapLeaderboardCache(ensureNonNullable(liveCache));
    Math.random = liveRandom;
    Reflect.deleteProperty(window, 'devicePixelRatio');
  }

  const config: Config = { ...header.config };
  const timers = new Map<number, HostTimer>();
  let nextHandle = 1;
  let clockRef: GameClock | null = null;
  const clock = new GameClock({
    clearTimeout(handle: number): void {
      timers.delete(handle);
    },
    now: (): number => 0,
    setTimeout(callback: () => void, delay: number): number {
      const handle = nextHandle++;
      timers.set(handle, { callback, due: ensureNonNullable(clockRef).now() + delay });
      return handle;
    }
  });
  clockRef = clock;
  let game: Game | null = null;
  try {
    swapIn();
    const space = new SpatialGrid(config.arenaSize, config.arenaSize, config.quadSize);
    Vector.space = space;
    const center = new Vector(config.arenaSize / HALF_DIVISOR, config.arenaSize / HALF_DIVISOR);
    const border = Border.circular(center, config.borderPoints, Math.min(center.x, center.y) * BORDER_RADIUS_FACTOR);
    const skinManager = live.skinManager.fork();
    const schemes = new SchemeCycler(BotScoreLabel);
    schemes.current = header.schemeIndex;
    const replayGame = new Game(config, canvas, space, border, skinManager, null, new NamePool([...BOT_NAMES], 1), new Controller(canvas), header.language, schemes, new ReplayAchievementStore([]), 1, clock);
    game = replayGame;
    skinManager.game = replayGame;
    clearInterval(replayGame.updateParticlesId);
    replayGame.renderer = renderGame;
    replayGame.best = header.best;
    applyEnemySettings(replayGame, header.enemies);
    swapOut();

    await loadSkins(replayGame, options.skinTimeoutMilliseconds ?? DEFAULT_SKIN_TIMEOUT_MILLISECONDS);
    const snapshot = await decodeSave(replayGame, header.start);

    swapIn();
    restoreSnapshot(replayGame, snapshot);
    // A restore redraws the cached leaderboard, but the recorded game's first frames drew the cache it had.
    replayGame.topListChanged = snapshot.graph.fields.topListChanged;
    if (header.practice) {
      const practice = new Practice(replayGame);
      replayGame.practice = practice;
      practice.begin();
    }
    const input: ReplayInput = { directions: new Map(), next: 0 };
    replayGame.replayInput = (): void => {
      const change = input.directions.get(input.next++);
      if (change) {
        const [x, y] = change;
        replayGame.direction.x = decodeReplayNumber(x);
        replayGame.direction.y = decodeReplayNumber(y);
      }
    };
    applyFlags(replayGame, header.flags, look);
    swapOut();
    options.beforeStart?.(replayGame);

    let frameErrors = 0;
    let skinsLoadingFrames = 0;
    let lastCleanup = clock.now();
    for (const frame of frames) {
      options.signal?.throwIfAborted();
      frameIndex++;
      if (frame.l) {
        skinsLoadingFrames++;
      }
      queueDraws(draws, frame);
      if (frame.v) {
        const [width, height, ratio] = frame.v;
        setCanvasSize(canvas, width, height);
        devicePixelRatio = ratio;
      }
      swapIn();
      try {
        const time = decodeReplayNumber(frame.t);
        if (!playFrame({ clock, frame, game: replayGame, index: frameIndex, input, look, timers })) {
          frameErrors++;
        }
        if (time - lastCleanup >= PARTICLE_CLEANUP_INTERVAL_MS) {
          // The live game drops spent particles on a real-time interval; they are never drawn, so when does not matter.
          lastCleanup = time;
          replayGame.particles = replayGame.particles.filter((particle) => particle.time > 0);
        }
      } finally {
        swapOut();
      }
      await options.onFrame?.(frameIndex, replayGame);
      if ((frameIndex + 1) % YIELD_EVERY_FRAMES === 0) {
        await yieldToEventLoop();
      }
    }
    if (drawIndex !== draws.length) {
      throw new ReplayMismatchError(`the log holds ${String(draws.length - drawIndex)} random number(s) the game never drew`, frameIndex);
    }
    return { frameErrors, frames: frames.length, skinsLoadingFrames };
  } finally {
    if (Math.random === replayRandom) {
      swapOut();
    }
    if (game) {
      game.stopped = true;
      game.replayInput = null;
    }
    if (ownCanvas) {
      canvas.remove();
    }
    if (pausedLive) {
      live.resume();
    }
  }
}

function applyEvent(game: Game, clock: GameClock, timers: Map<number, HostTimer>, event: ReplayEvent, frame: number): void {
  switch (event[0]) {
    case 'add':
      ensureNonNullable(game.practice).add();
      return;
    case 'end':
      ensureNonNullable(game.practice).end();
      return;
    case 'remove':
      ensureNonNullable(game.practice).removeLatest();
      return;
    case 'resize':
      dropLeaderboardCache();
      return;
    case 'timer': {
      const [, at, dueAt] = event;
      const due = decodeReplayNumber(dueAt);
      const entry = [...timers].find(([, timer]) => timer.due === due);
      if (!entry) {
        throw new ReplayMismatchError(`no game timer was due at ${String(due)}`, frame);
      }
      timers.delete(entry[0]);
      clock.setNow(decodeReplayNumber(at));
      entry[1].callback();
      return;
    }
    default:
      throw new ReplayMismatchError(`unknown event ${String(JSON.stringify(event))}`, frame);
  }
}

function applyFlags(game: Game, flags: number, look: ReplayLook): void {
  /* eslint-disable no-bitwise -- the render flags are a bit set. */
  game.visible = (flags & REPLAY_FLAG_VISIBLE) !== 0;
  game.debug = (flags & REPLAY_FLAG_DEBUG) !== 0;
  game.debugGraph = (flags & REPLAY_FLAG_DEBUG_GRAPH) !== 0;
  const looksOriginal = look === 'original' || (flags & REPLAY_FLAG_LOOKS_ORIGINAL) !== 0;
  /* eslint-enable no-bitwise -- end of the render flags. */
  if (game.videoRecorder === null || game.videoRecorder === LOOK_ONLY_RECORDER) {
    game.videoRecorder = looksOriginal ? LOOK_ONLY_RECORDER : null;
    game.recordingAdditions = false;
  } else {
    // A real recorder makes the game look original unless additions are on: they are on exactly when the screen
    // Showed them.
    game.recordingAdditions = !looksOriginal;
  }
}

function checkFrame(game: Game, frame: ReplayFrame, index: number): void {
  if (!frame.s) {
    return;
  }
  const [units, x, y] = frame.s;
  const count = game.units.length;
  const playerX = game.player?.position.x ?? 0;
  const playerY = game.player?.position.y ?? 0;
  if (count !== units || !Object.is(playerX, decodeReplayNumber(x)) || !Object.is(playerY, decodeReplayNumber(y))) {
    throw new ReplayMismatchError(`expected ${String(units)} unit(s) and the player at (${String(x)}, ${String(y)}), got ${String(count)} at (${String(playerX)}, ${String(playerY)})`, index);
  }
}

function createHiddenCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.style.position = 'fixed';
  canvas.style.left = '0';
  canvas.style.top = '0';
  canvas.style.visibility = 'hidden';
  canvas.style.pointerEvents = 'none';
  document.body.append(canvas);
  return canvas;
}

async function createLeaderboardCache(record: ReplayLeaderboard): Promise<LeaderboardCache> {
  const { fitDrawn, image } = record;
  if (!image) {
    return { canvas: null, fitDrawn };
  }
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  const context = canvas.getContext('2d');
  if (context && image.width > 0 && image.height > 0) {
    context.putImageData(new ImageData(new Uint8ClampedArray((await base64ToGunzip(image.data)).buffer), image.width, image.height), 0, 0);
  }
  return { canvas, fitDrawn };
}

async function loadSkins(game: Game, timeoutMilliseconds: number): Promise<void> {
  const assets = Object.values(game.skinManager.assets).map((entry) => entry.asset);
  for (const asset of assets) {
    asset.load();
  }
  const deadline = performance.now() + timeoutMilliseconds;
  while (assets.some((asset) => !asset.ready) && performance.now() < deadline) {
    await new Promise<void>((resolve) => {
      setTimeout(resolve, SKIN_POLL_MILLISECONDS);
    });
  }
}

/**
 * Plays one frame of the log: its events, its render flags and camera, then the frame itself, then its check.
 *
 * @param params - The frame and the replay's state.
 * @returns Whether the frame ran without throwing.
 */
function playFrame(params: PlayFrameParams): boolean {
  const { clock, frame, game, index, input, look, timers } = params;
  for (const event of frame.e ?? []) {
    applyEvent(game, clock, timers, event, index);
  }
  if (frame.f !== undefined) {
    applyFlags(game, frame.f, look);
  }
  const camera = frame.c;
  game.cameraFollow = camera ? (): Vector => new Vector(decodeReplayNumber(camera[0]), decodeReplayNumber(camera[1])) : null;
  input.directions = new Map((frame.d ?? []).map(([update, x, y]) => [update, [x, y] as const]));
  input.next = 0;
  const time = decodeReplayNumber(frame.t);
  clock.setNow(time);
  let ran = true;
  try {
    game.runFrame(time);
  } catch (error) {
    if (error instanceof ReplayMismatchError) {
      throw error;
    }
    // The live loop logs a throwing frame and steps again on the next one; so does the replay.
    ran = false;
    game.last = time;
  }
  checkFrame(game, frame, index);
  return ran;
}

/**
 * Queues the random numbers the log says the frame draws.
 *
 * @param draws - The queue `Math.random` answers from during the replay.
 * @param frame - The frame.
 */
function queueDraws(draws: number[], frame: ReplayFrame): void {
  for (const value of frame.r ?? []) {
    draws.push(decodeReplayNumber(value));
  }
}

function readModuleState(): ModuleState {
  return { nextId: peekNextId(), pool: Vector.pooled(), space: Vector.space };
}

function setCanvasSize(canvas: HTMLCanvasElement, width: number, height: number): void {
  canvas.style.width = `${String(width)}px`;
  canvas.style.height = `${String(height)}px`;
}

function writeModuleState(state: ModuleState): void {
  setNextId(state.nextId);
  Vector.restorePool(state.pool);
  Vector.space = state.space;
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
