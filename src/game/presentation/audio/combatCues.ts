/**
 * Sounds of guard, throws and falls, read from two observed fighter states. The
 * simulation raises no events for these, and the state is what an online
 * snapshot carries, so local and online play hear the same. Read-only and pure.
 */
import { isGuarding } from '../../simulation/closeCombat';
import { isSpecialMove } from '../../simulation/specials';
import type { Fighter, GameState } from '../../simulation/types';
import type { AudioCue } from './cueBridge';

/** True when an attack newly lists `target`, which a guard does without costing a hit. */
function struck(target: Fighter, before: ReadonlyMap<string, Fighter>, fighters: readonly Fighter[]): boolean {
  return fighters.some(attacker => {
    if (!attacker.hitTargets.includes(target.id)) return false;
    const old = before.get(attacker.id);
    // The list outlives the attack, so a move that merely ends is not a new strike.
    return !old?.hitTargets.includes(target.id) ||
      (attacker.attackMove !== null && old.attackMove !== attacker.attackMove);
  });
}

function blocked(old: Fighter, fighter: Fighter, before: ReadonlyMap<string, Fighter>,
  fighters: readonly Fighter[]): boolean {
  if (!isGuarding(fighter) || fighter.hitsReceived > old.hitsReceived) return false;
  // A guarding fighter cannot walk, so a move is the push of a blocked strike or
  // bottle. At the arena edge there is no push, only the attacker's hit list.
  return (isGuarding(old) && fighter.x !== old.x) || struck(fighter, before, fighters);
}

export function fighterCues(previous: GameState, state: GameState): AudioCue[] {
  // A rematch resets every fighter; nothing carries over from the finished match.
  if (state.tick < previous.tick || (previous.phase === 'results' && state.phase !== 'results')) return [];
  const cues: AudioCue[] = [];
  const before = new Map(previous.fighters.map(fighter => [fighter.id, fighter]));
  for (const fighter of state.fighters) {
    const old = before.get(fighter.id);
    if (!old) continue;
    // Heard when the move starts; its sound carries its own timing.
    if (old.attackMove !== fighter.attackMove && isSpecialMove(fighter.attackMove)) cues.push(`special-${fighter.attackMove}`);
    const inHands = fighter.carriedBy !== undefined || fighter.thrownBy !== undefined;
    if ((!old.throwFrames && fighter.throwFrames) || (!old.grabFrames && fighter.grabFrames)) cues.push('grab');
    if (old.thrownBy === undefined && fighter.thrownBy !== undefined) cues.push('body-throw');
    if (old.z > 0 && fighter.z <= 0) {
      // A body hitting the floor thuds; a jump ends with a light step.
      cues.push(fighter.downTicks || fighter.koTimer ? 'body-land' : 'land');
    } else if (!old.downTicks && fighter.downTicks && !inHands && fighter.z <= 0) {
      cues.push('knockdown');
    }
    // A body being lifted leaves the floor without jumping.
    if (old.z <= 0 && fighter.z > 0 && !inHands && fighter.attackMove !== 'pounce') cues.push('jump');
    if (!isGuarding(old) && isGuarding(fighter)) cues.push('guard');
    if (blocked(old, fighter, before, state.fighters)) cues.push('block');
  }
  return cues;
}
