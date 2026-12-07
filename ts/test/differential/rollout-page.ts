import type {
  RolloutFrame,
  RolloutRequest,
  RolloutResult
} from '../../src/rollout/protocol.ts';

export interface RolloutTestApi {
  captureSnapshot(): Snapshot;
  encodeSnapshot(snapshot: Snapshot): Promise<string>;
  readonly game: RolloutTestGame;
  rollout(request: RolloutRequest, signal?: AbortSignal): Promise<RolloutResult>;
}

export interface RolloutTestGame {
  readonly clock: TestClock;
  readonly config: TestConfig;
  readonly controller: TestController;
  readonly direction: Point;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by rollout.integration.test.ts, rollout.integration.test.ts (prepared).
  particles: unknown[];
  pause(): void;
  readonly pendingGameOver: null | object;
  readonly player: null | TestUnit;
  readonly units: TestUnit[];
  update(milliseconds: number): void;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by rollout.integration.test.ts (prepared).
  visible: boolean;
}

interface Point {
  readonly constructor: TestVectorClass;
  normalize(): void;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by rollout.integration.test.ts, rollout.integration.test.ts (continuation).
  x: number;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by rollout.integration.test.ts, rollout.integration.test.ts (continuation).
  y: number;
}

interface Snapshot {
  readonly graph: SnapshotGraph;
  readonly nameManagerSeed: number;
  readonly nextId: number;
  readonly rngSeed: number;
  readonly skinManagerSeed: number;
}

interface SnapshotGraph {
  readonly pool: readonly Point[];
}

interface TestClock {
  now(): number;
  setNow(time: number): void;
}

interface TestConfig {
  readonly botsCount: number;
  readonly unitSpeed: number;
}

interface TestController {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by rollout.integration.test.ts (prepared).
  down: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by rollout.integration.test.ts (prepared).
  lastMouse: null;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by rollout.integration.test.ts (prepared).
  left: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by rollout.integration.test.ts (prepared).
  mouse: null;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by rollout.integration.test.ts (prepared).
  right: boolean;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by rollout.integration.test.ts (prepared).
  up: boolean;
}

interface TestFsm {
  change(state: string): void;
  readonly state: string;
}

interface TestPolygon {
  readonly segments: TestSegment[];
}

interface TestSegment {
  readonly end: Point;
  readonly start: Point;
}

interface TestSkin {
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by rollout.integration.test.ts.
  name: string;
}

interface TestTerritory {
  readonly polygon: TestPolygon;
}

interface TestTrack {
  readonly polyline: TestPolygon;
}

interface TestUnit {
  readonly base: TestTerritory;
  readonly direction: number;
  readonly fsm: null | TestFsm;
  // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by rollout.integration.test.ts.
  in: null | TestTerritory;
  readonly isPlayer: boolean;
  readonly name: string;
  readonly position: Point;
  readonly skin: TestSkin;
  readonly target: null | Point;
  readonly track: TestTrack;
}

interface TestVectorClass {
  alloc(x?: number, y?: number): Point;
  pooled(): readonly Point[];
}

declare global {
  interface Window {
    // eslint-disable-next-line typescript-dev-toolkit/readonly-interface-members -- Mutable: written by rollout.integration.test.ts (prepared), rollout.integration.test.ts (vectorClass.alloc).
    __poolAllocations: number;
    __readRolloutFrame(game: RolloutTestGame, frame: number, randomState: number): RolloutFrame;
    readonly __rollout: RolloutTestApi;
    __rolloutIdentity(): boolean;
  }
}
