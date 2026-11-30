import {
  describe,
  expect,
  it
} from 'vitest';

import type { FetchLike } from './check.ts';

import {
  findNewerBuild,
  newerCommit
} from './check.ts';

const URL_OF_BUILD_INFO = 'https://example.test/paperio2/ts/dist/build.json';

function respond(ok: boolean, body: unknown): FetchLike {
  return async () => Promise.resolve({ json: async () => Promise.resolve(body), ok });
}

describe('newerCommit', () => {
  it('returns the deployed commit when it differs', () => {
    expect(newerCommit({ commit: 'bbbbbbb' }, 'aaaaaaa')).toBe('bbbbbbb');
  });

  it('returns null for the running commit', () => {
    expect(newerCommit({ commit: 'aaaaaaa' }, 'aaaaaaa')).toBeNull();
  });

  it.each([null, 'x', 1, {}, { commit: null }, { commit: '' }, { commit: 7 }])('returns null for %j', (buildInfo) => {
    expect(newerCommit(buildInfo, 'aaaaaaa')).toBeNull();
  });
});

describe('findNewerBuild', () => {
  it('asks past every cache', async () => {
    const calls: [string, RequestInit][] = [];
    async function fetchFn(url: string, init: RequestInit): ReturnType<FetchLike> {
      calls.push([url, init]);
      return Promise.resolve({ json: async () => Promise.resolve({ commit: 'bbbbbbb' }), ok: true });
    }
    await expect(findNewerBuild(fetchFn, URL_OF_BUILD_INFO, 'aaaaaaa')).resolves.toBe('bbbbbbb');
    expect(calls).toEqual([[URL_OF_BUILD_INFO, { cache: 'no-store' }]]);
  });

  it('returns null for the same build', async () => {
    await expect(findNewerBuild(respond(true, { commit: 'aaaaaaa' }), URL_OF_BUILD_INFO, 'aaaaaaa')).resolves.toBeNull();
  });

  it('returns null when the file is missing', async () => {
    await expect(findNewerBuild(respond(false, { commit: 'bbbbbbb' }), URL_OF_BUILD_INFO, 'aaaaaaa')).resolves.toBeNull();
  });

  it('returns null when the request fails', async () => {
    async function offline(): ReturnType<FetchLike> {
      return Promise.reject(new TypeError('Failed to fetch'));
    }
    await expect(findNewerBuild(offline, URL_OF_BUILD_INFO, 'aaaaaaa')).resolves.toBeNull();
  });

  it('returns null when the body is not JSON', async () => {
    async function broken(): ReturnType<FetchLike> {
      return Promise.resolve({ json: async () => Promise.reject(new SyntaxError('Unexpected token')), ok: true });
    }
    await expect(findNewerBuild(broken, URL_OF_BUILD_INFO, 'aaaaaaa')).resolves.toBeNull();
  });
});
