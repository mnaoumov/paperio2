# Leaderboard names

**The original clips leaderboard names, and the `ts/` reconstruction does not** (owner request, 2026-10-21). The
original puts each bar's left edge at `viewScreenWidth - halfBarWidth - scoreBarWidth`, so the lower the score, the
further right the bar starts, and it runs `barWidth` past that, off the right edge. Only the top bar ends exactly at
the edge. At 1280x720 the player's row read `16 – 0.10% mnao`, and on a phone `16 – 0.10`.
`ts/src/leaderboard-fit.ts` (`fitLeaderboardRow`, unit-tested) moves a bar left only as far as its `measureText` width
needs. It never goes left of `viewScreenWidth - barWidth`, which is the top bar's position and also the width of the
cached leaderboard canvas in `drawLeaderboard`, so the cache needs no change at a device pixel ratio of 1 or more.
**Below 1 (a zoomed-out page) the original's cache was too small**: the rows are drawn into it at
`1 / devicePixelRatio`, so they took `barWidth / dpr` canvas pixels of a `barWidth`-wide canvas, and at 0.8 the top
two rows' text started 51 and 21 px left of it. `leaderboardCacheScale` enlarges the cache by `1 / min(dpr, 1)`, which
is exactly the original's size at 1 and above, so the differential test (dpr 1) is unaffected. The fit stays on while
recording. A name that still cannot fit is cut with
`…`, and the rank and percent are never shortened. That limit is deliberate. On a phone the top bar is about a third
of the width, and the pause button sits just left of it, so a wider cap would overlap the pause button.

- **It is on by default, so the differential harness turns it off.** `openVariant` sets
  `paperio2api.config.leaderboardFitNames = false` after boot. `GameApi.config` exists from boot, because
  `paperio2api.game` does not exist until the canvas mounts, and the first attempt, which went through `game.config`,
  threw on every scenario. The original exposes no `config`, so it is skipped there. The flag is read as
  `String(...) === 'true'`, because the config screen writes values back as strings.
- **The faithful path makes the same canvas calls as before.** The flag lookup and the label string are not canvas
  calls. The fit path also sets `context.font` before measuring.
