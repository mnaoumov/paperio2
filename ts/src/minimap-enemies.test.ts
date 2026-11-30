import {
  describe,
  expect,
  it
} from 'vitest';

import type {
  MinimapEnemiesContext,
  MinimapEnemy
} from './minimap-enemies.ts';

import {
  drawMinimapEnemies,
  MINIMAP_ENEMY_TERRITORY_ALPHA,
  showsMinimapEnemies
} from './minimap-enemies.ts';

type Call = [string, ...unknown[]];

class RecordingContext implements MinimapEnemiesContext {
  public readonly calls: Call[] = [];

  public get fillStyle(): string {
    return this._fillStyle;
  }

  public set fillStyle(value: string) {
    this._fillStyle = value;
    this.calls.push(['fillStyle', value]);
  }

  public get globalAlpha(): number {
    return this._globalAlpha;
  }

  public set globalAlpha(value: number) {
    this._globalAlpha = value;
    this.calls.push(['globalAlpha', value]);
  }

  private _fillStyle = '';
  private _globalAlpha = 1;

  public arc(x: number, y: number, radius: number): void {
    this.calls.push(['arc', x, y, radius]);
  }

  public beginPath(): void {
    this.calls.push(['beginPath']);
  }

  public fill(path?: unknown): void {
    this.calls.push(path === undefined ? ['fill'] : ['fill', path]);
  }

  public restore(): void {
    this.calls.push(['restore']);
  }

  public save(): void {
    this.calls.push(['save']);
  }
}

function enemy(name: string, x: number, y: number, hasPath = true): MinimapEnemy {
  return {
    base: {
      polygon: {
        path: hasPath ? fakePath() : null
      }
    },
    position: { x, y },
    skin: {
      colors: {
        back: `${name}-back`,
        main: `${name}-main`
      }
    }
  };
}

function fakePath(): Path2D {
  return {} as Path2D;
}

describe('showsMinimapEnemies', () => {
  it('is off by default and on only when the setting is on', () => {
    expect(showsMinimapEnemies(false, false)).toBe(false);
    expect(showsMinimapEnemies(undefined, false)).toBe(false);
    expect(showsMinimapEnemies(true, false)).toBe(true);
  });

  it('reads the string the config screen writes back', () => {
    expect(showsMinimapEnemies('true', false)).toBe(true);
    expect(showsMinimapEnemies('false', false)).toBe(false);
  });

  it('keeps the original minimap while a take must look original', () => {
    expect(showsMinimapEnemies(true, true)).toBe(false);
  });
});

describe('drawMinimapEnemies', () => {
  it('draws nothing for no enemies', () => {
    const ctx = new RecordingContext();
    drawMinimapEnemies(ctx, [], 5);
    expect(ctx.calls).toEqual([]);
  });

  it('fills every territory faded, then every head opaque, inside a save and restore', () => {
    const ctx = new RecordingContext();
    const a = enemy('a', 10, 20);
    const b = enemy('b', 30, 40);
    drawMinimapEnemies(ctx, [a, b], 5);
    expect(ctx.calls).toEqual([
      ['save'],
      ['globalAlpha', MINIMAP_ENEMY_TERRITORY_ALPHA],
      ['fillStyle', 'a-main'],
      ['fill', a.base.polygon.path],
      ['fillStyle', 'b-main'],
      ['fill', b.base.polygon.path],
      ['globalAlpha', 1],
      ['beginPath'],
      ['arc', 10, 20, 5],
      ['fillStyle', 'a-back'],
      ['fill'],
      ['beginPath'],
      ['arc', 30, 40, 5],
      ['fillStyle', 'b-back'],
      ['fill'],
      ['restore']
    ]);
  });

  it('still draws the head of a unit whose territory has no path yet', () => {
    const ctx = new RecordingContext();
    drawMinimapEnemies(ctx, [enemy('a', 1, 2, false)], 3);
    expect(ctx.calls.filter((call: Call) => call[0] === 'fill')).toEqual([['fill']]);
    expect(ctx.calls).toContainEqual(['arc', 1, 2, 3]);
  });
});
