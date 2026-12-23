import { ensureNonNullable } from '@mnaoumov/typescript-lib/type-guards';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { Territory } from './entities/territory-trail.ts';

import {
  defaultConfig,
  Game
} from './engine.ts';
import { Unit } from './entities/units.ts';
import { Border } from './geometry/border.ts';
import {
  signedArea,
  subtractOutlines
} from './geometry/regions.ts';
import { SpatialGrid } from './geometry/spatial-grid.ts';
import { Vector } from './geometry/vector.ts';
import {
  KILL_REASON_TRAIL,
  KILL_REASON_WALL
} from './shared/constants.ts';
import { Skin } from './skins/skin.ts';

const ARENA_SIZE = 2000;
const ARENA_CENTER = 1000;
const BORDER_POINTS = 300;
const BORDER_RADIUS = 950;
const QUAD_SIZE = 20;
const SIDE = 100;
const SQUARE = SIDE * SIDE;
const EDGE_POINTS = 10;
const FRAME_MILLISECONDS = 1000 / 60;
const MAX_FRAMES = 2000;
const REACHED = 2;
/** How often a walk checks the whole world: the check costs far more than a step. */
const CHECK_EVERY_FRAMES = 10;

vi.hoisted(() => {
  // `engine.ts` builds a particle Path2D and reads the host at module level.
  class FakePath2D {
    public closePath(): void {
      // A Path2D stand-in for Node: these tests never draw.
    }

    public lineTo(): void {
      // A Path2D stand-in for Node: these tests never draw.
    }

    public moveTo(): void {
      // A Path2D stand-in for Node: these tests never draw.
    }
  }
  vi.stubGlobal('Path2D', FakePath2D);
  vi.stubGlobal('window', { location: { host: 'paperio.site', hostname: 'paperio.site' } });
});

let game: Game;

function addUnit(name: string, left: number, top: number, side = SIDE): Unit {
  const unit = new Unit(game, name, new Vector(left + side / 2, top + side / 2), squarePoints(left, top, side));
  unit.smoothness = 1;
  game.addUnit(unit);
  return unit;
}

/** What must hold after every step, whatever changed hands. */
function checkWorld(): void {
  expect(game.landChanges).toHaveLength(0);
  const all: Territory[] = game.units.flatMap((unit) => unit.territories);
  for (const land of all) {
    const points = land.polygon.points();
    expect(new Set(points).size, 'an outline passes a vertex once').toBe(points.length);
    expect(signedArea(points), 'an outline runs the engine\'s way').toBeGreaterThan(0);
    expect(land.unit.territories).toContain(land);
    const broken = land.polygon.segments.filter((segment, index) =>
      segment.shape !== land.polygon
      || segment.end !== land.polygon.segments[(index + 1) % land.polygon.segments.length]?.start
      || !segment.start.segments.includes(segment)
      || !segment.start.cell
    );
    expect(broken, 'an outline is a closed ring on the grid').toHaveLength(0);
    for (const other of all) {
      if (other !== land) {
        const left = subtractOutlines(points, [other.polygon.points()]).reduce((sum, outline) => sum + signedArea(outline), 0);
        expect(Math.abs(Math.abs(left) - signedArea(points)), 'territories do not overlap').toBeLessThan(1);
      }
    }
  }
  for (const unit of game.units) {
    const { end, start } = unit.track.polyline;
    if (unit.in !== unit.base && start && end) {
      expect(unit.base.polygon.points().includes(start), 'a trail starts on its base').toBe(true);
    }
  }
}

/** One step with everybody standing still, which settles what a kill has queued. */
function settle(): void {
  game.handleUnitMovements(FRAME_MILLISECONDS);
  checkWorld();
}

/** A square territory with points along its edges, as the engine's own have, running the way the engine's do. */
function squarePoints(left: number, top: number, side: number): Vector[] {
  const step = side / EDGE_POINTS;
  const points: Vector[] = [];
  for (const [startX, startY, stepX, stepY] of [[left, top, step, 0], [left + side, top, 0, step], [left + side, top + side, -step, 0], [left, top + side, 0, -step]] as const) {
    for (let index = 0; index < EDGE_POINTS; index++) {
      points.push(new Vector(startX + stepX * index, startY + stepY * index));
    }
  }
  return points;
}

/** Walks a unit through points with the engine's own movement, everybody else standing still. */
function walk(unit: Unit, ...targets: [number, number][]): void {
  for (const [x, y] of targets) {
    const target = new Vector(x, y);
    for (let frame = 0; !unit.death && unit.position.distance(target) > REACHED; frame++) {
      if (frame > MAX_FRAMES) {
        throw new Error(`${unit.name} never reached (${String(x)}, ${String(y)})`);
      }
      unit.target = target;
      game.handleUnitMovements(FRAME_MILLISECONDS);
      if (frame % CHECK_EVERY_FRAMES === 0) {
        checkWorld();
      }
    }
    unit.target = null;
    checkWorld();
  }
}

beforeEach(() => {
  game = Object.create<Game>(Game.prototype);
  const space = new SpatialGrid(ARENA_SIZE, ARENA_SIZE, QUAD_SIZE);
  Vector.space = space;
  const border = Border.circular(new Vector(ARENA_CENTER, ARENA_CENTER), BORDER_POINTS, BORDER_RADIUS);
  Object.assign(game, {
    border,
    clock: { now: () => 0 },
    config: { ...defaultConfig },
    events: { kills: 0, returns: 0 },
    killersTakeLand: true,
    landChanges: [],
    particles: [],
    player: null,
    skinManager: { release: vi.fn() },
    sounds: null,
    space,
    square: border.polygon.square(),
    topListChanged: false,
    units: []
  });
  vi.spyOn(Unit.prototype, 'skin', 'get').mockReturnValue(Object.create<Skin>(Skin.prototype));
});

describe('a killed unit\'s land', () => {
  it('becomes empty with the setting off, as in the original', () => {
    game.killersTakeLand = false;
    const killer = addUnit('killer', 600, 1000);
    const victim = addUnit('victim', 1000, 1000);
    game.kill(victim, killer, KILL_REASON_TRAIL);
    settle();
    expect(killer.square).toBeCloseTo(SQUARE);
    expect(killer.lands).toHaveLength(0);
  });

  it('goes to the killer whole, as a piece of its own when it is far away', () => {
    const killer = addUnit('killer', 600, 1000);
    const victim = addUnit('victim', 1000, 1000);
    game.kill(victim, killer, KILL_REASON_TRAIL);
    settle();
    expect(killer.square).toBeCloseTo(2 * SQUARE);
    expect(killer.lands).toHaveLength(1);
  });

  it('becomes empty when nobody killed the unit', () => {
    const other = addUnit('other', 600, 1000);
    const victim = addUnit('victim', 1000, 1000);
    game.kill(victim, undefined, KILL_REASON_WALL);
    settle();
    expect(other.square).toBeCloseTo(SQUARE);
  });

  it('goes to the killer\'s own killer when the killer dies in the same step', () => {
    const last = addUnit('last', 200, 1000);
    const killer = addUnit('killer', 600, 1000);
    const victim = addUnit('victim', 1000, 1000);
    game.kill(victim, killer, KILL_REASON_TRAIL);
    game.kill(killer, last, KILL_REASON_TRAIL);
    settle();
    expect(last.square).toBeCloseTo(3 * SQUARE);
  });

  it('becomes empty when two units kill each other in the same step', () => {
    const left = addUnit('left', 600, 1000);
    const right = addUnit('right', 1000, 1000);
    const other = addUnit('other', 200, 1000);
    game.kill(left, right, KILL_REASON_TRAIL);
    game.kill(right, left, KILL_REASON_TRAIL);
    settle();
    expect(other.square).toBeCloseTo(SQUARE);
    expect(game.units).toHaveLength(1);
  });

  it('merges with the killer\'s when they touch', () => {
    const killer = addUnit('killer', 600, 1000);
    const victim = addUnit('victim', 700, 1000);
    game.kill(victim, killer, KILL_REASON_TRAIL);
    settle();
    expect(killer.lands).toHaveLength(0);
    expect(killer.square).toBeCloseTo(2 * SQUARE);
  });

  it('is taken by a unit that cuts a trail, and passes on with all the pieces it holds', () => {
    const cutter = addUnit('cutter', 600, 1000);
    const victim = addUnit('victim', 1000, 1000);
    walk(victim, [1050, 900], [900, 900]);
    walk(cutter, [650, 850], [950, 850], [950, 950]);
    expect(victim.death).toBe(true);
    expect(victim.killer).toBe(cutter);
    expect(cutter.square).toBeCloseTo(2 * SQUARE);
    const last = addUnit('last', 200, 1000);
    game.kill(cutter, last, KILL_REASON_TRAIL);
    settle();
    expect(last.territories).toHaveLength(3);
    expect(last.square).toBeCloseTo(3 * SQUARE);
  });
});

describe('land in several pieces', () => {
  function killerWithTwoPieces(): Unit {
    const killer = addUnit('killer', 600, 1000);
    const victim = addUnit('victim', 1000, 1000);
    game.kill(victim, killer, KILL_REASON_TRAIL);
    settle();
    return killer;
  }

  it('is joined by walking from one to another', () => {
    const killer = killerWithTwoPieces();
    walk(killer, [1050, 1050]);
    expect(killer.in).toBe(killer.base);
    expect(killer.track.polyline.end).toBeNull();
    expect(killer.lands).toHaveLength(0);
    // The gap is 300 wide and the trail 8.
    expect(killer.square).toBeGreaterThan(2 * SQUARE + 300 * 7.9);
    expect(killer.square).toBeLessThan(2 * SQUARE + 300 * 8.1);
  });

  it('captures what two walks between them enclose', () => {
    const killer = killerWithTwoPieces();
    walk(killer, [650, 1010], [1050, 1010]);
    const joined = killer.square;
    walk(killer, [1050, 1060], [650, 1060]);
    expect(killer.square - joined).toBeGreaterThan(300 * 45);
    expect(killer.square - joined).toBeLessThan(300 * 65);
  });

  it('cuts the land a joining trail crosses, which keeps the part its unit is in', () => {
    const killer = killerWithTwoPieces();
    const other = addUnit('other', 800, 960);
    other.position = new Vector(850, 970);
    walk(killer, [1050, 1040]);
    expect(other.death).toBe(false);
    expect(other.square).toBeLessThan(0.9 * SQUARE);
    expect(other.square).toBeGreaterThan(0.6 * SQUARE);
    expect(killer.lands).toHaveLength(0);
  });

  it('kills the unit a join encloses, whose land comes with it', () => {
    const killer = killerWithTwoPieces();
    addUnit('small', 830, 1030, 40);
    walk(killer, [650, 1010], [1050, 1010], [1050, 1090], [650, 1090]);
    expect(game.units.map((unit) => unit.name)).toEqual(['killer']);
    expect(killer.territories).toHaveLength(1);
  });

  it('loses a piece another unit\'s capture encloses', () => {
    const killer = killerWithTwoPieces();
    const other = addUnit('other', 1000, 1200);
    walk(other, [980, 1250], [980, 950], [1150, 950], [1150, 1250], [1050, 1250]);
    expect(killer.lands).toHaveLength(0);
    expect(killer.square).toBeCloseTo(SQUARE);
    expect(killer.death).toBe(false);
  });

  it('keeps a trail that is out when the kill happens, and closes it on the inherited land', () => {
    const killer = addUnit('killer', 600, 1000);
    const victim = addUnit('victim', 1000, 1000);
    walk(killer, [900, 1050]);
    game.kill(victim, killer, KILL_REASON_TRAIL);
    settle();
    expect(killer.track.polyline.end).not.toBeNull();
    expect(killer.in).toBeNull();
    walk(killer, [1050, 1050]);
    expect(killer.track.polyline.end).toBeNull();
    expect(killer.territories).toHaveLength(1);
  });

  it('is home to a killer that stands on it, whose trail closes at once', () => {
    const killer = addUnit('killer', 600, 1000);
    const victim = addUnit('victim', 1000, 1000);
    victim.position = new Vector(1090, 1090);
    walk(killer, [1030, 1050]);
    expect(killer.in).toBe(victim.base);
    game.kill(victim, killer, KILL_REASON_TRAIL);
    settle();
    expect(killer.in).toBe(killer.base);
    expect(killer.track.polyline.end).toBeNull();
    expect(killer.territories).toHaveLength(1);
  });

  it('goes on under a third unit\'s trail, whose capture then cuts it', () => {
    const killer = addUnit('killer', 600, 1000);
    const victim = addUnit('victim', 1000, 1000);
    const third = addUnit('third', 1000, 1200);
    victim.position = new Vector(1090, 1090);
    walk(third, [1030, 1250], [1030, 950]);
    game.kill(victim, killer, KILL_REASON_TRAIL);
    settle();
    expect(killer.square).toBeCloseTo(2 * SQUARE);
    walk(third, [980, 950], [980, 1250], [1050, 1250]);
    expect(third.square).toBeGreaterThan(SQUARE + 3000);
    expect(killer.square).toBeGreaterThan(SQUARE + 65 * SIDE);
    expect(killer.square).toBeLessThan(SQUARE + 75 * SIDE);
  });

  it('is cut by a third unit\'s trail that touches its new outline from inside', () => {
    const killer = addUnit('killer', 1100, 1000);
    const victim = addUnit('victim', 1000, 1000);
    const third = addUnit('third', 1000, 1200);
    victim.position = new Vector(1090, 1090);
    walk(third, [1030, 1250], [1030, 950]);
    game.kill(victim, killer, KILL_REASON_TRAIL);
    // A notch in the left edge, whose tip is a point of the trail.
    const tip = ensureNonNullable(third.track.polyline.points().find(({ x, y }) => x > 1020 && x < 1040 && y > 1040 && y < 1060));
    const outline = squarePoints(1000, 1000, SIDE).flatMap((point) => point.x === 1000 && point.y === 1050 ? [point, tip] : [point]);
    game.landChanges.splice(0, 1, { killer, kind: 'inheritance', outlines: [outline] });
    settle();
    expect(killer.base.polygon.points()).toContain(tip);
    walk(third, [980, 950], [980, 1250], [1050, 1250]);
    expect(third.square).toBeGreaterThan(SQUARE + 3000);
    expect(killer.square).toBeGreaterThan(SQUARE + 65 * SIDE);
    expect(killer.square).toBeLessThan(SQUARE + 75 * SIDE);
  });
});
