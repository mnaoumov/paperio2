# Replay player

**A replay log opens in a full-screen player with a seek bar, and Play from here hands its moment to the live game**
(`ts/src/replay/viewer.ts` over `session.ts`, owner request 2026-12); the README's *The replay player* section is the
user-facing contract.

- **Seeking restores the nearest kept state and steps on from it undrawn.** `Keyframes` (`replay/keyframes.ts`) keeps a
  state every 600 frames, at most 24: when full, the grid's step doubles and every other state goes. One more state, 30
  frames before the last frame gone back to, makes stepping back frame by frame cheap. A `SessionState` is a game
  snapshot plus everything outside it that a frame depends on: the leaderboard cache (copied), the recorded draws not
  yet used, the render flags, the viewport, the scheme index, `Practice.readState()`. **New state that a frame depends
  on and a snapshot does not hold goes there too.** No state is kept while a game timer is pending, because the log
  names a timer by its exact due time.
- **An undrawn frame runs `trackFrame` (`game-render.ts`) as the renderer**, which does what a drawn frame leaves for the
  next one: the canvas's size, `game.origin` (the camera glides from it after a death) and the cached leaderboard, which
  consumes `topListChanged`. **Whatever the render comes to keep between frames goes there too**, or a seek lands on
  other pixels.
- **Measured** with `npm run benchmark:replay-proof -- --seed 65 --max-minutes 15`, which times seeks and compares their
  pixels after its frame-for-frame proof: on 2026-12-23
  an undrawn frame took 0.34 ms (54,000 frames, 19.7 min of game time, in 18.4 s), against about 16 ms for a drawn and
  hashed one. Ten seeks all over the run took 0.43 s in the median and 0.59 s at most, one frame back 54 ms, and every
  frame arrived at had the live run's pixels. The parsed log and the kept states held 258 MB of heap, which is why the
  count is capped rather than the interval fixed.
- **The time line** (`replay/timeline.ts`) is not the game clock, which a practice respawn puts back: it adds up the
  steps forward, each at most the engine's 10 s, and a step back takes no time.
- **Play from here** (`ReplaySession.takeOver`) passes the state as a save payload. The App loads it like a saved game
  (`takeover` beside `pendingLoad`), so it runs as practice, and `GameScreen` pauses it at once and draws it once.
  Meanwhile `api.setRunEnemySettings` plays the recorded run's enemies instead of the menu's, and the demo pilot stays
  out (`useAutopilot`'s `isManualRun`). Both logs' headers carry `branch` (`runs/branch.ts`: the source replay's
  commit, start time, frame and seconds; replay format 2, stats format 5).
- **The player is mounted beside `#ui`, never inside it**: `#ui` is a stacking context at z-index 2, under the joystick
  and the HUD buttons. The canvas keeps the recorded window's CSS size, which the replay's render reads, and is only
  scaled with a CSS transform. Its keydown listener is on `window` in the capture phase and stops every key, so the
  page's shortcuts do not fire behind it. `joystick.js` ignores touches inside `#replay-viewer`.
- **Read a context while rendering, never in an effect.** `GameScreen` called `useContext` in its effect, which preact
  answers for whichever component rendered last, so mounting the player outside the language provider broke every start.
- **Proven by** `test/differential/replay-player.integration.test.ts` (that folder's README).
