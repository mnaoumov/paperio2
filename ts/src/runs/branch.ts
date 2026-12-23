/**
 * @file
 *
 * Where a run came from when it was taken over from a replay (**Play from here** in `replay/viewer.ts`): its stats log
 * and its replay log both carry it in their header. Types only, so the Node report script can import it.
 */

export interface RunBranch {
  /** The commit the source replay was recorded by, or `null` when that build was made outside a checkout. */
  readonly commit: null | string;
  /** The source replay's frame the run goes on from, counted from 0. */
  readonly frame: number;
  /** That frame's time in the source replay, in seconds from the replay's start. */
  readonly seconds: number;
  /** When the source run started, ISO 8601 UTC, as its replay log's header says. */
  readonly startedAt: string;
}
