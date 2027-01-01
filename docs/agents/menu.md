# The menu's additions, its switches, and what a recording shows

- **The menu's additions sit behind one `Extras` button** (`#extras-toggle`, open state remembered as
  `paperio2.extras`; owner, 2026-10-22). `MenuScreen` renders the original's menu plus that button, and
  `renderExtrasSections` builds the sections shown in `#extras-panel` while it is open. **A new menu section goes there,
  never into the bare menu.** `index.html` gives `#ui` `overflow-y: auto` (and `style3.css` stays untouched), so a menu
  or results screen taller than the window scrolls and `body` never does. A test that clicks a menu control opens Extras
  first (`openExtras` in `checkpoint.integration.test.ts`). `menu-extras.integration.test.ts` proves the closed menu fits
  1280x720 and the wheel reaches `#recordings` at 1280x600.
- **A menu switch that steps through values uses `nextOf` (`shared/next-of.ts`) and nothing else.** `null` and `undefined`
  are real values in those lists (the original's own setting), and a fallback that read one as "missing" twice stuck a
  switch on its last value (Difficulty and Bots, then Killed land). A new list goes into `next-of.test.ts`, and its button
  into `CYCLING_BUTTONS` in `menu-extras.integration.test.ts`, which clicks each one round and checks the stored settings.
- **Recording mode (the `R` key) is retired** (owner, 2026-10-22: "redundant since you implemented own recording"). It
  hid every page addition and painted red/green cut markers for an EXTERNAL screen recorder; the in-game recorder
  covers that, since the page is never in its canvas and a take has no pauses to cut. On load the App removes its old
  `paperio2.recording` key (`forgetRecordingMode`), and `menu-extras.integration.test.ts` proves R now hides nothing.
  `ts/src/recording.ts` keeps only the **Additions in recordings** setting. On-screen additions no longer need a
  hidden state. **Canvas-drawn additions revert during an in-game take** (owner, 2026-10-22: the screen only, enemy
  modes and bot count still apply): `Game.looksOriginal` is true while `videoRecorder` is set, unless
  `recordingAdditions` (the menu's **Additions in recordings**, `paperio2.recordingAdditions`, off by default) is on.
  It ignores `cameraFollow`. The leaderboard name fit is NOT switched off by it (owner, 2026-10-22, reversing the first
  take): the fit repairs the original's cut-off names, and a cut-off name reads as broken in a video, so
  `fitsLeaderboardNames` reads only the config flag. **A new addition drawn on `game.view` must check
  `looksOriginal`**; one on its own layer is never in a take. Proven in `demo-extras.integration.test.ts`, with a
  stand-in `videoRecorder` because the harness page is not a secure one.
- **A key-listening effect in a component the App renders every frame keeps stable deps.** A dep that changes on every
  App render (an inline callback) queues preact's after-paint rAF on every frame, and that alone once broke the
  checkpoint-grid integration test (1 automatic checkpoint instead of 3+). Read the callback through a ref instead.
