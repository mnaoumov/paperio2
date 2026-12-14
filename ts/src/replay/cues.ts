/**
 * @file
 *
 * The sound cues of a replayed run, for a video rendered from its log (`render.ts`): the same effects the page's
 * `GameAudio` would have logged on a take, logged on the replay's take instead, and never played.
 */

import type {
  Game,
  GameSounds
} from '../engine.ts';

import { captureCue } from '../audio/catalog.ts';
import { TerritoryLoss } from '../audio/territory-loss.ts';

/** Logs the replay game's effects on its take, as `GameAudio.cue` does on a live one. */
export class ReplayCues implements GameSounds {
  private readonly territoryLoss = new TerritoryLoss();

  public constructor(private readonly game: Game) {}

  public onCapture(increment: number): void {
    const cue = captureCue(increment);
    if (cue) {
      this.game.videoRecorder?.onSound(cue.sound, cue.gain);
    }
  }

  public onGameOver(): void {
    // The results jingle is the page's, after the run: no take holds it.
  }

  public onKill(): void {
    this.game.videoRecorder?.onSound('kill', 1);
  }

  public onMinimapDrawn(area: number, size: number): void {
    const { game } = this;
    if (!game.player || game.player.death) {
      this.territoryLoss.reset();
      return;
    }
    if (game.paused) {
      return;
    }
    if (this.territoryLoss.sample({ area, size, time: game.clock.now() })) {
      game.videoRecorder?.onSound('territory-loss', 1);
    }
  }

  public onPauseChange(): void {
    // A take holds no pause.
  }

  public onPlayerDeath(): void {
    this.game.videoRecorder?.onSound('death', 1);
  }

  public onRespawn(): void {
    this.territoryLoss.reset();
    this.game.videoRecorder?.onSound('respawn', 1);
  }
}
