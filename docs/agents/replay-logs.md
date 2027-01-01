# Replay logs

**Every run on the `game` route also keeps a replay log that plays it again pixel for pixel, and a video is rendered
from it on demand** (`ts/src/replay/`, owner decision 2026-12: keep the log, make the video from it; the README's
*Replay logs* section is the user-facing contract). `REPLAY_FORMAT_VERSION` in `replay/format.ts` versions the lines.

- **What makes the engine replayable:** given the same start state, `Math.random`'s draws, each frame's game-clock
  time, each update's `game.direction`, the viewport and device pixel ratio, the config, language and enemy settings,
  the engine is deterministic. The recorder (`replay/recorder.ts`) logs exactly that: a header with the start as a
  save payload (`encodeSave(..., { keepParticles: true })`, spent particles filtered out first) and the cached
  leaderboard's pixels, then one line per frame (`t` time, `r` draws, `d` direction changes by update index, `e`
  events, `f` render flags, `v` viewport, `c` showcase camera, `l` a skin still loading, `s` a check of the unit count
  and player position every 60 frames, which turns a mismatch into a `ReplayMismatchError` naming the frame).
- **Hooks, all `null` unless a log records:** `Game.replayTap` (frame start and end), `Game.replayInput` (the replay
  writes the direction before `readInput`), `GameClock.tap` (a game timer firing, logged as a `timer` event with its
  due time), and `Practice.tap` (checkpoint, remove, end, so a practice run replays with its respawns).
- **The recorder runs in the differential suite's pages too** (the UI starts one on every `game` route), so **it must
  make no call the harness traces**: nothing on `CanvasRenderingContext2D`, `Path2D` or `CanvasGradient` of the page.
  Its start snapshot shares the game's paths (`captureSnapshot(game, true)`, since the save rebuilds every path from
  points) instead of copying them with `new Path2D`, and it reads the cached leaderboard through `createImageBitmap`
  and an `OffscreenCanvas` rather than `getImageData` on the cache. Each of those two calls once failed all six
  scenarios at frame 121 (the run's start), the frame where the recorder begins.
- **The session** (`replay/session.ts`, `ReplaySession`) builds a second `Game` on a canvas of its own with its own
  clock, forks the live skin manager, and swaps the module-level state (id counter, vector pool, spatial grid, the
  leaderboard cache, `Math.random`, `devicePixelRatio`) in around each piece of replay work and back out after it
  (`within`), so the paused live game is untouched. `replay/player.ts` steps it straight through for a render, and the
  replay player ([replay-player.md](replay-player.md)) seeks in it. `replay/render.ts` attaches a real `VideoRecorder` and `replay/cues.ts` (a `GameSounds` that only forwards
  cues to the recorder) to that game, and throttles on the encoder queue.
- **Traps that each broke the pixel match once, and the rule each left:**
  - `window.devicePixelRatio` is an OWN accessor of `window` in Chrome. Overriding it and then deleting it left the page
    without one, so after any render the live game drew with `NaN` sizes until a reload. `within` puts the saved
    descriptor back.
  - The render layer's leaderboard image is module state, redrawn only on `topListChanged`. The log carries its pixels,
    the player swaps caches per frame, and a window resize, which drops the cache, is logged as a `resize` event.
  - The game reshapes polygons in place and rebuilds a `Path2D` only at captures, so a drawn path can be STALE. The
    points behind each path are kept in a `WeakMap` (`geometry/shapes.ts`, `polygonPathPointsOf`), the snapshot copies
    them (`copyPath`) and the save codec writes a stale path as its own points (since `SAVE_FORMAT_VERSION` 3).
  - Every skin is loaded before a replay (and before the tests' live runs): a frame drawn while a skin loads draws
    differently, and the log flags such frames (`l`).
  - **Game work outside a frame breaks a replay.** Anything that changes game state or draws `Math.random` from a
    real-time timer or an event handler is invisible to the log. Route it through a frame, a `game.clock` timer or a
    tapped action, or log it as an event.
- **A replay is exact only on the build that recorded it:** `assertSameBuild` refuses a log whose `commit` differs, and
  the start payload's `GAME_BUILD` check refuses older saves. Config or enemy-setting changes mid-run are not logged.
- **Proven by** `test/differential/replay.integration.test.ts` (uneven frame lengths, a resize, a death and its delay,
  a practice run's checkpoint, respawn, remove and end: every frame's pixel hash equal) and by
  `npm run benchmark:replay-proof -- --seed 65 --max-minutes 15` (a whitebox autopilot game hashed frame by frame live
  and in replay; the replay runs in the page and is polled, because one page call outlasts puppeteer's timeout).
  **The proof's frame 0 differs by about 290 pixels of ±1 antialiasing along one pattern-filled territory edge, on the
  live canvas only:** state, draw calls and two replays all agree, and the UI-path test matches from frame 0, so it is
  a Chrome raster artifact of a canvas's first recorded frame, not game state. The proof lists it and fails only on a
  later frame.
- **Size:** measured on 2026-12-15 by the 15-minute proof (seed 65, uneven frames, 54,000 frames, 19.7 minutes of game
  time): 40 MB raw, 18 MB gzipped, about 0.9 MB a minute gzipped (a 2-minute run measured 0.73, the start payload about
  0.6 MB of it), against 9.3 MB a minute for a 720p30 take, so "Record every game" stays off by default. Every frame but
  frame 0 matched, and the replay took about 5 minutes of wall time on a loaded 2-core machine.
- **Video from a game log** (`#replay-import` and its hidden `#replay-import-file` input under the runs list, owner request
  2026-12-07): `ReplayLogState.renderFile` reads only the file's first line (`readReplayHeader`), refuses another
  build with `describeBuildMismatch` (both commits named; `api.replay` refuses it too), and renders through the same
  `renderReplayVideo` under a run id `import:<uuid>`, so the take is a run row of its own with no stats or replay
  log, and its MP4 is downloaded at once. The imported log is not stored. Every render (a run's or a file's) shows
  `#render-progress` with a Cancel that aborts the replay through its `signal`; a cancelled take is discarded.
  `api.replay` refuses before the live game exists (it shares that game's skins).
- **The replay canvas is sized before the take starts** (`sizeViewForFirstFrame` in `replay/render.ts`): the recorder
  sizes its video from the canvas when it starts, and a fresh canvas is 300x150 until the game's first render resizes it
  (`Game.getRenderContext`, client size times `quality`), so every rendered video came out 300x150 until the test
  below decoded one. The render then finds the size right and leaves it, so the pixels are unchanged.
- **Proven through the page by** `test/differential/replay-video.integration.test.ts`: a short run's log is picked in a
  fresh page's file input, refused once its header names another build, then rendered, listed and downloaded, and every
  decoded video frame matches the replay's canvas at its time (measured: PSNR min 40.3 dB, mean 43.2 dB at 1280x720,
  against 17.2 dB for the frame 30 later). Recording needs a secure page, so that file launches Chrome with
  `--unsafely-treat-insecure-origin-as-secure=http://paperio2.test` (`launchBrowser`'s `extraArgs`). The page's
  commit is the esbuild define `BUILD_COMMIT`, not a global, so a test reads it from `dist/build.json`.
- **The replay yields to the event loop every 60 frames** (`YIELD_EVERY_FRAMES`, through a `MessageChannel`, never
  `setTimeout`, which the harness runs only on its virtual clock). Before it, a 15-minute replay held the main thread
  for minutes: no progress painted, and the proof's next page call timed out at puppeteer's 3 minutes.
