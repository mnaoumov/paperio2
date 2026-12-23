/**
 * @file
 *
 * Boolean operations on territory outlines, for the land that changes hands whole (`land.ts`). The engine's own capture
 * splices a trail into an outline and never needs these.
 *
 * The clipper works on an integer grid of {@link GRID_SCALE} steps per world unit, which is what makes it robust. A
 * result's vertex that was an input's vertex comes back as the very same `Vector`, because the engine finds a trail's
 * start and its crossings on an outline by identity.
 */

import type {
  Path64,
  PolyPath64
} from 'clipper2-ts';

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import {
  area,
  Clipper64,
  ClipType,
  EndType,
  FillRule,
  inflatePaths,
  intersect,
  JoinType,
  PolyTree64
} from 'clipper2-ts';

import { Vector } from './vector.ts';

/** A closed outline: its vertices in order, the last joined to the first. */
export type Outline = readonly Vector[];

/** One connected region: its outer outline and the holes in it. */
export interface Region {
  readonly holes: readonly Outline[];
  readonly outline: Outline;
}

/** Grid steps per world unit. The arena is 2000 units wide, so every product stays an exact integer. */
const GRID_SCALE = 10_000;
/** How far a rounded cap or bend of a stroke may lie from the true curve, in world units. */
const STROKE_TOLERANCE = 0.1;
const MITER_LIMIT = 2;
/** The shoelace formula halves the summed edge cross-products, and a stroke reaches half its width to each side. */
const HALF = 0.5;

/** The vectors of an operation's inputs by grid position, so its result reuses them. */
class VectorIndex {
  private readonly vectors = new Map<string, Vector>();

  public toOutline(path: Path64): Outline {
    return path.map(({ x, y }) => {
      const key = keyOf(x, y);
      const known = this.vectors.get(key);
      if (known) {
        return known;
      }
      const vector = new Vector(x / GRID_SCALE, y / GRID_SCALE);
      this.vectors.set(key, vector);
      return vector;
    });
  }

  public toPath(outline: Outline): Path64 {
    const path = outline.map((point) => {
      const x = Math.round(point.x * GRID_SCALE);
      const y = Math.round(point.y * GRID_SCALE);
      const key = keyOf(x, y);
      if (!this.vectors.has(key)) {
        this.vectors.set(key, point);
      }
      return { x, y };
    });
    return area(path) < 0 ? path.reverse() : path;
  }
}

/**
 * Whether an outline passes through one vertex twice. The engine looks vertices up by identity, so it cannot hold such
 * an outline.
 *
 * @param outline - The outline.
 * @returns Whether it does.
 */
export function hasRepeatedVertex(outline: Outline): boolean {
  return new Set(outline).size !== outline.length;
}

/**
 * The area an outline encloses: positive in the direction the engine's territories run.
 *
 * @param outline - The outline.
 * @returns The signed area.
 */
export function signedArea(outline: Outline): number {
  let sum = 0;
  let previous = outline.at(-1);
  for (const point of outline) {
    if (previous) {
      sum += (previous.x + point.x) * (point.y - previous.y);
    }
    previous = point;
  }
  return sum * HALF;
}

/**
 * The ground a trail covers as it is drawn: a band of the given width with round ends, within the arena.
 *
 * @param points - The trail.
 * @param width - The band's width.
 * @param arena - The arena's outline.
 * @returns The band's outer outlines, usually one.
 */
export function strokeOutlines(points: Outline, width: number, arena: Outline): Outline[] {
  const index = new VectorIndex();
  const line = points.map(({ x, y }) => ({ x: Math.round(x * GRID_SCALE), y: Math.round(y * GRID_SCALE) }));
  const band = inflatePaths([line], width * HALF * GRID_SCALE, JoinType.Round, EndType.Round, MITER_LIMIT, STROKE_TOLERANCE * GRID_SCALE);
  return intersect(band, [index.toPath(arena)], FillRule.NonZero).filter((path) => area(path) > 0).map((path) => index.toOutline(path));
}

/**
 * What is left of an outline's ground once other outlines have taken theirs. A hole they leave in it is filled, since a
 * territory has none.
 *
 * @param outline - The outline.
 * @param taken - The outlines to take away.
 * @returns The outer outlines of what is left.
 */
export function subtractOutlines(outline: Outline, taken: readonly Outline[]): Outline[] {
  return execute(ClipType.Difference, [outline], taken).map((region) => region.outline);
}

/**
 * The union of outlines.
 *
 * @param outlines - The outlines.
 * @returns Its connected regions.
 */
export function uniteOutlines(outlines: readonly Outline[]): Region[] {
  return execute(ClipType.Union, outlines, []);
}

function childrenOf(node: PolyPath64): PolyPath64[] {
  return Array.from({ length: node.count }, (_, index) => node.child(index));
}

function execute(type: ClipType, subjects: readonly Outline[], clips: readonly Outline[]): Region[] {
  const index = new VectorIndex();
  const clipper = new Clipper64();
  clipper.addSubject(subjects.map((outline) => index.toPath(outline)));
  clipper.addClip(clips.map((outline) => index.toPath(outline)));
  const tree = new PolyTree64();
  clipper.execute(type, FillRule.NonZero, tree);
  const regions: Region[] = [];
  const pending = childrenOf(tree);
  for (let node = pending.pop(); node; node = pending.pop()) {
    const holes = childrenOf(node);
    regions.push({
      holes: holes.map((hole) => index.toOutline(ensureNonNullable(hole.poly))),
      outline: index.toOutline(ensureNonNullable(node.poly))
    });
    // An island inside a hole is a region of its own.
    pending.push(...holes.flatMap(childrenOf));
  }
  return regions;
}

function keyOf(x: number, y: number): string {
  return `${String(x)},${String(y)}`;
}
