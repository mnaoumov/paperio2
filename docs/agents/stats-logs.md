# Stats logs

**Every run on the `game` route is logged as JSONL** (`ts/src/stats/`, owner request 2026-10-22); the README's *Stats
logs* section is the user-facing contract, and `stats/format.ts` holds the line shapes (`STATS_FORMAT_VERSION`, bump it
when one changes).

- **One implementation for the page and the benchmark:** `GameApi.createStatsLog(pilot, recordingMode)` builds a
  `StatsLog` (`stats/log.ts`) and pushes it onto `game.frameObservers`; `finish()` takes it off and returns the text.
  `stats/ui.ts`'s `useStatsLog` starts one per run and writes it to IndexedDB (`paperio2-stats`, the newest 20 not
  marked Keep kept, and a write keeps a stored `keep`) every minute of game time, when the tab hides and when the run
  ends; the benchmark's `--stats <dir>` writes one file per run. `npm run stats:report` reads either.
- **One row per run in the menu** (`ts/src/runs/`, owner report 2026-11-11): `useRunId(route)` in the App mints a run id
  each time the route enters `game` (during the render, so both hooks' effects see it). The stats log is stored under
  it, and every take records it as `RecordingRecord.runId`. `runs/group.ts`'s `groupRuns` (unit-tested) joins them; a
  take from before `runId` is matched by time to the newest log whose run was going then. `runs/ui.ts`'s `RunsList`
  draws a row per run (Keep, Play, Video, Data, Delete), and **Delete all** removes `runsToDeleteAll` (every run with
  no Keep mark on its log or its takes, and not being recorded). A row wraps its buttons onto their own line rather
  than squeeze the start, whose column has `min-width: min-content` and `white-space: nowrap`.
  `test/differential/runs-list.integration.test.ts` seeds both stores, then checks the grouping, the one-line start
  at 320, 375 and 1280 px in the Delete confirmation, and Delete all; `RUNS_SCREENSHOT_DIR=<dir>` saves its
  screenshots. The recordings are listed on an http page too (only recording needs a secure one), which is what lets
  that test run in the harness.
- **It only reads, and finds every event by comparing a frame with the one before** (area up or down by at least
  0.0001 of the arena, a unit gone with the player as its `killer`, `player.death`, `pendingGameOver.reason === 0`, a
  new player with the clock put back for a practice respawn), so the engine carries no hook for it. It never writes
  game state, draws `Math.random` or arms a timer, so the differential suite plays with it attached and stays green.
- **A death carries what it takes to redraw it** (format 3, 2026-11-14): `killerUnit` and `player` (position, heading
  wrapped to (-π, π], `fsm.state`, home or not, trail length), the player's `trail` and the last 20 samples of every
  unit (`recent`). `Game.kill` removes the trail in the death's own frame, so the log keeps a reference to the player's
  `track.polyline` from the last frame it was alive and reads `points()` from that on the death; read the trail any
  other way and it comes back empty.
  Keep it that way: a new field reads, never writes.
- **Frame times** come from `game.metrics` (`updateMetrics`), on the game clock, taken once per metric object.
- **The commit** in the header is `BUILD_COMMIT`, which `build.mjs` defines from `git rev-parse --short HEAD` (`null`
  outside a checkout).
- **File names and the time zone** (format 4, 2026-11-29): both download names (`statsFileName`, `recordingFileName`)
  take their stamp from `shared/local-time.ts`'s `localStamp`, on the LOCAL clock, and the header records
  `timeZone` and `utcOffsetMinutes` from `localTimeZone` beside the UTC `startedAt`. Local is whatever zone the
  browser reports: the owner's win of 2026-11-25 23:28 (UTC-6) was named `paperio2-2026-11-26-0528`, the UTC clock,
  though the code read local time then too, so that browser reported UTC to the page (a fingerprinting defence or a
  time-zone override). No page can see past that. A header with `timeZone: "UTC"` says it happened again.
  `local-time.test.ts` pins the zone with `vi.stubEnv('TZ', ...)`.
