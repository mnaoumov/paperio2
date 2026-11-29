/**
 * @file
 *
 * The local clock as the page sees it: the stamp the downloads are named by, and the time zone a stats log records.
 * Both follow the time zone the browser reports, which a privacy setting can make `UTC` whatever the machine's own
 * zone is; the page has no way past that, since `Intl` reports the same zone.
 */

const DATE_PART_DIGITS = 2;

/** The page's time zone at one moment. */
export interface LocalTimeZone {
  /** The IANA name the browser reports, or `null` when it gives none. */
  readonly timeZone: null | string;
  /** Local time minus UTC, in minutes (`-360` for UTC-6). */
  readonly utcOffsetMinutes: number;
}

/**
 * The local date and time of a moment as `yyyy-mm-dd-hhmm`, the stamp in the download names.
 *
 * @param time - Milliseconds since the epoch, from `Date.now()`.
 * @returns The stamp.
 */
export function localStamp(time: number): string {
  const date = new Date(time);
  return `${String(date.getFullYear())}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

/**
 * The page's time zone at a moment.
 *
 * @param time - Milliseconds since the epoch, from `Date.now()`.
 * @returns The zone's name and offset.
 */
export function localTimeZone(time: number): LocalTimeZone {
  const offset = -new Date(time).getTimezoneOffset();
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
  return {
    timeZone: timeZone === '' ? null : timeZone,
    // `-0` would read as `-0` in a test and as `0` in JSON; keep it a plain zero.
    utcOffsetMinutes: offset === 0 ? 0 : offset
  };
}

function pad(value: number): string {
  return String(value).padStart(DATE_PART_DIGITS, '0');
}
