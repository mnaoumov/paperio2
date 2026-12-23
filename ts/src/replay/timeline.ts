/**
 * @file
 *
 * The replay player's time line: how far into the replay each frame is. It is not the game clock, which a practice
 * respawn puts back to its checkpoint, so it adds up the steps forward and lets a step back take no time.
 */

/** The longest one frame counts for, the engine's own bound (`MAX_DELTA_MILLISECONDS`): a computer put to sleep leaves a gap of hours. */
export const LONGEST_FRAME_MILLISECONDS = 10_000;
const HALF_DIVISOR = 2;

/**
 * Adds up the frames' lengths.
 *
 * @param times - Each frame's game-clock time, in milliseconds.
 * @returns For each frame, the milliseconds of play from the first one to it; never decreasing.
 */
export function elapsedTimes(times: readonly number[]): number[] {
  let total = 0;
  let previous = times[0] ?? 0;
  return times.map((time: number) => {
    total += Math.min(Math.max(time - previous, 0), LONGEST_FRAME_MILLISECONDS);
    previous = time;
    return total;
  });
}

/**
 * Finds the frame on screen at a time.
 *
 * @param elapsed - The time line, from {@link elapsedTimes}.
 * @param time - Milliseconds from the first frame.
 * @returns The last frame at or before that time, or 0 before the first one.
 */
export function frameAt(elapsed: readonly number[], time: number): number {
  let low = 0;
  let high = elapsed.length;
  // The first frame past the time is in [low, high].
  while (low < high) {
    const middle = Math.trunc((low + high) / HALF_DIVISOR);
    if ((elapsed[middle] ?? Infinity) <= time) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }
  return Math.max(low - 1, 0);
}
