/**
 * @file
 *
 * Records a replay log (`format.ts`) of a live game. It only reads: a game with a recorder plays exactly as one
 * without, and the `Math.random` draws it records are passed through unchanged, so the differential harness's seeded
 * stream is untouched.
 *
 * What makes the log complete: the start as a save (particles kept), the clock time of every frame, every change of
 * `game.direction` an update's input made (whoever steered: keys, pointer, joystick or the demo pilot), every
 * `Math.random` draw made inside game work (frames, game-clock timers, practice actions), the order of the events
 * between frames, and the page state the render reads (viewport, render flags, the showcase camera).
 */

import type {
  Game,
  ReplayTap
} from '../engine.ts';
import type { EnemySettings } from '../entities/enemy-modes.ts';
import type { Vector } from '../geometry/vector.ts';
import type {
  PracticeAction,
  PracticeTap
} from '../practice.ts';
import type { ClockTap } from '../shared/game-clock.ts';
import type {
  ReplayEvent,
  ReplayFrame,
  ReplayHeader,
  ReplayImage,
  ReplayLeaderboard,
  ReplayNumber,
  ReplayViewport
} from './format.ts';

import { readLeaderboardCache } from '../game-render.ts';
import { encodeSave } from '../save-format.ts';
import { captureSnapshot } from '../snapshot.ts';
import {
  encodeReplayNumber,
  gzipToBase64,
  REPLAY_CHECK_INTERVAL_FRAMES,
  REPLAY_FLAG_DEBUG,
  REPLAY_FLAG_DEBUG_GRAPH,
  REPLAY_FLAG_LOOKS_ORIGINAL,
  REPLAY_FLAG_VISIBLE,
  REPLAY_FORMAT,
  REPLAY_FORMAT_VERSION,
  serializeReplay
} from './format.ts';

/** What the page knows about the run that the game does not. */
export interface ReplayRunInfo {
  readonly commit: null | string;
  readonly enemies: EnemySettings;
  readonly pilot: string;
}

class FrameBuilder {
  public camera: null | readonly [ReplayNumber, ReplayNumber] = null;
  public check: null | readonly [number, ReplayNumber, ReplayNumber] = null;
  public readonly directions: (readonly [number, ReplayNumber, ReplayNumber])[] = [];
  public draws: ReplayNumber[] = [];
  public events: readonly ReplayEvent[] = [];
  public flags: null | number = null;
  public skinsLoading = false;
  public viewport: null | readonly [number, number, number] = null;

  public constructor(public readonly time: ReplayNumber) {}

  public toFrame(): ReplayFrame {
    return {
      ...this.camera ? { c: this.camera } : {},
      ...this.directions.length ? { d: this.directions } : {},
      ...this.events.length ? { e: this.events } : {},
      ...this.flags === null ? {} : { f: this.flags },
      ...this.skinsLoading ? { l: 1 } : {},
      ...this.draws.length ? { r: this.draws } : {},
      ...this.check ? { s: this.check } : {},
      t: this.time,
      ...this.viewport ? { v: this.viewport } : {}
    };
  }
}

/**
 * Records one run. Create it with {@link ReplayRecorder.start} right after the run starts, before its first frame,
 * and end it with {@link finish}.
 */
export class ReplayRecorder implements ClockTap, PracticeTap, ReplayTap {
  /**
   * Whether the log has started (the game was past its preparation), so frames are recorded.
   *
   * @returns Whether it has.
   */
  public get started(): boolean {
    return this.header !== null;
  }

  private awaitingCamera = false;
  private current: FrameBuilder | null = null;
  private directionX = 0;
  private directionY = 0;
  private eventDepth = 0;
  private finished = false;
  private flags = 0;
  private readonly frames: FrameBuilder[] = [];
  private header: null | Promise<ReplayHeader> = null;
  private inFrame = false;
  private readonly innerRandom: () => number;
  private outOfFrameUpdates = 0;
  private readonly pendingDraws: ReplayNumber[] = [];
  private pendingEvents: ReplayEvent[] = [];
  private readonly random: () => number;
  private updateIndex = 0;
  private viewport: readonly [number, number, number] = [0, 0, 0];
  private constructor(private readonly game: Game, private readonly info: ReplayRunInfo) {
    this.innerRandom = Math.random;
    const inner = this.innerRandom;
    this.random = (): number => {
      const value = inner();
      if (this.inFrame || this.eventDepth > 0) {
        this.drawList().push(encodeReplayNumber(value));
      }
      return value;
    };
  }

  /**
   * Starts recording a run. Call it right after the run starts, before its first frame. While the game still
   * prepares (Play pressed before the menu's preparation was through), the log starts after the first frame past it.
   *
   * @param game - The live game.
   * @param info - What the page knows about the run.
   * @returns The recorder.
   */
  public static start(game: Game, info: ReplayRunInfo): ReplayRecorder {
    const recorder = new ReplayRecorder(game, info);
    game.replayTap = recorder;
    recorder.tryBegin();
    return recorder;
  }

  public after(): void {
    this.eventDepth--;
  }

  public afterFrame(): void {
    this.inFrame = false;
    if (!this.started) {
      this.tryBegin();
      return;
    }
    const { current, game } = this;
    if (current && this.frames.length % REPLAY_CHECK_INTERVAL_FRAMES === 0) {
      current.check = [game.units.length, encodeReplayNumber(game.player?.position.x ?? 0), encodeReplayNumber(game.player?.position.y ?? 0)];
    }
  }

  public afterInput(): void {
    if (!this.started) {
      return;
    }
    const { direction } = this.game;
    if (!this.current || !this.inFrame) {
      this.outOfFrameUpdates++;
      return;
    }
    if (!Object.is(direction.x, this.directionX) || !Object.is(direction.y, this.directionY)) {
      this.current.directions.push([this.updateIndex, encodeReplayNumber(direction.x), encodeReplayNumber(direction.y)]);
    }
    this.updateIndex++;
  }

  public afterTimer(): void {
    this.eventDepth--;
  }

  public before(action: PracticeAction): void {
    this.pendingEvents.push([action]);
    this.eventDepth++;
  }

  public beforeFrame(currentTime: number): void {
    if (!this.started) {
      return;
    }
    const frame = new FrameBuilder(encodeReplayNumber(currentTime));
    if (this.frames.length === 0) {
      frame.draws = this.pendingDraws;
    }
    frame.events = this.pendingEvents;
    this.pendingEvents = [];
    const viewport = readViewport(this.game);
    if (viewport.some((value: number, index: number) => value !== this.viewport[index])) {
      this.viewport = viewport;
      frame.viewport = viewport;
    }
    const flags = readFlags(this.game);
    if (flags !== this.flags) {
      this.flags = flags;
      frame.flags = flags;
    }
    frame.skinsLoading = anySkinLoading(this.game);
    this.frames.push(frame);
    this.current = frame;
    this.updateIndex = 0;
    this.inFrame = true;
  }

  public beforeInput(): void {
    const { direction } = this.game;
    this.directionX = direction.x;
    this.directionY = direction.y;
  }

  public beforeRender(): void {
    this.awaitingCamera = true;
  }

  public beforeTimer(due: number): void {
    this.pendingEvents.push(['timer', encodeReplayNumber(this.game.clock.now()), encodeReplayNumber(due)]);
    this.eventDepth++;
  }

  public cameraFollowed(target: null | Vector): void {
    if (!this.awaitingCamera) {
      return;
    }
    this.awaitingCamera = false;
    if (target && this.current && this.inFrame) {
      this.current.camera = [encodeReplayNumber(target.x), encodeReplayNumber(target.y)];
    }
  }

  /**
   * Stops recording and returns the log.
   *
   * @returns The JSONL text, or `null` when the log never started.
   */
  public async finish(): Promise<null | string> {
    if (!this.finished) {
      this.finished = true;
      this.detach();
    }
    return this.text();
  }

  /**
   * The log so far, for a write while the run goes on.
   *
   * @returns The JSONL text, or `null` while the log has not started.
   */
  public async text(): Promise<null | string> {
    if (!this.header) {
      return null;
    }
    if (this.outOfFrameUpdates > 0) {
      console.warn(`The replay log missed ${String(this.outOfFrameUpdates)} update(s) made outside a frame; it will not replay exactly`);
    }
    return serializeReplay(await this.header, this.frames.map((frame: FrameBuilder) => frame.toFrame()));
  }

  private detach(): void {
    const { game } = this;
    if (game.replayTap === this) {
      game.replayTap = null;
    }
    if (game.clock.tap === this) {
      game.clock.tap = null;
    }
    if (game.practice?.tap === this) {
      game.practice.tap = null;
    }
    if (Math.random === this.random) {
      Math.random = this.innerRandom;
    }
    window.removeEventListener('resize', this.resize);
  }

  private drawList(): ReplayNumber[] {
    return this.current?.draws ?? this.pendingDraws;
  }

  private readonly resize = (): void => {
    this.pendingEvents.push(['resize']);
  };

  private tryBegin(): void {
    const { game } = this;
    if (this.finished || this.started || game.preparing()) {
      return;
    }
    // The save below rebuilds every path from points, so the snapshot shares the paths rather than copy them.
    const captured = captureSnapshot(game, true);
    // Spent particles wait for a real-time sweep and are never drawn; a run can start with thousands of them.
    const snapshot = { ...captured, graph: { ...captured.graph, fields: { ...captured.graph.fields, particles: captured.graph.fields.particles.filter((particle) => particle.time > 0) } } };
    const leaderboard = readLeaderboard();
    const startedAt = new Date().toISOString();
    const viewport = readViewport(game);
    this.viewport = viewport;
    this.flags = readFlags(game);
    const config = { ...game.config };
    const { language } = game;
    const startPayload = encodeSave(game, snapshot, { id: '', name: 'replay start', percent: game.player?.percent ?? 0, playtime: snapshot.clockTime - game.startTime, savedAt: Date.now() }, { keepParticles: true });
    const [viewportWidth, viewportHeight, viewportRatio] = viewport;
    const viewportRecord: ReplayViewport = { devicePixelRatio: viewportRatio, height: viewportHeight, width: viewportWidth };
    this.header = Promise.all([startPayload, leaderboard]).then(([start, leaderboardRecord]: [string, ReplayLeaderboard]): ReplayHeader => ({
      best: game.best,
      build: game.build,
      commit: this.info.commit,
      config,
      enemies: this.info.enemies,
      flags: this.flags,
      format: REPLAY_FORMAT,
      language,
      leaderboard: leaderboardRecord,
      pilot: this.info.pilot,
      practice: game.practice !== null,
      schemeIndex: game.schemesManager.current,
      start,
      startedAt,
      version: REPLAY_FORMAT_VERSION,
      viewport: viewportRecord
    }));
    // A start that cannot be saved (a death delay running) leaves the run without a log, rather than a broken one.
    this.header.catch((error: unknown) => {
      console.warn('The replay log could not save its start:', error);
    });
    game.clock.tap = this;
    if (game.practice) {
      game.practice.tap = this;
    }
    Math.random = this.random;
    window.addEventListener('resize', this.resize);
  }
}

function anySkinLoading(game: Game): boolean {
  const { skinManager } = game;
  return Object.keys(skinManager.usedBy).some((name: string) => skinManager.assets[name]?.asset.ready === false);
}

function readFlags(game: Game): number {
  /* eslint-disable no-bitwise -- the render flags are a bit set. */
  return (game.visible ? REPLAY_FLAG_VISIBLE : 0) | (game.debug ? REPLAY_FLAG_DEBUG : 0) | (game.debugGraph ? REPLAY_FLAG_DEBUG_GRAPH : 0) | (game.looksOriginal ? REPLAY_FLAG_LOOKS_ORIGINAL : 0);
  /* eslint-enable no-bitwise -- end of the render flags. */
}

/**
 * Reads the render's cached leaderboard, which the first frames draw until the standings change.
 *
 * @returns Its record, once the pixels are encoded.
 */
async function readLeaderboard(): Promise<ReplayLeaderboard> {
  const { canvas, fitDrawn } = readLeaderboardCache();
  if (!canvas) {
    return { fitDrawn, image: null };
  }
  const { height, width } = canvas;
  // Read through a bitmap (taken now, before any await) and a canvas of our own, never with a call on the game's own
  // Context: the differential harness records every call made there, and the original game makes no such read.
  const bitmap = width > 0 && height > 0 ? createImageBitmap(canvas) : null;
  let pixels = new Uint8ClampedArray();
  if (bitmap) {
    const copy = new OffscreenCanvas(width, height).getContext('2d');
    if (!copy) {
      return { fitDrawn, image: null };
    }
    copy.drawImage(await bitmap, 0, 0);
    pixels = copy.getImageData(0, 0, width, height).data;
  }
  const image: ReplayImage = { data: await gzipToBase64(new Uint8Array(pixels.buffer)), height, width };
  return { fitDrawn, image };
}

function readViewport(game: Game): readonly [number, number, number] {
  return [game.view.clientWidth, game.view.clientHeight, window.devicePixelRatio];
}
