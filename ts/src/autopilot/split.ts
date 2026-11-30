/**
 * @file
 *
 * What a trail run through a territory costs its owner once the trail's unit gets home.
 *
 * The engine keeps a territory as one polygon. When a unit closes a capture whose trail entered a territory and left it
 * again, `Game.handleReturn` (its `mergeComeback`) cuts that polygon along the trail into two parts: the owner keeps
 * the part it stands in (or, while it is out, the part its own trail started from), and loses the other one whole,
 * whether or not the capture covers it. A trail that only bites a corner costs the corner; one that runs across a
 * narrow neck costs everything beyond the neck. This module estimates that cost before it happens.
 */

import type { Point } from './plane.ts';

import {
  HALF,
  pointInPolygon,
  signedArea
} from './plane.ts';

/** A stretch through a territory needs a way in and a way out. */
const MIN_CROSSINGS = 2;

/** A measured loss: how much ground went, and how much of it no other unit took, which is the far side of a split. */
export interface MeasuredLoss {
  readonly lost: number;
  readonly neutral: number;
}

/** A point where a trail crosses the outline. */
interface Crossing {
  /** The outline edge crossed: from vertex `edge` to the next. */
  readonly edge: number;
  /** How far along that edge, from 0 to 1. */
  readonly edgeT: number;
  readonly point: Point;
  /** The trail segment it lies on, and how far along it. */
  readonly segment: number;
  readonly t: number;
}

/** Where two segments cross: how far along the first, and along the second. */
interface SegmentHit {
  readonly t: number;
  readonly u: number;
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

/**
 * The area the owner of a territory loses when a trail run through it is closed: for each stretch of the trail that
 * entered the outline and left it again, the part of the territory on the other side of that stretch from `keep`. A
 * trail still inside, or one that never got in, costs nothing yet. With several stretches the largest is returned.
 *
 * @param outline - The territory's outline.
 * @param trail - The trail's points, oldest first, ending at its unit's head.
 * @param keep - The point whose side the owner keeps: its position while it is inside, else its own trail's start.
 * @returns The area at stake, in world units squared.
 */
export function splitStake(outline: readonly Point[], trail: readonly Point[], keep: Point): number {
  const crossings = findCrossings(outline, trail);
  if (crossings.length < MIN_CROSSINGS) {
    return 0;
  }
  const total = Math.abs(signedArea(outline));
  let worst = 0;
  for (let index = 0; index + 1 < crossings.length; index++) {
    const entry = crossings[index];
    const exit = crossings[index + 1];
    if (!entry || !exit || !isInsideBetween(outline, trail, entry, exit)) {
      continue;
    }
    const piece = pieceAfter(outline, trail, entry, exit);
    const area = Math.min(total, Math.abs(signedArea(piece)));
    const lost = pointInPolygon(keep, piece) ? total - area : area;
    worst = Math.max(worst, lost);
  }
  return worst;
}

function findCrossings(outline: readonly Point[], trail: readonly Point[]): Crossing[] {
  const crossings: Crossing[] = [];
  for (let segment = 0; segment + 1 < trail.length; segment++) {
    const a = trail[segment];
    const b = trail[segment + 1];
    if (!a || !b) {
      continue;
    }
    const found: Crossing[] = [];
    for (let edge = 0; edge < outline.length; edge++) {
      const c = outline[edge];
      const d = outline[(edge + 1) % outline.length];
      if (!c || !d) {
        continue;
      }
      const hit = intersect(a, b, c, d);
      if (hit) {
        found.push({ edge, edgeT: hit.u, point: { x: a.x + (b.x - a.x) * hit.t, y: a.y + (b.y - a.y) * hit.t }, segment, t: hit.t });
      }
    }
    found.sort((left, right) => left.t - right.t);
    crossings.push(...found);
  }
  return crossings;
}

function intersect(a: Point, b: Point, c: Point, d: Point): null | SegmentHit {
  const abX = b.x - a.x;
  const abY = b.y - a.y;
  const cdX = d.x - c.x;
  const cdY = d.y - c.y;
  const denominator = abX * cdY - abY * cdX;
  if (Math.abs(denominator) < Number.EPSILON) {
    return null;
  }
  const acX = c.x - a.x;
  const acY = c.y - a.y;
  const t = (acX * cdY - acY * cdX) / denominator;
  const u = (acX * abY - acY * abX) / denominator;
  // Half-open on the edge, so a trail through a vertex counts once.
  return t >= 0 && t <= 1 && u >= 0 && u < 1 ? { t, u } : null;
}

/**
 * Whether the trail runs inside the outline between two crossings, judged at the middle of the first piece of trail
 * after the entry.
 *
 * @param outline - The outline.
 * @param trail - The trail.
 * @param entry - The first crossing.
 * @param exit - The next crossing.
 * @returns Whether that stretch is inside.
 */
function isInsideBetween(outline: readonly Point[], trail: readonly Point[], entry: Crossing, exit: Crossing): boolean {
  const next = entry.segment === exit.segment ? exit.point : trail[entry.segment + 1];
  if (!next) {
    return false;
  }
  return pointInPolygon({ x: (entry.point.x + next.x) * HALF, y: (entry.point.y + next.y) * HALF }, outline);
}

function key(point: Point): string {
  return `${String(point.x)},${String(point.y)}`;
}

/**
 * The part of the territory bounded by the stretch from `entry` to `exit` and the outline walked forward from `exit`
 * back to `entry`.
 *
 * @param outline - The outline.
 * @param trail - The trail.
 * @param entry - Where the stretch enters.
 * @param exit - Where it leaves.
 * @returns The part's vertices.
 */
function pieceAfter(outline: readonly Point[], trail: readonly Point[], entry: Crossing, exit: Crossing): Point[] {
  const piece: Point[] = [entry.point];
  for (let index = entry.segment + 1; index <= exit.segment; index++) {
    const point = trail[index];
    if (point) {
      piece.push(point);
    }
  }
  piece.push(exit.point);
  const size = outline.length;
  // Walking forward from the exit, the entry comes first on the same edge only when it lies further along it.
  const sameEdgeFirst = entry.edge === exit.edge && entry.edgeT > exit.edgeT;
  if (!sameEdgeFirst) {
    let index = (exit.edge + 1) % size;
    for (let step = 0; step < size; step++) {
      const vertex = outline[index];
      if (vertex) {
        piece.push(vertex);
      }
      if (index === entry.edge) {
        break;
      }
      index = (index + 1) % size;
    }
  }
  return piece;
}
