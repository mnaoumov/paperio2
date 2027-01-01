# Killed land

**The `ts/` reconstruction can hand a killed unit's land to its killer** (`ts/src/land.ts`, owner request 2026-12-22); the
README's *Killed land* paragraph (in *Enemy modes*) is the user-facing contract. `EnemySettings.land` (`'killer'`, left out
for the original's) sets `Game.killersTakeLand`, beside the enemy modes rather than one of them.

- **A unit may own several territories.** `Unit.base` stays one simple outline: the piece the unit is on or last left, so
  `unit.in === unit.base` still means "home" everywhere. The others are `Unit.lands`, empty unless the setting has been on.
  **Code that means "all of a unit's land" reads `unit.territories` (or `unit.square`), never `unit.base`**: rendering, the
  minimap, the percent, spawning, the exposure sound and the save's path check do.
- **Changes are queued and settled after the unit's step.** `kill`, `handleReturn` and `handleOtherLand` only push onto
  `Game.landChanges`; `handleUnitMovements` calls `settleLand` once `moveUnit` is through. Changing an outline inside
  the step breaks it, because the engine still walks the crossings it collected. The queue is empty between frames, so a
  snapshot does not carry it.
- **Outlines are identity-keyed.** The engine finds a trail's start and its crossings on an outline by the `Vector` object,
  so `geometry/regions.ts` (booleans on `clipper2-ts`, on a grid of 1e-4 units) gives back the input's own vectors for the
  vertices it keeps. An outline that touches itself in a vertex cannot be held at all: such a union is refused and the
  pieces stay apart. `Polygon.remove` twice on one segment removes another segment from its vertices, so never do it.
- **A changed outline needs every trail over it traced again** (`retraceTrails`, `geometry/crossings.ts`), since the engine
  records a crossing only while a unit makes it. The owner's own trail goes through `settleOwnTrail`: it closes if it has
  come onto the new land, and otherwise starts where it last leaves the land.
  **A touch is recorded too**, as an enter and a leave at one point, the way the engine does it: `handleReturn` looks up a
  record at every trail point that is on an outline, and threw `Value is undefined` where the retrace had dropped one.
- **Off is the original**: nothing is queued, `lands` is always empty, and no draw call, vector or random draw is added, which
  the differential suite checks. `rollout` refuses a game with the setting on.
- **Proven by** `src/land.test.ts` (each case, with the outlines' invariants checked after every step) and
  `test/differential/killed-land.integration.test.ts` (30 bots in a free-for-all for 80 s: every killer gains its victim's
  land, a save with pieces round-trips, no frame throws). The benchmark's `--enemies <mode>+land` plays it.
  Its area check allows 2%, because a victim killed by a capture still counts the ground that capture has just taken: over
  longer games that overlap reached 7% and is no loss of land.
- **The engine's `Бывает ли такое?` throw in `moveUnit` is the original's own guard**, not this feature's: units steered at
  random in a tight crowd reach it about as often with the setting off (14 of 40 fuzz seeds) as on (12 of 40).

## Cut-off land

**A second setting hands the parts a capture cuts off a territory to the cutter** (owner request 2026-12-23).
`EnemySettings.cutOff` (`'cutter'`, left out for the original's) sets `Game.cuttersTakeLand`. It is independent of Killed
land, and everything above holds for it too: with either setting on a unit may own several territories.

- **Two places cut, and each queues a `cut-off` change** with the parts the owner lost: `mergeComeback` in `handleReturn`
  (an ordinary capture over a `base`; its lost part still includes ground the capture took) and `takeGround` in `land.ts`
  (a `Unit.lands` piece, or a join's cut). A new place that cuts an outline must queue one as well.
- **`settleCutOff` gives the cutter only what no unit holds**, by subtracting every territory first, so the order of the
  changes in the queue does not matter and nothing is handed over twice. `giveLand`, which inheritance uses too, then
  merges it or keeps it as a piece.
- **`pinVertices` comes before the merge**: a vertex only the clipper has made is rounded off the cutter's outline by up
  to 1e-4, and without it on that outline the two do not join along a slanted border. The engine shares its own crossings
  already, so this shows only when separate pieces are cut: with both settings on it fired in 9 of 74 hand-overs of a
  random-walk fuzz and changed the merge in one. `land.test.ts` feeds such a part in directly.
- **The invariant to test with**: with the setting on, no ground held before a step in which nobody dies is held by nobody
  after it. Compare ground, not the total area all units hold: the cutter's own capture hides the loss in the total.
  `killed-land.integration.test.ts` checks it on real bots, `src/land.test.ts` has each case, and the benchmark's
  `--enemies <mode>+cut` (or `+land+cut`) plays it.
