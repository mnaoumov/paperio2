/**
 * @file
 *
 * Measures what a territory lost, and how much of that loss was the far side of a split.
 *
 * The engine keeps a territory as one polygon. When a unit closes a capture whose trail entered a territory and left it
 * again, `Game.handleReturn` (its `mergeComeback`) cuts that polygon along the trail into two parts: the owner keeps
 * the part it stands in (or, while it is out, the part its own trail started from), and loses the other one whole,
 * whether or not the capture covers it. The capturer gains only its own loop, so the far side of a split becomes
 * nobody's ground. A trail that only bites a corner costs the corner; one that runs across a narrow neck costs
 * everything beyond the neck.
 */

import type { Point } from './plane.ts';

import {
  HALF,
  pointInPolygon
} from './plane.ts';

/** A measured loss: how much ground went, and how much of it no other unit took, which is the far side of a split. */
export interface MeasuredLoss {
  readonly lost: number;
  readonly neutral: number;
}

/**
 * Measures a loss after the fact, on a grid: ground inside the outline before and outside it after is lost, and lost
 * ground inside no other unit's territory is neutral. A plain bite goes to the unit that bit; the part beyond a split
 * goes to nobody.
 *
 * @param before - The outline before the loss.
 * @param after - The outline after it.
 * @param others - The other units' outlines after it.
 * @param spacing - The grid's spacing.
 * @returns The lost and neutral areas, in world units squared.
 */
export function measureLoss(before: readonly Point[], after: readonly Point[], others: readonly (readonly Point[])[], spacing: number): MeasuredLoss {
  // The lost ground is bounded by the old outline's vertices that are now outside and by the cut, whose vertices are
  // the new outline's vertices the old one did not have.
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  function widen(point: Point): void {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  let gone = false;
  for (const point of before) {
    if (!pointInPolygon(point, after)) {
      gone = true;
      widen(point);
    }
  }
  if (!gone) {
    return { lost: 0, neutral: 0 };
  }
  const old = new Set(before.map(key));
  for (const point of after) {
    if (!old.has(key(point))) {
      widen(point);
    }
  }
  minX -= spacing;
  minY -= spacing;
  maxX += spacing;
  maxY += spacing;
  const cell = spacing * spacing;
  let lost = 0;
  let neutral = 0;
  for (let y = minY + spacing * HALF; y < maxY; y += spacing) {
    for (let x = minX + spacing * HALF; x < maxX; x += spacing) {
      const point = { x, y };
      if (!pointInPolygon(point, before) || pointInPolygon(point, after)) {
        continue;
      }
      lost += cell;
      if (!others.some((outline) => pointInPolygon(point, outline))) {
        neutral += cell;
      }
    }
  }
  return { lost, neutral };
}

function key(point: Point): string {
  return `${String(point.x)},${String(point.y)}`;
}
