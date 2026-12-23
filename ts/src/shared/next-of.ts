/**
 * @file
 *
 * The step of a switch that cycles through a list of values.
 */

/**
 * The value after `current`, wrapping from the last to the first.
 *
 * It goes by the position alone and returns whatever stands there. `null` and `undefined` are real values in the menu's
 * lists (the original's own setting, at the head of `ENEMY_LEVELS`, `ENEMY_COUNTS` and `KILLED_LANDS`), so a fallback
 * that reads either as "missing" (`??`, a destructuring default) sticks the switch on its last value. Only an empty list
 * gives `current` back.
 *
 * @param values - The values in cycling order.
 * @param current - The value now.
 * @returns The next value.
 */
export function nextOf<T>(values: readonly T[], current: T): T {
  const nextIndex = (values.indexOf(current) + 1) % values.length;
  return values.reduce((next: T, value: T, index: number) => index === nextIndex ? value : next, current);
}
