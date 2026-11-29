/**
 * @file
 * A game duration as a clock reading: `m:ss` (or `mm:ss`) under an hour, `h:mm:ss` from an hour on. The original
 * game's results screen sliced `mm:ss` out of an ISO date, which dropped the hours, so a 1:06:32 game read 06:32.
 */

const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const TIME_PART_DIGITS = 2;

export interface FormatDurationOptions {
  /** Pad the minutes to two digits under an hour (`06:32`), as the original's results screen does. */
  readonly padMinutes?: boolean;
}

/**
 * Formats a duration as a clock reading, rounding down to whole seconds.
 *
 * @param milliseconds - The duration; a negative one reads as zero.
 * @param options - The formatting options.
 * @returns `m:ss` (or `mm:ss` with `padMinutes`) under an hour, `h:mm:ss` from an hour on.
 */
export function formatDuration(milliseconds: number, options: FormatDurationOptions = {}): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / MILLISECONDS_PER_SECOND));
  const seconds = String(totalSeconds % SECONDS_PER_MINUTE).padStart(TIME_PART_DIGITS, '0');
  const totalMinutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const hours = Math.floor(totalMinutes / MINUTES_PER_HOUR);
  if (hours > 0) {
    return `${String(hours)}:${String(totalMinutes % MINUTES_PER_HOUR).padStart(TIME_PART_DIGITS, '0')}:${seconds}`;
  }
  const minutes = String(totalMinutes);
  return `${options.padMinutes ? minutes.padStart(TIME_PART_DIGITS, '0') : minutes}:${seconds}`;
}
