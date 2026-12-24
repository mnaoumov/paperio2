/**
 * @file
 *
 * Land that changes hands whole: with the "Killed land" setting on, a killed unit's territory goes to its killer
 * instead of becoming empty, and with "Cut-off land" on, so do the parts a capture cuts off a territory to the cutter.
 *
 * The engine knows one simple outline per unit, and inherited land is often far from the killer's own. So a unit has
 * `lands` beside its `base`: more territories of its own, each a simple outline too. `base` is always the piece the unit
 * is on or last left, which is what lets the engine and the bots go on treating it as the unit's only home. Four things
 * can happen to land, each queued by the engine while a unit moves and settled here right after that unit's step, when no
 * crossing of the step is still being handled:
 *
 * - **inheritance**: the victim's pieces go to the killer. A piece that touches the killer's land merges with it, unless
 *   that would wall in another unit; any other stays a piece of its own.
 * - **join**: a unit walked from one of its pieces to another (or back onto land it has just inherited). The trail, as
 *   wide as it is drawn, becomes land that joins the pieces, and what they enclose together is captured.
 * - **capture**: an ordinary capture, already done by the engine, that may have run over pieces that are nobody's `base`.
 * - **cut-off**: a capture has cut a territory into parts, and its owner goes on with one of them. What nobody holds of
 *   the others goes to the cutter, just as inherited land does.
 *
 * Whenever an outline changes, the trails that cross it are traced again, because the engine records a crossing only as
 * a unit makes it. With both settings off nothing is ever queued, and no unit has `lands`.
 */

import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';

import type { Game } from './engine.ts';
import type { Trail } from './entities/territory-trail.ts';
import type { Unit } from './entities/units.ts';
import type { Crossing } from './geometry/crossings.ts';
import type { Outline } from './geometry/regions.ts';

import { Territory } from './entities/territory-trail.ts';
import {
  insertIntoOutline,
  mayOverlap,
  traceCrossings
} from './geometry/crossings.ts';
import {
  hasRepeatedVertex,
  signedArea,
  strokeOutlines,
  subtractOutlines,
  uniteOutlines
} from './geometry/regions.ts';
import { Polygon } from './geometry/shapes.ts';
import { Vector } from './geometry/vector.ts';
import {
  KILL_REASON_EXIT_POINT,
  KILL_REASON_SURROUNDED
} from './shared/constants.ts';

/** An ordinary capture, which the engine has already added to the unit's `base`. */
export interface CaptureChange {
  readonly kind: 'capture';
  readonly outline: Outline;
  readonly unit: Unit;
}

/** The parts a cut has taken off a territory, on their way to the cutter. They may include ground it has captured already. */
export interface CutOffChange {
  readonly cutter: Unit;
  readonly kind: 'cut-off';
  readonly outlines: readonly Outline[];
}

/** A killed unit's land on its way to the killer. */
export interface InheritanceChange {
  readonly killer: Unit;
  readonly kind: 'inheritance';
  readonly outlines: readonly Outline[];
}

/** A trail that ended on another piece of its owner's land than it left. */
export interface JoinChange {
  readonly kind: 'join';
  readonly trail: Outline;
  readonly unit: Unit;
}

/** A change of land waiting for the end of the step it happened in. */
export type LandChange = CaptureChange | CutOffChange | InheritanceChange | JoinChange;

/** A piece or a gap smaller than this, in square world units, is rounding and no land. */
const MIN_AREA = 1;
/** A trail needs two points to have a length. */
const MIN_TRAIL_POINTS = 2;

/**
 * Takes a killed unit's land off the map, on its way to the killer when the setting says so.
 *
 * @param unit - The killed unit.
 * @param killer - Who killed it, if anybody.
 */
export function giveUpLand(unit: Unit, killer: undefined | Unit): void {
  const { game, territories } = unit;
  if (game.killersTakeLand && killer) {
    game.landChanges.push({ killer, kind: 'inheritance', outlines: territories.map(outlineOf) });
  }
  for (const land of territories) {
    land.remove();
  }
}

/**
 * Makes another piece of the unit's land its `base`: the one it is on now.
 *
 * @param unit - The unit.
 * @param territory - One of its pieces.
 */
export function moveHome(unit: Unit, territory: Territory): void {
  if (territory === unit.base) {
    return;
  }
  unit.lands = [...unit.lands.filter((land) => land !== territory), unit.base];
  unit.base = territory;
}

/**
 * Settles the land changes a unit's step has queued, and those they cause in turn.
 *
 * @param game - The game.
 */
export function settleLand(game: Game): void {
  for (let change = game.landChanges.shift(); change; change = game.landChanges.shift()) {
    switch (change.kind) {
      case 'capture':
        settleCapture(game, change);
        break;
      case 'cut-off':
        settleCutOff(game, change);
        break;
      case 'inheritance':
        settleInheritance(game, change);
        break;
      default:
        settleJoin(game, change);
        break;
    }
  }
}

/**
 * Notices a unit that stands on another piece of its own land without having crossed its outline, which rounding
 * between two pieces that touch can cause, and brings it home there.
 *
 * @param game - The game.
 * @param unit - The unit, after its step.
 */
export function settlePosition(game: Game, unit: Unit): void {
  if (unit.death || unit.in !== null || unit.lands.length === 0) {
    return;
  }
  if (unit.lands.some((land) => mayOverlap([unit.position], outlineOf(land)) && land.polygon.inside(unit.position))) {
    settleOwnTrail(game, unit);
    settleLand(game);
  }
}

// Starts the unit's trail where it last left its own land.
function anchorTrail(unit: Unit, territory: Territory, leave: Crossing, points: Outline): void {
  const anchor = insertIntoOutline(territory.polygon, leave.point);
  if (anchor === points[0] && leave.index === 0) {
    return;
  }
  redrawTrail(unit.track, [anchor, ...points.slice(leave.index + 1)]);
}

function areaOf(outlines: readonly Outline[]): number {
  return outlines.reduce((sum, outline) => sum + Math.abs(signedArea(outline)), 0);
}

// The killer, or the killer's own killer when it has died in the same step. Two units that killed each other have none.
function findHeir(killer: Unit): null | Unit {
  const passed = new Set<Unit>();
  let heir: null | Unit = killer;
  while (heir?.death) {
    if (passed.has(heir)) {
      return null;
    }
    passed.add(heir);
    heir = heir.killer;
  }
  return heir;
}

// Adds outlines to a unit's land, each merged with what it touches or as a piece of its own.
function giveLand(game: Game, owner: Unit, outlines: readonly Outline[]): void {
  const before = owner.square;
  const changed = new Set<Territory>();
  for (const outline of outlines) {
    const merged = mergeLand(owner, outline, (hole) => !holdsAnother(game, owner, hole));
    if (merged) {
      changed.add(merged);
      continue;
    }
    const pieces = subtractOutlines(outline, owner.territories.map(outlineOf).filter((other) => mayOverlap(other, outline)));
    for (const piece of pieces) {
      if (Math.abs(signedArea(piece)) < MIN_AREA || hasRepeatedVertex(piece)) {
        continue;
      }
      const land = new Territory(owner, signedArea(piece) < 0 ? piece.toReversed() : [...piece]);
      owner.lands = [...owner.lands, land];
      changed.add(land);
    }
  }
  retraceTrails(game, owner.territories.filter((land) => changed.has(land)));
  settleOwnTrail(game, owner);
  tellGain(game, owner, before);
}

// Whether a gap between pieces of land holds anything of another unit's: its head, its trail's start or its land.
function holdsAnother(game: Game, owner: Unit, hole: Outline): boolean {
  if (Math.abs(signedArea(hole)) < MIN_AREA) {
    return false;
  }
  const gap = new Polygon([...hole]);
  return game.units.some((unit) => {
    if (unit === owner) {
      return false;
    }
    const { start } = unit.track.polyline;
    return gap.inside(unit.position) || (start !== null && gap.inside(start)) || unit.territories.some((land) => mayOverlap(hole, outlineOf(land)) && Math.abs(signedArea(hole)) - areaOf(subtractOutlines(hole, [outlineOf(land)])) >= MIN_AREA);
  });
}

// Kills the units new land encloses, by the engine's own rule for a capture.
function killEnclosed(game: Game, land: Territory): void {
  for (const unit of [...game.units]) {
    if (unit === land.unit || unit.death) {
      continue;
    }
    if (unit.in === unit.base) {
      if (land.polygon.inside(unit.position)) {
        game.kill(unit, land.unit, KILL_REASON_SURROUNDED);
      }
    } else if (unit.track.polyline.start && land.polygon.inside(unit.track.polyline.start)) {
      game.kill(unit, land.unit, KILL_REASON_EXIT_POINT);
    }
  }
}

/**
 * Unites an outline with every piece of the unit's land it reaches.
 *
 * @param unit - The unit.
 * @param outline - The land to add.
 * @param canFill - Whether a gap that the union walls in becomes the unit's.
 * @returns The united piece, or `null` when the outline reaches none.
 */
function mergeLand(unit: Unit, outline: Outline, canFill: (hole: Outline) => boolean): null | Territory {
  const merged = new Set<Territory>();
  let united = outline;
  let hasGrown = true;
  while (hasGrown) {
    hasGrown = false;
    for (const land of unit.territories) {
      if (merged.has(land) || !mayOverlap(united, outlineOf(land))) {
        continue;
      }
      const [region, ...rest] = uniteOutlines([united, outlineOf(land)]);
      if (region && rest.length === 0 && !hasRepeatedVertex(region.outline) && region.holes.every(canFill)) {
        united = region.outline;
        merged.add(land);
        hasGrown = true;
      }
    }
  }
  const [first] = merged;
  if (!first) {
    return null;
  }
  const kept = merged.has(unit.base) ? unit.base : first;
  for (const land of merged) {
    if (land !== kept) {
      removeLand(unit, land);
    }
  }
  reshape(kept, united);
  return kept;
}

function outlineOf(territory: Territory): Outline {
  return territory.polygon.points();
}

// Puts the vertices only the clipper has made of an outline onto a territory it borders, so the two share the border exactly.
function pinVertices(outline: Outline, neighbor: Territory): void {
  if (!mayOverlap(outline, outlineOf(neighbor))) {
    return;
  }
  for (const point of outline) {
    if (point.segments.length === 0 && neighbor.polygon.segments.some((segment) => isOn(point, segment.start, segment.end))) {
      insertIntoOutline(neighbor.polygon, point);
    }
  }
}

// Puts a crossing of a territory's outline, at one of its vertices, on a trail's record.
function recordCrossing(track: Trail, territory: Territory, point: Vector, enter: boolean): void {
  const segment = ensureNonNullable(territory.polygon.segments.find((candidate) => candidate.start === point));
  track.intersect({ distance: 0, overlay: false, point, segment, zn: enter ? -1 : 1 }, territory, enter);
}

// Draws a trail anew through other points, keeping the crossings on record that are still on it.
function redrawTrail(track: Trail, points: Outline): void {
  const { intersections } = track;
  track.remove();
  for (const point of points) {
    track.add(point);
  }
  track.intersections = intersections.filter((record) => points.some((point) => point.equal(record.point)));
}

function removeLand(unit: Unit, land: Territory): void {
  land.remove();
  unit.lands = unit.lands.filter((other) => other !== land);
  for (const other of unit.game.units) {
    if (other.in === land) {
      other.in = null;
    }
  }
}

// Gives a territory another outline, in the direction every territory of the engine runs.
function reshape(territory: Territory, outline: Outline): void {
  const { polygon } = territory;
  polygon.remove();
  polygon.segments = new Polygon(signedArea(outline) < 0 ? outline.toReversed() : [...outline]).segments;
  polygon.commit();
  polygon.calcPath();
  territory.calcSquare();
}

function retraceTrail(unit: Unit, territory: Territory): void {
  const { track } = unit;
  track.intersections = track.intersections.flatMap((record) => {
    const intersections = record.intersections.filter(({ base }) => base !== territory);
    return intersections.length > 0 ? [{ intersections, point: record.point }] : [];
  });
  const points = track.polyline.points();
  if (points.length < MIN_TRAIL_POINTS) {
    return;
  }
  const isNear = mayOverlap(points, outlineOf(territory));
  const { crossings, endsInside, touches } = isNear ? traceCrossings(points, territory.polygon, false) : { crossings: [], endsInside: false, touches: [] };
  if (endsInside) {
    unit.in = territory;
  } else if (unit.in === territory) {
    unit.in = null;
  }
  const placed = crossings.map((crossing) => ({ ...crossing, point: insertIntoOutline(territory.polygon, crossing.point) }));
  // A crossing on the outline's vertex must be on the trail as that same vertex, so the trail is drawn again unless it is.
  if (placed.some(({ point }) => !points.includes(point))) {
    redrawTrail(track, points.flatMap((point, index) => [point, ...placed.filter((crossing) => crossing.index === index).map((crossing) => crossing.point)]));
  }
  for (const { enter, point } of placed) {
    recordCrossing(track, territory, point, enter);
  }
  // A capture looks up the record of every trail point that is on an outline, so a touch needs one too: both ways, as the engine makes it.
  const trailPoints = new Set(track.polyline.points());
  for (const touch of touches) {
    const vertex = territory.polygon.segments.find(({ start }) => start.equal(touch.point))?.start;
    if (vertex && trailPoints.has(vertex)) {
      recordCrossing(track, territory, vertex, !touch.enter);
      recordCrossing(track, territory, vertex, touch.enter);
    }
  }
}

// Traces every other unit's trail over changed territories again: its crossings on record, and whose land it is on.
function retraceTrails(game: Game, territories: Iterable<Territory>): void {
  for (const territory of territories) {
    for (const unit of game.units) {
      if (unit !== territory.unit && unit.in !== unit.base) {
        retraceTrail(unit, territory);
      }
    }
  }
}

// Takes a capture's ground from the pieces it ran over that are not a `base`: the engine saw to those.
function settleCapture(game: Game, { outline, unit }: CaptureChange): void {
  const changed: Territory[] = [];
  for (const owner of game.units) {
    for (const land of owner.lands) {
      if (takeGround(land, outline, unit, () => true)) {
        shareVertices(land, unit.base);
        changed.push(land);
      }
    }
  }
  retraceTrails(game, changed);
}

// Gives the cutter what nobody holds of the parts its cut has taken off a territory.
function settleCutOff(game: Game, { cutter, outlines }: CutOffChange): void {
  // The cut-off parts of a cutter that has died in the same step share the fate of its own land.
  const owner = game.killersTakeLand || !cutter.death ? findHeir(cutter) : null;
  if (!owner) {
    return;
  }
  const held = game.units.flatMap((unit) => unit.territories.map(outlineOf));
  const parts = outlines.flatMap((outline) => subtractOutlines(outline, held.filter((other) => mayOverlap(other, outline)))).filter((part) => Math.abs(signedArea(part)) >= MIN_AREA);
  if (parts.length === 0) {
    return;
  }
  for (const part of parts) {
    for (const land of owner.territories) {
      pinVertices(part, land);
    }
  }
  giveLand(game, owner, parts);
}

function settleInheritance(game: Game, { killer, outlines }: InheritanceChange): void {
  const owner = findHeir(killer);
  if (owner) {
    giveLand(game, owner, outlines);
  }
}

function settleJoin(game: Game, { trail, unit }: JoinChange): void {
  if (unit.death) {
    return;
  }
  const before = unit.square;
  const changed = new Set<Territory>();
  for (const outline of strokeOutlines(trail, game.config.trackWidth, game.border.polygon.points())) {
    const merged = mergeLand(unit, outline, () => true);
    if (merged) {
      changed.add(merged);
    }
  }
  const joined = unit.territories.filter((land) => changed.has(land));
  for (const land of joined) {
    killEnclosed(game, land);
    for (const other of takeFromOthers(game, land)) {
      changed.add(other);
    }
  }
  const alive = [...changed].filter((land) => land.unit.territories.includes(land) && !land.unit.death);
  retraceTrails(game, alive);
  for (const owner of new Set(alive.map((land) => land.unit))) {
    settleOwnTrail(game, owner);
  }
  const increment = tellGain(game, unit, before);
  if (unit === game.player && increment > 0) {
    game.sounds?.onCapture(increment);
  }
}

/**
 * Brings the unit's own trail in line with its land after either has changed. A trail that has come onto its owner's
 * land closes there, and one whose start has been covered starts where it leaves the land now.
 *
 * @param game - The game.
 * @param unit - The unit.
 */
function settleOwnTrail(game: Game, unit: Unit): void {
  const points = unit.track.polyline.points();
  if (unit.in === unit.base || points.length < MIN_TRAIL_POINTS) {
    return;
  }
  let closing: Crossing | null = null;
  let home = unit.base;
  for (const land of unit.territories) {
    const { crossings } = traceCrossings(points, land.polygon, land === unit.base);
    const enter = crossings.findLast((crossing) => crossing.enter);
    if (enter && (!closing || enter.index > closing.index)) {
      closing = enter;
      home = land;
    }
  }
  const { crossings, endsInside } = traceCrossings(points, home.polygon, home === unit.base);
  if (closing) {
    moveHome(unit, home);
    game.landChanges.push({ kind: 'join', trail: [...points.slice(0, closing.index + 1), closing.point], unit });
  }
  const leave = crossings.findLast((crossing) => !crossing.enter);
  if (endsInside || !leave) {
    unit.in = home;
    unit.track.remove();
    return;
  }
  anchorTrail(unit, home, leave, points);
}

// Puts the vertices the cut has made on `land` onto the outline it was cut along, so the two share a border exactly.
function shareVertices(land: Territory, neighbor: Territory): void {
  const known = new Set(outlineOf(neighbor));
  for (const point of outlineOf(land)) {
    // A vertex of the engine's is on a grid cell from its first outline on; one the clipper has just made is only on this one.
    if (!known.has(point) && point.segments.every((segment) => segment.shape === land.polygon) && neighbor.polygon.segments.some((segment) => isOn(point, segment.start, segment.end))) {
      insertIntoOutline(neighbor.polygon, point);
    }
  }
}

/** The clipper's grid rounds a new vertex by less than this, in world units. */
const ROUNDING = 0.0002;

function isOn(point: Vector, start: Vector, end: Vector): boolean {
  const length = start.distance(end);
  const across = Math.abs((end.x - start.x) * (point.y - start.y) - (end.y - start.y) * (point.x - start.x)) / length;
  return across <= ROUNDING && point.distance(start) + point.distance(end) <= length + ROUNDING;
}

/**
 * Takes the new land's ground from every other unit. As after an ordinary cut, a `base` keeps the part its unit is in, or
 * its trail starts from, and any other piece keeps its largest part. The rest becomes empty, or goes to the cutter when
 * the setting says so.
 *
 * @param game - The game.
 * @param land - The new land.
 * @returns The territories that lost ground and are still there.
 */
function takeFromOthers(game: Game, land: Territory): Territory[] {
  const changed: Territory[] = [];
  const outline = outlineOf(land);
  for (const unit of [...game.units]) {
    if (unit === land.unit) {
      continue;
    }
    const anchor = unit.in === unit.base ? unit.position : unit.track.polyline.start ?? unit.position;
    for (const other of unit.territories) {
      if (takeGround(other, outline, land.unit, (part) => other !== unit.base || part.includes(anchor) || new Polygon([...part]).inside(anchor))) {
        shareVertices(other, land);
        changed.push(other);
      }
    }
  }
  return changed;
}

/**
 * Takes ground from one territory.
 *
 * @param land - The territory.
 * @param taken - The outline of the ground to take.
 * @param taker - The unit that takes it.
 * @param canKeep - Which of the parts left over the territory may go on as; it takes the largest of them.
 * @returns Whether it lost some and is still there.
 */
function takeGround(land: Territory, taken: Outline, taker: Unit, canKeep: (part: Outline) => boolean): boolean {
  const outline = outlineOf(land);
  if (!mayOverlap(outline, taken)) {
    return false;
  }
  const parts = subtractOutlines(outline, [taken]);
  if (areaOf(parts) > Math.abs(signedArea(outline)) - MIN_AREA) {
    return false;
  }
  const solid = parts.filter((part) => areaOf([part]) >= MIN_AREA && !hasRepeatedVertex(part)).sort((left, right) => areaOf([right]) - areaOf([left]));
  const kept = solid.find(canKeep) ?? solid[0];
  if (kept) {
    reshape(land, kept);
    const { game } = land.unit;
    const cutOff = parts.filter((part) => part !== kept);
    if (game.cuttersTakeLand && cutOff.length > 0) {
      game.landChanges.push({ cutter: taker, kind: 'cut-off', outlines: cutOff });
    }
    return true;
  }
  if (land === land.unit.base) {
    land.unit.game.kill(land.unit, taker, KILL_REASON_SURROUNDED);
  } else {
    removeLand(land.unit, land);
  }
  return false;
}

// Shows the player what the change added, as after any capture, and has the leaderboard drawn again.
function tellGain(game: Game, unit: Unit, before: number): number {
  const increment = (unit.square - before) / game.square;
  unit.schemes?.comeback({ game, increment, rise: unit.base.polygon, victims: [] });
  unit.onScoreChanged();
  return increment;
}
