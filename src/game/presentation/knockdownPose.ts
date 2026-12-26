/**
 * Which knockdown or body throw animation a fighter is in, read from the
 * simulation state.
 *
 * The tags are the contract for the art: `knockdown`, `down` and `getup` for a
 * knocked down fighter, `carried` and `thrown` for its body, and `grab`, `lift`
 * and `throw-body` for the thrower. Until a fighter has that art,
 * `KNOCKDOWN_FALLBACK_POSE` shows existing frames; the code-drawn thrower has
 * its own arm poses instead (`localFighterArt.ts`). Presentation only: nothing
 * here changes the state.
 */
import {
  BODY_CARRY_TICKS, BODY_PICKUP_TICKS, BODY_RECOVERY_TICKS, BODY_THROW_TICKS, GRAB_IMMUNITY_TICKS,
} from '../simulation/bodyThrow';
import {
  GUARD_ACTIVE_TICKS, GUARD_TICKS, STANDING_THROW_RECOVERY_TICKS, STANDING_THROW_TICKS, isGuarding,
} from '../simulation/closeCombat';
import { isThrowMove } from '../simulation/items';
import { isSpecialMove } from '../simulation/specials';
import { KNOCKDOWN_TICKS, MOVES } from '../simulation/step';
import type { Fighter, Move, SpecialMove } from '../simulation/types';
import type { FighterPose } from './fighterSprites';

export type KnockdownTag = 'knockdown' | 'down' | 'getup' | 'grab' | 'lift' | 'throw-body' | 'carried' | 'thrown' | 'guard' | 'swing' | 'throw';

type Posed = Pick<Fighter,
  'downTicks' | 'z' | 'throwFrames' | 'carriedBy' | 'thrownBy' | 'grabImmunity' | 'guardFrames' | 'grabFrames'> &
  Partial<Pick<Fighter, 'attackMove' | 'attackFrames'>>;

/** How long the fall and the get-up are shown; neither changes the rules. */
const FALL_TICKS = 12;
const GETUP_TICKS = 18;

export const KNOCKDOWN_FALLBACK_POSE: Readonly<Record<KnockdownTag, FighterPose>> = {
  knockdown: 'hit', down: 'ko', getup: 'hit',
  grab: 'punch', lift: 'idle', 'throw-body': 'punch', carried: 'ko', thrown: 'ko', guard: 'idle',
  swing: 'punch', throw: 'punch',
};

/** Ticks of the pickup spent reaching; after them the thrower is crouched over the body. */
const REACH_TICKS = BODY_PICKUP_TICKS / 2;
/** Last carry ticks, in which the arms already swing: the body leaves at their end. */
const WINDUP_TICKS = 6;

/** The thrower's tag and how far it has run, 0..1; `lift` holds its first third before the body moves. */
function throwerStage(left: number): { tag: 'grab' | 'lift' | 'throw-body'; progress: number } {
  const done = BODY_THROW_TICKS - left;
  if (done < REACH_TICKS) return { tag: 'grab', progress: done / REACH_TICKS };
  if (done < BODY_PICKUP_TICKS) {
    return { tag: 'lift', progress: (done - REACH_TICKS) / (BODY_PICKUP_TICKS - REACH_TICKS) / 3 };
  }
  const windup = BODY_RECOVERY_TICKS + WINDUP_TICKS;
  if (left > windup) {
    return { tag: 'lift', progress: 1 / 3 + (1 - (left - windup) / (BODY_CARRY_TICKS - WINDUP_TICKS)) * 2 / 3 };
  }
  // Half of the run while the body is still held, half after it has left.
  const progress = left > BODY_RECOVERY_TICKS
    ? (windup - left) / WINDUP_TICKS / 2
    : 0.5 + (BODY_RECOVERY_TICKS - left) / BODY_RECOVERY_TICKS / 2;
  return { tag: 'throw-body', progress };
}

/** A standing throw reaches during its startup and follows through in the recovery. */
function grabStage(left: number): { tag: 'grab' | 'throw-body'; progress: number } {
  return left > STANDING_THROW_RECOVERY_TICKS
    ? { tag: 'grab', progress: (STANDING_THROW_TICKS - left) / (STANDING_THROW_TICKS - STANDING_THROW_RECOVERY_TICKS) }
    // The second half of the body throw: arms already empty.
    : { tag: 'throw-body', progress: 0.5 + (STANDING_THROW_RECOVERY_TICKS - left) / STANDING_THROW_RECOVERY_TICKS / 2 };
}

/** Item moves with a pose of their own here; the umbrella's thrust uses the punch (`strikePose`). */
const itemTag = (move: Move | null | undefined): 'swing' | 'throw' | undefined =>
  move === 'swing' || move === 'sweep' ? 'swing' : isThrowMove(move) ? 'throw' : undefined;

/** What art without special move frames of its own shows in their place. */
const SPECIAL_STRIKES: Readonly<Record<SpecialMove, 'punch' | 'kick' | 'jumpkick'>> = {
  spin: 'punch', pounce: 'jumpkick', quake: 'punch', staff: 'punch', whistle: 'punch', handbag: 'punch', slide: 'kick',
  rush: 'punch',
};

/** The strike pose of an attack, for the moves that show one. */
export function strikePose(move: Move | null): 'punch' | 'kick' | 'jumpkick' | undefined {
  if (move === 'poke') return 'punch';
  if (isSpecialMove(move)) return SPECIAL_STRIKES[move];
  return move === 'punch' || move === 'kick' || move === 'jumpkick' ? move : undefined;
}

/**
 * A racket swing, a broom sweep or an item throw: half of the run is the
 * wind-up, so the frame that shows the hit or the release arrives with it.
 */
function itemMoveProgress(move: Move, frames: number): number {
  const { startup, active, recovery } = MOVES[move];
  const elapsed = startup + active + recovery - frames;
  return elapsed < startup ? elapsed / startup / 2 : 0.5 + (elapsed - startup) / (active + recovery) / 2;
}

/**
 * How far a one-shot animation has run, 0..1, read from the state so it
 * freezes with hit stop and looks the same after a late snapshot: the fall, the
 * get-up, the thrower's stages and the guard. A fighter still in the air has not started
 * falling onto the floor yet.
 */
export function knockdownProgress(fighter: Posed): number {
  if (fighter.throwFrames) return Math.min(throwerStage(fighter.throwFrames).progress, 0.999);
  if (fighter.grabFrames) return Math.min(grabStage(fighter.grabFrames).progress, 0.999);
  if (!fighter.downTicks && itemTag(fighter.attackMove)) {
    return Math.min(itemMoveProgress(fighter.attackMove!, fighter.attackFrames!), 0.999);
  }
  const tag = knockdownTag(fighter);
  const left = fighter.downTicks ?? 0;
  if (tag === 'guard') return (GUARD_TICKS - fighter.guardFrames!) / GUARD_ACTIVE_TICKS;
  if (tag === 'getup') return (GETUP_TICKS - left) / GETUP_TICKS;
  if (tag !== 'knockdown' || fighter.z > 0) return 0;
  return (KNOCKDOWN_TICKS - left) / FALL_TICKS;
}

/** The frame of a run of `length` frames at that progress. */
export const progressFrame = (progress: number, length: number): number =>
  // The nudge keeps exact thirds and halves on their own frame despite rounding.
  Math.max(0, Math.min(length - 1, Math.floor(progress * length + 1e-9)));

export function knockdownTag(fighter: Posed): KnockdownTag | undefined {
  if (fighter.throwFrames) return throwerStage(fighter.throwFrames).tag;
  if (fighter.grabFrames) return grabStage(fighter.grabFrames).tag;
  if (fighter.carriedBy) return 'carried';
  if (fighter.thrownBy) return 'thrown';
  const left = fighter.downTicks ?? 0;
  if (left <= 0) {
    return itemTag(fighter.attackMove) ?? (isGuarding(fighter) ? 'guard' : undefined);
  }
  // A thrown body has already made its fall: it must not stand up to fall again.
  const slammed = (fighter.grabImmunity ?? 0) > GRAB_IMMUNITY_TICKS - FALL_TICKS;
  if (fighter.z > 0 || (!slammed && KNOCKDOWN_TICKS - left < FALL_TICKS)) return 'knockdown';
  return left <= GETUP_TICKS ? 'getup' : 'down';
}
