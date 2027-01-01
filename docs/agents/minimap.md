# Enemies on the minimap

**The original's minimap shows only the player, on purpose, and the `ts/` reconstruction keeps that by default**
(owner question, 2026-11-30: "only ourselves ... a deliberate choice?"). `drawMinimap` is a call-for-call copy of the
original's: the arena, the player's territory, trail, head and cities, and the frame, red while any unit is inside the
player's base, which is the original's only sign of an enemy. The differential suite proves the two match, so it was
the original game's design, not a reconstruction loss.

- **The addition** (`ts/src/minimap-enemies.ts`, unit-tested): `config.minimapEnemies` (default `false`, read as
  `String(...) === 'true'` like `leaderboardFitNames`) draws every other unit's territory at 0.55 alpha in its `main`
  colour, then each head as a dot in its `back` colour, before the player's own territory, so the player stays on top.
  Trails are left out. The Extras button `#minimap-enemies-toggle` sets it, stored as `paperio2.minimapEnemies`; the
  App writes it to `api.config`, which exists from boot, so no game needs to exist yet.
- **Faithful when off, and while a take looks original** (`showsMinimapEnemies` checks `game.looksOriginal`), so the
  differential suite plays the same canvas calls.
- **No pilot sees more with it on:** the blackbox masks the minimap (`HUD_MARGIN`), and the whitebox reads game state.
