/**
 * @file
 *
 * The "Killed land" setting in the page: a crowded free-for-all, with the whitebox demo autopilot as the player, in which
 * bots kill each other all the time. With the setting on, every killer's land must grow by at least what its victim
 * held, a save taken while some unit holds land in several pieces must come back the same, and no frame may throw. With
 * it off, nobody ever holds a second piece.
 *
 * The "Cut-off land" setting in the same game: with it on, no ground a unit held may be held by nobody after a frame in
 * which nobody dies, because the parts a capture cuts off go to the cutter. With it off, cuts do leave ground empty. The
 * check compares ground, sampled on a grid, and not the total area: the cutter's own capture hides a loss in the total.
 */

import type { Browser } from 'puppeteer-core';

import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { promisify } from 'node:util';
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it
} from 'vitest';

import type { Scenario } from './harness.ts';
import type {
  PageEnemySettings,
  PagePlainPoint,
  PageUnit
} from './page-instrumentation.ts';

import { INTEGRATION_TEST_TIMEOUT_MILLISECONDS } from '../../scripts/integration-timeout.ts';
import {
  launchBrowser,
  openVariant,
  TS_ROOT
} from './harness.ts';

const TIMEOUT_MILLISECONDS = INTEGRATION_TEST_TIMEOUT_MILLISECONDS;
const FRAME_MILLISECONDS = 1000 / 60;
const BOOT_FRAMES = 120;
/** 80 seconds of game time at 60 frames a second. */
const PLAY_FRAMES = 4800;
const SEED = 5;
const CROWDED_BOTS = 30;
/** The distance between the points ground is sampled at, in world units. */
const GROUND_STEP = 5;
/** Set to a folder to keep a picture of the last frame of each run. */
const SCREENSHOT_DIRECTORY = process.env['KILLED_LAND_SCREENSHOT_DIR'];

interface LandSettings {
  readonly cutOff?: 'cutter';
  readonly land?: 'killer';
}

interface LandStats {
  /** The frames in which ground became empty though nobody died. */
  readonly emptied: readonly string[];
  readonly frameErrors: number;
  /** The frames compared: those in which some unit's land changed and nobody died. */
  readonly groundChecks: number;
  /** Kills by a unit that outlived the step. */
  readonly kills: number;
  /** Units that held land in several pieces, summed over the frames. */
  readonly piecesFrames: number;
  readonly saved: null | SavedLand;
  /** The kills whose killer did not gain at least the victim's land. */
  readonly shortfalls: readonly string[];
}

/** A killer in the step it killed in, and the land it must hold after it. */
interface PendingKill {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by killed-land.integration.test.ts (play).
  expected: number;
  readonly killer: PageUnit;
  readonly name: string;
}

interface SavedLand {
  readonly after: string;
  readonly before: string;
}

async function play(browser: Browser, name: string, land: LandSettings): Promise<LandStats> {
  const scenario: Scenario = { expectedCoverage: {}, frames: 0, keys: [], name: 'killed land', seed: SEED, startFrame: 0 };
  const page = await openVariant(browser, 'reconstruction', scenario, { traceCanvas: false });
  const settings: PageEnemySettings = { count: CROWDED_BOTS, ...land, level: 1, mode: 'free-for-all', vision: 'whitebox' };
  try {
    const stats = await page.evaluate(
      async (bootFrames: number, frames: number, milliseconds: number, chosen: PageEnemySettings, groundStep: number): Promise<LandStats> => {
        for (let frame = 0; frame < bootFrames; frame++) {
          await window.__differential.step(milliseconds);
        }
        const api = window.paperio2api;
        if (!api.start || !api.attachAutopilot || !api.setEnemySettings) {
          throw new Error('This build has no enemy modes.');
        }
        api.setEnemySettings(chosen);
        api.start('Probe', '', undefined, undefined, undefined, true);
        window.__autopilot = api.attachAutopilot('whitebox');
        const { game } = api;
        const pending: PendingKill[] = [];
        const kill = game.kill.bind(game);
        game.kill = (unit, killer, reason): void => {
          if (unit && !unit.death) {
            deaths++;
          }
          if (unit && killer && !unit.death) {
            const known = pending.find((entry) => entry.killer === killer);
            const gain = areaOf(unit);
            if (known) {
              known.expected += gain;
            } else {
              pending.push({ expected: areaOf(killer) + gain, killer, name: `${killer.name ?? ''} killed ${unit.name ?? ''}` });
            }
          }
          kill(unit, killer, reason);
        };
        function describeLand(): string {
          return JSON.stringify(game.units.map((unit) => [unit.name, unit.square?.toFixed(6), (unit.lands ?? []).map((piece) => piece.square.toFixed(6))]));
        }
        const emptied: string[] = [];
        let deaths = 0;
        let groundChecks = 0;
        let kills = 0;
        let piecesFrames = 0;
        let saved: null | SavedLand = null;
        const shortfalls: string[] = [];
        async function saveAndLoad(): Promise<SavedLand> {
          const before = describeLand();
          const payload = await api.encodeSnapshot?.(api.captureSnapshot?.());
          api.restoreSnapshot?.(await api.decodeSnapshot?.(payload ?? ''));
          return { after: describeLand(), before };
        }
        // Copied, because the engine reshapes an outline in place.
        function outlinesOf(unit: PageUnit): PagePlainPoint[][] {
          return [unit.base, ...unit.lands ?? []].map((piece) => piece.polygon.segments.map(({ start }) => ({ x: start.x, y: start.y })));
        }
        // The sample points an outline holds, as "row,column", found row by row from where its sides cross the row.
        function groundOf(outlines: readonly (readonly PagePlainPoint[])[]): Set<string> {
          const ground = new Set<string>();
          for (const outline of outlines) {
            const rows = new Map<number, number[]>();
            for (const [index, start] of outline.entries()) {
              const end = outline[(index + 1) % outline.length] ?? start;
              const [low, high] = start.y < end.y ? [start, end] : [end, start];
              for (let row = Math.ceil(low.y / groundStep); row * groundStep < high.y; row++) {
                const x = low.x + (high.x - low.x) * (row * groundStep - low.y) / (high.y - low.y);
                rows.set(row, [...rows.get(row) ?? [], x]);
              }
            }
            for (const [row, unsorted] of rows) {
              const crossings = unsorted.sort((left, right) => left - right);
              for (let index = 0; index + 1 < crossings.length; index += 2) {
                for (let column = Math.ceil((crossings[index] ?? 0) / groundStep); column * groundStep < (crossings[index + 1] ?? 0); column++) {
                  ground.add(`${String(row)},${String(column)}`);
                }
              }
            }
          }
          return ground;
        }
        function areaOf(unit: PageUnit): number {
          return unit.square ?? 0;
        }
        function canSave(): boolean {
          return game.player !== null && !game.player.death && !game.pendingGameOver;
        }
        for (let frame = 0; frame < frames; frame++) {
          const held = game.units.map((unit) => ({ area: areaOf(unit), outlines: outlinesOf(unit), unit }));
          const deathsBefore = deaths;
          await window.__differential.step(milliseconds);
          const changed = held.filter(({ area, unit }) => areaOf(unit) !== area);
          if (deaths === deathsBefore && changed.length > 0) {
            groundChecks++;
            const after = groundOf(game.units.flatMap(outlinesOf));
            for (const { outlines, unit } of changed) {
              const lost = [...groundOf(outlines)].filter((point) => !after.has(point));
              if (lost.length > 0) {
                emptied.push(`frame ${String(frame)}: ${unit.name ?? ''} lost ${String(lost.length)} points, the first at ${String(lost[0])}`);
              }
            }
          }
          for (const { expected, killer, name: label } of pending.splice(0)) {
            if (killer.death) {
              continue;
            }
            kills++;
            // A victim killed by a capture still counts the ground that capture has just taken, so the sum is a little high.
            if (areaOf(killer) < expected * 0.98) {
              shortfalls.push(`frame ${String(frame)}: ${label}, ${String(killer.square)} of ${String(expected)}`);
            }
          }
          const holders = game.units.filter((unit) => (unit.lands ?? []).length > 0).length;
          piecesFrames += holders;
          if (!saved && holders > 2 && frame > frames / 4 && canSave()) {
            saved = await saveAndLoad();
          }
        }
        return { emptied, frameErrors: game.frameErrors ?? 0, groundChecks, kills, piecesFrames, saved, shortfalls };
      },
      BOOT_FRAMES,
      PLAY_FRAMES,
      FRAME_MILLISECONDS,
      settings,
      GROUND_STEP
    );
    if (SCREENSHOT_DIRECTORY !== undefined) {
      const picture = await page.evaluate(() => window.paperio2api.game.view.toDataURL('image/png'));
      await writeFile(join(SCREENSHOT_DIRECTORY, `land-${name}.png`), Buffer.from(picture.replace(/^.*,/, ''), 'base64'));
    }
    return stats;
  } finally {
    await page.browserContext().close();
  }
}

describe('killed land', () => {
  let browser: Browser | undefined;

  beforeAll(async () => {
    await promisify(execFile)(process.execPath, ['build.mjs'], { cwd: TS_ROOT });
    browser = await launchBrowser();
  }, TIMEOUT_MILLISECONDS);

  afterAll(async () => {
    await browser?.close();
  });

  function requireBrowser(): Browser {
    if (!browser) {
      throw new Error('The browser did not start');
    }
    return browser;
  }

  it('goes to the killer with the setting on, bots included, and survives a save', async () => {
    const stats = await play(requireBrowser(), 'killed', { land: 'killer' });
    expect(stats.shortfalls).toEqual([]);
    expect(stats.kills).toBeGreaterThan(10);
    expect(stats.piecesFrames).toBeGreaterThan(0);
    expect(stats.saved).not.toBeNull();
    expect(stats.saved?.after).toBe(stats.saved?.before);
    expect(stats.frameErrors).toBe(0);
  }, TIMEOUT_MILLISECONDS);

  it('becomes empty with the setting off', async () => {
    const stats = await play(requireBrowser(), 'original', {});
    expect(stats.kills).toBeGreaterThan(10);
    expect(stats.shortfalls.length).toBeGreaterThan(stats.kills / 2);
    expect(stats.piecesFrames).toBe(0);
    expect(stats.emptied.length).toBeGreaterThan(0);
    expect(stats.frameErrors).toBe(0);
  }, TIMEOUT_MILLISECONDS);

  it.each<[string, LandSettings]>([
    ['cut-off', { cutOff: 'cutter' }],
    ['cut-off-and-killed', { cutOff: 'cutter', land: 'killer' }]
  ])('leaves nothing a capture cuts off empty with the setting on (%s)', async (name, land) => {
    const stats = await play(requireBrowser(), name, land);
    expect(stats.emptied).toEqual([]);
    expect(stats.groundChecks).toBeGreaterThan(10);
    expect(stats.kills).toBeGreaterThan(10);
    expect(stats.frameErrors).toBe(0);
  }, TIMEOUT_MILLISECONDS);
});
