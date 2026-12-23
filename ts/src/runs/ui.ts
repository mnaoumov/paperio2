/**
 * @file
 *
 * The menu's list of runs: one row per run with its recording (when one was taken) and its stats log, played,
 * downloaded, kept and deleted together, and a **Delete all** that spares the runs marked Keep. The row wraps its buttons
 * onto a line of their own rather than squeezing the run's start, at every width the menu can have. A run that has a replay
 * log can download it, and render its video from it (`replay/render.ts`), which then shows on the row like a take
 * recorded live. **Watch** opens the log in the replay player (`replay/viewer.ts`), and **Watch a game log** does so for
 * a log file. **Video from a game log** does the same for a log file from anywhere (a shared one, say): the video is
 * stored as a run of its own and downloaded. A render shows a progress bar with a **Cancel**.
 */

import type { VNode } from 'preact';

import { createElement } from 'preact';
import {
  useEffect,
  useRef,
  useState
} from 'preact/hooks';

import type { ReplayLogState } from '../replay/ui.ts';
import type { StatsGameRecord } from '../stats/store.ts';
import type { StatsLogState } from '../stats/ui.ts';
import type { RecordingRecord } from '../video/store.ts';
import type { VideoRecordingState } from '../video/ui.ts';
import type { RunBranch } from './branch.ts';
import type { RunGroup } from './group.ts';

import { formatDuration } from '../shared/duration.ts';
import { noop } from '../shared/noop.ts';
import {
  KEPT_STATS_GAMES,
  statsFileName
} from '../stats/store.ts';
import { recordingFileName } from '../video/export.ts';
import { AUTO_TAKES_KEPT } from '../video/retention.ts';
import {
  formatStartLabel,
  formatStartTooltip
} from '../video/start-label.ts';
import {
  CONFIRM_MILLISECONDS,
  downloadBlob,
  formatMegabytes,
  recordingFile
} from '../video/ui.ts';
import {
  groupRuns,
  isKeptRun,
  isRecordingRun,
  runsToDeleteAll
} from './group.ts';

export interface RunsListProps {
  readonly replay: ReplayLogState;
  readonly stats: StatsLogState;
  readonly video: VideoRecordingState;
}

/** A video being rendered from a replay log: a run's ({@link RenderProgress.id} is the run's id) or a file's. */
interface RenderProgress {
  readonly done: number;
  readonly id: string;
  readonly total: number;
}

const BYTES_PER_MEGABYTE = 1_048_576;
const MILLISECONDS_PER_SECOND = 1000;
/** Warn under the list once less than this is free. */
const LOW_STORAGE_MEGABYTES = 1000;
const LOW_STORAGE_BYTES = LOW_STORAGE_MEGABYTES * BYTES_PER_MEGABYTE;
const PERCENT = 100;
const PERCENT_DIGITS = 2;
const PREVIEW_Z_INDEX = 1500;
const THUMBNAIL_WIDTH = 80;
const THUMBNAIL_HEIGHT = 45;
const DELETE_ALL = 'all';
/** {@link RenderProgress.id} while a log file is rendered. */
const IMPORT_RENDER = 'import';
const OUTCOME_LABELS: Readonly<Record<StatsGameRecord['outcome'], string>> = { death: 'died', quit: 'left', win: 'won' };

const ROW_STYLE = {
  alignItems: 'center',
  background: 'rgba(0, 0, 0, 0.25)',
  borderRadius: '6px',
  display: 'flex',
  // The buttons move onto a line of their own when the run's text would otherwise be squeezed.
  flexWrap: 'wrap',
  gap: '4px 8px',
  margin: '4px 0',
  padding: '4px 8px',
  textAlign: 'left'
};
const THUMBNAIL_STYLE = {
  background: 'rgba(255, 255, 255, 0.08)',
  borderRadius: '4px',
  flexShrink: '0',
  height: `${String(THUMBNAIL_HEIGHT)}px`,
  objectFit: 'cover',
  width: `${String(THUMBNAIL_WIDTH)}px`
};
const INFO_STYLE = {
  display: 'flex',
  flex: '1 1 9em',
  flexDirection: 'column',
  // Never narrower than the run's start on one line, so it cannot wrap letter by letter.
  minWidth: 'min-content'
};
const DETAIL_STYLE = { fontSize: '13px', opacity: '0.85' };
const ACTIONS_STYLE = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '4px',
  justifyContent: 'flex-end',
  marginLeft: 'auto'
};
const SMALL_BUTTON_STYLE = {
  fontSize: '14px',
  margin: '0',
  padding: '4px 10px',
  whiteSpace: 'nowrap'
};

/**
 * The runs, each with its video and its stats log, and the storage they take.
 *
 * @param root0 - The props.
 * @param root0.replay - The replay logs' state.
 * @param root0.stats - The stats logs' state.
 * @param root0.video - The recorder's state.
 * @returns The list.
 */
export function RunsList({ replay, stats, video }: RunsListProps): VNode<unknown> {
  const runs = groupRuns(video.recordings, stats.games);
  const [preview, setPreview] = useState<null | string>(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState<null | string>(null);
  const [rendering, setRendering] = useState<null | RenderProgress>(null);
  const renderAbortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const watchInputRef = useRef<HTMLInputElement | null>(null);
  const [thumbnails, setThumbnails] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    const urls = new Map<string, string>();
    for (const record of video.recordings) {
      if (record.thumbnail) {
        urls.set(record.id, URL.createObjectURL(record.thumbnail));
      }
    }
    setThumbnails(urls);
    return (): void => {
      for (const url of urls.values()) {
        URL.revokeObjectURL(url);
      }
    };
  }, [video.recordings]);
  useEffect(() => {
    if (preview === null) {
      return undefined;
    }
    const url = preview;
    return (): void => {
      URL.revokeObjectURL(url);
    };
  }, [preview]);
  useEffect(() => {
    if (confirm === null) {
      return undefined;
    }
    const timer = window.setTimeout(() => {
      setConfirm(null);
    }, CONFIRM_MILLISECONDS);
    return (): void => {
      window.clearTimeout(timer);
    };
  }, [confirm]);

  function withFile(record: RecordingRecord, action: (blob: Blob) => void): void {
    setBusy(record.id);
    setError('');
    recordingFile(record, video.settings.audio).then(action, (exportError: unknown) => {
      setError(`The recording could not be exported: ${exportError instanceof Error ? exportError.message : String(exportError)}`);
    }).finally(() => {
      setBusy('');
    });
  }
  function play(record: RecordingRecord): void {
    withFile(record, (blob: Blob) => {
      setPreview(URL.createObjectURL(blob));
    });
  }
  function downloadVideo(record: RecordingRecord): void {
    withFile(record, (blob: Blob) => {
      downloadBlob(blob, recordingFileName(record.startedAt));
    });
  }
  async function removeRuns(removed: readonly RunGroup[]): Promise<void> {
    await video.remove(removed.flatMap((run: RunGroup) => run.recordings.map((record: RecordingRecord) => record.id)));
    await stats.remove(removed.flatMap((run: RunGroup) => run.stats ? [run.stats.id] : []));
    replay.refresh();
  }
  function runRender(id: string, start: (onProgress: (done: number, total: number) => void, signal: AbortSignal) => Promise<null | RecordingRecord>, then: (record: null | RecordingRecord) => void = noop): void {
    const controller = new AbortController();
    renderAbortRef.current = controller;
    setRendering({ done: 0, id, total: 0 });
    setError('');
    start((done: number, total: number) => {
      setRendering({ done, id, total });
    }, controller.signal).then((record: null | RecordingRecord) => {
      video.refresh();
      then(record);
    }, (renderError: unknown) => {
      if (!controller.signal.aborted) {
        setError(`The video could not be rendered: ${renderError instanceof Error ? renderError.message : String(renderError)}`);
      }
    }).finally(() => {
      renderAbortRef.current = null;
      setRendering(null);
    });
  }
  function renderVideo(run: RunGroup): void {
    runRender(run.id, async (onProgress, signal) => replay.render(run.id, video.settings, onProgress, signal));
  }
  function renderLogFile(file: File): void {
    runRender(IMPORT_RENDER, async (onProgress, signal) => replay.renderFile(await file.text(), video.settings, onProgress, signal), (record: null | RecordingRecord) => {
      if (record) {
        downloadVideo(record);
      }
    });
  }
  function watchLog(open: () => Promise<void>): void {
    setError('');
    open().catch((openError: unknown) => {
      setError(`The replay could not be opened: ${openError instanceof Error ? openError.message : String(openError)}`);
    });
  }
  function replayButtons(run: RunGroup): VNode<unknown>[] {
    if (!replay.ids.has(run.id)) {
      return [];
    }
    const buttons = [
      button('yellow run-watch', 'Watch', 'Watch the run in the replay player: seek to any moment, and play on from it yourself', () => {
        watchLog(async () => replay.watch(run.id));
      }, rendering !== null || busy !== ''),
      button('green run-replay', 'Replay', 'Download the replay log (JSONL): everything it takes to play the run again, frame for frame', () => {
        replay.download(run.id, run.startedAt).catch((downloadError: unknown) => {
          setError(`The replay log could not be read: ${downloadError instanceof Error ? downloadError.message : String(downloadError)}`);
        });
      })
    ];
    if (replay.canRender) {
      buttons.push(button('yellow run-render', renderLabel(rendering, run.id), 'Make the video from the replay log, with the size, frame rate and sound the Recordings panel sets', () => {
        renderVideo(run);
      }, rendering !== null || busy !== ''));
    }
    return buttons;
  }
  async function toggleKeep(run: RunGroup): Promise<void> {
    const keep = !isKeptRun(run);
    await video.setKeep(run.recordings.map((record: RecordingRecord) => record.id), keep);
    if (run.stats) {
      await stats.setKeep(run.stats.id, keep);
    }
  }
  function button(className: string, label: string, title: string, action: () => void, disabled = false): VNode<unknown> {
    return createElement('button', {
      class: className,
      disabled,
      onClick: action,
      style: SMALL_BUTTON_STYLE,
      title,
      type: 'button'
    }, label);
  }
  function videoButtons(record: RecordingRecord): VNode<unknown>[] {
    if (record.status === 'recording') {
      return [];
    }
    return [
      button('yellow run-play', busy === record.id ? '…' : 'Play', 'Play the video', () => {
        play(record);
      }, busy !== ''),
      button('green run-video', 'Video', 'Download the video (MP4)', () => {
        downloadVideo(record);
      }, busy !== '')
    ];
  }

  function renderRun(run: RunGroup): VNode<unknown> {
    const recording = isRecordingRun(run);
    const kept = isKeptRun(run);
    const started = formatStartTooltip(run.startedAt);
    const thumbnail = run.recordings.map((record: RecordingRecord) => thumbnails.get(record.id)).find((url: string | undefined) => url !== undefined);
    const single = run.recordings.length === 1 ? run.recordings[0] : undefined;
    const several = run.recordings.length > 1;
    return createElement(
      'div',
      { 'class': 'run-row', 'data-id': run.id, 'key': run.id, 'style': ROW_STYLE },
      thumbnail
        ? createElement('img', { alt: '', class: 'run-thumbnail', height: String(THUMBNAIL_HEIGHT), src: thumbnail, style: THUMBNAIL_STYLE, width: String(THUMBNAIL_WIDTH) })
        : createElement('span', { 'aria-hidden': 'true', 'class': 'run-thumbnail', 'style': THUMBNAIL_STYLE }),
      createElement(
        'span',
        { class: 'run-info', style: INFO_STYLE, title: started },
        createElement('span', { class: 'run-start', style: { whiteSpace: 'nowrap' } }, `${formatStartLabel(run.startedAt, Date.now())}${kept ? ' · kept' : ''}`),
        run.recordings.length === 0
          ? createElement('span', { class: 'run-video-details run-missing', style: DETAIL_STYLE }, 'No video')
          : run.recordings.map((record: RecordingRecord, index: number) =>
            createElement(
              'span',
              { 'class': 'run-video-details', 'data-recording': record.id, 'key': record.id, 'style': { ...DETAIL_STYLE, alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: '4px' } },
              `${several ? `Video ${String(index + 1)}` : 'Video'} ${videoText(record)}`,
              ...several ? videoButtons(record) : []
            )
          ),
        createElement(
          'span',
          { class: run.stats ? 'run-stats-details' : 'run-stats-details run-missing', style: DETAIL_STYLE },
          run.stats ? `Stats ${statsText(run.stats)}` : 'No stats log'
        ),
        run.stats?.branch && createElement('span', { class: 'run-branch', style: DETAIL_STYLE }, branchText(run.stats.branch))
      ),
      !recording && createElement(
        'span',
        { class: 'run-actions', style: ACTIONS_STYLE },
        button(`${kept ? 'green' : 'orange'} run-keep`, kept ? 'Kept' : 'Keep', kept ? 'Kept: Delete all and the automatic pruning leave it alone. Click to take the mark off.' : `Keep the video and the stats log: otherwise only the newest ${String(AUTO_TAKES_KEPT)} automatic videos and ${String(KEPT_STATS_GAMES)} stats logs stay, and Delete all removes it`, () => {
          toggleKeep(run).catch(noop);
        }),
        ...single ? videoButtons(single) : [],
        ...replayButtons(run),
        run.stats && button('green run-data', 'Data', 'Download the stats log (JSONL)', () => {
          if (run.stats) {
            downloadBlob(new Blob([run.stats.text], { type: 'application/x-ndjson' }), statsFileName(run.stats.startedAt));
          }
        }),
        createElement('button', {
          'aria-label': `Delete the run of ${started}: its video, its stats log and its replay log`,
          'class': 'orange run-delete',
          'onClick': () => {
            if (confirm === run.id) {
              setConfirm(null);
              removeRuns([run]).catch(noop);
            } else {
              setConfirm(run.id);
            }
          },
          'style': SMALL_BUTTON_STYLE,
          'title': 'Delete the video, the stats log and the replay log',
          'type': 'button'
        }, confirm === run.id ? 'Delete?' : '✕')
      )
    );
  }

  const deletable = runsToDeleteAll(runs);
  const keptCount = runs.filter(isKeptRun).length;
  const videoCount = video.recordings.length;
  const videoBytes = video.recordings.reduce((total: number, record: RecordingRecord) => total + record.bytes, 0);
  const free = video.estimate?.quota !== undefined && video.estimate.usage !== undefined ? video.estimate.quota - video.estimate.usage : null;
  const logs = stats.games;
  return createElement(
    'div',
    { id: 'runs', style: { marginTop: '12px' } },
    createElement('p', { style: { margin: '8px 0 4px' } }, 'Runs'),
    createElement(
      'p',
      { style: { fontSize: '13px', margin: '0 0 4px', opacity: '0.85' } },
      'Each run with its video, when one was recorded or rendered, its stats log (area over time, captures, kills, deaths and frame times, as JSONL) and its replay log, which plays the run again frame for frame: watch it, play on from any moment of it, or render its video.'
    ),
    error && createElement('p', { id: 'runs-error' }, error),
    rendering !== null && createElement(
      'div',
      { id: 'render-progress', style: { alignItems: 'center', display: 'flex', gap: '8px', justifyContent: 'center', margin: '4px 0' } },
      createElement('span', { style: DETAIL_STYLE }, rendering.id === IMPORT_RENDER ? 'Making the video from the log' : 'Rendering the video'),
      createElement('progress', { max: Math.max(rendering.total, 1), value: rendering.done }),
      createElement('span', { id: 'render-percent', style: DETAIL_STYLE }, renderPercent(rendering)),
      button('orange render-cancel', 'Cancel', 'Stop the render; nothing is kept', () => {
        renderAbortRef.current?.abort();
      })
    ),
    runs.map(renderRun),
    createElement(
      'p',
      { id: 'runs-storage', style: { fontSize: '13px', margin: '4px 0' } },
      `${String(runs.length)} run(s): ${String(videoCount)} video(s), ${formatMegabytes(videoBytes)}; ${String(logs.length)} stats log(s)`,
      free === null ? '' : ` · ${formatMegabytes(free)} free in this browser`,
      free !== null && free < LOW_STORAGE_BYTES ? ' · storage is low: download and delete some runs' : ''
    ),
    createElement(
      'div',
      { style: { display: 'flex', flexWrap: 'wrap', gap: '4px', justifyContent: 'center' } },
      deletable.length > 0 && createElement('button', {
        class: 'orange',
        id: 'runs-delete-all',
        onClick: () => {
          if (confirm === DELETE_ALL) {
            setConfirm(null);
            removeRuns(deletable).catch(noop);
          } else {
            setConfirm(DELETE_ALL);
          }
        },
        style: SMALL_BUTTON_STYLE,
        title: keptCount > 0 ? `Delete every run except the ${String(keptCount)} marked Keep` : 'Delete every run',
        type: 'button'
      }, deleteAllLabel(confirm === DELETE_ALL, deletable.length, keptCount)),
      logs.length > 1 && createElement('button', {
        class: 'green',
        id: 'runs-download-data',
        onClick: () => {
          const oldestFirst = [...logs].sort((a: StatsGameRecord, b: StatsGameRecord) => a.startedAt - b.startedAt);
          const newest = oldestFirst.at(-1)?.startedAt ?? Date.now();
          downloadBlob(new Blob([oldestFirst.map((game: StatsGameRecord) => game.text).join('')], { type: 'application/x-ndjson' }), statsFileName(newest).replace('paperio2-', 'paperio2-all-'));
        },
        style: SMALL_BUTTON_STYLE,
        title: 'Every stats log in one file, oldest first; each starts with its header line.',
        type: 'button'
      }, 'Download all data'),
      createElement('button', {
        class: 'yellow',
        disabled: rendering !== null || busy !== '',
        id: 'replay-open',
        onClick: () => {
          watchInputRef.current?.click();
        },
        style: SMALL_BUTTON_STYLE,
        title: 'Pick a replay log (.replay.jsonl) from this build and watch it in the replay player: seek to any moment, and play on from it yourself.',
        type: 'button'
      }, 'Watch a game log'),
      logFileInput('replay-open-file', (element: HTMLInputElement | null) => {
        watchInputRef.current = element;
      }, (file: File) => {
        watchLog(async () => {
          replay.watchFile(await file.text());
        });
      }),
      replay.canRender && createElement('button', {
        class: 'yellow',
        disabled: rendering !== null || busy !== '',
        id: 'replay-import',
        onClick: () => {
          fileInputRef.current?.click();
        },
        style: SMALL_BUTTON_STYLE,
        title: 'Pick a replay log (.replay.jsonl) from this build and make its video, with the size, frame rate and sound the Recordings panel sets. It is listed here and downloaded.',
        type: 'button'
      }, 'Video from a game log'),
      replay.canRender && logFileInput('replay-import-file', (element: HTMLInputElement | null) => {
        fileInputRef.current = element;
      }, renderLogFile)
    ),
    preview !== null && createElement(
      'div',
      {
        id: 'recording-preview',
        onClick: () => {
          setPreview(null);
        },
        style: {
          alignItems: 'center',
          background: 'rgba(0, 0, 0, 0.8)',
          display: 'flex',
          flexDirection: 'column',
          inset: '0',
          justifyContent: 'center',
          position: 'fixed',
          zIndex: PREVIEW_Z_INDEX
        }
      },
      createElement('video', {
        autoplay: true,
        controls: true,
        onClick: (event: MouseEvent) => {
          event.stopPropagation();
        },
        src: preview,
        style: { maxHeight: '80vh', maxWidth: '90vw' }
      }),
      createElement('button', { class: 'orange', style: { marginTop: '12px' }, type: 'button' }, 'Close')
    )
  );
}

function branchText(branch: RunBranch): string {
  return `Played on from the replay of ${formatStartLabel(Date.parse(branch.startedAt), Date.now())} at ${formatDuration(branch.seconds * MILLISECONDS_PER_SECOND)}`;
}

function deleteAllLabel(confirming: boolean, count: number, keptCount: number): string {
  if (confirming) {
    return `Delete ${String(count)} run(s)?`;
  }
  return keptCount > 0 ? 'Delete all except kept' : 'Delete all';
}

/**
 * The hidden file input a button opens.
 *
 * @param id - The input's id.
 * @param onElement - Told the input, for the button to click.
 * @param onFile - Told the picked file.
 * @returns The input.
 */
function logFileInput(id: string, onElement: (element: HTMLInputElement | null) => void, onFile: (file: File) => void): VNode<unknown> {
  return createElement('input', {
    accept: '.jsonl,.ndjson,application/x-ndjson,application/json,text/plain',
    id,
    onChange: (event: Event) => {
      const input = event.currentTarget;
      if (input instanceof HTMLInputElement) {
        const file = input.files?.[0];
        input.value = '';
        if (file) {
          onFile(file);
        }
      }
    },
    ref: (element: EventTarget | null) => {
      onElement(element instanceof HTMLInputElement ? element : null);
    },
    style: { display: 'none' },
    type: 'file'
  });
}

function renderLabel(rendering: null | RenderProgress, id: string): string {
  return rendering?.id === id ? renderPercent(rendering) : 'Render';
}

function renderPercent(rendering: RenderProgress): string {
  return rendering.total > 0 ? `${String(Math.floor(PERCENT * rendering.done / rendering.total))}%` : '…';
}

function statsText(game: StatsGameRecord): string {
  return `${game.pilot} · ${formatDuration(game.seconds * MILLISECONDS_PER_SECOND)} · ${game.percent.toFixed(PERCENT_DIGITS)}% · ${OUTCOME_LABELS[game.outcome]}`;
}

function videoText(record: RecordingRecord): string {
  const notes = [
    record.auto === true ? 'auto' : '',
    record.status === 'recovered' ? 'recovered' : '',
    record.status === 'recording' ? 'recording' : ''
  ].filter((note: string) => note !== '');
  return [formatDuration(record.durationMilliseconds), formatMegabytes(record.bytes), ...notes].join(' · ');
}
