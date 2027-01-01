# Input, steering and the on-screen joystick

- `joystick.js` + `joystick.css` — hand-written on-screen joystick (added by this repo, not part of the original). See the input contract below. A bottom-left `#joystick-toggle` button and the `J` key show or hide it on any device; the choice is stored in `localStorage` under `paperio2.joystick` (`shown`/`hidden`, every access in try/catch), and with none stored it is shown on touch-likely sessions (coarse pointer, touch support, or a viewport <= 820 px) and hidden otherwise. **The toggle must never take keyboard focus** (`tabIndex = -1`, `preventDefault` on pointer/mouse down, `blur()` after click): the engine reads keys only when `event.target === document.body`, so a focused button silently kills arrow/WASD steering.
- **Keys already taken:** the engine steers on arrows/WASD/C and `G` toggles its debug graph; the app uses Z X K P J V M N H L O I Esc.

## Input / steering contract (how the joystick drives the engine)

Determined by decoding `app2.js` (`readInput()` and the input listeners). Useful if the joystick or any other synthetic-input feature needs changing — you do **not** need to re-decode:

- The engine keeps four boolean flags on its controller: `up` / `down` / `left` / `right`. Its key handler (`onKeyChange`) toggles them on **keydown/keyup**, keyed by `event.keyCode`: ↑=38 / W=87, ↓=40 / S=83, ←=37 / A=65, →=39 / D=68.
- **Guard:** `onKeyChange` only reacts when `event.target === document.body`. So synthetic key events must be dispatched on `document.body`. Also note `KeyboardEvent`'s constructor ignores `keyCode`/`which`; force them via `Object.defineProperty`.
- **Steering (`readInput`, per frame):** if any key is held, the engine *sums* the active flag unit-vectors into a target vector and rotates the heading toward it, clamped by the turn rate — so holding **two adjacent** arrows (e.g. up+right) produces a **diagonal**. `joystick.js` uses this for 8-way control.
- If no key is held, the engine falls back to pointer aiming: `direction = normalize(touch/mouse position − screen center)` (absolute, analog). The keyboard branch takes priority, so the joystick cleanly overrides the native touch aiming whenever a key is held.
- Decoding tip: the string array `a0_0xf543` is **rotated at load** by a self-defending IIFE called with `(a0_0xf543, 0x133)`. To resolve an index correctly, eval the array declaration + the `a0_0x2b1e` decoder + that rotation IIFE together, then call `a0_0x2b1e('0x…')` — static array indexing gives wrong strings.
