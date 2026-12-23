/**
 * @file
 *
 * A replay log (`format.ts`) being played back in a game of its own: opened at the log's start, stepped a frame at a
 * time, sent to any frame, and taken over from the frame it stands at. The video render (`player.ts`) steps it
 * straight through; the on-screen player (`viewer.ts`) does the rest.
 *
 * The replay game shares the page's assets (`SkinManager.fork`) but nothing that plays: its clock is a manual one
 * whose host always reads 0, so `setNow(t)` makes it read exactly `t`, and its timers fire only where the log says
 * they fired. The engine keeps some state at module level (the id counter, the vector pool, `Vector.space`), and the
 * render reads `window.devicePixelRatio`, so around every piece of replay work those are swapped in and the live
 * game's put back after; the live game is paused until the session closes. `Math.random` hands out the recorded draws,
 * and running out of them, or a check frame whose units differ, stops the replay with a {@link ReplayMismatchError}.
 *
 * Going to a frame restores the nearest state kept while playing (`keyframes.ts`) and steps on from it. The frames in
 * between are not drawn, but what a drawn frame leaves for the next one is kept up (`trackFrame` in
 * `game-render.ts`), so the frame arrived at has the pixels it has in straight play.
 */

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import type {
  Config,
  FrameRecorder
} from '../engine.ts';
import type { EnemySettings } from '../entities/enemy-modes.ts';
import type { LeaderboardCache } from '../game-render.ts';
import type {
  Checkpoint,
  PracticeState
} from '../practice.ts';
import type { RunBranch } from '../runs/branch.ts';
import type { GameSnapshot } from '../snapshot.ts';
import type {
  ParsedReplay,
  ReplayEvent,
  ReplayFrame,
  ReplayLeaderboard,
  ReplayNumber,
  ReplayViewport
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
  readLeaderboardCache,
  renderGame,
  swapLeaderboardCache,
  trackFrame
} from '../game-render.ts';
import {
  Border,
  BORDER_RADIUS_FACTOR
} from '../geometry/border.ts';
import { SpatialGrid } from '../geometry/spatial-grid.ts';
import { Vector } from '../geometry/vector.ts';
import { Practice } from '../practice.ts';
import {
  decodeSave,
  encodeSave
} from '../save-format.ts';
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
import { clamp } from '../shared/math-utils.ts';
import { noop } from '../shared/noop.ts';
import {
  captureSnapshot,
  dropSpentParticles,
  restoreSnapshot
} from '../snapshot.ts';
import {
  base64ToGunzip,
  decodeReplayNumber,
  REPLAY_FLAG_DEBUG,
  REPLAY_FLAG_DEBUG_GRAPH,
  REPLAY_FLAG_LOOKS_ORIGINAL,
  REPLAY_FLAG_VISIBLE
} from './format.ts';
import { Keyframes } from './keyframes.ts';
import { elapsedTimes } from './timeline.ts';

/** How the replay draws: as the page's screen showed it, or as the original game would (an in-game take's look). */
export type ReplayLook = 'original' | 'screen';

export interface ReplaySessionOpenOptions {
  /** Where to draw. Without one the replay draws on a hidden canvas of its own, removed when the session closes. */
  readonly canvas?: HTMLCanvasElement;
  /** Keeps states while playing, so the session can go back ({@link ReplaySession.seekTo}); off by default. */
  readonly isSeekable?: boolean;
  /** {@link ReplayLook}; `screen` by default. */
  readonly look?: ReplayLook;
  /** How long to wait for the skins to load before the first frame. */
  readonly skinTimeoutMilliseconds?: number;
}

/** Everything the live game needs to go on from a replay's frame. */
export interface ReplayTakeover {
  readonly branch: RunBranch;
  /** The enemy settings the recorded run was played against, which the bots keep. */
  readonly enemies: EnemySettings;
  /** The state, as a save payload (`save-format.ts`) that keeps the particles. */
  readonly payload: string;
  /** The scheme cycler's index, which lives outside the game state. */
  readonly schemeIndex: number;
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
/** The first step between two kept states: about 10 s of play. */
const KEYFRAME_INTERVAL_FRAMES = 600;
/** The most states kept on the grid; each holds 2-5 MB. */
const KEYFRAME_CAPACITY = 24;
/** Going back keeps a state this many frames before the frame gone to, so the next steps back are short. */
const STEP_BACK_MARGIN_FRAMES = 30;
const MILLISECONDS_PER_SECOND = 1000;

interface HostTimer {
  readonly callback: () => void;
  readonly due: number;
}

interface ModuleState {
  readonly nextId: number;
  readonly pool: readonly Vector[];
  readonly space: null | SpatialGrid;
}

/** The replay between two frames: the game's snapshot and all that lives outside it. */
interface SessionState {
  readonly cache: LeaderboardCache;
  readonly draws: readonly number[];
  readonly flags: number;
  readonly frameErrors: number;
  readonly lastCleanup: number;
  readonly practice: null | PracticeState;
  readonly schemeIndex: number;
  readonly skinsLoadingFrames: number;
  readonly snapshot: GameSnapshot;
  readonly viewport: ReplayViewport;
}

export class ReplaySession {
  /** How far into the replay each frame is, in milliseconds (`timeline.ts`). */
  public readonly elapsed: readonly number[];

  /** How many frames threw, as they did in the recorded game. */
  public frameErrors = 0;

  public readonly game: Game;

  /** How many frames had a skin still loading in the recorded game, which the replay draws loaded. */
  public skinsLoadingFrames = 0;

  /** The recorded page's viewport at the current frame. */
  public viewport: ReplayViewport;
  /**
   * Whether the live game can go on from here: the player is in play and no death delay runs.
   *
   * @returns Whether {@link takeOver} may be called.
   */
  public get canTakeOver(): boolean {
    const { player } = this.game;
    return player !== null && !player.death && this.game.units.includes(player) && this.timers.size === 0 && this.failure === null;
  }

  /**
   * The frame last played, counted from 0.
   *
   * @returns Its index, or -1 before the first one.
   */
  public get frame(): number {
    return this.played - 1;
  }

  /**
   * How many frames the log holds.
   *
   * @returns The count.
   */
  public get length(): number {
    return this.replay.frames.length;
  }

  /**
   * How many recorded random numbers the frames played so far have not drawn.
   *
   * @returns The count; anything but 0 after the last frame means the replay parted from its log.
   */
  public get undrawnNumbers(): number {
    return this.draws.length - this.drawIndex;
  }

  private cache: LeaderboardCache = { canvas: null, fitDrawn: null };
  private readonly canvas: HTMLCanvasElement;
  private readonly clock: GameClock;
  private closed = false;
  /** The direction each update index of the current frame takes, as the log holds it. */
  private directions: ReadonlyMap<number, readonly [ReplayNumber, ReplayNumber]> = new Map();
  private drawIndex = 0;
  private draws: number[] = [];
  /** What stopped the replay. Only going back to a kept state clears it. */
  private failure: Error | null = null;
  private flags: number;
  private readonly keyframes: Keyframes<SessionState> | null;
  private lastCleanup = 0;
  private readonly look: ReplayLook;
  private moduleState: ModuleState = { nextId: 1, pool: [], space: null };
  private nextHandle = 1;
  private nextUpdate = 0;
  private readonly pausedLive: boolean;
  private played = 0;
  private readonly skinTimeoutMilliseconds: number;
  /** Where {@link seekTo} wants a state kept beside the grid. */
  private stepBackPosition: null | number = null;
  private target: null | number = null;
  private readonly timers = new Map<number, HostTimer>();

  private constructor(private readonly replay: ParsedReplay, private readonly live: Game, private readonly options: ReplaySessionOpenOptions) {
    const { frames, header } = replay;
    this.elapsed = elapsedTimes(frames.map((frame: ReplayFrame) => decodeReplayNumber(frame.t)));
    this.look = options.look ?? 'screen';
    this.skinTimeoutMilliseconds = options.skinTimeoutMilliseconds ?? DEFAULT_SKIN_TIMEOUT_MILLISECONDS;
    this.keyframes = options.isSeekable ? new Keyframes(KEYFRAME_INTERVAL_FRAMES, KEYFRAME_CAPACITY) : null;
    this.canvas = options.canvas ?? createHiddenCanvas();
    this.flags = header.flags;
    this.viewport = header.viewport;
    setCanvasSize(this.canvas, header.viewport);
    this.clock = new GameClock({
      clearTimeout: (handle: number): void => {
        this.timers.delete(handle);
      },
      now: (): number => 0,
      setTimeout: (callback: () => void, delay: number): number => {
        const handle = this.nextHandle++;
        this.timers.set(handle, { callback, due: this.clock.now() + delay });
        return handle;
      }
    });
    this.pausedLive = live.pause();
    try {
      this.game = this.within(() => this.createGame());
    } catch (error) {
      this.releasePage();
      throw error;
    }
  }

  /**
   * Opens a log at its start, before its first frame. Close the session when done with it: the live game is paused
   * until then.
   *
   * @param replay - The log, from `parseReplay`.
   * @param live - The page's live game, whose assets the replay shares.
   * @param options - Where and how to draw.
   * @returns The session.
   */
  public static async open(replay: ParsedReplay, live: Game, options: ReplaySessionOpenOptions = {}): Promise<ReplaySession> {
    const session = new ReplaySession(replay, live, options);
    try {
      await session.begin();
    } catch (error) {
      session.close();
      throw error;
    }
    return session;
  }

  /** Ends the replay and lets the live game go on. */
  public close(): void {
    if (this.closed) {
      return;
    }
    this.closed = true;
    this.game.stopped = true;
    this.game.replayInput = null;
    this.releasePage();
  }

  /**
   * Plays on towards the frame {@link seekTo} chose, for at most a slice of time, and draws the frame arrived at.
   *
   * @param budgetMilliseconds - How long to play before giving the page its turn.
   * @param drawsAtDeadline - Give the target up when the time is out, and draw the frame reached by then.
   * @returns Whether it has arrived, or given up.
   */
  public runTowards(budgetMilliseconds: number, drawsAtDeadline = false): boolean {
    const { target } = this;
    if (target === null) {
      return true;
    }
    const deadline = performance.now() + budgetMilliseconds;
    return this.within(() => {
      while (this.played < target) {
        const isLate = performance.now() >= deadline;
        if (isLate && !drawsAtDeadline) {
          return false;
        }
        this.playNext(isLate);
        if (isLate) {
          this.target = null;
          return true;
        }
      }
      this.playNext(true);
      this.target = null;
      return true;
    });
  }

  /**
   * Chooses a frame to go to, in place of any chosen before; {@link runTowards} goes there. Going back, or past a
   * state kept further on, restores that state at once.
   *
   * @param frame - The frame's index, brought into the log's range.
   */
  public seekTo(frame: number): void {
    const target = clamp(0, this.length - 1, frame);
    if (target === this.frame && this.target === null && !this.failure) {
      return;
    }
    const keyframe = this.keyframes?.nearest(target) ?? null;
    if (target < this.played || this.failure || (keyframe && keyframe.position > this.played)) {
      if (!keyframe) {
        throw new Error('This replay was not opened for seeking');
      }
      this.restore(keyframe.position, keyframe.state);
      const stepBackPosition = target - STEP_BACK_MARGIN_FRAMES;
      this.stepBackPosition = stepBackPosition > keyframe.position ? stepBackPosition : null;
    }
    this.target = target;
  }

  /** Plays the next frame and draws it. */
  public step(): void {
    this.within(() => {
      this.playNext(true);
    });
  }

  /**
   * Reads the state the replay stands at, for the live game to go on from.
   *
   * @returns The state and what goes with it.
   */
  public async takeOver(): Promise<ReplayTakeover> {
    if (!this.canTakeOver) {
      throw new Error('The player is not in play at this moment of the replay');
    }
    const { game, replay: { header } } = this;
    // The save rebuilds every path from points, so the snapshot shares the paths rather than copy them.
    const snapshot = this.within(() => dropSpentParticles(captureSnapshot(game, true)));
    const branch: RunBranch = { commit: header.commit, frame: this.frame, seconds: (this.elapsed[this.frame] ?? 0) / MILLISECONDS_PER_SECOND, startedAt: header.startedAt };
    const schemeIndex = game.schemesManager.current;
    const payload = await encodeSave(game, snapshot, { id: '', name: 'replay takeover', percent: game.player?.percent ?? 0, playtime: snapshot.clockTime - game.startTime, savedAt: Date.now() }, { keepParticles: true });
    return { branch, enemies: header.enemies, payload, schemeIndex };
  }

  private applyEvent(event: ReplayEvent): void {
    const { clock, game, played: frame, timers } = this;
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

  private applyFlags(flags: number): void {
    const { game } = this;
    this.flags = flags;
    /* eslint-disable no-bitwise -- the render flags are a bit set. */
    game.visible = (flags & REPLAY_FLAG_VISIBLE) !== 0;
    game.debug = (flags & REPLAY_FLAG_DEBUG) !== 0;
    game.debugGraph = (flags & REPLAY_FLAG_DEBUG_GRAPH) !== 0;
    const looksOriginal = this.look === 'original' || (flags & REPLAY_FLAG_LOOKS_ORIGINAL) !== 0;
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

  private async begin(): Promise<void> {
    const { game, replay: { header } } = this;
    this.cache = await createLeaderboardCache(header.leaderboard);
    await loadSkins(game, this.skinTimeoutMilliseconds);
    const snapshot = await decodeSave(game, header.start);
    this.within(() => {
      restoreSnapshot(game, snapshot);
      // A restore redraws the cached leaderboard, but the recorded game's first frames drew the cache it had.
      game.topListChanged = snapshot.graph.fields.topListChanged;
      if (header.practice) {
        const practice = new Practice(game);
        game.practice = practice;
        practice.begin();
      }
      game.replayInput = (): void => {
        const change = this.directions.get(this.nextUpdate++);
        if (change) {
          const [x, y] = change;
          game.direction.x = decodeReplayNumber(x);
          game.direction.y = decodeReplayNumber(y);
        }
      };
      this.applyFlags(header.flags);
      this.lastCleanup = this.clock.now();
      this.keyframes?.add(0, this.capture());
    });
  }

  private capture(): SessionState {
    const { game } = this;
    return {
      // The rows are drawn into the cache in place, so a kept state needs a copy.
      cache: copyLeaderboardCache(readLeaderboardCache()),
      draws: this.draws.slice(this.drawIndex),
      flags: this.flags,
      frameErrors: this.frameErrors,
      lastCleanup: this.lastCleanup,
      practice: game.practice?.readState() ?? null,
      schemeIndex: game.schemesManager.current,
      skinsLoadingFrames: this.skinsLoadingFrames,
      snapshot: captureSnapshot(game),
      viewport: this.viewport
    };
  }

  private checkFrame(frame: ReplayFrame): void {
    if (!frame.s) {
      return;
    }
    const { game } = this;
    const [units, x, y] = frame.s;
    const count = game.units.length;
    const playerX = game.player?.position.x ?? 0;
    const playerY = game.player?.position.y ?? 0;
    if (count !== units || !Object.is(playerX, decodeReplayNumber(x)) || !Object.is(playerY, decodeReplayNumber(y))) {
      throw new ReplayMismatchError(`expected ${String(units)} unit(s) and the player at (${String(x)}, ${String(y)}), got ${String(count)} at (${String(playerX)}, ${String(playerY)})`, this.played);
    }
  }

  private createGame(): Game {
    const { header } = this.replay;
    const config: Config = { ...header.config };
    const space = new SpatialGrid(config.arenaSize, config.arenaSize, config.quadSize);
    Vector.space = space;
    const center = new Vector(config.arenaSize / HALF_DIVISOR, config.arenaSize / HALF_DIVISOR);
    const border = Border.circular(center, config.borderPoints, Math.min(center.x, center.y) * BORDER_RADIUS_FACTOR);
    const skinManager = this.live.skinManager.fork();
    const schemes = new SchemeCycler(BotScoreLabel);
    schemes.current = header.schemeIndex;
    const game = new Game(config, this.canvas, space, border, skinManager, null, new NamePool([...BOT_NAMES], 1), new Controller(this.canvas), header.language, schemes, new ReplayAchievementStore([]), 1, this.clock);
    skinManager.game = game;
    clearInterval(game.updateParticlesId);
    game.renderer = renderGame;
    game.best = header.best;
    applyEnemySettings(game, header.enemies);
    return game;
  }

  /**
   * Keeps the state between two frames when it is wanted. Not while a game timer runs: a death delay lasts 2 s at
   * most, and its due time would not survive a restore to the last bit, which is how the log names the timer.
   */
  private keepState(): void {
    const { keyframes } = this;
    if (!keyframes || this.timers.size > 0) {
      return;
    }
    if (keyframes.isDue(this.played)) {
      keyframes.add(this.played, this.capture());
    }
    if (this.played === this.stepBackPosition) {
      this.stepBackPosition = null;
      keyframes.setExtra(this.played, this.capture());
    }
  }

  /**
   * Plays the next frame of the log: its events, its render flags and camera, then the frame itself, then its check.
   *
   * @param isDrawn - Whether to draw it.
   */
  private playNext(isDrawn: boolean): void {
    if (this.failure) {
      throw this.failure;
    }
    const { clock, game } = this;
    const frame = this.replay.frames[this.played];
    if (!frame) {
      throw new Error('The replay is at its end');
    }
    if (frame.l) {
      this.skinsLoadingFrames++;
    }
    this.queueDraws(frame);
    if (frame.v) {
      const [width, height, devicePixelRatio] = frame.v;
      this.setViewport({ devicePixelRatio, height, width });
    }
    game.renderer = isDrawn ? renderGame : trackFrame;
    try {
      for (const event of frame.e ?? []) {
        this.applyEvent(event);
      }
      if (frame.f !== undefined) {
        this.applyFlags(frame.f);
      }
      const camera = frame.c;
      game.cameraFollow = camera ? (): Vector => new Vector(decodeReplayNumber(camera[0]), decodeReplayNumber(camera[1])) : null;
      this.directions = new Map((frame.d ?? []).map(([update, x, y]) => [update, [x, y] as const]));
      this.nextUpdate = 0;
      const time = decodeReplayNumber(frame.t);
      clock.setNow(time);
      try {
        game.runFrame(time);
      } catch (error) {
        if (error instanceof ReplayMismatchError) {
          throw error;
        }
        // The live loop logs a throwing frame and steps again on the next one; so does the replay.
        this.frameErrors++;
        game.last = time;
      }
      this.checkFrame(frame);
      if (time - this.lastCleanup >= PARTICLE_CLEANUP_INTERVAL_MS) {
        // The live game drops spent particles on a real-time interval; they are never drawn, so when does not matter.
        this.lastCleanup = time;
        game.particles = game.particles.filter((particle) => particle.time > 0);
      }
    } catch (error) {
      this.failure = error instanceof Error ? error : new Error(String(error));
      throw this.failure;
    }
    this.played++;
    this.keepState();
  }

  /**
   * Queues the random numbers the log says the frame draws.
   *
   * @param frame - The frame.
   */
  private queueDraws(frame: ReplayFrame): void {
    if (this.drawIndex === this.draws.length) {
      this.draws = [];
      this.drawIndex = 0;
    }
    for (const value of frame.r ?? []) {
      this.draws.push(decodeReplayNumber(value));
    }
  }

  /**
   * `Math.random` while the replay works.
   *
   * @returns The next recorded number.
   */
  private readonly random = (): number => {
    if (this.drawIndex >= this.draws.length) {
      throw new ReplayMismatchError('the game drew more random numbers than the log holds', this.played);
    }
    return ensureNonNullable(this.draws[this.drawIndex++]);
  };

  private releasePage(): void {
    if (!this.options.canvas) {
      this.canvas.remove();
    }
    if (this.pausedLive) {
      this.live.resume();
    }
  }

  private restore(position: number, state: SessionState): void {
    const { game } = this;
    this.setViewport(state.viewport);
    this.cache = copyLeaderboardCache(state.cache);
    this.within(() => {
      restoreSnapshot(game, state.snapshot);
      game.topListChanged = state.snapshot.graph.fields.topListChanged;
      if (state.practice) {
        game.practice?.restoreState(state.practice);
      }
      game.schemesManager.current = state.schemeIndex;
      this.applyFlags(state.flags);
    });
    this.draws = [...state.draws];
    this.drawIndex = 0;
    this.failure = null;
    this.frameErrors = state.frameErrors;
    this.lastCleanup = state.lastCleanup;
    this.played = position;
    this.skinsLoadingFrames = state.skinsLoadingFrames;
  }

  private setViewport(viewport: ReplayViewport): void {
    this.viewport = viewport;
    setCanvasSize(this.canvas, viewport);
  }

  /**
   * Does replay work with the replay's module-level state in place of the live game's.
   *
   * @typeParam T - What `action` returns.
   * @param action - The work; it must not wait for anything.
   * @returns What `action` returns.
   */
  private within<T>(action: () => T): T {
    const liveState = readModuleState();
    const liveRandom = Math.random;
    const liveCache = swapLeaderboardCache(this.cache);
    writeModuleState(this.moduleState);
    Math.random = this.random;
    // An own property of `window`, so it is put back rather than deleted: without it every later draw comes out as NaN.
    const livePixelRatio = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: (): number => this.viewport.devicePixelRatio });
    try {
      return action();
    } finally {
      this.moduleState = readModuleState();
      writeModuleState(liveState);
      this.cache = swapLeaderboardCache(liveCache);
      Math.random = liveRandom;
      if (livePixelRatio) {
        Object.defineProperty(window, 'devicePixelRatio', livePixelRatio);
      } else {
        Reflect.deleteProperty(window, 'devicePixelRatio');
      }
    }
  }
}

function copyLeaderboardCache(cache: LeaderboardCache): LeaderboardCache {
  const { canvas, fitDrawn } = cache;
  if (!canvas) {
    return cache;
  }
  const copy = document.createElement('canvas');
  copy.width = canvas.width;
  copy.height = canvas.height;
  if (canvas.width > 0 && canvas.height > 0) {
    copy.getContext('2d')?.drawImage(canvas, 0, 0);
  }
  return { canvas: copy, fitDrawn };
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

function readModuleState(): ModuleState {
  return { nextId: peekNextId(), pool: Vector.pooled(), space: Vector.space };
}

function setCanvasSize(canvas: HTMLCanvasElement, viewport: ReplayViewport): void {
  canvas.style.width = `${String(viewport.width)}px`;
  canvas.style.height = `${String(viewport.height)}px`;
}

function writeModuleState(state: ModuleState): void {
  setNextId(state.nextId);
  Vector.restorePool(state.pool);
  Vector.space = state.space;
}
