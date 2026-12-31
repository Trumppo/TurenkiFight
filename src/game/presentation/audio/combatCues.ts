/**
 * Sounds of guard, throws and falls, read from two observed fighter states. The
 * simulation raises no events for these, and the state is what an online
 * snapshot carries, so local and online play hear the same. Read-only and pure.
 * `blockedFighters` is the same reading for the block mark (`combatFeedback.ts`).
 */
import { sameTeam } from '../../simulation/bodyThrow';
import { GUARD_PUSHBACK_PX, isGuarding } from '../../simulation/closeCombat';
import { isThrowMove, ITEM_RULES } from '../../simulation/items';
import { isSpecialMove, specialOf } from '../../simulation/specials';
import { ARENA_BOUNDS, OBJECT_GRAVITY, THROW_HIT_HEIGHT } from '../../simulation/step';
import type { Fighter, GameState, SimObject } from '../../simulation/types';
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

/** Without an observation for longer than this, a block is too old to mark. */
export const MAX_BLOCK_GAP_TICKS = 30;

/** What the block reading needs of a state. Items are read only when `phase` is given. */
export type GuardView = Pick<GameState, 'tick' | 'fighters'> & Partial<Pick<GameState, 'phase' | 'objects'>>;

/** How many times a repeating special has emptied its hit list so far. */
function rehits(fighter: Fighter): number {
  const rule = specialOf(fighter.attackMove);
  if (!rule?.rehit) return 0;
  const since = rule.active + rule.recovery - fighter.attackFrames;
  return Math.floor(Math.max(0, Math.min(rule.active - 1, since)) / rule.rehit);
}

/**
 * Any sign of a hit that got through. `hitsReceived` alone is not enough:
 * practice sets it back to zero on every tick.
 */
const hurt = (old: Fighter, fighter: Fighter): boolean => fighter.hitsReceived > old.hitsReceived ||
  fighter.health < old.health || fighter.hitstun > old.hitstun || (!!fighter.downTicks && !old.downTicks);

/** True when a repeating special has listed `target` anew within the same attack. */
function struckAgain(target: Fighter, before: ReadonlyMap<string, Fighter>, fighters: readonly Fighter[]): boolean {
  return fighters.some(attacker => {
    const old = before.get(attacker.id);
    return !!old && old.attackMove === attacker.attackMove && attacker.hitTargets.includes(target.id) &&
      rehits(attacker) > rehits(old);
  });
}

/**
 * The fighter whose guard broke a thrown item that is gone since `previous`. A
 * blocked item leaves no hit list, so its flight is followed again with the
 * simulation's own reach. A guard that pushes nothing, at the arena edge, is
 * found as well.
 */
function itemBlocker(item: SimObject, previous: GuardView, state: GuardView,
  before: ReadonlyMap<string, Fighter>): Fighter | undefined {
  const thrower = item.holder === undefined ? undefined : before.get(item.holder);
  if (!thrower) return undefined;
  const { flight } = ITEM_RULES[item.kind];
  // An item can leave the hand and break between two observations. One whose time
  // ran out, or whose thrower has turned since, is not worth guessing about.
  const launched = item.state === 'held' && isThrowMove(thrower.attackMove) &&
    !(item.expiresAt !== undefined && state.tick >= item.expiresAt) &&
    state.fighters.find(fighter => fighter.id === thrower.id)?.facing === thrower.facing;
  if (item.state !== 'airborne' && !launched) return undefined;
  let x = launched ? thrower.x : item.x;
  let z = launched ? flight.startZ : item.z;
  let vz = launched ? flight.vz : item.vz ?? 0;
  const vx = launched ? thrower.facing * flight.speedX : item.vx ?? 0;
  const y = launched ? thrower.y : item.y;
  const wasHit = (fighter: Fighter): boolean => hurt(before.get(fighter.id)!, fighter);
  // Where the simulation measured from: before the push of this very block.
  const from = (fighter: Fighter): number => {
    const old = before.get(fighter.id)!;
    return isGuarding(old) ? old.x : fighter.x - GUARD_PUSHBACK_PX * Math.sign(vx);
  };
  for (let tick = previous.tick; tick < state.tick && z > 0; tick++) {
    x += vx;
    z += vz;
    vz -= OBJECT_GRAVITY;
    const reached = state.fighters.filter(fighter => before.has(fighter.id) && fighter.id !== thrower.id &&
      !sameTeam(thrower, fighter) &&
      (wasHit(fighter) || (!fighter.protection && !fighter.downTicks && !fighter.koTimer && !fighter.eliminated)) &&
      Math.abs(from(fighter) - x) <= flight.hitRadius && Math.abs(fighter.y - y) <= flight.hitRadius &&
      Math.abs(fighter.z - z) <= THROW_HIT_HEIGHT);
    if (!reached.length) {
      // Past the arena edge the flight is over.
      if (x < ARENA_BOUNDS.minX || x > ARENA_BOUNDS.maxX) return undefined;
      continue;
    }
    // Anyone hurt on the way may be what broke it: mark nobody rather than guess.
    if (reached.some(wasHit)) return undefined;
    const distance = (fighter: Fighter): number => Math.abs(from(fighter) - x) + Math.abs(fighter.y - y);
    const target = reached.sort((a, b) => distance(a) - distance(b) || a.id.localeCompare(b.id))[0]!;
    return isGuarding(target) || isGuarding(before.get(target.id)!) ? target : undefined;
  }
  return undefined;
}

/**
 * Fighters who blocked a strike or a thrown item between two observations. It
 * reads no movement of the guarding fighter, so an online view with smoothed
 * positions cannot invent a block. A fighter also hurt in the same interval is
 * left out.
 */
export function blockedFighters(previous: GuardView, state: GuardView): Fighter[] {
  if (state.tick <= previous.tick || state.tick - previous.tick > MAX_BLOCK_GAP_TICKS) return [];
  const before = new Map(previous.fighters.map(fighter => [fighter.id, fighter]));
  const blockers = new Set(state.fighters.filter(fighter => {
    const old = before.get(fighter.id);
    if (!old || hurt(old, fighter) || fighter.koTimer || fighter.eliminated) return false;
    // A strike that lists a fighter without hurting them was guarded.
    return (isGuarding(old) || isGuarding(fighter)) &&
      (struck(fighter, before, state.fighters) || struckAgain(fighter, before, state.fighters));
  }).map(fighter => fighter.id));
  // Only a fight breaks items; a new match just clears them.
  if (previous.phase === 'fighting' && (state.phase === 'fighting' || state.phase === 'results')) {
    const present = new Set((state.objects ?? []).map(object => object.id));
    for (const item of previous.objects ?? []) {
      if (present.has(item.id)) continue;
      const blocker = itemBlocker(item, previous, state, before);
      if (blocker) blockers.add(blocker.id);
    }
  }
  return state.fighters.filter(fighter => blockers.has(fighter.id));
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
