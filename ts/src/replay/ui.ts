/**
 * @file
 *
 * The page side of the replay log: every run on the `game` route records one (`recorder.ts`) from the moment the run
 * starts, and keeps it in IndexedDB beside the run's stats log (`stats/store.ts`) when the tab is hidden and when the
 * run ends. The runs list downloads it, opens it in the replay player (`viewer.ts`), and renders the run's video from it on demand (`render.ts`). A log from
 * outside (a file someone shared) is rendered the same way after its header is checked (`renderFile`).
 */

import {
  useEffect,
  useRef,
  useState
} from 'preact/hooks';

import type { AutopilotMode } from '../autopilot/driver.ts';
import type { GameApi } from '../game-api.ts';
import type { RunBranch } from '../runs/branch.ts';
import type { VideoSettings } from '../video/recorder.ts';
import type { RecordingRecord } from '../video/store.ts';
import type { ReplayRecorder } from './recorder.ts';

import { noop } from '../shared/noop.ts';
import {
  listReplayIds,
  putReplay,
  readReplay,
  replayFileName
} from '../stats/store.ts';
import { downloadBlob } from '../video/ui.ts';
import {
  describeBuildMismatch,
  readReplayHeader
} from './format.ts';
import { renderReplayVideo } from './render.ts';

/** The run id prefix of a video made from a log file: such a run has no stats log and keeps no replay log. */
export const IMPORTED_RUN_PREFIX = 'import:';

/** Told the frames done and the frames in the log. */
export type RenderProgressListener = (done: number, total: number) => void;

export interface ReplayLogState {
  /** Whether this page can render a video: it needs a secure page and a WebCodecs video encoder. */
  readonly canRender: boolean;
  /** Closes the replay player. */
  readonly closeViewer: () => void;
  /** Downloads a run's replay log. */
  readonly download: (id: string, startedAt: number) => Promise<void>;
  /** The runs that have a replay log. */
  readonly ids: ReadonlySet<string>;
  /** Reads the list of logs again, after runs were deleted. */
  readonly refresh: () => void;
  /**
   * Renders a run's video from its log into a stored take.
   *
   * @param id - The run.
   * @param settings - The video's size, frame rate and sound.
   * @param onProgress - Told the frames done and the frames in the log.
   * @returns The take, or `null` when none was made.
   */
  readonly render: (id: string, settings: VideoSettings, onProgress: RenderProgressListener, signal?: AbortSignal) => Promise<null | RecordingRecord>;
  /**
   * Renders a replay log from a file into a stored take of a run of its own. A file that is not a replay log, has
   * another format, or was recorded by another build is refused with a message saying so.
   *
   * @param text - The file's text.
   * @param settings - The video's size, frame rate and sound.
   * @param onProgress - Told the frames done and the frames in the log.
   * @param signal - Cancels the render.
   * @returns The take, or `null` when none was made.
   */
  readonly renderFile: (text: string, settings: VideoSettings, onProgress: RenderProgressListener, signal?: AbortSignal) => Promise<null | RecordingRecord>;
  /** Starts the run's log: call it the moment the run has started, before its first frame. */
  readonly start: () => void;
  /** The replay log the player shows, or `null` while it is closed. */
  readonly viewing: null | string;
  /** Opens a run's replay in the player. */
  readonly watch: (id: string) => Promise<void>;
  /**
   * Opens a replay log from a file in the player. It is refused for the same reasons as by {@link renderFile}.
   *
   * @param text - The file's text.
   */
  readonly watchFile: (text: string) => void;
}

/**
 * Records a replay log of every run on the `game` route, and lists the runs that have one.
 *
 * @param api - The game API.
 * @param route - The current route.
 * @param autopilotMode - The menu's demo mode, which says who starts a run.
 * @param runId - The current run's id (`runs/run-id.ts`), which the log is stored under.
 * @param branch - The replay moment the current run was taken over from, or `null`.
 * @returns The hook's state.
 */
export function useReplayLog(api: GameApi | null, route: string, autopilotMode: AutopilotMode, runId: null | string, branch: null | RunBranch): ReplayLogState {
  const recorderRef = useRef<null | ReplayRecorder>(null);
  const pilotRef = useRef('human');
  pilotRef.current = autopilotMode === 'off' ? 'human' : autopilotMode;
  const branchRef = useRef<null | RunBranch>(null);
  branchRef.current = branch;
  const [viewing, setViewing] = useState<null | string>(null);
  const [ids, setIds] = useState<ReadonlySet<string>>(new Set());

  function refresh(): void {
    if (typeof indexedDB === 'undefined') {
      return;
    }
    listReplayIds().then(setIds, () => {
      // Blocked storage keeps nothing to list.
    });
  }

  useEffect(() => {
    if (route !== 'game') {
      refresh();
    }
  }, [route]);

  useEffect(() => {
    if (route !== 'game' || runId === null || typeof indexedDB === 'undefined') {
      return undefined;
    }
    const id = runId;
    function save(text: null | string, then: () => void = noop): void {
      if (text !== null) {
        // A full or blocked storage only means the log is not kept.
        putReplay(id, text).then(then, noop);
      }
    }
    function onVisibilityChange(): void {
      if (document.visibilityState === 'hidden') {
        recorderRef.current?.text().then((text: null | string) => {
          save(text);
        }, noop);
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
    return (): void => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      const recorder = recorderRef.current;
      recorderRef.current = null;
      recorder?.finish().then((text: null | string) => {
        save(text, refresh);
      }, noop);
    };
  }, [route]);

  function start(): void {
    if (!api) {
      return;
    }
    recorderRef.current?.finish().catch(noop);
    recorderRef.current = api.createReplayRecorder(pilotRef.current, branchRef.current);
  }

  async function download(id: string, startedAt: number): Promise<void> {
    const text = await readReplay(id);
    if (text !== null) {
      downloadBlob(new Blob([text], { type: 'application/x-ndjson' }), replayFileName(startedAt));
    }
  }

  function closeViewer(): void {
    setViewing(null);
  }

  async function watch(id: string): Promise<void> {
    const text = await readReplay(id);
    if (text === null) {
      throw new Error('this run has no replay log');
    }
    watchFile(text);
  }

  function watchFile(text: string): void {
    assertReplayable(text);
    setViewing(text);
  }

  async function render(id: string, settings: VideoSettings, onProgress: RenderProgressListener, signal?: AbortSignal): Promise<null | RecordingRecord> {
    if (!api) {
      throw new Error('the game has not started yet');
    }
    const text = await readReplay(id);
    if (text === null) {
      throw new Error('this run has no replay log');
    }
    return renderReplayVideo(api, text, { onProgress, runId: id, settings, ...signal ? { signal } : {} });
  }

  async function renderFile(text: string, settings: VideoSettings, onProgress: RenderProgressListener, signal?: AbortSignal): Promise<null | RecordingRecord> {
    if (!api) {
      throw new Error('the game has not started yet');
    }
    assertReplayable(text);
    return renderReplayVideo(api, text, { onProgress, runId: `${IMPORTED_RUN_PREFIX}${crypto.randomUUID()}`, settings, ...signal ? { signal } : {} });
  }

  const canRender = window.isSecureContext && typeof VideoEncoder !== 'undefined';
  return { canRender, closeViewer, download, ids, refresh, render, renderFile, start, viewing, watch, watchFile };
}

/**
 * Refuses a text that is not a replay log this build can play, with a message for the player.
 *
 * @param text - The text.
 */
function assertReplayable(text: string): void {
  const mismatch = describeBuildMismatch(readReplayHeader(text).commit, typeof BUILD_COMMIT === 'string' ? BUILD_COMMIT : null);
  if (mismatch !== null) {
    throw new Error(mismatch);
  }
}
