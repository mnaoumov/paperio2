/**
 * @file
 *
 * The "Enemies on the minimap" setting. The original's minimap shows the player's own territory, trail and position,
 * and nothing of anybody else's: its only sign of an enemy is the minimap's frame turning red while a unit is inside
 * the player's base. That is the original's own design, kept by the reconstruction call for call (the differential
 * test compares the two), so drawing the enemies is an addition, off by default.
 *
 * When it is on, every other living unit's territory is drawn in its own color, faded, under the player's, and its
 * head as a dot in its trail color. Trails are left out: on a minimap a trail is a hairline that reads as noise.
 * The blackbox pilot masks the minimap and the whitebox reads game state, so neither pilot sees more with it on.
 */

import { FULL_TURN } from './shared/constants.ts';

/** Where the setting is remembered, `on` or `off`. Off (the default) draws the minimap as the original does. */
export const MINIMAP_ENEMIES_STORAGE_KEY = 'paperio2.minimapEnemies';

/** How opaque an enemy's territory is on the minimap, so the player's own ground, drawn on top, stands out. */
export const MINIMAP_ENEMY_TERRITORY_ALPHA = 0.55;

/** The canvas calls {@link drawMinimapEnemies} makes. */
export type MinimapEnemiesContext = Pick<CanvasRenderingContext2D, 'arc' | 'beginPath' | 'fill' | 'fillStyle' | 'globalAlpha' | 'restore' | 'save'>;

/** What the minimap draws of an enemy: the parts of a unit it reads. */
export interface MinimapEnemy {
  readonly base: MinimapEnemyBase;
  /** Its other pieces of land, if any (see `land.ts`). */
  readonly lands?: readonly MinimapEnemyBase[];
  readonly position: MinimapEnemyPosition;
  readonly skin: MinimapEnemySkin;
}

/** An enemy's territory. */
export interface MinimapEnemyBase {
  readonly polygon: MinimapEnemyPolygon;
}

/** The outline of an enemy's territory, `null` before its path is built. */
export interface MinimapEnemyPolygon {
  readonly path: null | Path2D;
}

/** Where an enemy's head is, in world units. */
export interface MinimapEnemyPosition {
  readonly x: number;
  readonly y: number;
}

/** An enemy's skin: the colors the minimap draws it in. */
export interface MinimapEnemySkin {
  readonly colors: MinimapEnemySkinColors;
}

/** The territory color (`main`) and the trail color (`back`). */
export interface MinimapEnemySkinColors {
  readonly back: string;
  readonly main: string;
}

/**
 * Draws the enemies onto the minimap, in the minimap's world coordinates.
 *
 * @param ctx - The context, already translated and scaled to the minimap.
 * @param enemies - The units to draw, the player excluded.
 * @param headRadius - The radius of a head's dot, in world units.
 */
export function drawMinimapEnemies(ctx: MinimapEnemiesContext, enemies: readonly MinimapEnemy[], headRadius: number): void {
  if (enemies.length === 0) {
    return;
  }
  ctx.save();
  ctx.globalAlpha = MINIMAP_ENEMY_TERRITORY_ALPHA;
  for (const enemy of enemies) {
    for (const { polygon: { path } } of [enemy.base, ...enemy.lands ?? []]) {
      if (path) {
        ctx.fillStyle = enemy.skin.colors.main;
        ctx.fill(path);
      }
    }
  }
  ctx.globalAlpha = 1;
  for (const enemy of enemies) {
    ctx.beginPath();
    ctx.arc(enemy.position.x, enemy.position.y, headRadius, 0, FULL_TURN);
    ctx.fillStyle = enemy.skin.colors.back;
    ctx.fill();
  }
  ctx.restore();
}

export function readMinimapEnemies(): boolean {
  try {
    return localStorage.getItem(MINIMAP_ENEMIES_STORAGE_KEY) === 'on';
  } catch {
    return false;
  }
}

/**
 * Whether a frame draws the enemies on the minimap: the setting is on, and the frame need not look like the
 * original's (an in-game take without "Additions in recordings").
 *
 * @param minimapEnemies - The `minimapEnemies` config value, which the config screen may have written as a string.
 * @param looksOriginal - Whether the frame must look like the original's.
 * @returns Whether to draw them.
 */
export function showsMinimapEnemies(minimapEnemies: unknown, looksOriginal: boolean): boolean {
  return String(minimapEnemies) === 'true' && !looksOriginal;
}

export function writeMinimapEnemies(minimapEnemies: boolean): void {
  try {
    localStorage.setItem(MINIMAP_ENEMIES_STORAGE_KEY, minimapEnemies ? 'on' : 'off');
  } catch {
    // A blocked storage only means the setting is not remembered.
  }
}
