# Measuring the autopilot: benchmark, situation replay and long cohorts

- **Benchmark:** `npm run benchmark -- --modes whitebox,blackbox --seeds N --max-minutes M [--why]`
  (`test/benchmark/autopilot-benchmark.ts`). It builds `dist/` first, because the page plays `dist/app2.js`: before it
  did, two runs measured a bundle another branch had built and both read as this branch's code. Benchmark and situation
  replay capture the built JavaScript bytes once (`test/benchmark/build.ts`, `test/differential/pinned-bundle.ts`)
  and pass that immutable capture to every `openVariant`; rebuilding dist during a run cannot change later seeds.
  Both print the bundle SHA-256, full commit, dirty build-input flag and source-input SHA-256 before and after the run;
  replay saves that identity in its results JSON too. The source digest includes tracked and untracked files under
  `src/`, the build script and package manifests; input changes during the build abort the run. The browser regression
  changes a temporary bundle between pages, never the real dist. The benchmark prints a growth curve
  (median share of the arena at fixed minutes over the runs still alive) after the outcome table. It reuses the differential harness's page (`openVariant` with
  `traceCanvas: false`, which `installDeterminism` honours by leaving the canvas prototypes alone), starts the run with
  `api.start(..., completePreparation = true)`, and steps the virtual clock one 60 fps frame at a time inside the page.
  The whitebox runs with `game.renderer = null` (rendering changes no game state): 16 fifteen-minute games in parallel
  took about 4 minutes here. The blackbox renders every frame and runs at about real time. `--why` prints each failed run's last phase changes, the killer's
  bot state and position, the whitebox's decision counts and the ground it gained and lost. `--trace` adds a line every
  tenth of a second with the pilot's target and keeps the last 4 seconds of them. For the whitebox, `--dump <dir>` draws
  the last 4 seconds from the game's own state rather than from the canvas: every base and trail near the player, each
  unit's bot state (`*` while in its base), the target (magenta) and the killer (red box). A seed replays exactly, so
  `--seeds 1 --first-seed <n>` with both is the way to study one death. `--enemies` picks the enemy modes to play
  against (see [enemy-modes.md](enemy-modes.md)); it defaults to the original bots.
  `--stop-on-death` ends a survival cohort after its first recorded death, cancels unfinished games at their next chunk
  boundary and excludes them from the report. `--results <file>` saves the build identity and the completed outcomes
  with their exact growth-curve samples as JSON. Browser calls step 60 frames by default and print progress after each
  call; a failed call names the last completed frame and game time. `--chunk-frames N` selects a positive divisor of
  1800 without changing virtual frame lengths or the sampling marks; `test/benchmark/chunks.integration.test.ts`
  compares the default with 1800-frame calls across a growth sample and a partial final chunk.
- **Situation replay** (`test/benchmark/situation-replay.ts`, `npm run benchmark:replay`): the benchmark's
  `--situations <dir>` saves a snapshot 8-13 s before each death and a control every 10 minutes; `--situation-leads
  8,25,60` saves one per lead instead, which brackets when a death became certain. The replay plays each one
  several times under its startup bundle capture, so two builds face identical trials. `--compare a.json,b.json` pairs
  them, with an exact McNemar p. **A replay is exact: trial 0 is the recorded run again, frame for frame.** Three things
  had to travel with the snapshot for that. The whitebox pilot's own state (`WhiteboxPilot.saveState` /
  `restoreState`) is one. The seeded `Math.random` state is another, because the engine adds a draw to every update's
  length (`delta / 2 + Math.random()`), so one extra draw changes everything after it. The page's virtual clock is the
  third: the game clock reads it minus an offset, and a nonzero offset rounds every frame's length differently, so the
  replay warps the clock there (`__differential.warpClock`) before restoring. Trial k starts k draws of `Math.random`
  further along, the smallest change there is. The save codec must keep everything as the game had it: it once rebuilt
  a polygon's `simplify` and `bounds`, which the game lets go stale, and that alone sent seed 23 down another path.
  Measured on 2026-10-25, a recorded death is either decided already 8-13 s before (all 32 trials die) or a knife edge
  (0-2 of 32 die), so a comparison needs many trials per situation. Re-record only the seeds that died with
  `--seed-list '1,11,15'` (quoted in PowerShell).
- **Judge a pilot change on seeds it was not tuned on.** The whitebox has been tuned against seeds 1-64 for weeks, and
  main dies in 18 of them (28%) but in 16 of seeds 65-104 (40%), measured on 2026-10-26. So "worse than main on seeds
  1-64" can be regression to main's true rate rather than harm, and it may be what refuted every pilot change measured on 2026-10-25 and 26.
  Measure both main and the change on held-out seeds (`--first-seed 65` or higher). The same bias, stronger, makes
  "it fixes the seeds main dies on" no evidence at all: any change that moves the runs onto other paths saves some of
  those seeds by chance.
- **Long autopilot cohorts** use the manual `.github/workflows/autopilot-cohort.yml`. Supply a ref whose benchmark supports `--stop-on-death` and `--results` (main does), and, for the whitebox's `rollout` input, `--rollout` (main does not: only the experimental rollout-checked whitebox branch has it; the input is ignored for the blackbox). The plan resolves `target-ref` through GitHub's commits API (a full or short SHA, a branch or a tag) and pins that commit, so dispatch only a pushed commit and prefer `git rev-parse <ref>` over typing a short SHA: a ref that names no commit on GitHub stops the plan job with an `Unknown target-ref` error before anything runs, where it once failed the checkout with a bare `git` exit 1. Each seed is one job with one game page, on its own runner, and `max-parallel` (default 1) sets how many play at once. With `stop-on-death` on (the default) a death fails its job and cancels the remaining matrix; with it off every seed plays through and a death is just an outcome. `runner` picks `ubuntu-latest` (the default) or `windows-latest`. Calibrated on 2026-11-12 with seeds 65 and 66 for 2 minutes: the whitebox on `ubuntu-latest` matched a local Windows run to every digit, but the blackbox, which reads pixels, parted from the local run within the first minute (one seed died on CI and lived locally), while a local blackbox run repeats itself exactly. Artifacts keep exact outcome JSON, stats, logs and all replay snapshots (death and ten-minute controls) for seven days. Retaining controls permits a stalled seed to resume from its preceding checkpoint for diagnosis. The annotated `benchmark-results-<run-id>-<attempt>` tag keeps the completed outcomes, growth curves, source identities, unfinished seeds and workflow link after those artifacts expire; it does not keep snapshot payloads. A seed's job prints `benchmark.log` whether the benchmark passes or fails. A Chrome start that times out (puppeteer's 30 s wait for the WS endpoint, which lost 4 of about 256 blackbox seeds on 2026-11-13) is retried twice by `launchBrowser` in `ts/test/differential/harness.ts`, and the job also re-runs the whole benchmark up to twice when the log shows that timeout and no `outcomes.json` was written, which covers target refs older than the harness retry. The `timeout-scale` input sets `INTEGRATION_TIMEOUT_SCALE` for the seed (default 1); `0.0001` cuts the launch wait to 3 ms, so every Chrome start times out, which is how that path is tested.
