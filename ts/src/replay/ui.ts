/**
 * @file
 *
 * The page side of the replay log: every run on the `game` route records one (`recorder.ts`) from the moment the run
 * starts, and keeps it in IndexedDB beside the run's stats log (`stats/store.ts`) when the tab is hidden and when the
 * run ends. The runs list downloads it, and renders the run's video from it on demand (`render.ts`).
 */

import {
  useEffect,
  useRef,
  useState
} from 'preact/hooks';

import type { AutopilotMode } from '../autopilot/driver.ts';
import type { GameApi } from '../game-api.ts';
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
import { renderReplayVideo } from './render.ts';

export interface ReplayLogState {
  /** Whether this page can render a video: it needs a secure page and a WebCodecs video encoder. */
  readonly canRender: boolean;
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
  readonly render: (id: string, settings: VideoSettings, onProgress: (done: number, total: number) => void) => Promise<null | RecordingRecord>;
  /** Starts the run's log: call it the moment the run has started, before its first frame. */
  readonly start: () => void;
}

/**
 * Records a replay log of every run on the `game` route, and lists the runs that have one.
 *
 * @param api - The game API.
 * @param route - The current route.
 * @param autopilotMode - The menu's demo mode, which says who starts a run.
 * @param runId - The current run's id (`runs/run-id.ts`), which the log is stored under.
 * @returns The hook's state.
 */
export function useReplayLog(api: GameApi | null, route: string, autopilotMode: AutopilotMode, runId: null | string): ReplayLogState {
  const recorderRef = useRef<null | ReplayRecorder>(null);
  const pilotRef = useRef('human');
  pilotRef.current = autopilotMode === 'off' ? 'human' : autopilotMode;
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
    recorderRef.current = api.createReplayRecorder(pilotRef.current);
  }

  async function download(id: string, startedAt: number): Promise<void> {
    const text = await readReplay(id);
    if (text !== null) {
      downloadBlob(new Blob([text], { type: 'application/x-ndjson' }), replayFileName(startedAt));
    }
  }

  async function render(id: string, settings: VideoSettings, onProgress: (done: number, total: number) => void): Promise<null | RecordingRecord> {
    if (!api) {
      throw new Error('the game has not started yet');
    }
    const text = await readReplay(id);
    if (text === null) {
      throw new Error('this run has no replay log');
    }
    return renderReplayVideo(api, text, { onProgress, runId: id, settings });
  }

  const canRender = window.isSecureContext && typeof VideoEncoder !== 'undefined';
  return { canRender, download, ids, refresh, render, start };
}
