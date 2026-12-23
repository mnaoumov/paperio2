/**
 * @file
 *
 * The states a replay keeps while it plays, so going back starts from the nearest one instead of frame 0. Each holds
 * megabytes, so their number is bounded: they fall on a grid of frames, and once there are too many the grid's step
 * doubles and every other one is dropped.
 */

/** A kept state, and how many frames had been played when it was taken. */
export interface Keyframe<T> {
  readonly position: number;
  readonly state: T;
}

/** How much coarser the grid gets each time it is full. */
const THINNING_FACTOR = 2;

export class Keyframes<T> {
  /**
   * How many states are kept.
   *
   * @returns The count.
   */
  public get size(): number {
    return this.bySlot.size + (this.extra ? 1 : 0);
  }

  private bySlot = new Map<number, Keyframe<T>>();
  private extra: Keyframe<T> | null = null;

  /**
   * Starts with nothing kept.
   *
   * @param interval - The grid's first step, in frames.
   * @param capacity - The most states kept on the grid.
   */
  public constructor(private interval: number, private readonly capacity: number) {}

  /**
   * Keeps a state on the grid, and thins the grid when it is over its capacity.
   *
   * @param position - How many frames had been played.
   * @param state - The state.
   */
  public add(position: number, state: T): void {
    this.bySlot.set(this.slotOf(position), { position, state });
    while (this.bySlot.size > this.capacity) {
      this.interval *= THINNING_FACTOR;
      const kept = [...this.bySlot.values()].sort((a: Keyframe<T>, b: Keyframe<T>) => a.position - b.position);
      this.bySlot = new Map();
      for (const keyframe of kept) {
        const slot = this.slotOf(keyframe.position);
        if (!this.bySlot.has(slot)) {
          this.bySlot.set(slot, keyframe);
        }
      }
    }
  }

  /**
   * Whether the grid still lacks a state for a position.
   *
   * @param position - How many frames have been played.
   * @returns `true` when {@link add} should be called there.
   */
  public isDue(position: number): boolean {
    return !this.bySlot.has(this.slotOf(position));
  }

  /**
   * The latest state at or before a position.
   *
   * @param position - How many frames have been played.
   * @returns The state, or `null` when there is none that early.
   */
  public nearest(position: number): Keyframe<T> | null {
    let nearest: Keyframe<T> | null = null;
    for (const keyframe of [...this.bySlot.values(), ...this.extra ? [this.extra] : []]) {
      if (keyframe.position <= position && (!nearest || keyframe.position > nearest.position)) {
        nearest = keyframe;
      }
    }
    return nearest;
  }

  /**
   * Keeps one state beside the grid, in place of the last such one: the one just before where the viewer is, so
   * stepping back frame by frame does not play a whole grid step again for each.
   *
   * @param position - How many frames had been played.
   * @param state - The state.
   */
  public setExtra(position: number, state: T): void {
    this.extra = { position, state };
  }

  private slotOf(position: number): number {
    return Math.floor(position / this.interval);
  }
}
