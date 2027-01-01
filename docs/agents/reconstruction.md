# The reconstruction: where it came from and how it was recovered

- A readable, typed **reconstruction** of the engine lives in the **`ts/` project**
  (`ts/src/`, entry `ts/src/main.ts`). It is the single maintained deobfuscated source (the
  older root-level `app2.deobfuscated.js`/`.ts` copies have been removed). Originally one big
  IIFE in `app2.ts`, it has been **split into layered ES modules** — see
  [modules.md](modules.md) for the current file layout (`shared/`, `geometry/`, `i18n.ts`, `ui.ts`,
  `skins/`, `scoring.ts`, `particles.ts`, `entities/`, `controller.ts`, `game-render.ts`,
  `game-api.ts`, `engine.ts`; `main.ts` is the entry and `global.d.ts` holds the ambient
  `window`/DOM augmentations) and the no-circular-dependency / lint conventions. The engine was
  originally shipped with **preact** (10.4.2–10.5.4; treated as **10.5.4**) and **js-cookie**
  (2.2.x) inlined into the same bundle; those two libraries have been **extracted to real npm
  dependencies** (`ts/package.json` pins `preact@10.5.4` + `js-cookie@2.2.1`) and are now
  `import`ed instead of inlined.
  - Build: `cd ts && npm install && npm run build` → esbuild bundles `src/main.ts` + the two
    deps into `ts/dist/app2.js` (a self-contained browser IIFE, **behaviorally equivalent to
    `app2.js`** — verified: game boots, 16 units, 0 console errors). Typecheck: `npm run
    typecheck` (`tsc --noEmit`, 0 errors under `@tsconfig/strictest`).
  - Identifier state: **fully de-obfuscated — zero `_0x…` / `callbackN` identifiers remain.**
    The extracted preact/js-cookie internals carried their real upstream names; the game
    engine's own classes, functions, methods, parameters, and locals were recovered to
    meaningful names (a multi-agent pass inferred each from its usage, applied via scope-safe
    ts-morph renaming and verified by a headless boot). Enum-like constants are labelled
    from the engine's own strings (e.g. the kill-reason codes from the `deathReasons` array:
    `KILL_REASON_WIN`/`SELF_INTERSECTION`/`WALL`/`TRAIL`/`EXIT_POINT`/`SURROUNDED`/`SYSTEM`/
    `CAPITAL_SURROUNDED`).
  - **Rename-pass caveat (fixed):** collapsing two distinct obfuscated identifiers to the same
    recovered name introduced three variable-shadowing bugs where an inner callback parameter
    shadowed an outer one, silently diverging from `app2.js`: `Polygon.intersections`
    (`segment.intersect(segment)` — self-intersection), `DisplayList.remove` (`display !== display`
    — always false; dead code, no callers) and `SkinManager.release` (`skin != skin` — emptied the
    whole `usedBy` list on every death). All three are repaired and verified via CDP (`release`
    removes exactly one skin, `intersections` yields 0 crossings for a foreign segment). Watch for
    this collision class in any future renaming.
  - Types come from the dependencies too: the hand-written preact/js-cookie type declarations
    were removed in favour of the real `preact` / `@types/js-cookie` types (only the
    self-contained `Dispatch`/`Ref` aliases are kept). The engine's own structural types
    (`Vector`/`Unit`/`Bot`/`Config`/… shapes) remain declared inline.
  - The one-time deobfuscation toolchain (custom Babel string-inliner → `webcrack` under
    Node 22/24 → strip → scope-aware renames) lives in the git-ignored `research/deob/` —
    see `research/deob/NOTES.md`. Off-the-shelf deobfuscators alone can't inline `app2.js`'s
    rotated string array.
