/**
 * When a fighter shouts, read from two observed states like the other combat sounds, so local
 * and online play hear the same. Thinned on purpose: most blows make no voice at all.
 */
import { isSpecialMove } from '../../simulation/specials';
import type { GameState, PlayerId } from '../../simulation/types';
import type { ShoutKind } from './shoutBank';

/** Of the attacks and of the hits taken by one fighter, the 1st and every Nth after it shout. */
const EVERY: Partial<Record<ShoutKind, number>> = { attack: 4, hit: 3 };
/** Ticks a fighter stays quiet after shouting, before attacking or being hit is heard again. */
export const FIGHTER_QUIET_TICKS = 150;
/** Ticks between two attack or hit shouts of anybody. */
export const CROWD_QUIET_TICKS = 40;

export class Shouts {
  private readonly counts = new Map<string, number>();
  private readonly spoke = new Map<PlayerId, number>();
  private last = -Infinity;

  constructor(private readonly emit: (fighter: PlayerId, kind: ShoutKind) => void) {}

  observe(previous: GameState, state: GameState): void {
    // A rematch resets every fighter; nothing carries over from the finished match.
    if (state.tick < previous.tick || (previous.phase === 'results' && state.phase !== 'results')) {
      this.reset();
      return;
    }
    const before = new Map(previous.fighters.map(fighter => [fighter.id, fighter]));
    for (const fighter of state.fighters) {
      const old = before.get(fighter.id);
      // Wave enemies wear no costume and have no voice.
      if (!old || fighter.enemy) continue;
      if (!old.koTimer && fighter.koTimer) this.say(fighter.id, 'ko', state.tick);
      else if (fighter.hitsReceived > old.hitsReceived) this.say(fighter.id, 'hit', state.tick);
      if (fighter.attackMove && fighter.attackMove !== old.attackMove) {
        this.say(fighter.id, isSpecialMove(fighter.attackMove) ? 'special' : 'attack', state.tick);
      }
    }
  }

  reset(): void {
    this.counts.clear();
    this.spoke.clear();
    this.last = -Infinity;
  }

  private say(fighter: PlayerId, kind: ShoutKind, tick: number): void {
    const every = EVERY[kind];
    if (every) {
      const key = `${fighter}:${kind}`;
      const count = this.counts.get(key) ?? 0;
      this.counts.set(key, count + 1);
      if (count % every || tick - (this.spoke.get(fighter) ?? -Infinity) < FIGHTER_QUIET_TICKS ||
          tick - this.last < CROWD_QUIET_TICKS) return;
      this.last = tick;
    }
    this.spoke.set(fighter, tick);
    this.emit(fighter, kind);
  }
}
