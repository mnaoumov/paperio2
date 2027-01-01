# Demo autopilot

**The `ts/` reconstruction can play itself** (`ts/src/autopilot/`, owner request 2026-10-21); the README's *Demo
autopilot* section is the user-facing contract and holds the benchmark table.

- **Hook:** `Game.autopilot` (an `AutopilotHook`, `null` unless the menu's Demo mode is on) gets `beforeInput()` right
  before `readInput` in `update` and `afterFrame()` at the end of `runFrame`. With it `null` nothing is called, so the
  differential test is unaffected. `GameApi.attachAutopilot(mode)` builds and attaches one; `autopilot/ui.ts`'s
  `useAutopilot` does that on the `game` route.
- **It steers only through `controller.mouse`**, the pointer `readInput` already turns into `game.direction`, so the
  player's speed, turn rate and 254-step angle apply. **Neither pilot may write game state, allocate from the engine's
  vector pool or draw `game.rng` / `Math.random`**: either would change the game it is watching, break the benchmark's
  replay of a seed, and shift snapshots. The whitebox works on plain `{ x, y }` copies (`autopilot/plane.ts`).
- **Hand-over:** a steering `keydown` (any `keyCode` the engine steers on, so the joystick's synthetic events count), a
  touch on the canvas or a trusted `mousedown` on it disengages; `O` (`KeyboardEvent.code`) re-engages. `I` toggles
  the overlay. The engine steers on arrows/WASD/C and `G` toggles its debug graph; the app uses Z X K P J V M N H L Esc.
  **A mouse that only moves must never take over** (owner, 2026-10-22): the pointer rests over the canvas after the menu's
  click, so the old 6 px move threshold handed every demo to a human who was not steering, and the player flew straight
  until `O`.
- **The demo runs itself:** while a pilot is on, `useAutopilot` starts the next round from the `results` route after
  `DEMO_RESTART_SECONDS` (5) through the App's `start`, the same path as the results screen's Play, and the readout counts
  it down; leaving `results` (Continue) cancels it. The menu's default stays Off (owner, 2026-10-22). Both halves are
  proven in `test/differential/demo-extras.integration.test.ts`.
- **Blackbox purity:** `autopilot/blackbox.ts` imports only `./plane.ts` and `./odometry.ts`, and
  `test/autopilot/blackbox-purity.test.ts` checks those imports and their dependencies. The driver
  hands it `grabDownscaledFrame(game.view)` (the canvas scaled down 4x) after each rendered frame, nothing else.
- **How the blackbox keeps its bearings and gets home** (`blackbox.ts`, `odometry.ts`): an odometer matches each
  classified frame's edges against a key frame, so the pilot knows its position, speed and heading from the ground
  sliding past, and remembers its trail and its exit point as positions rather than by colour (the trail's blend
  changes with the ground under it). The way back flies each candidate aim in `simulateReturn` (measured speed, the
  turn rate, the engine's wall slide: a step's part into the wall is dropped) and fails it on the remembered trail's
  raster; once a flight leaves the view it finishes as a straight line checked against the remembered trail itself
  (`trackCrosses`), so the exit point beyond the view is a real aim. Aims are taken only from the inside of own ground
  (`isOwnInside`): edges between foreign colours and the wall's dotted stroke blend into specks of the player's colour,
  which also made `capturedPixels` read a false capture. The last aim is kept while it stays within 25% + 10 frames of
  the best (`quickestAim`), or the aim flips between frames and the player curls over its own trail. With no reachable
  aim, `escape` prefers the clear heading that ends nearest the exit point. `guardWallTurn` is the whitebox's rule seen
  from pixels: the outward normal is the wall-distance gradient at the centre, and contact is a centre distance under
  12 (pressed, the player reads 10, because the avatar hides the edge). `--dump <dir>` on the benchmark writes the
  last 2 s of frames beside their classes, the remembered trail (yellow) and the aim (magenta); the minimap is not
  read, since the odometer already gives the way home beyond the view.
- **How the blackbox sees the bots that cut its trail** (`findThreat`, `recallThreat`): a threat is a thin foreign
  component (`thinForeign`) near the player or the remembered trail. **Greys are units, not text**: masking every grey
  hid dark grey bots and their trails entirely, so only the player's own name strip (`isOwnNameStrip`) stays masked;
  other names are thin strokes the erosion drops. Foreign ground within `HUD_MARGIN` of the HUD is skipped, because
  the leaderboard and minimap cut territory into trail-thin slivers. A threat is remembered in odometer coordinates for
  `THREAT_MEMORY_FRAMES` (120) and recalled while within the danger radius, so a bot that leaves the view or the radius
  still sends the pilot home (60 measured worse). A way out whose first stretch meets the wall's lookahead scores as
  blocked (`WALL_ROOM`).
- **A live game runs the pilots' heavy work in a worker** (`autopilot/worker.ts`, owner report 2026-10-22: "drops
  frames often"). Measured with `npm run benchmark:frames` (`test/benchmark/frame-times.ts`: real time, real
  `localhost` server, a rAF probe, hook timings, `--profile` for a CPU profile): the blackbox's frame reading took
  27 ms of every frame (readback 6, `decide` 20), which held the game at 30 fps, and the whitebox's `planLoop` stalled
  a frame for 40-450 ms every few seconds. `useAutopilot` attaches with `attachAutopilot(mode, true)`, which starts
  the worker (`worker-client.ts`); the benchmark and tests call `attachAutopilot(mode)` and stay synchronous, frame
  for frame, so a seed still replays (verified: `--why` traces identical before and after). The worker is bundled
  first by `build.mjs` and inlined as the `AUTOPILOT_WORKER_SOURCE` define, started from a blob, so `dist/` is still
  one file and `pages.yml`/`sw.js` need nothing. **Anything the worker imports must not touch the DOM at module
  level**: it runs `blackbox.ts` and `whitebox.ts` (which still imports `entities/units.ts`), and the
  `runs the demo pilots' heavy work in a worker` test in `demo-extras.integration.test.ts` fails if it stops booting.
  - **Whitebox delayed answers:** matching request ids and consecutive waiting updates do not freeze the player's
    pose. Before adopting a worker route, `planLoop` reruns the bounded `isFlyable` simulation for that single route
    from the current position and heading, against the current base and arena, and checks current enemies. An unsafe
    answer immediately requests a fresh plan; a still-flyable answer remains usable after movement. Candidate search
    stays in the worker. `whitebox.test.ts` covers delayed answers across consecutive waits, including opposite
    headings at the same moved position. These checks and the worker boot test establish no survival-rate parity
    with synchronous benchmarks; live-worker survival requires its own measurement.
  - **Blackbox:** the page scales the canvas with `createImageBitmap(view, { resizeWidth, resizeHeight, resizeQuality:
    'low' })` (byte-identical to `grabDownscaledFrame`'s `drawImage`, measured) and transfers it; the worker decides
    on the NEWEST frame it has when free, dropping the rest. A first version sent the next frame only after the last
    reply, which gave 18 decisions a second and 5-7 deaths per 90 s against 0-1 before; the newest-frame queue gives
    about 38 and plays as before. A decision lands about a frame later than in-frame, and `epoch` drops one from
    before a takeover. `Autopilot.blackbox` is `null` in this mode: read `blackboxDebug`.
  - **Whitebox:** `findLoop(PlanInput)` is the plan as plain data; `WhiteboxPilot.planner` sends it and the pilot holds
    in its base until the answer, which counts only while the pilot kept waiting update after update (`planPending`).
    `threatens` also got an exact speed-up (a bounding-circle reject and one pass over the samples), which made the
    synchronous benchmark about 35% faster with identical traces.
- **The overlay is its own `pointer-events: none` canvas**, so the recorder, which records `game.view`, never sees it.
  While the human steers and the overlay is on, `Autopilot.coach` keeps the whitebox planning without steering (the
  "assist" mode).
- **Whitebox model of a bot** (the facts it relies on, from `entities/bot-ai.ts` and `engine.ts`): a bot hunts the trail
  (`attack`) once the trail is within `max(vrange) * aggro * AGGRO_RANGE_FACTOR` while it is in `capture`/`exit`, or when
  it is the nearest bot to a trail longer than `botAttackTrackLength` (the pilot keeps trails under 85% of that). A loop
  is planned only when every hunting unit is farther from it than the player will be from home (`farthestHome`, a
  chamfer distance field over a raster of the base), and every other bot is beyond its trigger distance plus a share of
  the loop that grows when the bot heads toward it. The top candidates are flown in `simulateApproach` (60 steps a
  second, the turn rate, a radial wall slide) from the player's real position and heading, and rejected if they leave
  the base before the exit, touch their own trail or slide backwards.
- **Wall:** pressed against the wall, the engine turns the heading the shortest way, and a heading that swings through
  the outward normal reverses the slide back over the trail's last segment, which it kills as a death by the wall.
  `guardWallTurn` filters every steer, live and in `simulateApproach`, so that near the wall the heading never crosses
  the outward normal: a target back along the wall keeps the slide going forward, and an inward turn behind goes the
  long way round. With it, loops reach past the wall (`WALL_MARGIN` is negative) and take the last ring, and once the
  player holds 99% with no unit within 300 the pilot makes a forward-only lap along the wall (`sweepTarget`) to close
  the slivers left there.
- **Defence:** a bot trail through the player's base is cut from inside it (`homeVictimPoint`), only at points at least
  `HOME_CUT_DEPTH` (30) inside, and the cut is dropped the moment the player is outside; a bot whose pending capture
  (`pendingCapture`) would enclose the player in its base is cut wherever is nearest. Only a victim chased in the open is
  left out of the threat check: one cut from home can turn on the player's trail, which was the commonest death.
- **Loss stats, and splits** (`autopilot/split.ts`): a trail through a territory that is closed cuts the territory's
  polygon in two (`Game.handleReturn`'s `mergeComeback`), and the owner loses the whole far side, which then belongs
  to nobody. The whitebox's `stats` count each loss (`lossEvents`, `lostPercent`) and the part no other unit took
  (`neutralPercent`, `maxNeutralPercent`, `neutralOutPercent`), measured on an 8-unit grid; it only reads. On held-out
  seeds 65-74 the neutral part was 10-28% of the ground lost. A split defence (cut the trail with the largest stake
  first, go home to defend a stake of a quarter of the base) was measured on those seeds on 2026-11-29/30 and lowered
  the 15-minute share on 8 of 10 seeds (4 deaths against 5), so it was removed; it is in the history of commit 4681201.
