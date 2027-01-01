# Music and sound effects

**The `ts/` reconstruction has music and sound effects; the original has neither** (owner request, 2026-10-21). The README's *Music and sound effects* section is the user-facing contract.

- **Hooks:** `Game.sounds` (a `GameSounds`, `null` until the page attaches `audio/game-audio.ts`'s `GameAudio`) is told
  about the player's own moments only: `onCapture` from `handleReturn` (with the share of the arena taken),
  `onKill` and `onPlayerDeath` from `kill`, `onGameOver` from `finishGameOver`, `onPauseChange` from `pause` /
  `resume`, and `onRespawn` from `Practice.respawn`. The checkpoint clicks come from the practice controls in `ui.ts`.
  `audio/ui.ts`'s `useGameAudio` attaches it on the `game` route and drives the music by route.
- **Sound must never draw from `Math.random`.** The differential harness seeds `Math.random`, and the engine takes spawn
  positions from it, so one extra draw moves every later spawn. The first version shuffled the playlist with
  `Math.random` and failed all six scenarios at the player's spawn (frame 122). `audioRandom` in `audio/playlist.ts`
  reads `crypto.getRandomValues`, and a unit test asserts it never touches `Math.random`. The same holds for any new
  page-side randomness. Sound also never draws on the canvas, so the harness needs no switch for it.
- **Captures below 0.0001 of the arena are silent** (`captureCue`). Sliding along the base's edge re-enters it many times
  a second, each time taking under a millionth of the arena; the smallest real loop measured took 0.0018.
- **Warning loops** (`audio/exposure.ts`, `audio/exposure-loops.ts`, owner request 2026-10-22): two oscillator-built
  loops, open ground and enemy ground, read after every frame from a `game.frameObservers` entry that `GameAudio.attach`
  adds. Home and head exposure follow `player.in`; off home, any trail segment touching a living enemy's current
  territory also keeps the enemy loop on. `exposureOf` reads current polygons, including segments crossing a polygon
  with both endpoints outside, so a death or capture removing the ground drops the warning immediately. **It runs twice
  a frame (the audio observer and the recorder), so it must stay cheap:** it skips a territory whose box misses the
  trail's box and a trail segment whose box misses the territory's, with the boxes recomputed from the segments every
  call (the engine reshapes a territory in place and lets `Polygon.bounds` go stale). Without that filter it tested
  every trail segment against every enemy edge: on 2026-11-13 it took 20.5% of all main-thread time in plain play and
  dropped the frame rate whenever a long trail was out on open ground (0.3% with it, `npm run benchmark:frames --
  --profile`). A new per-frame reader of game geometry gets the same treatment.
  `desiredExposureMix` is silent with effects off, outside the `game` route, paused, dead and at home, and returns
  the shared `SILENT_MIX` then, so nothing (not even an `AudioContext`) is created while silent. Level and pulse rate
  rise with the trail in 16 steps up to 1500 units, so a growing trail does not reschedule automation every frame; each
  change is a 150 ms linear ramp from the current value. The differential page attaches `GameAudio` too, so the observer
  only reads: it never writes game state or draws `Math.random`.
- **Territory-loss alert** (`audio/territory-loss.ts`): `drawMinimap` sends the own-territory polygon's area share
  and size in rendered canvas pixels to `GameAudio.onMinimapDrawn` only after drawing it. It never reads bot plans, capture events or
  unclosed trails. A drop must reach both 0.0001 of the map and one minimap pixel; unchanged frames, growth
  and smaller edge slivers are silent. Drops less than 500 ms apart share one cue. Respawn, death, a new run, a
  resized minimap or a rewound clock resets the baseline. Paused frames do not sample. The CC0 `territory-loss`
  effect follows the effects toggle and the normal recorder cue path, including when muted.
- **Ducking** (`audio/ducking.ts`, owner report 2026-11-24: the open-ground loop was not heard over the music): every
  track plays through one music bus, and `MusicDucker` drops it to `MUSIC_DUCK_GAIN` (0.5, about -6 dB) over 0.15 s
  while either warning loop is above silence and while a `DUCKING_SOUNDS` effect (`kill`, `territory-loss`) plays, then
  brings it back over 0.6 s. A download ducks its music bed the same way, from the take's exposure log and cues
  (`video/music-duck.ts`), only when it carries the effects. The music is bass-heavy (its loudest band is 63 Hz, then
  125 Hz), and the old open-ground voice (55 + 110 Hz) sat 1.8 dB under it at the start of a trail; it is now a 220 Hz
  triangle with a 440 Hz sine. `audio/masking.test.ts` renders each loop at its quietest and requires it to clear the
  loudest track's level in its strongest octave band by 12 dB ducked and 6 dB unducked (measured: open 14.4 / 8.4,
  enemy 14.2 / 8.2); the music's band levels are a fixture there, with how to re-measure them. **A new or re-voiced cue
  needs a band above the music's bass**, and a new alert the player must not miss joins `DUCKING_SOUNDS`.
- **Recorder:** every gameplay cue is logged on the take's `RecordingTimeline` (`sound`), heard or not, at the game
  clock's time, and a respawn's cut drops the cues after the checkpoint's keyframe. They are stored on the take's record
  (`sounds`). The practice sounds (`PRACTICE_SOUNDS`) are never logged. Music is never
  recorded: `video/audio-mix.ts` renders the effects plus an optional music bed (`planMusicBed`, crossfaded, over the
  final cut length) with `OfflineAudioContext` in 10 s windows, fed to the muxer as the video packets reach each window,
  and encodes AAC, or Opus where AAC cannot be encoded. The Recordings panel's **Sound** setting (`VideoSettings.audio`)
  picks what goes in.
- **Warning loops in a take** (2026-10-23): the recorder itself logs the loops' mix after each frame
  (`RecordingTimeline.exposure`, only when it changes, computed with effects forced on, so heard or not like the cues),
  stored as the record's `exposures` and cut by a respawn like the cues. `video/exposure-track.ts` turns the log into
  per-voice level and pulse-rate envelopes with the live 150 ms ramps (`video/envelope.ts` holds the envelope maths the
  music bed shares) and builds the live voices (`buildExposureVoice`) in each mix window, only with the effects. **A
  window with a loop in it renders a 2 s lead-in that is trimmed off**, and every oscillator starts inside it at the phase
  it would have run to since video time 0 (a carrier by frequency x time, the pulse by the area under its rate), so the
  loops carry on across the 10 s windows with no click at the seam. Measured in Chrome: the sample-to-sample jump at the
  seam is 0.00075, against steps of up to 0.0086 in the half second before it.
- **Assets** are in `assets/audio/` (`music/`, `sounds/`, `CREDITS.md`), all CC0 by Juhani Junkala from OpenGameArt.
  `sw.js` precaches the effects; music is cached as each track plays. Only the track playing is kept decoded (about
  25 MB).
