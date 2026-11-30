/**
 * @file
 *
 * The page side of the update check: on the menu and results routes, and whenever the tab becomes visible on one of
 * them, it reads the deployed `build.json` and, when it names another commit, shows a "New version - reload" button.
 * Never during a run: the check runs only off the `game` route, and the button shows only there too.
 *
 * Inert unless the page is a secure context (the deployed site, or `localhost`) running a bundle that knows its
 * commit. The differential harness serves `http://paperio2.test/`, which is not a secure context, so it never fetches
 * anything here.
 */

import type { VNode } from 'preact';

import { createElement } from 'preact';
import {
  useEffect,
  useState
} from 'preact/hooks';

import {
  BUILD_INFO_FILE_NAME,
  findNewerBuild
} from './check.ts';

const UPDATE_Z_INDEX = 1001;

/**
 * The engine bundle's own URL, read while the bundle is evaluated, which is the only time `document.currentScript`
 * names it. `build.json` sits beside it.
 */
const ENGINE_SCRIPT_URL = readEngineScriptUrl();

export interface UpdateControlProps {
  readonly newerCommit: null | string;
  readonly route: string;
}

/**
 * The "New version - reload" button, on the menu and results routes only. Like every page control it never takes
 * focus, since the engine reads keys only from `document.body`.
 *
 * @param props - The control's props.
 * @param props.newerCommit - The deployed commit, or `null`.
 * @param props.route - The App's route.
 * @returns The button, or `null`.
 */
export function UpdateControl({ newerCommit, route }: UpdateControlProps): null | VNode<unknown> {
  if (newerCommit === null || !isCheckedRoute(route)) {
    return null;
  }
  return createElement('button', {
    id: 'update-reload',
    onClick: (event: MouseEvent): void => {
      if (event.currentTarget instanceof HTMLElement) {
        event.currentTarget.blur();
      }
      reloadToNewBuild();
    },
    onMouseDown: keepFocusOnBody,
    onPointerDown: keepFocusOnBody,
    style: {
      background: '#2e7d32',
      border: '2px solid rgba(255, 255, 255, 0.9)',
      borderRadius: '8px',
      color: '#ffffff',
      cursor: 'pointer',
      fontFamily: '"PT Sans Caption", sans-serif',
      fontSize: '14px',
      left: '50%',
      padding: '6px 12px',
      position: 'fixed',
      top: '8px',
      transform: 'translateX(-50%)',
      zIndex: UPDATE_Z_INDEX
    },
    tabIndex: -1,
    title: `A newer version (${newerCommit}) is deployed. Reload to play it.`,
    type: 'button'
  }, 'New version - reload');
}

/**
 * Checks for a newer deployed build each time the route enters the menu or the results, and each time the tab
 * becomes visible on one of them.
 *
 * @param route - The App's route.
 * @returns The deployed commit when it differs from the running one, else `null`.
 */
export function useUpdateCheck(route: string): null | string {
  const [newerCommit, setNewerCommit] = useState<null | string>(null);
  const checked = isCheckedRoute(route);
  useEffect(() => {
    const runningCommit = typeof BUILD_COMMIT === 'string' ? BUILD_COMMIT : null;
    if (!checked || runningCommit === null || ENGINE_SCRIPT_URL === null || !window.isSecureContext) {
      return undefined;
    }
    const buildInfoUrl = new URL(BUILD_INFO_FILE_NAME, ENGINE_SCRIPT_URL).href;
    const commitRunning: string = runningCommit;
    let active = true;
    function check(): void {
      findNewerBuild(async (url, init) => fetch(url, init), buildInfoUrl, commitRunning).then((commit) => {
        if (active && commit !== null) {
          setNewerCommit(commit);
        }
      }, noopRejection);
    }
    function handleVisibilityChange(): void {
      if (document.visibilityState === 'visible') {
        check();
      }
    }
    check();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return (): void => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [checked]);
  return newerCommit;
}

function isCheckedRoute(route: string): boolean {
  return route === 'menu' || route === 'results';
}

function keepFocusOnBody(event: Event): void {
  event.preventDefault();
}

function noopRejection(): void {
  // `findNewerBuild` never rejects; nothing to do.
}

function readEngineScriptUrl(): null | string {
  if (typeof document === 'undefined') {
    return null;
  }
  const script = document.currentScript;
  return script instanceof HTMLScriptElement && script.src !== '' ? script.src : null;
}

/**
 * Fetches the bundle again, past the HTTP cache, before reloading: GitHub Pages lets a browser keep `app2.js` for 10
 * minutes, and a reload does not revalidate a script, so a reload alone could start the old bundle again. The
 * refetch passes through the service worker, which stores the new copy for offline launches too.
 */
function reloadToNewBuild(): void {
  function reload(): void {
    window.location.reload();
  }
  if (ENGINE_SCRIPT_URL === null) {
    reload();
    return;
  }
  fetch(ENGINE_SCRIPT_URL, { cache: 'reload' }).then(reload, reload);
}
