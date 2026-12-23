/* eslint-disable perfectionist/sort-modules -- engine declarations are kept in the original bundle's dependency order: an alphabetical module sort would reorder `extends` subclasses before their base classes (breaking class init at runtime) and split `no-magic-numbers` disable blocks. Per-line disables cannot be kept stable since perfectionist 5.12 pins each disabled node and re-sorts the rest around it. */
import type { VNode } from 'preact';

import {
  assertNonNullable,
  ensureNonNullable
} from '@mnaoumov/typescript-lib/type-guards';
import {
  createContext,
  createElement,
  Fragment
} from 'preact';
import {
  useContext,
  useEffect,
  useRef,
  useState
} from 'preact/hooks';

import type { GameAudioState } from './audio/ui.ts';
import type { AutopilotMode } from './autopilot/driver.ts';
import type { AutopilotState } from './autopilot/ui.ts';
import type { EnemyMenuState } from './enemy-menu.ts';
import type {
  Config,
  Game,
  GameResults
} from './engine.ts';
import type { GameApi } from './game-api.ts';
import type { GhostRaceState } from './ghost/ui.ts';
import type { Language } from './i18n.ts';
import type { ReplayTakeover } from './replay/session.ts';
import type { ReplayLogState } from './replay/ui.ts';
import type { RunBranch } from './runs/branch.ts';
import type { SaveSummary } from './save-format.ts';
import type { SkinSource } from './skins/skin.ts';
import type { GameSnapshot } from './snapshot.ts';
import type { StatsLogState } from './stats/ui.ts';
import type { VideoRecordingState } from './video/ui.ts';

import {
  AudioControl,
  AudioMenu,
  useGameAudio
} from './audio/ui.ts';
import {
  AutopilotHud,
  AutopilotMenu,
  useAutopilot
} from './autopilot/ui.ts';
import {
  EnemyMenu,
  useEnemySettings
} from './enemy-menu.ts';
import {
  GhostHud,
  RaceMenu,
  useGhostRace
} from './ghost/ui.ts';
import {
  findDefaultLanguage,
  list3
} from './i18n.ts';
import {
  readMinimapEnemies,
  writeMinimapEnemies
} from './minimap-enemies.ts';
import { Practice } from './practice.ts';
import {
  forgetRecordingMode,
  readRecordingAdditions,
  writeRecordingAdditions
} from './recording.ts';
import { useReplayLog } from './replay/ui.ts';
import { ReplayControl } from './replay/viewer.ts';
import { useRunId } from './runs/run-id.ts';
import { RunsList } from './runs/ui.ts';
import {
  deleteSave,
  listSaves,
  readSave,
  writeSave
} from './save-format.ts';
import { DAYS_IN_YEAR } from './scoring.ts';
import { formatDuration } from './shared/duration.ts';
import { noop } from './shared/noop.ts';
import {
  canCaptureSnapshot,
  captureSnapshot
} from './snapshot.ts';
import { useStatsLog } from './stats/ui.ts';
import {
  UpdateControl,
  useUpdateCheck
} from './update/ui.ts';
import {
  RecordControl,
  RecordingsPanel,
  useVideoRecording
} from './video/ui.ts';

export type Dispatch<T> = (action: ((prevState: T) => T) | T) => void;

export interface Ref<T> {
  readonly current: T;
}

export const LanguageContext = createContext<Language | undefined>(undefined);
export const TIP_ROTATION_INTERVAL_MS = 3000;
export const PERCENT_DECIMAL_PLACES = 2;
export interface TipsProps {
  readonly messages: string[];
}
export function Tips({
  messages
}: TipsProps): VNode<unknown> {
  const [tipIndex, setTipIndex] = useState(0);
  useEffect(() => {
    const intervalId = setInterval(() => {
      setTipIndex((previousIndex: number) => (previousIndex + 1) % messages.length);
    }, TIP_ROTATION_INTERVAL_MS);
    return (): void => {
      clearInterval(intervalId);
    };
  }, []);
  return createElement(
    'div',
    {
      class: 'tips'
    },
    createElement('div', {
      class: 'tip',
      key: tipIndex
    }, messages[tipIndex])
  );
}
export interface ConfigFormProps {
  readonly apply: (event: Event) => void;
  readonly config: Config | null | undefined;
}
export function ConfigForm({
  apply,
  config
}: ConfigFormProps): null | VNode<unknown> {
  if (!config) {
    return null;
  }
  return createElement(
    'form',
    {
      class: 'config',
      onSubmit: apply
    },
    Object.entries(config).map(([configKey, configValue]) =>
      createElement(
        'label',
        {
          style: 'color: white;'
        },
        configKey,
        '\xA0',
        createElement('input', {
          autocomplete: 'off',
          id: configKey,
          maxlength: '10',
          name: configKey,
          type: 'text',
          value: String(configValue)
        })
      )
    ),
    createElement('button', {
      class: 'yellow',
      id: 'apply',
      name: 'apply'
    }, 'Применить')
  );
}
export interface ConfigScreenProps {
  readonly api: GameApi | null;
  readonly setPreparing: Dispatch<boolean>;
  readonly setState: Dispatch<string>;
  readonly view: Ref<HTMLCanvasElement | null>;
}
export function ConfigScreen({
  api,
  setPreparing,
  setState,
  view
}: ConfigScreenProps): VNode<unknown> {
  const config = api?.game.config;
  function applyConfig(event: Event): void {
    event.preventDefault();
    assertNonNullable(api);
    assertNonNullable(config);
    Object.keys(config).forEach((configKey: string) => {
      const element = document.getElementById(configKey);
      if (element) {
        const parsedValue = parseFloat(element.value);
        config[configKey] = Number.isNaN(parsedValue) ? element.value : parsedValue;
      }
    });
    api.game.stopped = true;
    api.create(ensureNonNullable(view.current));
    setPreparing(true);
    api.prepare(() => {
      setPreparing(false);
    });
    setState('menu');
  }
  return createElement(
    'div',
    {
      class: 'uibox'
    },
    createElement(
      'div',
      {
        class: 'logo'
      },
      createElement('img', {
        src: 'assets/images/logo.png'
      })
    ),
    createElement(ConfigForm, {
      apply: applyConfig,
      config
    })
  );
}
export interface LanguageFooterProps {
  readonly setLanguage: Dispatch<Language | undefined>;
}
export function LanguageFooter({
  setLanguage
}: LanguageFooterProps): VNode<unknown> {
  const currentLanguage = useContext(LanguageContext);
  const languageItems = list3.map((language: Language, index: number) =>
    createElement('li', {
      class: language === currentLanguage ? 'active' : '',
      onClick: () => {
        setLanguage(list3[index]);
      }
    }, language.name.toUpperCase())
  );
  return createElement(
    'div',
    {
      id: 'footer'
    },
    createElement('ul', {
      id: 'lng'
    }, languageItems)
  );
}
export interface MenuScreenProps {
  readonly api: GameApi | null;
  readonly audio: GameAudioState;
  readonly autopilot: AutopilotState;
  readonly enemies: EnemyMenuState;
  readonly ghost: GhostRaceState;
  readonly loadSave: (id: string) => void;
  readonly menuMessage: string;
  readonly minimapEnemies: boolean;
  readonly nickName: string;
  readonly playable: boolean;
  readonly practiceMode: boolean;
  readonly preparing: boolean;
  readonly provider?: undefined;
  readonly recordingAdditions: boolean;
  readonly removeSave: (id: string) => void;
  readonly replay: ReplayLogState;
  readonly route: Dispatch<string>;
  readonly saves: readonly SaveSummary[];
  readonly setLanguage: Dispatch<Language | undefined>;
  readonly setMinimapEnemies: (minimapEnemies: boolean) => void;
  readonly setNickName: Dispatch<string>;
  readonly setPracticeMode: (practiceMode: boolean) => void;
  readonly setRecordingAdditions: (recordingAdditions: boolean) => void;
  readonly setState: Dispatch<string>;
  readonly skin: string;
  readonly skins: SkinSource[];
  readonly start: () => void;
  readonly stats: StatsLogState;
  readonly video: VideoRecordingState;
}
export function MenuScreen({
  api,
  audio,
  autopilot,
  enemies,
  ghost,
  loadSave,
  menuMessage,
  minimapEnemies,
  nickName,
  practiceMode,
  recordingAdditions,
  removeSave,
  replay,
  route,
  saves,
  setMinimapEnemies,
  setNickName,
  setPracticeMode,
  setRecordingAdditions,
  skin,
  start,
  stats,
  video
}: MenuScreenProps): VNode<unknown> {
  const {
    lng
  } = ensureNonNullable(useContext(LanguageContext));
  const isSupported = !!api;
  const [extrasOpen, setExtrasOpenState] = useState(readExtrasOpen);
  function setExtrasOpen(open: boolean): void {
    setExtrasOpenState(open);
    writeExtrasOpen(open);
  }
  const extrasSections = renderExtrasSections({
    audio,
    autopilot,
    enemies,
    ghost,
    loadSave,
    menuMessage,
    minimapEnemies,
    practiceMode,
    recordingAdditions,
    removeSave,
    replay,
    saves,
    setMinimapEnemies,
    setPracticeMode,
    setRecordingAdditions,
    stats,
    video
  });
  function handleNickNameInput(event: Event): void {
    setNickName((event.target as HTMLInputElement).value);
  }
  const canPlay = isSupported;
  function handlePlay(event: Event): void {
    event.preventDefault();
    if (canPlay) {
      start();
    }
  }
  useEffect(() => {
    if (window.ads?.showAds) {
      window.ads.showAds();
    }
  }, []);
  return createElement(
    Fragment,
    null,
    createElement('div', {
      id: 'left_side'
    }),
    createElement(
      'div',
      {
        class: 'uibox'
      },
      createElement(
        'div',
        {
          class: 'logo'
        },
        createElement('img', {
          src: 'assets/images/logo.png'
        })
      ),
      createElement(Tips, {
        messages: lng.messages
      }),
      createElement(
        'div',
        {
          class: 'play'
        },
        createElement('input', {
          autocomplete: 'off',
          id: 'nick',
          maxlength: '12',
          name: 'nick',
          oninput: handleNickNameInput,
          placeholder: lng.placeholderText,
          type: 'text',
          value: nickName
        }),
        createElement('button', {
          class: `yellow${canPlay ? '' : ' disabled'}`,
          id: 'play',
          name: 'play',
          onClick: handlePlay
        }, lng.btnPlay),
        createElement(
          'button',
          {
            class: 'orange noPadding',
            id: 'skins',
            name: 'skins',
            onClick: () => {
              route('skins');
            }
          },
          createElement('img', {
            height: '30',
            src: `assets/skins/select/${(skin || 'noskin').toLowerCase().replace(/\s+/g, '')}.png`,
            width: '30'
          })
        )
      ),
      !isSupported && createElement('p', {
        class: 'notsupported'
      }, lng.nosupport),
      isSupported && createElement(
        'div',
        {
          style: PRACTICE_PANEL_STYLE
        },
        createElement('button', {
          'aria-controls': 'extras-panel',
          'aria-expanded': extrasOpen,
          'class': extrasOpen ? 'green' : 'orange',
          'id': 'extras-toggle',
          'onClick': () => {
            setExtrasOpen(!extrasOpen);
          },
          'title': 'Everything this copy adds to the original game',
          'type': 'button'
        }, extrasOpen ? 'Extras ▴' : 'Extras ▾')
      ),
      isSupported && extrasOpen && createElement(
        'div',
        {
          id: 'extras-panel'
        },
        ...extrasSections
      )
    ),
    createElement('div', {
      id: 'right_side'
    })
  );
}
/** Where the menu remembers whether Extras is open, `open` or `closed`. */
export const EXTRAS_STORAGE_KEY = 'paperio2.extras';
export function readExtrasOpen(): boolean {
  try {
    return localStorage.getItem(EXTRAS_STORAGE_KEY) === 'open';
  } catch {
    return false;
  }
}
export function writeExtrasOpen(extrasOpen: boolean): void {
  try {
    localStorage.setItem(EXTRAS_STORAGE_KEY, extrasOpen ? 'open' : 'closed');
  } catch {
    // A blocked storage only means the choice is not remembered.
  }
}
interface ExtrasSectionsProps {
  readonly audio: GameAudioState;
  readonly autopilot: AutopilotState;
  readonly enemies: EnemyMenuState;
  readonly ghost: GhostRaceState;
  readonly loadSave: (id: string) => void;
  readonly menuMessage: string;
  readonly minimapEnemies: boolean;
  readonly practiceMode: boolean;
  readonly recordingAdditions: boolean;
  readonly removeSave: (id: string) => void;
  readonly replay: ReplayLogState;
  readonly saves: readonly SaveSummary[];
  readonly setMinimapEnemies: (minimapEnemies: boolean) => void;
  readonly setPracticeMode: (practiceMode: boolean) => void;
  readonly setRecordingAdditions: (recordingAdditions: boolean) => void;
  readonly stats: StatsLogState;
  readonly video: VideoRecordingState;
}
function renderExtrasSections({
  audio,
  autopilot,
  enemies,
  ghost,
  loadSave,
  menuMessage,
  minimapEnemies,
  practiceMode,
  recordingAdditions,
  removeSave,
  replay,
  saves,
  setMinimapEnemies,
  setPracticeMode,
  setRecordingAdditions,
  stats,
  video
}: ExtrasSectionsProps): VNode<unknown>[] {
  return [
    createElement(
      'div',
      {
        style: PRACTICE_PANEL_STYLE
      },
      createElement(AudioMenu, {
        state: audio
      })
    ),
    createElement(
      'div',
      {
        style: PRACTICE_PANEL_STYLE
      },
      createElement(AutopilotMenu, {
        state: autopilot
      }),
      createElement(EnemyMenu, {
        state: enemies
      }),
      createElement('button', {
        'aria-pressed': minimapEnemies,
        'class': minimapEnemies ? 'green' : 'orange',
        'id': 'minimap-enemies-toggle',
        'onClick': () => {
          setMinimapEnemies(!minimapEnemies);
        },
        'style': {
          marginTop: '4px'
        },
        'title': 'Off: the minimap shows only you, as in the original. On: it also shows every enemy\'s territory and head.',
        'type': 'button'
      }, `Enemies on minimap: ${minimapEnemies ? 'on' : 'off'}`)
    ),
    createElement(
      'div',
      {
        style: PRACTICE_PANEL_STYLE
      },
      createElement(RaceMenu, {
        state: ghost
      })
    ),
    createElement(PracticeMenu, {
      loadSave,
      menuMessage,
      practiceMode,
      recordingAdditions,
      removeSave,
      saves,
      setPracticeMode,
      setRecordingAdditions
    }),
    createElement(
      'div',
      {
        style: PRACTICE_PANEL_STYLE
      },
      createElement(RecordingsPanel, {
        state: video
      }),
      createElement(RunsList, {
        replay,
        stats,
        video
      })
    )
  ];
}
/** Where the menu's Practice toggle is remembered, `on` or `off`. */
export const PRACTICE_MODE_STORAGE_KEY = 'paperio2.practice';
const PRACTICE_PANEL_STYLE = {
  color: '#ffffff',
  fontFamily: '"PT Sans Caption", sans-serif',
  fontSize: '15px',
  margin: '12px auto 0',
  maxWidth: '420px',
  textAlign: 'center'
};
const SAVE_ROW_STYLE = {
  alignItems: 'center',
  background: 'rgba(0, 0, 0, 0.25)',
  borderRadius: '6px',
  display: 'flex',
  gap: '8px',
  justifyContent: 'space-between',
  margin: '4px 0',
  padding: '4px 8px'
};
const SMALL_BUTTON_STYLE = {
  fontSize: '14px',
  margin: '0',
  padding: '4px 10px'
};
export function readPracticeMode(): boolean {
  try {
    return localStorage.getItem(PRACTICE_MODE_STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}
export function writePracticeMode(practiceMode: boolean): void {
  try {
    localStorage.setItem(PRACTICE_MODE_STORAGE_KEY, practiceMode ? 'on' : 'off');
  } catch {
    // A blocked storage only means the toggle is not remembered.
  }
}
export interface PracticeMenuProps {
  readonly loadSave: (id: string) => void;
  readonly menuMessage: string;
  readonly practiceMode: boolean;
  readonly recordingAdditions: boolean;
  readonly removeSave: (id: string) => void;
  readonly saves: readonly SaveSummary[];
  readonly setPracticeMode: (practiceMode: boolean) => void;
  readonly setRecordingAdditions: (recordingAdditions: boolean) => void;
}
/**
 * The menu's Practice toggle, the "Additions in recordings" setting and its saved games. Practice mode turns on
 * checkpoints for the next run; a saved game always loads into a practice run.
 *
 * @param root0 - The props.
 * @param root0.loadSave - Starts a practice run from a save.
 * @param root0.menuMessage - A message to show, such as why a save did not load.
 * @param root0.practiceMode - Whether the next run is practice.
 * @param root0.recordingAdditions - Whether recordings keep the additions drawn on the canvas.
 * @param root0.removeSave - Deletes a save.
 * @param root0.saves - The saves, newest first.
 * @param root0.setPracticeMode - Turns practice mode on or off.
 * @param root0.setRecordingAdditions - Turns the "Additions in recordings" setting on or off.
 * @returns The panel.
 */
export function PracticeMenu({
  loadSave,
  menuMessage,
  practiceMode,
  recordingAdditions,
  removeSave,
  saves,
  setPracticeMode,
  setRecordingAdditions
}: PracticeMenuProps): VNode<unknown> {
  return createElement(
    'div',
    {
      id: 'practice-menu',
      style: PRACTICE_PANEL_STYLE
    },
    createElement('button', {
      'aria-pressed': practiceMode,
      'class': practiceMode ? 'green' : 'orange',
      'id': 'practice-toggle',
      'onClick': () => {
        setPracticeMode(!practiceMode);
      },
      'title': 'Checkpoints every 10 seconds, respawn at the latest on death. Practice runs do not count.',
      'type': 'button'
    }, `Practice mode: ${practiceMode ? 'on' : 'off'}`),
    ' ',
    createElement('button', {
      'aria-pressed': recordingAdditions,
      'class': recordingAdditions ? 'green' : 'orange',
      'id': 'recording-additions-toggle',
      'onClick': () => {
        setRecordingAdditions(!recordingAdditions);
      },
      'title': 'Off: in-game recordings show the camera as the original does. '
        + 'On: they keep the showcase view.',
      'type': 'button'
    }, `Additions in recordings: ${recordingAdditions ? 'on' : 'off'}`),
    menuMessage && createElement('p', {
      id: 'practice-message'
    }, menuMessage),
    saves.length > 0 && createElement(
      'div',
      {
        id: 'saved-games'
      },
      createElement('p', {
        style: {
          margin: '8px 0 4px'
        }
      }, 'Saved games'),
      saves.map((save: SaveSummary) =>
        createElement(
          'div',
          {
            key: save.id,
            style: SAVE_ROW_STYLE
          },
          createElement('span', {
            style: {
              overflow: 'hidden',
              textAlign: 'left',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap'
            },
            title: save.name
          }, `${save.name} (${formatDuration(save.playtime)})`),
          createElement(
            'span',
            {
              style: {
                display: 'flex',
                flexShrink: '0',
                gap: '4px'
              }
            },
            createElement('button', {
              class: 'yellow',
              onClick: () => {
                loadSave(save.id);
              },
              style: SMALL_BUTTON_STYLE,
              type: 'button'
            }, 'Load'),
            createElement('button', {
              'aria-label': `Delete ${save.name}`,
              'class': 'orange',
              'onClick': () => {
                removeSave(save.id);
              },
              'style': SMALL_BUTTON_STYLE,
              'type': 'button'
            }, '✕')
          )
        )
      )
    )
  );
}
export interface GameScreenProps {
  readonly api: GameApi | null;
  readonly bestScore: number;
  readonly lastPercent?: number;
  readonly nickName: string;
  /** Called the moment the run has started, before its first frame: the replay log starts here. */
  readonly onRunStarted: () => void;
  /** A saved game to start from, which makes the run practice. */
  readonly pendingLoad: GameSnapshot | null;
  readonly practiceMode: boolean;
  readonly route: Dispatch<string>;
  readonly setBestScore: Dispatch<number>;
  readonly setPendingLoad: Dispatch<GameSnapshot | null>;
  readonly setPractice: Dispatch<null | Practice>;
  readonly setPreparing: Dispatch<boolean>;
  readonly setResults: Dispatch<GameResults | null>;
  readonly skin: string;
  /** The replay moment {@link pendingLoad} comes from, or `null` for a saved game. */
  readonly takeover: null | ReplayTakeover;
}
export function GameScreen({
  api,
  bestScore,
  lastPercent,
  nickName,
  onRunStarted,
  pendingLoad,
  practiceMode,
  route,
  setBestScore,
  setPendingLoad,
  setPractice,
  setPreparing,
  setResults,
  skin,
  takeover
}: GameScreenProps): null {
  // Read while rendering: in an effect it would be looked up on whichever component rendered last.
  const { lng: gameLanguage } = ensureNonNullable(useContext(LanguageContext));
  useEffect(() => {
    function handleGameOver(results: GameResults): void {
      ensureNonNullable(api).game.practice = null;
      setPractice(null);
      if (results.newBest) {
        setBestScore(results.score);
      }
      setResults(results);
      route('results');
    }
    if (window.ads?.hideAds) {
      window.ads.hideAds();
    }
    ensureNonNullable(api).game.language = gameLanguage;
    let skin2 = skin;
    if (skin2 === 'default' || skin2 === 'No skin') {
      skin2 = '';
    }
    const startedApi = ensureNonNullable(api);
    startedApi.start(nickName, skin2, bestScore, handleGameOver, lastPercent, pendingLoad !== null || practiceMode);
    const { game } = startedApi;
    game.practice = null;
    if (pendingLoad || practiceMode) {
      if (pendingLoad) {
        if (takeover) {
          startedApi.setRunEnemySettings(takeover.enemies);
          game.schemesManager.current = takeover.schemeIndex;
        }
        startedApi.restoreSnapshot(pendingLoad);
        setPendingLoad(null);
      }
      const practice = new Practice(game);
      game.practice = practice;
      practice.begin();
      setPractice(practice);
    } else {
      setPractice(null);
    }
    if (takeover) {
      // The player looks at the moment first, and takes the game when ready: it is drawn once and waits.
      game.pause();
      game.renderer?.(game);
    }
    onRunStarted();
    const {
      dataLayer
    } = window;
    if (dataLayer) {
      dataLayer.push({
        event: 'levelStart',
        productKey: 'paper2IO',
        publisher: 'CONNECT2MEDIA'
      });
    }
    setPreparing(false);
    return (): void => {
      if (takeover) {
        startedApi.setRunEnemySettings(null);
      }
    };
  }, []);
  return null;
}
/** `KeyboardEvent.code` values that toggle the pause: layout-independent, so P works on a Russian layout too. */
export const PAUSE_KEY_CODES: readonly string[] = ['Escape', 'KeyP'];
export const PAUSE_Z_INDEX = 1000;
export interface PauseControlProps {
  readonly api: GameApi | null;
  /** Called after a save is written, so the menu lists it. */
  readonly onSaved: () => void;
  /** The practice run, whose Save and End buttons the paused overlay holds, or `null` outside practice mode. */
  readonly practice: null | Practice;
}
function keepFocusOnBody(event: Event): void {
  event.preventDefault();
}
/**
 * The pause button, the paused overlay and the Esc / P toggle. None of it may take keyboard focus: the engine
 * reads keys only when `event.target === document.body`, so a focused button would silently stop keyboard
 * steering, the same constraint the joystick toggle in `index.html` follows.
 *
 * In a practice run the paused overlay also holds the run's Save (K) and End buttons, which are kept off the in-game
 * panel.
 *
 * @param root0 - The props.
 * @param root0.api - The game API whose live game is paused.
 * @param root0.onSaved - Told when a save has been written.
 * @param root0.practice - The practice run, or `null` outside practice mode.
 * @returns The button, plus the overlay while paused.
 */
export function PauseControl({
  api,
  onSaved,
  practice
}: PauseControlProps): VNode<unknown> {
  const game = api?.game;
  const [paused, setPaused] = useState(game?.paused ?? false);
  const [practiceMessage, setPracticeMessage] = useState('');
  useEffect(() => {
    if (!game) {
      return undefined;
    }
    const currentGame: Game = game;
    function handlePauseChange(isPaused: boolean): void {
      setPaused(isPaused);
      setPracticeMessage('');
    }
    currentGame.onPauseChange = handlePauseChange;
    // A run taken over from a replay starts paused, possibly before this listener is there.
    setPaused(currentGame.paused);
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.repeat || !PAUSE_KEY_CODES.includes(event.code)) {
        return;
      }
      event.preventDefault();
      togglePause(currentGame);
    }
    window.addEventListener('keydown', handleKeyDown, false);
    return (): void => {
      window.removeEventListener('keydown', handleKeyDown, false);
      if (currentGame.onPauseChange === handlePauseChange) {
        currentGame.onPauseChange = null;
      }
    };
  }, [game]);
  function handleClick(event: MouseEvent): void {
    if (event.currentTarget instanceof HTMLElement) {
      event.currentTarget.blur();
    }
    if (game) {
      togglePause(game);
    }
  }
  function overlayButton(id: string, label: string, title: string, action: () => void): VNode<unknown> {
    return createElement('button', {
      id,
      onClick: (event: MouseEvent) => {
        // The overlay itself resumes on a click.
        event.stopPropagation();
        if (event.currentTarget instanceof HTMLElement) {
          event.currentTarget.blur();
        }
        action();
      },
      onMouseDown: keepFocusOnBody,
      onPointerDown: keepFocusOnBody,
      style: { ...PRACTICE_HUD_BUTTON_STYLE, fontSize: '16px', padding: '8px 14px' },
      tabIndex: -1,
      title,
      type: 'button'
    }, label);
  }
  const practiceInPlay = practice !== null && !practice.ended;
  return createElement(
    Fragment,
    null,
    paused && createElement(
      'div',
      {
        id: 'pause-overlay',
        onClick: handleClick,
        onMouseDown: keepFocusOnBody,
        onPointerDown: keepFocusOnBody,
        style: {
          alignItems: 'center',
          background: 'rgba(0, 0, 0, 0.45)',
          color: '#ffffff',
          cursor: 'pointer',
          display: 'flex',
          flexDirection: 'column',
          fontFamily: '"PT Sans Caption", sans-serif',
          inset: '0',
          justifyContent: 'center',
          position: 'fixed',
          textAlign: 'center',
          userSelect: 'none',
          zIndex: PAUSE_Z_INDEX
        }
      },
      createElement('div', {
        style: {
          fontSize: '48px',
          fontWeight: 'bold'
        }
      }, 'Paused'),
      createElement('div', {
        style: {
          fontSize: '18px',
          marginTop: '8px'
        }
      }, 'Press Esc or P, or tap to resume'),
      practiceInPlay && createElement(
        'div',
        {
          id: 'pause-practice',
          style: {
            display: 'flex',
            gap: '8px',
            marginTop: '16px'
          }
        },
        overlayButton('practice-save', 'Save game', 'Save the game (K)', () => {
          saveGame(practice, onSaved, setPracticeMessage);
        }),
        overlayButton('practice-end', 'End practice', 'End the practice run and see the results', () => {
          practice.end();
          // The death delay before the results runs on the game clock.
          game?.resume();
        })
      ),
      practiceInPlay && practiceMessage && createElement('div', {
        id: 'pause-practice-message',
        style: {
          fontSize: '16px',
          marginTop: '8px'
        }
      }, practiceMessage)
    ),
    createElement('button', {
      'aria-label': paused ? 'Resume' : 'Pause',
      'id': 'pause-button',
      'onClick': handleClick,
      'onMouseDown': keepFocusOnBody,
      'onPointerDown': keepFocusOnBody,
      'style': {
        background: 'rgba(0, 0, 0, 0.35)',
        border: '2px solid rgba(255, 255, 255, 0.8)',
        borderRadius: '50%',
        color: '#ffffff',
        cursor: 'pointer',
        fontSize: '18px',
        height: '44px',
        left: '50%',
        lineHeight: '1',
        padding: '0',
        position: 'fixed',
        top: '12px',
        transform: 'translateX(-50%)',
        width: '44px',
        zIndex: PAUSE_Z_INDEX + 1
      },
      'tabIndex': -1,
      'title': paused ? 'Resume (Esc / P)' : 'Pause (Esc / P)',
      'type': 'button'
    }, paused ? '▶' : '❚❚')
  );
}
function togglePause(game: Game): void {
  if (!game.pause()) {
    game.resume();
  }
}
/** `KeyboardEvent.code` values of the practice keys, none of which the engine steers on. */
export const PRACTICE_KEY_ADD = 'KeyZ';
export const PRACTICE_KEY_REMOVE = 'KeyX';
export const PRACTICE_KEY_SAVE = 'KeyK';
export const PRACTICE_MESSAGE_MILLISECONDS = 3000;
const PRACTICE_HUD_BUTTON_STYLE = {
  background: 'rgba(0, 0, 0, 0.35)',
  border: '2px solid rgba(255, 255, 255, 0.8)',
  borderRadius: '8px',
  color: '#ffffff',
  cursor: 'pointer',
  fontSize: '14px',
  lineHeight: '1',
  padding: '6px 8px'
};
export interface PracticeControlProps {
  /** The sound, which plays the checkpoint clicks. */
  readonly audio: GameAudioState['audio'];
  /** Called after a save is written, so the menu lists it. */
  readonly onSaved: () => void;
  readonly practice: null | Practice;
}
/**
 * The practice run's controls, the Geometry Dash way: two buttons, Set checkpoint (Z) and Remove latest (X). A death
 * respawns at the latest checkpoint, so there is no list to pick from. K saves the game; the Save and End buttons are
 * on the paused overlay. Like the pause button, none of it may take keyboard focus, since the engine reads keys only
 * from `document.body`.
 *
 * @param root0 - The props.
 * @param root0.audio - The sound, which plays the checkpoint clicks.
 * @param root0.onSaved - Told when a save has been written.
 * @param root0.practice - The practice run, or `null` outside practice mode.
 * @returns The controls, or nothing outside practice mode.
 */
export function PracticeControl({
  audio,
  onSaved,
  practice
}: PracticeControlProps): null | VNode<unknown> {
  const [, setVersion] = useState(0);
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (!practice) {
      return undefined;
    }
    const currentPractice: Practice = practice;
    let messageTimer: number | undefined;
    function showMessage(text: string): void {
      setMessage(text);
      clearTimeout(messageTimer);
      messageTimer = setTimeout(() => {
        setMessage('');
      }, PRACTICE_MESSAGE_MILLISECONDS);
    }
    currentPractice.onChange = (): void => {
      setVersion((version: number) => version + 1);
    };
    currentPractice.onMessage = showMessage;
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.repeat || event.target instanceof HTMLInputElement) {
        return;
      }
      switch (event.code) {
        case PRACTICE_KEY_ADD:
          addCheckpoint(currentPractice, audio);
          break;
        case PRACTICE_KEY_REMOVE:
          removeCheckpoint(currentPractice, audio);
          break;
        case PRACTICE_KEY_SAVE:
          saveGame(currentPractice, onSaved, showMessage);
          break;
        default:
          return;
      }
      event.preventDefault();
    }
    window.addEventListener('keydown', handleKeyDown, false);
    return (): void => {
      window.removeEventListener('keydown', handleKeyDown, false);
      clearTimeout(messageTimer);
      if (currentPractice.onChange) {
        currentPractice.onChange = null;
      }
      currentPractice.onMessage = null;
    };
  }, [practice, audio]);
  if (!practice) {
    return null;
  }
  const currentPractice = practice;
  function hudButton(id: string, label: string, title: string, action: () => void): VNode<unknown> {
    return createElement('button', {
      id,
      onClick: (event: MouseEvent) => {
        if (event.currentTarget instanceof HTMLElement) {
          event.currentTarget.blur();
        }
        action();
      },
      onMouseDown: keepFocusOnBody,
      onPointerDown: keepFocusOnBody,
      style: PRACTICE_HUD_BUTTON_STYLE,
      tabIndex: -1,
      title,
      type: 'button'
    }, label);
  }
  return createElement(
    'div',
    {
      id: 'practice-hud',
      onMouseDown: keepFocusOnBody,
      onPointerDown: keepFocusOnBody,
      style: {
        background: 'rgba(0, 0, 0, 0.5)',
        borderRadius: '8px',
        color: '#ffffff',
        display: 'flex',
        flexDirection: 'column',
        fontFamily: '"PT Sans Caption", sans-serif',
        fontSize: '13px',
        gap: '6px',
        left: '8px',
        maxWidth: '220px',
        padding: '8px',
        position: 'fixed',
        textShadow: '0 1px 2px rgba(0, 0, 0, 0.8)',
        top: '50%',
        transform: 'translateY(-50%)',
        userSelect: 'none',
        zIndex: PAUSE_Z_INDEX - 1
      }
    },
    createElement('div', {
      style: {
        fontWeight: 'bold'
      }
    }, 'Practice'),
    hudButton('practice-add', '⚑ Set checkpoint', 'Set a checkpoint (Z)', () => {
      addCheckpoint(currentPractice, audio);
    }),
    hudButton('practice-remove', '✕ Remove latest', 'Remove the latest checkpoint (X)', () => {
      removeCheckpoint(currentPractice, audio);
    }),
    currentPractice.respawnPending && createElement('div', {
      id: 'practice-status'
    }, 'Respawning at the latest checkpoint…'),
    message && createElement('div', {
      id: 'practice-message'
    }, message)
  );
}
function addCheckpoint(practice: Practice, audio: GameAudioState['audio']): void {
  if (practice.add()) {
    audio.onCheckpointSet();
  } else {
    practice.onMessage?.(practice.game.preparing() ? 'No checkpoint while the game is still starting' : 'No checkpoint while the player is out of play');
  }
}
function removeCheckpoint(practice: Practice, audio: GameAudioState['audio']): void {
  if (practice.removeLatest()) {
    audio.onCheckpointRemoved();
  }
}
function saveGame(practice: Practice, onSaved: () => void, report: (text: string) => void, done: () => void = noop): void {
  const { game } = practice;
  const latest = practice.checkpoints[practice.checkpoints.length - 1];
  const player = game.player;
  const inPlay = player !== null && game.units.includes(player);
  const captured = inPlay && canCaptureSnapshot(game) ? captureSnapshot(game) : null;
  // A save cannot hold a pending game timer, so a capture that has one falls back to the latest checkpoint.
  const snapshot = captured?.timers.length === 0 ? captured : latest?.snapshot;
  if (!snapshot) {
    report('Nothing to save yet');
    done();
    return;
  }
  const percent = ((player?.percent ?? 0) * PERCENT_DISPLAY_SCALE).toFixed(PERCENT_DECIMAL_PLACES);
  const name = `${player?.name ?? 'Player'} · ${percent}% · ${new Date().toLocaleString()}`;
  writeSave(game, snapshot, name).then(() => {
    report('Saved');
    onSaved();
    done();
  }, (error: unknown) => {
    report(error instanceof Error ? error.message : String(error));
    done();
  });
}
const PERCENT_DISPLAY_SCALE = 100;
export interface ResultsScreenProps {
  readonly bestScore: number;
  readonly country?: undefined;
  readonly provider?: undefined;
  readonly results: GameResults;
  readonly route: Dispatch<string>;
  readonly start: () => void;
}
export function ResultsScreen({
  bestScore,
  results,
  route
}: ResultsScreenProps): VNode<unknown> {
  function goToMenu(): void {
    route('menu');
  }
  const {
    lng
  } = ensureNonNullable(useContext(LanguageContext));
  const {
    dataLayer
  } = window;
  if (dataLayer) {
    dataLayer.push({
      event: 'levelCompletion',
      productKey: 'paper2IO',
      publisher: 'CONNECT2MEDIA'
    });
  }
  useEffect(() => {
    if (window.ads?.showAds) {
      window.ads.showAds();
    }
  }, []);
  return createElement(
    Fragment,
    null,
    createElement('div', {
      id: 'left_side'
    }),
    createElement(
      'div',
      {
        class: 'uibox'
      },
      createElement(
        'div',
        {
          class: 'logo'
        },
        createElement('img', {
          src: 'assets/images/logo.png'
        })
      ),
      createElement(
        'div',
        {
          class: 'nav'
        },
        createElement('button', {
          class: 'yellow slider-5',
          id: 'menu',
          onClick: goToMenu
        }, lng.btnContinue)
      ),
      results.practice && createElement('p', {
        id: 'practice-results',
        style: {
          color: '#ffffff',
          fontFamily: '"PT Sans Caption", sans-serif',
          textAlign: 'center'
        }
      }, 'Practice run: it does not count toward your best score.'),
      createElement(
        'div',
        {
          class: 'resultbox'
        },
        createElement(
          'div',
          {
            class: 'results'
          },
          createElement(
            'div',
            {
              class: 'left'
            },
            createElement(
              'div',
              {
                class: 'slider-1'
              },
              lng.yourScore,
              ':'
            ),
            createElement(
              'div',
              {
                class: 'slider-2'
              },
              results.newBest && createElement(
                'span',
                {
                  class: 'newScore'
                },
                lng.newText,
                ' '
              ),
              lng.bestScore,
              ':'
            ),
            createElement(
              'div',
              {
                class: 'slider-3'
              },
              lng.timePlayed,
              ':'
            ),
            createElement(
              'div',
              {
                class: 'slider-4'
              },
              lng.playersKilled,
              ':'
            )
          ),
          createElement(
            'div',
            {
              class: 'right'
            },
            createElement('div', {
              class: 'slider-1'
            }, `${results.score.toFixed(PERCENT_DECIMAL_PLACES)}%`),
            createElement('div', {
              class: 'slider-2'
            }, `${bestScore.toFixed(PERCENT_DECIMAL_PLACES)}%`),
            createElement('div', {
              class: 'slider-3'
            }, formatDuration(results.time, { padMinutes: true })),
            createElement('div', {
              class: 'slider-4'
            }, results.kills)
          )
        )
      ),
      createElement('div', {
        id: 'yandex_rtb'
      })
    ),
    createElement('div', {
      id: 'right_side'
    })
  );
}
export interface SkinPreviewProps {
  readonly name: string;
}
export function SkinPreview({
  name
}: SkinPreviewProps): VNode<unknown> {
  return createElement(
    'div',
    {
      class: 'skin'
    },
    createElement(
      'div',
      {
        class: 'skin-view'
      },
      createElement('h3', null, name),
      createElement('img', {
        src: `assets/skins/select/${name.toLowerCase().replace(/\s+/g, '')}.png`
      })
    )
  );
}
export interface SkinCarouselProps {
  readonly menu: () => void;
  readonly setSkin: Dispatch<string>;
  readonly skin: string;
  readonly skins: SkinSource[];
}
export function SkinCarousel({
  menu,
  setSkin,
  skin,
  skins
}: SkinCarouselProps): VNode<unknown> {
  const {
    lng
  } = ensureNonNullable(useContext(LanguageContext));
  const currentSkinIndex = skins.findIndex((skinSource: SkinSource) => skinSource.name === skin);
  const [skinIndex, setSkinIndex] = useState(currentSkinIndex > 0 ? currentSkinIndex : 0);
  function selectSkin(index: number): void {
    if (index >= 0 && index < skins.length) {
      setSkinIndex(index);
      setSkin(ensureNonNullable(skins[index]).name);
    }
  }
  return createElement(
    'div',
    {
      class: 'skinbox'
    },
    createElement(
      'div',
      {
        class: 'skins-container'
      },
      createElement('button', {
        class: 'orange',
        name: 'left',
        onClick: () => {
          selectSkin(skinIndex - 1);
        }
      }, '<'),
      createElement(SkinPreview, {
        name: ensureNonNullable(skins[skinIndex]).name
      }),
      createElement('button', {
        class: 'orange',
        name: 'right',
        onClick: () => {
          selectSkin(skinIndex + 1);
        }
      }, '>')
    ),
    createElement(
      'div',
      {
        class: 'nav'
      },
      createElement('button', {
        class: 'green',
        onClick: menu
      }, lng.btnSelect)
    )
  );
}
export interface SkinsScreenProps {
  readonly route: Dispatch<string>;
  readonly setSkin: Dispatch<string>;
  readonly skin: string;
  readonly skins: SkinSource[];
}
export function SkinsScreen({
  route,
  setSkin,
  skin,
  skins
}: SkinsScreenProps): VNode<unknown> {
  function goToMenu(): void {
    route('menu');
  }
  useEffect(() => {
    const element = document.getElementById('paperio-site_multisize');
    if (element) {
      element.style.display = 'none';
    }
  }, []);
  return createElement(
    Fragment,
    null,
    createElement('div', {
      id: 'left_side'
    }),
    createElement(
      'div',
      {
        class: 'uibox'
      },
      createElement(
        'div',
        {
          class: 'logo'
        },
        createElement('img', {
          src: 'assets/images/logo.png'
        })
      ),
      createElement(SkinCarousel, {
        menu: goToMenu,
        setSkin,
        skin,
        skins: [{
          name: 'No skin'
        }].concat(skins)
      })
    ),
    createElement('div', {
      id: 'right_side'
    })
  );
}
export interface StoredGameData {
  readonly bestScore?: number;
  readonly nickName?: string;
  readonly skin?: string;
}
export interface StorageSetOptions {
  readonly expires: number;
}
export interface StorageApi {
  readonly getJSON: (key: string) => null | StoredGameData;
  readonly set: (key: string, value: StoredGameData, options: StorageSetOptions) => void;
}
interface RunStart {
  readonly branch: null | RunBranch;
  readonly pilotMode: AutopilotMode;
}
export interface AppProps {
  readonly ads?: undefined;
  readonly api: GameApi | null;
  readonly mode?: string;
  readonly provider?: undefined;
  readonly skins: SkinSource[];
  readonly storage: StorageApi;
}
/**
 * Says who starts a run and what it goes on from, for its logs: a run taken over from a replay is the player's own,
 * whatever the menu's demo mode.
 *
 * @param takeover - The replay moment the run was taken over from, or `null`.
 * @param mode - The menu's demo mode.
 * @returns The run's branch and the demo mode that applies to it.
 */
function describeRunStart(takeover: null | ReplayTakeover, mode: AutopilotMode): RunStart {
  return takeover ? { branch: takeover.branch, pilotMode: 'off' } : { branch: null, pilotMode: mode };
}
export function App({
  api,
  provider,
  skins,
  storage
}: AppProps): VNode<unknown> {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [playable, setPlayable] = useState(false);
  const [route, setRoute] = useState('menu');
  const [preparing, setPreparing] = useState(true);
  const [language, setLanguage] = useState(findDefaultLanguage());
  const [results, setResults] = useState<GameResults | null>(null);
  const storageKey = 'paper.io.storage';
  const storedData = storage.getJSON(storageKey) ?? {};
  const [nickName, setNickName] = useState(storedData.nickName ?? '');
  const [bestScore, setBestScore] = useState(storedData.bestScore ?? 0);
  const [skin, setSkin] = useState(storedData.skin ?? '');
  const [practiceMode, setPracticeModeState] = useState(readPracticeMode);
  const [practice, setPractice] = useState<null | Practice>(null);
  const [pendingLoad, setPendingLoad] = useState<GameSnapshot | null>(null);
  const [saves, setSaves] = useState<readonly SaveSummary[]>(listSaves);
  const [menuMessage, setMenuMessage] = useState('');
  /** The replay moment the current run was taken over from; it stays until the next run starts. */
  const [takeover, setTakeover] = useState<null | ReplayTakeover>(null);
  const runId = useRunId(route);
  const video = useVideoRecording(api, route, runId);
  const sound = useGameAudio(api, route);
  const autopilot = useAutopilot(api, route, start, takeover !== null);
  const { branch, pilotMode } = describeRunStart(takeover, autopilot.mode);
  const enemies = useEnemySettings(api);
  const ghost = useGhostRace(api, route, autopilot.autopilot);
  const stats = useStatsLog(api, route, pilotMode, runId, branch);
  const replay = useReplayLog(api, route, pilotMode, runId, branch);
  const [recordingAdditions, setRecordingAdditionsState] = useState(readRecordingAdditions);
  const [minimapEnemies, setMinimapEnemiesState] = useState(readMinimapEnemies);
  const newerCommit = useUpdateCheck(route);
  function setMinimapEnemies(nextMinimapEnemies: boolean): void {
    writeMinimapEnemies(nextMinimapEnemies);
    setMinimapEnemiesState(nextMinimapEnemies);
  }
  function setPracticeMode(nextPracticeMode: boolean): void {
    writePracticeMode(nextPracticeMode);
    setPracticeModeState(nextPracticeMode);
  }
  function setRecordingAdditions(nextRecordingAdditions: boolean): void {
    writeRecordingAdditions(nextRecordingAdditions);
    setRecordingAdditionsState(nextRecordingAdditions);
  }
  function refreshSaves(): void {
    setSaves(listSaves());
  }
  function loadSave(id: string): void {
    if (!api) {
      return;
    }
    setMenuMessage('Loading…');
    let payload: string;
    try {
      payload = readSave(id);
    } catch (error) {
      setMenuMessage(error instanceof Error ? error.message : String(error));
      return;
    }
    api.decodeSnapshot(payload).then((snapshot: GameSnapshot) => {
      setMenuMessage('');
      setPendingLoad(snapshot);
      start();
    }, (error: unknown) => {
      setMenuMessage(`This save could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
    });
  }
  function playFromReplay(nextTakeover: ReplayTakeover): void {
    if (!api) {
      return;
    }
    replay.closeViewer();
    api.decodeSnapshot(nextTakeover.payload).then((snapshot: GameSnapshot) => {
      setMenuMessage('');
      setPendingLoad(snapshot);
      setTakeover(nextTakeover);
      startRun();
    }, (error: unknown) => {
      setMenuMessage(`The game could not go on from the replay: ${error instanceof Error ? error.message : String(error)}`);
    });
  }
  function removeSave(id: string): void {
    try {
      deleteSave(id);
    } catch (error) {
      setMenuMessage(error instanceof Error ? error.message : String(error));
    }
    refreshSaves();
  }
  const storageOptions = {
    expires: DAYS_IN_YEAR
  };
  if (nickName !== storedData.nickName || bestScore !== storedData.bestScore || skin !== storedData.skin) {
    storage.set(storageKey, {
      bestScore,
      nickName,
      skin
    }, storageOptions);
  }
  useEffect(() => {
    forgetRecordingMode();
    if (api) {
      api.create(ensureNonNullable(canvasRef.current));
      api.prepare(() => {
        setPreparing(false);
      });
      setPlayable(true);
    }
  }, []);
  // After the game is created above.
  useEffect(() => {
    if (api?.game) {
      api.game.recordingAdditions = recordingAdditions;
    }
  }, [recordingAdditions]);
  // The API's config is there from boot, and every game reads it on each frame.
  useEffect(() => {
    if (api) {
      api.config.minimapEnemies = minimapEnemies;
    }
  }, [minimapEnemies]);
  ensureNonNullable(api).startGame = (): void => {
    const element = document.getElementById('overlay');
    if (element) {
      element.style.display = 'none';
    }
    if (api?.game) {
      api.game.visible = true;
    }
    setRoute('game');
  };
  function start(): void {
    setTakeover(null);
    startRun();
  }
  function startRun(): void {
    const element = document.getElementById('overlay');
    if (element) {
      element.style.display = 'block';
      element.style.animation = 'fadein 500ms';
    }
    if (api?.game) {
      api.game.visible = false;
    }
    ensureNonNullable(window.ShowPreroll)();
  }
  function setCanvasRef(element: EventTarget | null): void {
    canvasRef.current = element instanceof HTMLCanvasElement ? element : null;
  }
  return createElement(
    Fragment,
    null,
    createElement('canvas', {
      class: route === 'game' || preparing ? '' : 'fadein',
      id: 'view',
      ref: setCanvasRef
    }),
    route === 'game' && createElement(PauseControl, {
      api,
      onSaved: refreshSaves,
      practice
    }),
    createElement(AutopilotHud, {
      api,
      inGame: route === 'game',
      state: autopilot
    }),
    createElement(GhostHud, {
      inGame: route === 'game',
      state: ghost
    }),
    createElement(AudioControl, {
      inGame: route === 'game',
      state: sound
    }),
    createElement(RecordControl, {
      inGame: route === 'game',
      state: video
    }),
    route === 'game' && createElement(PracticeControl, {
      audio: sound.audio,
      onSaved: refreshSaves,
      practice
    }),
    route !== 'game' && createElement('div', {
      id: 'ui_overlay'
    }),
    createElement(UpdateControl, {
      newerCommit,
      route
    }),
    createElement(LanguageContext.Provider, {
      children: [
        createElement(
          'div',
          {
            class: route === 'game' ? 'hide' : '',
            id: 'ui'
          },
          route === 'menu' && createElement(MenuScreen, {
            api,
            audio: sound,
            autopilot,
            enemies,
            ghost,
            loadSave,
            menuMessage,
            minimapEnemies,
            nickName,
            playable,
            practiceMode,
            preparing,
            provider,
            recordingAdditions,
            removeSave,
            replay,
            route: setRoute,
            saves,
            setLanguage,
            setMinimapEnemies,
            setNickName,
            setPracticeMode,
            setRecordingAdditions,
            setState: setRoute,
            skin,
            skins,
            start,
            stats,
            video
          }),
          route === 'game' && createElement(GameScreen, {
            api,
            bestScore,
            nickName,
            onRunStarted: replay.start,
            pendingLoad,
            practiceMode,
            route: setRoute,
            setBestScore,
            setPendingLoad,
            setPractice,
            setPreparing,
            setResults,
            skin,
            takeover
          }),
          route === 'results' && createElement(ResultsScreen, {
            bestScore,
            provider,
            results: ensureNonNullable(results),
            route: setRoute,
            start
          }),
          route === 'config' && createElement(ConfigScreen, {
            api,
            setPreparing,
            setState: setRoute,
            view: canvasRef
          }),
          route === 'skins' && createElement(SkinsScreen, {
            route: setRoute,
            setSkin,
            skin,
            skins
          })
        ),
        route !== 'game' && createElement(LanguageFooter, {
          setLanguage
        })
      ],
      value: language
    }),
    createElement(ReplayControl, {
      api,
      onTakeOver: playFromReplay,
      state: replay
    }),
    createElement('div', {
      id: 'overlay'
    })
  );
}
/* eslint-enable perfectionist/sort-modules -- end of the dependency-ordered engine declarations. */
