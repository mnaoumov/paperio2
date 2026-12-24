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
    cuttersTakeLand: false,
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

describe('the part a capture cuts off', () => {
  const STRIP = 30 * SIDE;

  /** The cutter's loop from below through the victim's square, which takes a band out of its middle. */
  function cutBand(cutter: Unit): void {
    walk(cutter, [1030, 1250], [1030, 950], [1060, 950], [1060, 1250]);
  }

  /** How much of a square nobody holds. */
  function emptyWithin(left: number, top: number, side: number): number {
    const held = game.units.flatMap((unit) => unit.territories.map((land) => land.polygon.points()));
    return subtractOutlines(squarePoints(left, top, side), held).reduce((sum, outline) => sum + signedArea(outline), 0);
  }

  function holds(unit: Unit, x: number, y: number): boolean {
    return unit.territories.some((land) => land.polygon.inside(new Vector(x, y)));
  }

  function standAt(unit: Unit, x: number, y: number): void {
    unit.position = new Vector(x, y);
  }

  beforeEach(() => {
    game.cuttersTakeLand = true;
    game.killersTakeLand = false;
  });

  it('becomes empty with the setting off, as in the original', () => {
    game.cuttersTakeLand = false;
    const cutter = addUnit('cutter', 1000, 1200);
    const victim = addUnit('victim', 1000, 1000);
    standAt(victim, 1090, 1050);
    cutBand(cutter);
    expect(emptyWithin(1000, 1000, SIDE)).toBeGreaterThan(0.8 * STRIP);
  });

  it('goes to the cutter, in one piece with its own land', () => {
    const cutter = addUnit('cutter', 1000, 1200);
    const victim = addUnit('victim', 1000, 1000);
    standAt(victim, 1090, 1050);
    cutBand(cutter);
    expect(victim.death).toBe(false);
    expect(holds(victim, 1090, 1050)).toBe(true);
    expect(cutter.lands).toHaveLength(0);
    expect(holds(cutter, 1005, 1050)).toBe(true);
    expect(emptyWithin(1000, 1000, SIDE)).toBeLessThan(1);
  });

  it('goes to the cutter whole when there are several', () => {
    const cutter = addUnit('cutter', 1000, 1250, 200);
    const victim = addUnit('victim', 1000, 1000, 200);
    standAt(victim, 1190, 1100);
    walk(cutter, [1040, 1300], [1040, 950], [1080, 950], [1080, 1225], [1120, 1225], [1120, 950], [1160, 950], [1160, 1300]);
    expect(victim.death).toBe(false);
    expect(holds(cutter, 1010, 1100)).toBe(true);
    expect(holds(cutter, 1100, 1100)).toBe(true);
    expect(emptyWithin(1000, 1000, 200)).toBeLessThan(1);
  });

  it('is the far one from where the victim\'s trail starts', () => {
    const cutter = addUnit('cutter', 1000, 1200);
    const victim = addUnit('victim', 1000, 1000);
    walk(victim, [950, 1050]);
    cutBand(cutter);
    expect(victim.death).toBe(false);
    expect(victim.square).toBeLessThan(1.2 * STRIP);
    expect(holds(cutter, 1090, 1050)).toBe(true);
  });

  it('passes under a third unit\'s trail and head, which nobody dies of', () => {
    const cutter = addUnit('cutter', 1000, 1200);
    const victim = addUnit('victim', 1000, 1000);
    const third = addUnit('third', 800, 1000);
    standAt(victim, 1090, 1050);
    walk(third, [1012, 1053]);
    expect(third.in).toBe(victim.base);
    cutBand(cutter);
    expect(game.units).toHaveLength(3);
    expect(third.in).toBe(cutter.base);
    const before = cutter.square;
    walk(third, [1012, 1083], [850, 1083]);
    expect(third.square).toBeGreaterThan(SQUARE + 2000);
    expect(cutter.square).toBeLessThan(before - 200);
  });

  it('is taken from the piece that is cut and from no other', () => {
    game.killersTakeLand = true;
    const victim = addUnit('victim', 600, 1000);
    game.kill(addUnit('earlier', 1000, 1000), victim, KILL_REASON_TRAIL);
    settle();
    const cutter = addUnit('cutter', 1000, 1200);
    cutBand(cutter);
    expect(victim.base.square).toBeCloseTo(SQUARE);
    expect(victim.lands).toHaveLength(1);
    // The right part is the larger, so the piece goes on as that one.
    expect(holds(victim, 1090, 1050)).toBe(true);
    expect(holds(cutter, 1005, 1050)).toBe(true);
    expect(emptyWithin(1000, 1000, SIDE)).toBeLessThan(1);
  });

  it('goes to a unit whose joining trail makes the cut', () => {
    game.killersTakeLand = true;
    const joiner = addUnit('joiner', 600, 1000);
    game.kill(addUnit('earlier', 1000, 1000), joiner, KILL_REASON_TRAIL);
    settle();
    const other = addUnit('other', 800, 960);
    standAt(other, 850, 970);
    walk(joiner, [1050, 1040]);
    expect(other.death).toBe(false);
    expect(joiner.lands).toHaveLength(0);
    expect(holds(joiner, 850, 1055)).toBe(true);
    expect(emptyWithin(800, 960, SIDE)).toBeLessThan(1);
  });

  it.each([false, true])('is not handed over when the cut kills the victim, whose land follows Killed land (on: %s)', (killersTakeLand) => {
    game.killersTakeLand = killersTakeLand;
    const cutter = addUnit('cutter', 1000, 1200);
    const victim = addUnit('victim', 1000, 1000);
    standAt(victim, 1045, 1050);
    cutBand(cutter);
    expect(victim.death).toBe(true);
    expect(holds(cutter, 1005, 1050)).toBe(killersTakeLand);
    expect(holds(cutter, 1090, 1050)).toBe(killersTakeLand);
  });

  it.each([false, true])('shares the fate of the land of a cutter that dies in the same step, with Killed land on: %s', (killersTakeLand) => {
    game.killersTakeLand = killersTakeLand;
    const last = addUnit('last', 200, 1000);
    const cutter = addUnit('cutter', 600, 1000);
    game.landChanges.push({ cutter, kind: 'cut-off', outlines: [squarePoints(1000, 1000, SIDE)] });
    game.kill(cutter, last, KILL_REASON_TRAIL);
    settle();
    expect(last.square).toBeCloseTo((killersTakeLand ? 3 : 1) * SQUARE);
  });

  it('joins along a slanted border its vertices are rounded off', () => {
    const SLOPE = 1 / 3;
    const GRID_STEP = 1e-4;
    /** A point just outside the slanted border, as near as the clipper's grid gets to it. */
    function beside(y: number): Vector {
      return new Vector(Math.ceil((1100 + (y - 1000) * SLOPE) / GRID_STEP) * GRID_STEP, y);
    }
    const cutter = new Unit(game, 'cutter', new Vector(1050, 1050), [new Vector(1000, 1000), new Vector(1100, 1000), new Vector(1100 + SIDE * SLOPE, 1100), new Vector(1000, 1100)]);
    game.addUnit(cutter);
    const before = cutter.square;
    game.landChanges.push({ cutter, kind: 'cut-off', outlines: [[beside(1020), new Vector(1200, 1020), new Vector(1200, 1073), beside(1073)]] });
    settle();
    expect(cutter.lands).toHaveLength(0);
    expect(cutter.square).toBeGreaterThan(before + 4000);
  });

  it('stays a piece of its own when joining it would wall in another unit', () => {
    const cutter = addUnit('cutter', 1000, 1000);
    const walled = addUnit('walled', 1110, 1110, 40);
    // A bracket around the walled unit that touches the cutter's square at both ends.
    const bracket = [[1100, 1000], [1200, 1000], [1200, 1200], [1000, 1200], [1000, 1100], [1100, 1100], [1100, 1180], [1180, 1180], [1180, 1080], [1100, 1080]] as const;
    game.landChanges.push({ cutter, kind: 'cut-off', outlines: [bracket.map(([x, y]) => new Vector(x, y))] });
    settle();
    expect(walled.death).toBe(false);
    expect(walled.square).toBeCloseTo(40 * 40);
    expect(cutter.lands).toHaveLength(1);
    expect(cutter.square).toBeGreaterThan(2 * SQUARE);
  });
});
