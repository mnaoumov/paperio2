/**
 * @file
 *
 * The replay player: a full-screen page over the menu that plays a replay log like a video (`session.ts` does the
 * playing), with a seek bar, speeds from a quarter to eight times and steps of one frame, and **Play from here**, which
 * hands the moment on screen to the live game. It draws on a canvas of its own, at the recorded window's size, scaled
 * to fit this one.
 *
 * Each animation frame plays the recorded frames that fell due since the last one and draws only the last of them.
 * When this computer cannot keep up, the replay slows down rather than jump. A seek works in slices, so the page
 * keeps answering, and a new one takes the place of the one still running.
 */

import type { VNode } from 'preact';

import { createElement } from 'preact';
import {
  useEffect,
  useRef,
  useState
} from 'preact/hooks';

import type { GameApi } from '../game-api.ts';
import type {
  ReplaySession,
  ReplayTakeover
} from './session.ts';
import type { ReplayLogState } from './ui.ts';

import { formatDuration } from '../shared/duration.ts';
import { clamp } from '../shared/math-utils.ts';
import { frameAt } from './timeline.ts';

export interface ReplayControlProps {
  readonly api: GameApi | null;
  readonly onTakeOver: (takeover: ReplayTakeover) => void;
  readonly state: ReplayLogState;
}

export interface ReplayViewerProps {
  readonly api: GameApi;
  readonly onClose: () => void;
  /**
   * The player takes the game over: the live game goes on from this state.
   *
   * @param takeover - The state and what goes with it.
   */
  readonly onTakeOver: (takeover: ReplayTakeover) => void;
  /** The replay log. */
  readonly text: string;
}

/** What the controls show. */
interface ViewerState {
  readonly canTakeOver: boolean;
  readonly frame: number;
  readonly playing: boolean;
  readonly seeking: boolean;
}

/** The player's running state, which the animation frames read and the controls write. */
interface ViewerTransport {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by viewer.ts (ReplayViewer).
  lastTick: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by viewer.ts (ReplayViewer).
  playing: boolean;
  /** Where the replay is, in milliseconds of its time line. */
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by viewer.ts (ReplayViewer).
  position: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by viewer.ts (ReplayViewer).
  seeking: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by viewer.ts (ReplayViewer).
  session: null | ReplaySession;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by viewer.ts (ReplayViewer).
  speed: number;
}

// eslint-disable-next-line no-magic-numbers -- a list of choices.
export const REPLAY_SPEEDS: readonly number[] = [0.25, 0.5, 1, 2, 4, 8];
const HALF_DIVISOR = 2;
/** How long one animation frame may spend catching up while it plays. */
const PLAY_BUDGET_MILLISECONDS = 30;
/** How long one animation frame may spend on a seek. */
const SEEK_BUDGET_MILLISECONDS = 60;
/** The longest wall time one animation frame counts for, so a tab shown again does not jump. */
const LONGEST_TICK_MILLISECONDS = 250;
/** How far the left and right arrow keys go. */
const ARROW_SEEK_MILLISECONDS = 5000;
/** Above every control of the page, the joystick's included. */
const VIEWER_Z_INDEX = 2000;
const VIEWER_STYLE = {
  background: '#101418',
  color: '#ffffff',
  display: 'flex',
  flexDirection: 'column',
  fontFamily: '"PT Sans Caption", sans-serif',
  inset: '0',
  position: 'fixed',
  userSelect: 'none',
  zIndex: VIEWER_Z_INDEX
};
const STAGE_STYLE = { flex: '1 1 0', minHeight: '0', overflow: 'hidden', position: 'relative' };
const MESSAGE_STYLE = { left: '0', padding: '0 16px', position: 'absolute', right: '0', textAlign: 'center', top: '40%' };
const BAR_STYLE = { background: 'rgba(0, 0, 0, 0.6)', padding: '8px 12px' };
const ROW_STYLE = { alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: '6px', justifyContent: 'center', marginTop: '6px' };
const BUTTON_STYLE = { fontSize: '14px', margin: '0', padding: '6px 12px', whiteSpace: 'nowrap' };
const START_STATE: ViewerState = { canTakeOver: false, frame: 0, playing: false, seeking: false };

/**
 * The replay player while a replay is open, for the App.
 *
 * @param root0 - The props.
 * @param root0.api - The game API.
 * @param root0.onTakeOver - Hands the moment on screen to the live game.
 * @param root0.state - The replay logs' state, which says what is open.
 * @returns The player, or nothing.
 */
export function ReplayControl({ api, onTakeOver, state }: ReplayControlProps): null | VNode<unknown> {
  if (!api || state.viewing === null) {
    return null;
  }
  return createElement(ReplayViewer, { api, onClose: state.closeViewer, onTakeOver, text: state.viewing });
}

/**
 * The replay player.
 *
 * @param root0 - The props.
 * @param root0.api - The game API.
 * @param root0.onClose - Closes the player.
 * @param root0.onTakeOver - Hands the moment on screen to the live game.
 * @param root0.text - The replay log.
 * @returns The player.
 */
export function ReplayViewer({ api, onClose, onTakeOver, text }: ReplayViewerProps): VNode<unknown> {
  const stageRef = useRef<HTMLElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const transportRef = useRef<ViewerTransport>({ lastTick: 0, playing: false, position: 0, seeking: false, session: null, speed: 1 });
  const [state, setState] = useState(START_STATE);
  const [speed, setSpeedState] = useState(1);
  const [length, setLength] = useState(0);
  const [message, setMessage] = useState('Opening the replay…');
  const [isHandingOver, setIsHandingOver] = useState(false);
  const transport = transportRef.current;

  function publish(): void {
    const { playing, seeking, session } = transportRef.current;
    if (session) {
      setState({ canTakeOver: !seeking && session.canTakeOver, frame: session.frame, playing, seeking });
    }
  }

  function fail(error: unknown): void {
    transportRef.current.playing = false;
    transportRef.current.seeking = false;
    setMessage(error instanceof Error ? error.message : String(error));
    publish();
  }

  function goTo(frame: number): void {
    const { session } = transport;
    if (!session) {
      return;
    }
    const target = clamp(0, session.length - 1, frame);
    try {
      session.seekTo(target);
    } catch (error) {
      fail(error);
      return;
    }
    transport.position = session.elapsed[target] ?? 0;
    transport.seeking = true;
    setMessage('');
    publish();
  }

  function step(frames: number): void {
    const { session } = transport;
    if (session) {
      transport.playing = false;
      goTo((transport.seeking ? frameAt(session.elapsed, transport.position) : session.frame) + frames);
    }
  }

  function skip(milliseconds: number): void {
    const { session } = transport;
    if (session) {
      goTo(frameAt(session.elapsed, transport.position + milliseconds));
    }
  }

  function togglePlaying(): void {
    const { session } = transport;
    if (!session) {
      return;
    }
    transport.playing = !transport.playing;
    if (transport.playing && !transport.seeking && session.frame >= session.length - 1) {
      goTo(0);
    }
    publish();
  }

  function setSpeed(next: number): void {
    transport.speed = next;
    setSpeedState(next);
  }

  function takeOver(): void {
    const { session } = transport;
    if (!session?.canTakeOver || transport.seeking || isHandingOver) {
      return;
    }
    transport.playing = false;
    publish();
    setIsHandingOver(true);
    session.takeOver().then((takeover: ReplayTakeover) => {
      // Closed meanwhile: the player changed their mind.
      if (transport.session) {
        onTakeOver(takeover);
      }
    }, (error: unknown) => {
      setIsHandingOver(false);
      fail(error);
    });
  }

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return undefined;
    }
    let isClosed = false;
    let animationFrame = 0;
    const running = transportRef.current;

    function tick(): void {
      animationFrame = requestAnimationFrame(tick);
      const { session } = running;
      if (!session) {
        return;
      }
      const time = performance.now();
      const delta = Math.min(time - running.lastTick, LONGEST_TICK_MILLISECONDS);
      running.lastTick = time;
      if (!running.seeking && !running.playing) {
        return;
      }
      try {
        if (running.seeking) {
          running.seeking = !session.runTowards(SEEK_BUDGET_MILLISECONDS);
        } else {
          playOn(session, delta);
        }
      } catch (error) {
        fail(error);
        return;
      }
      fitCanvas(stageRef.current, canvas, session);
      publish();
    }

    function playOn(session: ReplaySession, delta: number): void {
      running.position += delta * running.speed;
      const due = frameAt(session.elapsed, running.position);
      if (due > session.frame) {
        session.seekTo(due);
        session.runTowards(PLAY_BUDGET_MILLISECONDS, true);
        if (session.frame < due) {
          running.position = session.elapsed[session.frame] ?? 0;
        }
      }
      if (session.frame >= session.length - 1) {
        running.playing = false;
      }
    }

    function handleResize(): void {
      if (running.session) {
        fitCanvas(stageRef.current, canvas, running.session);
      }
    }

    window.addEventListener('resize', handleResize, false);
    api.openReplay(text, { canvas, isSeekable: true }).then((session: ReplaySession) => {
      if (isClosed) {
        session.close();
        return;
      }
      if (session.length === 0) {
        session.close();
        setMessage('This replay log holds no frames');
        return;
      }
      running.session = session;
      running.lastTick = performance.now();
      running.playing = true;
      setLength(session.length);
      goTo(0);
      animationFrame = requestAnimationFrame(tick);
    }, (error: unknown) => {
      if (!isClosed) {
        fail(error);
      }
    });
    return (): void => {
      isClosed = true;
      cancelAnimationFrame(animationFrame);
      window.removeEventListener('resize', handleResize, false);
      running.session?.close();
      running.session = null;
    };
  }, [text]);

  const actionsRef = useRef({ onClose, skip, step, togglePlaying });
  actionsRef.current = { onClose, skip, step, togglePlaying };
  useEffect(() => {
    // Caught before the page's own shortcuts, which would switch the music or start a recording behind the player.
    function handleKeyDown(event: KeyboardEvent): void {
      event.stopImmediatePropagation();
      if (event.altKey || event.ctrlKey || event.metaKey) {
        return;
      }
      const isOnButton = event.target instanceof HTMLButtonElement;
      const actions = actionsRef.current;
      switch (event.code) {
        case 'ArrowLeft':
          actions.skip(-ARROW_SEEK_MILLISECONDS);
          break;
        case 'ArrowRight':
          actions.skip(ARROW_SEEK_MILLISECONDS);
          break;
        case 'Comma':
          actions.step(-1);
          break;
        case 'Escape':
          actions.onClose();
          break;
        case 'Period':
          actions.step(1);
          break;
        case 'Space':
          if (isOnButton) {
            // The focused button takes it.
            return;
          }
          actions.togglePlaying();
          break;
        default:
          return;
      }
      event.preventDefault();
    }
    window.addEventListener('keydown', handleKeyDown, true);
    return (): void => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, []);

  function button(id: string, className: string, label: string, title: string, action: () => void, disabled = false): VNode<unknown> {
    return createElement('button', {
      class: className,
      disabled,
      id,
      onClick: (event: MouseEvent) => {
        if (event.currentTarget instanceof HTMLElement) {
          event.currentTarget.blur();
        }
        action();
      },
      style: BUTTON_STYLE,
      title,
      type: 'button'
    }, label);
  }

  const { canTakeOver, frame, playing, seeking } = state;
  const isReady = length > 0;
  const elapsed = transport.session?.elapsed ?? [];
  const total = elapsed.at(-1) ?? 0;
  const shown = seeking ? transport.position : elapsed[Math.max(frame, 0)] ?? 0;
  return createElement(
    'div',
    { 'aria-label': 'Replay', 'id': 'replay-viewer', 'role': 'dialog', 'style': VIEWER_STYLE },
    createElement(
      'div',
      {
        id: 'replay-stage',
        onClick: togglePlaying,
        ref: (element: EventTarget | null) => {
          stageRef.current = element instanceof HTMLElement ? element : null;
        },
        style: STAGE_STYLE
      },
      createElement('canvas', {
        id: 'replay-view',
        ref: (element: EventTarget | null) => {
          canvasRef.current = element instanceof HTMLCanvasElement ? element : null;
        }
      }),
      message !== '' && createElement('p', { id: 'replay-message', style: MESSAGE_STYLE }, message)
    ),
    createElement(
      'div',
      { style: BAR_STYLE },
      createElement('input', {
        'aria-label': 'Position in the replay',
        'disabled': !isReady,
        'id': 'replay-seek',
        'max': String(Math.max(Math.round(total), 1)),
        'min': '0',
        'onInput': (event: Event) => {
          if (event.currentTarget instanceof HTMLInputElement && transport.session) {
            goTo(frameAt(transport.session.elapsed, event.currentTarget.valueAsNumber));
          }
        },
        'step': '1',
        'style': { boxSizing: 'border-box', display: 'block', margin: '0', width: '100%' },
        'type': 'range',
        'value': String(Math.round(shown))
      }),
      createElement(
        'div',
        { style: ROW_STYLE },
        createElement('span', { id: 'replay-time', style: { fontVariantNumeric: 'tabular-nums' } }, `${formatDuration(shown)} / ${formatDuration(total)}${seeking ? ' · seeking…' : ''}`),
        button('replay-back', 'yellow', '-1', 'One frame back (,)', () => {
          step(-1);
        }, !isReady),
        button('replay-play', 'yellow', playing ? '❚❚' : '▶', playing ? 'Pause (Space)' : 'Play (Space)', togglePlaying, !isReady),
        button('replay-forward', 'yellow', '+1', 'One frame forward (.)', () => {
          step(1);
        }, !isReady),
        ...REPLAY_SPEEDS.map((choice: number) =>
          createElement('button', {
            'aria-pressed': choice === speed,
            'class': `${choice === speed ? 'green' : 'yellow'} replay-speed`,
            'data-speed': String(choice),
            'key': String(choice),
            'onClick': (event: MouseEvent) => {
              if (event.currentTarget instanceof HTMLElement) {
                event.currentTarget.blur();
              }
              setSpeed(choice);
            },
            'style': BUTTON_STYLE,
            'title': `Play at ${String(choice)}x`,
            'type': 'button'
          }, `${String(choice)}x`)
        ),
        button('replay-take-over', 'green', isHandingOver ? '…' : 'Play from here', canTakeOver ? 'Take the game over at this moment. It opens paused, as a practice run.' : 'The player is not in play at this moment', takeOver, !canTakeOver || isHandingOver),
        button('replay-close', 'orange', 'Close', 'Close the replay (Esc)', onClose)
      )
    )
  );
}

/**
 * Scales the replay's canvas, which keeps the recorded window's size, to fit the stage.
 *
 * @param stage - The room there is.
 * @param canvas - The replay's canvas.
 * @param session - The replay.
 */
function fitCanvas(stage: HTMLElement | null, canvas: HTMLCanvasElement | null, session: ReplaySession): void {
  if (!stage || !canvas) {
    return;
  }
  const { height, width } = session.viewport;
  const scale = Math.min(stage.clientWidth / width, stage.clientHeight / height);
  const left = (stage.clientWidth - width * scale) / HALF_DIVISOR;
  const top = (stage.clientHeight - height * scale) / HALF_DIVISOR;
  canvas.style.transformOrigin = '0 0';
  canvas.style.transform = `translate(${String(left)}px, ${String(top)}px) scale(${String(scale)})`;
}
