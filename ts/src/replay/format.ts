/**
 * @file
 *
 * The replay log's shape: a JSONL text whose first line is a {@link ReplayHeader} and whose every other line is one
 * {@link ReplayFrame}. It is complete enough to play the game again frame for frame (`player.ts`), so a video can be
 * rendered from it on demand. Bump {@link REPLAY_FORMAT_VERSION} whenever a line's shape changes.
 *
 * Numbers that JSON cannot hold exactly are written as strings ({@link encodeReplayNumber}): `-0` (a heading of
 * `-0` gives another angle than `0`), `NaN` and the infinities. Every other double survives `JSON.stringify` and
 * `JSON.parse` bit for bit.
 */

import type { Config } from '../engine.ts';
import type { EnemySettings } from '../entities/enemy-modes.ts';
import type { LanguageStrings } from '../i18n.ts';
import type { RunBranch } from '../runs/branch.ts';

export const REPLAY_FORMAT = 'paperio2-replay';
export const REPLAY_FORMAT_VERSION = 2;

/** A number as the log writes it. */
export type ReplayNumber = '-0' | '-Infinity' | 'Infinity' | 'NaN' | number;

/** The canvas's CSS size and the page's device pixel ratio, which together decide every pixel the game draws. */
export interface ReplayViewport {
  readonly devicePixelRatio: number;
  readonly height: number;
  readonly width: number;
}

/** {@link ReplayFrame.f}'s bits. */
export const REPLAY_FLAG_VISIBLE = 1;
export const REPLAY_FLAG_DEBUG = 2;
export const REPLAY_FLAG_DEBUG_GRAPH = 4;
export const REPLAY_FLAG_LOOKS_ORIGINAL = 8;

/**
 * What happened between two frames, in order: a game-clock timer firing (at game time `t`, due at `due`), one of
 * the player's practice actions, or a window resize (which drops the render's cached leaderboard).
 */
export type ReplayEvent = readonly ['add'] | readonly ['end'] | readonly ['remove'] | readonly ['resize'] | readonly ['timer', ReplayNumber, ReplayNumber];

/** One frame. Only `t` is always there. */
export interface ReplayFrame {
  /** The showcase camera's target for this frame's render, when it had one. */
  readonly c?: readonly [ReplayNumber, ReplayNumber];
  /** `game.direction` after an update's input, for each update (by its index in the frame) that changed it. */
  readonly d?: readonly (readonly [number, ReplayNumber, ReplayNumber])[];
  /** The events between the previous frame and this one. */
  readonly e?: readonly ReplayEvent[];
  /** The render flags, when they changed. */
  readonly f?: number;
  /** Set when a skin in use was still loading in the recorded game, which the replay draws loaded. */
  readonly l?: 1;
  /**
   * Every `Math.random` draw the game made from this frame's start to the next frame's, the events between them
   * included, in order.
   */
  readonly r?: readonly ReplayNumber[];
  /** A check, every {@link REPLAY_CHECK_INTERVAL_FRAMES} frames after the frame ran: unit count, player x and y. */
  readonly s?: readonly [number, ReplayNumber, ReplayNumber];
  /** The game clock's time the frame ran at. */
  readonly t: ReplayNumber;
  /** The viewport, when it changed. */
  readonly v?: readonly [number, number, number];
}

export interface ReplayHeader {
  /** `game.best`, the best score the run started with. */
  readonly best: null | number;
  /** The replay and the moment the run was taken over from, or `null` for a run played from its start. */
  readonly branch: null | RunBranch;
  readonly build: number;
  /** The commit the page was built from, or `null` outside a checkout. A replay is exact on the same build only. */
  readonly commit: null | string;
  /** The game's config as the run started. */
  readonly config: Config;
  readonly enemies: EnemySettings;
  /** The render flags at the start ({@link REPLAY_FLAG_VISIBLE} and the rest). */
  readonly flags: number;
  readonly format: typeof REPLAY_FORMAT;
  readonly language: LanguageStrings;
  readonly leaderboard: ReplayLeaderboard;
  /** Who started the game: `human`, or the demo pilot's mode. */
  readonly pilot: string;
  /** Whether the run is a practice run, whose `Practice` the replay begins again on the start state. */
  readonly practice: boolean;
  /** The scheme cycler's index, which lives outside the game state. */
  readonly schemeIndex: number;
  /** The game the first frame starts from: a save payload (`save-format.ts`) that keeps the particles. */
  readonly start: string;
  /** When the run started, ISO 8601 UTC. */
  readonly startedAt: string;
  readonly version: number;
  readonly viewport: ReplayViewport;
}

/** A canvas's RGBA pixels, gzipped and base64-encoded. */
export interface ReplayImage {
  readonly data: string;
  readonly height: number;
  readonly width: number;
}

/** The render's cached leaderboard at the start (`game-render.ts`), which the first frames may still draw. */
export interface ReplayLeaderboard {
  readonly fitDrawn: boolean | null;
  /** The cached rows' pixels, or `null` when there was no cache yet. */
  readonly image: null | ReplayImage;
}

const BASE64_CHUNK = 0x8000;
/** The first frame's line number: the header is line 1. */
const FIRST_FRAME_LINE = 2;

/** How often a frame carries {@link ReplayFrame.s}. */
export const REPLAY_CHECK_INTERVAL_FRAMES = 60;

export interface ParsedReplay {
  readonly frames: readonly ReplayFrame[];
  readonly header: ReplayHeader;
}

/**
 * Refuses a log another build recorded: it can draw differently or play the same input another way.
 *
 * @param header - The log's header.
 * @param commit - The commit this page was built from, or `null` outside a checkout.
 */
export function assertSameBuild(header: ReplayHeader, commit: null | string): void {
  if (header.commit !== null && commit !== null && header.commit !== commit) {
    throw new Error(`This replay log was recorded by build ${header.commit}; this page is build ${commit}, and replays only its own logs`);
  }
}

/**
 * Reads bytes {@link gzipToBase64} encoded.
 *
 * @param text - The text.
 * @returns The bytes.
 */
export async function base64ToGunzip(text: string): Promise<Uint8Array<ArrayBuffer>> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

/**
 * Reads a number {@link encodeReplayNumber} wrote.
 *
 * @param value - What the log holds.
 * @returns The number.
 */
export function decodeReplayNumber(value: ReplayNumber): number {
  return typeof value === 'number' ? value : Number(value);
}

/**
 * Says whether a page can replay a log, from the two builds' commits: the words a player sees before a log from
 * another build is refused (see {@link assertSameBuild}).
 *
 * @param logCommit - The commit the log was recorded by, or `null` when that build was made outside a checkout.
 * @param pageCommit - The commit this page was built from, or `null` outside a checkout.
 * @returns `null` when the page replays the log, else why it does not.
 */
export function describeBuildMismatch(logCommit: null | string, pageCommit: null | string): null | string {
  if (logCommit === null || pageCommit === null || logCommit === pageCommit) {
    return null;
  }
  return `This log was recorded by build ${logCommit}, and this page is build ${pageCommit}. A replay is exact only on the build that recorded it, so it can only be played, or made into a video, by build ${logCommit}.`;
}

/**
 * Writes a number so that reading it back gives the same double.
 *
 * @param value - The number.
 * @returns What the log holds.
 */
export function encodeReplayNumber(value: number): ReplayNumber {
  if (Object.is(value, -0)) {
    return '-0';
  }
  if (Number.isFinite(value)) {
    return value;
  }
  if (Number.isNaN(value)) {
    return 'NaN';
  }
  return value > 0 ? 'Infinity' : '-Infinity';
}

/**
 * Gzips bytes and encodes them as base64.
 *
 * @param bytes - The bytes.
 * @returns The text.
 */
export async function gzipToBase64(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const zipped = new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
  let binary = '';
  for (let start = 0; start < zipped.length; start += BASE64_CHUNK) {
    binary += String.fromCharCode(...zipped.subarray(start, start + BASE64_CHUNK));
  }
  return btoa(binary);
}

/**
 * Reads a replay log.
 *
 * @param text - The JSONL text.
 * @returns The header and the frames.
 */
export function parseReplay(text: string): ParsedReplay {
  const lines = text.split('\n').filter((line: string) => line !== '');
  const [first, ...rest] = lines;
  if (first === undefined) {
    throw new Error('The replay log is empty');
  }
  const header: unknown = JSON.parse(first);
  if (!isReplayHeader(header)) {
    throw new Error('This is not a replay log');
  }
  assertFormatVersion(header);
  const frames = rest.map((line: string, index: number): ReplayFrame => {
    const frame: unknown = JSON.parse(line);
    if (!isReplayFrame(frame)) {
      throw new Error(`Line ${String(index + FIRST_FRAME_LINE)} of the replay log is not a frame`);
    }
    return frame;
  });
  return { frames, header };
}

/**
 * Reads only a replay log's first line, so a picked file is checked before the whole log is parsed.
 *
 * @param text - The JSONL text.
 * @returns The header.
 */
export function readReplayHeader(text: string): ReplayHeader {
  const end = text.indexOf('\n');
  const first = (end === -1 ? text : text.slice(0, end)).trim();
  if (first === '') {
    throw new Error('The replay log is empty');
  }
  let header: unknown;
  try {
    header = JSON.parse(first);
  } catch {
    throw new Error('This is not a replay log: its first line is not JSON');
  }
  if (!isReplayHeader(header)) {
    throw new Error('This is not a replay log');
  }
  assertFormatVersion(header);
  return header;
}

/**
 * Writes a replay log.
 *
 * @param header - The header.
 * @param frames - The frames.
 * @returns The JSONL text, one line each.
 */
export function serializeReplay(header: ReplayHeader, frames: readonly ReplayFrame[]): string {
  return `${[header, ...frames].map((line: ReplayFrame | ReplayHeader) => JSON.stringify(line)).join('\n')}\n`;
}

function assertFormatVersion(header: ReplayHeader): void {
  if (header.version === REPLAY_FORMAT_VERSION) {
    return;
  }
  // Another format is another build too, and the build is what a player can look for.
  const recordedBy = typeof header.commit === 'string' ? `, recorded by build ${header.commit}` : '';
  throw new Error(`This replay log has format ${String(header.version)}${recordedBy}; this page reads ${String(REPLAY_FORMAT_VERSION)}`);
}

function isReplayFrame(value: unknown): value is ReplayFrame {
  return typeof value === 'object' && value !== null && Reflect.has(value, 't');
}

function isReplayHeader(value: unknown): value is ReplayHeader {
  return typeof value === 'object' && value !== null && Reflect.get(value, 'format') === REPLAY_FORMAT && typeof Reflect.get(value, 'start') === 'string';
}
