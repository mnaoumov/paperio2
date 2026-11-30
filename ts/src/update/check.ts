/**
 * @file
 *
 * Finds out whether a newer build is deployed than the one this page runs. A new run starts without reloading the
 * page, so a page left open keeps the bundle it loaded through any number of deploys: one was kept for 13 days.
 *
 * `build.mjs` writes `build.json` (`{ "commit": "<short sha>" }`) beside `app2.js`, and `pages.yml` deploys it. The
 * page reads it with `cache: 'no-store'`, so the 1.3 MB bundle is not fetched to learn its version, and compares its
 * commit with the `BUILD_COMMIT` the running bundle was built with.
 */

/** The file `build.mjs` writes beside the bundle. */
export const BUILD_INFO_FILE_NAME = 'build.json';

/** What the check reads from a response. */
export interface FetchedBuildInfo {
  json(): Promise<unknown>;
  readonly ok: boolean;
}

/** What the check needs from `fetch`, so a test can hand it a stub. */
export type FetchLike = (url: string, init: RequestInit) => Promise<FetchedBuildInfo>;

/**
 * Asks the server for the deployed build and returns its commit when it differs from the running one.
 *
 * @param fetchFn - `fetch`, or a stub.
 * @param buildInfoUrl - The URL of the deployed `build.json`.
 * @param runningCommit - The commit the running bundle was built from.
 * @returns The deployed commit when it is a different one; `null` when it is the same, or when nothing could be
 * learned (offline, no `build.json`, an unexpected shape).
 */
export async function findNewerBuild(fetchFn: FetchLike, buildInfoUrl: string, runningCommit: string): Promise<null | string> {
  try {
    const response = await fetchFn(buildInfoUrl, { cache: 'no-store' });
    if (!response.ok) {
      return null;
    }
    return newerCommit(await response.json(), runningCommit);
  } catch {
    return null;
  }
}

/**
 * Reads the commit out of a parsed `build.json`.
 *
 * @param buildInfo - The parsed file.
 * @param runningCommit - The commit the running bundle was built from.
 * @returns The file's commit when it is a non-empty string other than `runningCommit`, else `null`.
 */
export function newerCommit(buildInfo: unknown, runningCommit: string): null | string {
  if (typeof buildInfo !== 'object' || buildInfo === null || !('commit' in buildInfo)) {
    return null;
  }
  const commit: unknown = buildInfo.commit;
  if (typeof commit !== 'string' || commit === '' || commit === runningCommit) {
    return null;
  }
  return commit;
}
