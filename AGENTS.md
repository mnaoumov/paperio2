# AGENTS.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Filing an issue (for AI agents and humans)

Open issues through the [issue forms](https://github.com/mnaoumov/paperio2/issues/new/choose), not as blank issues.

Filing from the CLI or the API (`gh issue create --body`, or an AI agent filing for you) skips the form, and `gh issue create --template` cannot load an issue form. In that case, open the matching form in [`.github/ISSUE_TEMPLATE/`](https://github.com/mnaoumov/paperio2/tree/HEAD/.github/ISSUE_TEMPLATE), copy every field as a `### <label>` heading in the form's order, and fill in each one. Always state the version you used and your operating system.

## What this is

A local, self-contained offline copy of the browser game Paper.io 2 (originally from <https://paperio.site/>). It runs entirely client-side (JavaScript + Canvas) with AI bots — there is **no server-side game logic**, so it works fully offline. This repo is a preservation/offline-play copy, not an active development project; most files are the original site's unmodified content.

## Running it

The game `fetch`es JSON files (`assets/skins/skins.json`, `assets/languages.json`), so opening `index.html` via `file://` is blocked by browser CORS. Serve the folder over HTTP:

```powershell
npx serve .
# or
npx http-server -p 8777
```

Then open the printed URL. The page serves the `ts/` reconstruction from `ts/dist/app2.js`, so run `npm run build` in `ts/` first, or it falls back to the original `app2.js`; `?original` selects the original on purpose. The original game itself has no build step, no test suite, and no linter — it is static files served as-is. (A separate `ts/` project builds a readable, typed reconstruction of the engine from real npm dependencies — see **Editing guidance**.)

## Architecture

- `app2.js` — the **entire game engine**: rendering, physics, territory/trail logic, and AI bots. It is the unmodified original, **minified and obfuscated** via a string-array indirection scheme (identifiers like `a0_0x2b1e('0x11d')` decode to real strings at runtime). Treat it as opaque: do not try to read it as normal source or edit it by hand. `grep` for readable literals will mostly fail because strings are indexed, not inline.
- `index.html` — the page. Its inline scripts replace the ad network and analytics, defuse the original's domain lock, and pick which engine loads. Details: [page.md](docs/agents/page.md).
- `ts/` — the readable, typed reconstruction of the engine, built into `ts/dist/app2.js`, which the page serves. It carries every feature the original does not have.
- `joystick.js` + `joystick.css` — the on-screen joystick, added by this repo. Details: [input.md](docs/agents/input.md).
- `style3.css` — unmodified original UI styles.
- `manifest.json` + `sw.js` — the installable app and its offline cache. Details: [page.md](docs/agents/page.md).
- `assets/skins/` — 56 skin `.svg` layers + `skins.json` (metadata: colors, particle palettes, avatar layer composition) + `select/` thumbnails. `app2.js` fetches `skins.json` and composes skins from the referenced SVGs.
- `assets/languages.json` — UI translations (EN/RU/TR/SP/FR/NL/PT/DE/IT), fetched at runtime.
- `assets/fonts/` — locally-hosted PT Sans Caption (originally Google Fonts), referenced via `ptsans.css`.

## Checks

Run them from `ts/`, under the Node version in `ts/.nvmrc`. No commit hook runs them (husky is deliberately not wired), so run them by hand before you commit. CI runs all of them but `build`, which the integration test does itself.

- `npm run check:dependencies`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run spellcheck`, `npm run lint:md`, `npm test`, `npm run build`.
- `npm run test:integration` plays recorded scenarios on the original and on the reconstruction and compares them frame by frame. **Run it after every change in `ts/src/`:** a bundle that boots without errors proves nothing about behaviour.
- **When `npm run lint` fails, read its message before you read the source.** It says whether ESLint found problems or died without judging the code.

Root documentation has an explicit Markdown check too: from `ts/`, run `npx --no-install markdownlint-cli2 ../AGENTS.md "../docs/agents/*.md"`. It uses the same configuration as `npm run lint:md` and includes the root instructions and their topic files alongside the `ts/` Markdown files. The normal `npm run lint:md` gate checks only `ts/` documentation.

## Rules that hold in every change in `ts/src/`

1. **The reconstruction must play like `app2.js`.** An addition that is switched off makes no extra canvas call, `Math.random` draw or change of game state. Do not give a class a field, or a field a default, that the original never set on the instance ([differential-test.md](docs/agents/differential-test.md)).
2. **`Math.random` and `game.rng` belong to the game.** Page code, such as sound, menus, logs and pilots, draws from `crypto` instead, because one extra draw moves every later spawn ([audio.md](docs/agents/audio.md)).
3. **A time-based game mechanic reads `game.clock`**, never `now()`, `Date` or a bare `setTimeout`, or it fires during a pause ([pause.md](docs/agents/pause.md)). The callback of a `game.clock.setTimeout` reads the game and closes over nothing a snapshot clones ([snapshots.md](docs/agents/snapshots.md)).
4. **New mutable game state must reach the snapshot** ([snapshots.md](docs/agents/snapshots.md)), and a change of the saved shape bumps `SAVE_FORMAT_VERSION`. State a frame depends on that a snapshot does not hold, and state the render keeps between frames, have their own places in the replay player ([replay-player.md](docs/agents/replay-player.md)).
5. **New code changes game state only inside a frame, a `game.clock` timer or a tapped practice action.** A change from a real-time timer or an event handler breaks the replay, unless the replay log records it as an event ([replay-logs.md](docs/agents/replay-logs.md)).
6. **An addition drawn on `game.view` checks `game.looksOriginal`**, so it stays out of a recording ([menu.md](docs/agents/menu.md)). The leaderboard name fit is the one exception.
7. **A control shown during play never takes keyboard focus:** `tabIndex = -1`, `preventDefault` on pointer and mouse down, `blur()` after a click. The engine reads keys only when `event.target === document.body`, so a focused button stops the steering ([input.md](docs/agents/input.md)).
8. **A new menu section goes into the `Extras` panel**, never into the bare menu ([menu.md](docs/agents/menu.md)).
9. **A unit can own several territories.** Code that means all of its land reads `unit.territories` or `unit.square`, never `unit.base` ([killed-land.md](docs/agents/killed-land.md)).
10. **Code that reads game geometry every frame must be cheap:** skip what a bounding box rules out, with the boxes computed from the segments ([audio.md](docs/agents/audio.md), *Warning loops*).
11. **Value imports go only downward through the layers.** A reference to a higher layer is an `import type` ([modules.md](docs/agents/modules.md)).

## Topic files: read one before the work it names

The rest of the instructions is in `docs/agents/`. When a line below matches your work, read its file before you start.

The engine and the page:

- **Before you change `index.html`, `manifest.json` or `sw.js`, or look into which engine a page runs, the domain lock, or the installed or offline app:** [page.md](docs/agents/page.md)
- **Before you change the joystick, a key the game listens to, or anything that sends synthetic input, or decode a string of `app2.js`:** [input.md](docs/agents/input.md)
- **Before you add or move a module, resolve an import cycle, or meet a `sort-modules`, `readonly` or declaration-merge lint finding:** [modules.md](docs/agents/modules.md)
- **Before you rename identifiers in bulk, or ask how the original was deobfuscated:** [reconstruction.md](docs/agents/reconstruction.md)
- **Before you change the game loop, the pause, or anything that reads time:** [pause.md](docs/agents/pause.md)
- **Before you change how a unit meets the wall:** [wall.md](docs/agents/wall.md)
- **Before you change how the minimap is drawn:** [minimap.md](docs/agents/minimap.md)
- **Before you change how the leaderboard is drawn or cached:** [leaderboard.md](docs/agents/leaderboard.md)

Features the original does not have:

- **Before you change the menu, a menu switch, a component that listens to keys, or what a recording shows:** [menu.md](docs/agents/menu.md)
- **Before you change snapshots, practice mode, checkpoints, saved games or how bots spawn:** [snapshots.md](docs/agents/snapshots.md)
- **Before you change the video recorder, its storage or its export, or any IndexedDB store:** [video-recorder.md](docs/agents/video-recorder.md)
- **Before you change music, a sound effect, a warning loop or the sound of a recording:** [audio.md](docs/agents/audio.md)
- **Before you change a demo pilot, its worker, its overlay or how the player takes over from it:** [autopilot.md](docs/agents/autopilot.md)
- **Before you run or change the autopilot benchmark, replay a death, judge a pilot change, or start a cohort on GitHub:** [autopilot-benchmark.md](docs/agents/autopilot-benchmark.md)
- **Before you change `paperio2api.rollout` or use a forecast:** [rollout.md](docs/agents/rollout.md)
- **Before you change the seed, the ghost or the showcase camera:** [racing.md](docs/agents/racing.md)
- **Before you change the stats logs, the list of runs or a download's file name:** [stats-logs.md](docs/agents/stats-logs.md)
- **Before you change what a replay log records, or a video made from one:** [replay-logs.md](docs/agents/replay-logs.md)
- **Before you change the replay player, its seeking or Play from here:** [replay-player.md](docs/agents/replay-player.md)
- **Before you change how bots play, their difficulty or their number:** [enemy-modes.md](docs/agents/enemy-modes.md)
- **Before you change a territory's outline, a capture, a kill, or who gets the land:** [killed-land.md](docs/agents/killed-land.md)
- **Before you change the offer to reload for a newer build:** [update-offer.md](docs/agents/update-offer.md)

Tooling:

- **Before you change a config or script in `ts/`, the Node version or a tsconfig, or when `npm run lint` crashes:** [tooling.md](docs/agents/tooling.md)
- **Before you add, update or pin a dependency, or when `check:dependencies` or `npm audit` reports something:** [dependencies.md](docs/agents/dependencies.md). Never run `npm audit fix --force`, and never float `js-cookie` or `preact`
- **When the integration test fails, diverges or times out, or before you change a scenario or the harness:** [differential-test.md](docs/agents/differential-test.md)
- **Before you change a workflow in `.github/workflows/`, or when a deployment fails:** [ci-and-deploy.md](docs/agents/ci-and-deploy.md)

**New text goes into a topic file, never here.** A new topic gets a line above in the same commit. An agent loads this whole file into every session, so it stays under 40000 characters.

## Editing guidance

- Real changes belong in `index.html` (the shim) or the CSS/assets — **not** in `app2.js`.
- The engine's source is `ts/src/`, with the entry `ts/src/main.ts`. Change behaviour there, and never in `app2.js`, which stays byte for byte the original.
- Changes already made from the original (documented in README.md): removed ad/analytics scripts, dropped cache-busting version query strings (`app2.js?v7`, `style3.css?v50`), and localized the font instead of loading from Google Fonts.
- `app2.js`, `style3.css`, `manifest.json`, and assets are the site's original copyrighted content, kept for local/offline personal use.
