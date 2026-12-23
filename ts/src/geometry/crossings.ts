/**
 * @file
 *
 * Where a trail crosses an outline, worked out from scratch. While units move, the engine records each crossing as it
 * happens; when land changes hands whole (`land.ts`) the outline changes under trails already drawn, and their
 * crossings are traced again here.
 */

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import type { Polygon } from './shapes.ts';

import { Segment } from './shapes.ts';
import { Vector } from './vector.ts';

/** A trail going into an outline or out of it, or touching it. */
export interface Crossing {
  /** Whether the trail is inside after it. */
  readonly enter: boolean;
  /** The index of the trail point the crossing follows. */
  readonly index: number;
  readonly point: Vector;
}

export interface Trace {
  readonly crossings: readonly Crossing[];
  /** Whether the trail's last point is inside. */
  readonly endsInside: boolean;
  /** Where the trail meets the outline and stays on the side it was on. */
  readonly touches: readonly Crossing[];
}

interface Box {
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
  readonly top: number;
}

interface Cut {
  readonly index: number;
  readonly point: Vector;
}

/** How far boxes are widened before they are compared, in world units: the engine's tests allow a tiny tolerance. */
const BOX_MARGIN = 0.01;
/** The middle of a stretch, as a share of it. */
const MIDDLE = 0.5;

/**
 * Puts a point on a polygon's outline, in its nearest edge.
 *
 * @param polygon - The polygon.
 * @param point - A point on the outline, up to rounding.
 * @returns The outline's vertex there: the point itself, or the vertex it coincides with.
 */
export function insertIntoOutline(polygon: Polygon, point: Vector): Vector {
  let nearest: null | Segment = null;
  let nearestDistance = Infinity;
  for (const segment of polygon.segments) {
    if (segment.start.equal(point)) {
      return segment.start;
    }
    const distance = distanceToSegment(point, segment);
    if (distance < nearestDistance) {
      nearest = segment;
      nearestDistance = distance;
    }
  }
  polygon.insert(ensureNonNullable(nearest), point);
  return point;
}

/**
 * Whether two sets of points could overlap: their boxes do.
 *
 * @param left - One set.
 * @param right - The other.
 * @returns Whether the boxes overlap.
 */
export function mayOverlap(left: readonly Vector[], right: readonly Vector[]): boolean {
  return overlaps(boxOf(left), boxOf(right));
}

/**
 * Follows a trail and finds every place it goes into the polygon or out of it, and apart from those every place where it
 * only touches the outline.
 *
 * @param points - The trail's points.
 * @param polygon - The polygon.
 * @param startsInside - Whether the trail counts as inside before its first point: a trail that starts on its owner's
 *   own outline then leaves it there.
 * @returns The crossings and the touches, each in the trail's order.
 */
export function traceCrossings(points: readonly Vector[], polygon: Polygon, startsInside: boolean): Trace {
  const cuts = findCuts(points, polygon);
  const crossings: Crossing[] = [];
  const touches: Crossing[] = [];
  let isInside = startsInside;
  cuts.forEach((cut, position) => {
    const sample = sampleAfter(points, cut, cuts[position + 1]);
    if (sample && polygon.inside(sample) !== isInside) {
      isInside = !isInside;
      crossings.push({ enter: isInside, index: cut.index, point: cut.point });
    } else {
      touches.push({ enter: isInside, index: cut.index, point: cut.point });
    }
  });
  return { crossings, endsInside: isInside, touches };
}

function boxOf(points: readonly Vector[]): Box {
  let bottom = -Infinity;
  let left = Infinity;
  let right = -Infinity;
  let top = Infinity;
  for (const { x, y } of points) {
    bottom = Math.max(bottom, y);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
  }
  return { bottom, left, right, top };
}

function distanceToSegment(point: Vector, { end, start }: Segment): number {
  const lengthX = end.x - start.x;
  const lengthY = end.y - start.y;
  const share = ((point.x - start.x) * lengthX + (point.y - start.y) * lengthY) / (lengthX * lengthX + lengthY * lengthY);
  const along = Math.min(1, Math.max(0, share));
  return Math.hypot(start.x + along * lengthX - point.x, start.y + along * lengthY - point.y);
}

/**
 * The trail's start and every point where it meets the outline.
 *
 * @param points - The trail's points.
 * @param polygon - The polygon.
 * @returns The points in the trail's order, neighbors that coincide only once.
 */
function findCuts(points: readonly Vector[], polygon: Polygon): Cut[] {
  const [first] = points;
  if (!first) {
    return [];
  }
  const cuts: Cut[] = [{ index: 0, point: first }];
  const trailBox = boxOf(points);
  const edges = polygon.segments.map((segment) => ({ box: boxOf([segment.start, segment.end]), segment })).filter(({ box }) => overlaps(box, trailBox));
  for (let index = 0; index + 1 < points.length; index++) {
    const start = ensureNonNullable(points[index]);
    const end = ensureNonNullable(points[index + 1]);
    if (start.equal(end)) {
      continue;
    }
    const box = boxOf([start, end]);
    const step = new Segment(start, end);
    const hits = edges.flatMap((edge) => {
      const hit = overlaps(edge.box, box) ? edge.segment.intersect(step) : null;
      return hit ? [hit] : [];
    });
    hits.sort((left, right) => left.distance - right.distance);
    for (const { point } of hits) {
      if (!ensureNonNullable(cuts.at(-1)).point.equal(point)) {
        cuts.push({ index, point });
      }
    }
  }
  return cuts;
}

function overlaps(left: Box, right: Box): boolean {
  return left.left <= right.right + BOX_MARGIN && right.left <= left.right + BOX_MARGIN && left.top <= right.bottom + BOX_MARGIN && right.top <= left.bottom + BOX_MARGIN;
}

/**
 * A point on the trail between a cut and the next one.
 *
 * @param points - The trail's points.
 * @param cut - The cut.
 * @param next - The next cut, if any.
 * @returns The point, or `null` when the trail ends at the cut.
 */
function sampleAfter(points: readonly Vector[], cut: Cut, next: Cut | undefined): null | Vector {
  for (let index = cut.index; index + 1 < points.length; index++) {
    const target = next?.index === index ? next.point : ensureNonNullable(points[index + 1]);
    if (!target.equal(cut.point)) {
      return new Vector(cut.point.x + (target.x - cut.point.x) * MIDDLE, cut.point.y + (target.y - cut.point.y) * MIDDLE);
    }
  }
  return null;
}
