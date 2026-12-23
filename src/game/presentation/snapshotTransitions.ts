import type { Fighter, GameState, Move } from '../simulation/types';

/**
 * What happened between two observed states, read from the state itself.
 *
 * An online snapshot carries the events of its own tick only, so at 20 Hz most
 * hit, knockout, respawn and match-start events never reach the client. The
 * cumulative counters and timers do, which makes them the reliable source.
 * Read-only: nothing here steps or changes the simulation.
 */
export type SnapshotTransition =
  | { readonly type: 'match-start' }
  | { readonly type: 'hit'; readonly target: Fighter; readonly move?: Move }
  | { readonly type: 'knockout'; readonly target: Fighter }
  | { readonly type: 'respawn'; readonly target: Fighter };

/** The move that just landed on `targetId`; undefined for a projectile or a finished attack. */
function landedMove(state: GameState, previous: ReadonlyMap<string, Fighter>, targetId: string): Move | undefined {
  const attacker = state.fighters.find(fighter => {
    if (!fighter.attackMove || !fighter.hitTargets.includes(targetId)) return false;
    const before = previous.get(fighter.id);
    return !before?.hitTargets.includes(targetId) || before.attackMove !== fighter.attackMove;
  });
  return attacker?.attackMove ?? undefined;
}

export function snapshotTransitions(previous: GameState, state: GameState): SnapshotTransition[] {
  // A rematch resets every counter; nothing carries over from the finished match.
  if (state.tick <= previous.tick || (previous.phase === 'results' && state.phase !== 'results')) return [];
  const transitions: SnapshotTransition[] = [];
  if (previous.phase === 'countdown' && state.phase === 'fighting') transitions.push({ type: 'match-start' });
  const before = new Map(previous.fighters.map(fighter => [fighter.id, fighter]));
  // Like the local game, only a fighter's attack announces a knockout: the zone
  // and the arena hazard raise no `koCount` and stay silent.
  const combatKnockout = state.fighters.some(fighter => fighter.koCount > (before.get(fighter.id)?.koCount ?? fighter.koCount));
  for (const fighter of state.fighters) {
    const old = before.get(fighter.id);
    if (!old) continue;
    if (fighter.hitsReceived > old.hitsReceived) {
      transitions.push({ type: 'hit', target: fighter, move: landedMove(state, before, fighter.id) });
    }
    const wasUp = !old.koTimer && !old.eliminated;
    if (combatKnockout && wasUp && (fighter.koTimer > 0 || fighter.eliminated)) {
      transitions.push({ type: 'knockout', target: fighter });
    } else if (old.koTimer > 0 && !fighter.koTimer && !fighter.eliminated) {
      transitions.push({ type: 'respawn', target: fighter });
    }
  }
  return transitions;
}
