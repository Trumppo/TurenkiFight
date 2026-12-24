import type { MatchServerHandle } from '../../server/ws/matchServer';
import type { GameState } from '../../src/game/simulation/types';

/**
 * Brings a real match's clock forward on the server. The countdown and the match
 * are counted in ticks, and a loaded machine runs far fewer than 60 a second, so
 * waiting for either in real time has no upper bound.
 */
const live = (server: MatchServerHandle): GameState => (server.room as unknown as { state: GameState }).state;

/** The countdown ends on the next tick. Does nothing once the fight is on. */
export function endCountdown(server: MatchServerHandle): void {
  if (live(server).phase === 'countdown') live(server).countdownTicks = 1;
}

/** The match reaches its results within two ticks. */
export function endMatch(server: MatchServerHandle): void {
  endCountdown(server);
  live(server).remainingTicks = 1;
}
