/**
 * Standing throw and guard (slice 3 of the approved design). Headless and
 * deterministic; every value is data.
 *
 * Standing throw, punch and kick with free hands:
 *
 *   startup (STANDING_THROW_STARTUP_TICKS) -> grip -> recovery
 *
 * - Any hit during the startup cancels it. The grip closes on the last startup
 *   tick and needs the opponent still standing in reach; otherwise it whiffs.
 * - A connected throw costs a little HP and sends the opponent flying like a
 *   thrown body (`bodyThrow.ts`), ignoring any guard.
 *
 * Guard, punch and jump:
 *
 *   active (GUARD_ACTIVE_TICKS) -> recovery -> cooldown
 *
 * One press runs the whole clock, so holding the buttons never extends it.
 */
import { THROW_CHORD_TICKS, isBodyInHands, isInGrabReach, sameTeam } from './bodyThrow';
import type { Fighter, PlayerId } from './types';
import { isArmoured } from './waveEnemies';

export const STANDING_THROW_STARTUP_TICKS = 8;
export const STANDING_THROW_RECOVERY_TICKS = 18;
export const STANDING_THROW_TICKS = STANDING_THROW_STARTUP_TICKS + STANDING_THROW_RECOVERY_TICKS;
export const STANDING_THROW_DAMAGE = 5;
export const STANDING_THROW_POINTS = 50;
/** About 48 px of flight: a shorter toss than a body thrown from overhead. */
export const STANDING_THROW_SPEED_X = 3;
export const STANDING_THROW_RELEASE_Z = 18;
export const STANDING_THROW_VZ = 1.5;

/** How long the second of punch/jump may follow the first. */
export const GUARD_CHORD_TICKS = THROW_CHORD_TICKS;
export const GUARD_ACTIVE_TICKS = 24;
/** Open and rooted. */
export const GUARD_RECOVERY_TICKS = 10;
/** Free to act, but no new guard yet. */
export const GUARD_COOLDOWN_TICKS = 30;
export const GUARD_TICKS = GUARD_ACTIVE_TICKS + GUARD_RECOVERY_TICKS + GUARD_COOLDOWN_TICKS;
export const GUARD_PUSHBACK_PX = 3;

export const isGuarding = (fighter: Pick<Fighter, 'guardFrames'>): boolean =>
  (fighter.guardFrames ?? 0) > GUARD_RECOVERY_TICKS + GUARD_COOLDOWN_TICKS;

/** Guarding or recovering from it: no movement or actions. */
export const isGuardRooted = (fighter: Pick<Fighter, 'guardFrames'>): boolean =>
  (fighter.guardFrames ?? 0) > GUARD_COOLDOWN_TICKS;

/** Ends a guard early (a hit, a grip) without shortening the lockout. */
export function breakGuard(fighter: Fighter): void {
  if (isGuardRooted(fighter)) fighter.guardFrames = GUARD_COOLDOWN_TICKS;
}

/** A standing, unprotected opponent; downed bodies are `bodyThrow.ts`'s. */
export function canGrabStanding(thrower: Fighter, target: Fighter): boolean {
  return target.id !== thrower.id && !target.eliminated && target.koTimer === 0 && !target.downTicks &&
    target.z === 0 && !target.protection && !target.grabImmunity && !isBodyInHands(target) &&
    !isArmoured(target) && !sameTeam(thrower, target);
}

/** Nearest grabbable opponent in reach; ties break by player id. */
export function standingTarget(thrower: Fighter, fighters: readonly Fighter[]): Fighter | undefined {
  const distance = (target: Fighter) => Math.abs(target.x - thrower.x) + Math.abs(target.y - thrower.y);
  return fighters.filter(target => canGrabStanding(thrower, target) && isInGrabReach(thrower, target))
    .sort((a, b) => distance(a) - distance(b) || a.id.localeCompare(b.id))[0];
}

/**
 * One live tick of every standing throw. All grips that close on this tick are
 * judged before any of them acts: a thrower who is gripped at the same moment
 * loses their own grip, so two who grab each other simply bounce off.
 * `started` holds the fighters whose throw began on this tick.
 */
export function advanceStandingThrows(
  fighters: readonly Fighter[], started: ReadonlySet<PlayerId>,
  connect: (thrower: Fighter, target: Fighter) => void,
): void {
  const grips: { thrower: Fighter; target: Fighter }[] = [];
  for (const thrower of fighters) {
    if (!thrower.grabFrames || started.has(thrower.id)) continue;
    thrower.grabFrames--;
    if (thrower.grabTarget !== undefined && thrower.grabFrames <= STANDING_THROW_RECOVERY_TICKS) {
      const target = fighters.find(f => f.id === thrower.grabTarget);
      if (target && canGrabStanding(thrower, target) && isInGrabReach(thrower, target)) grips.push({ thrower, target });
      delete thrower.grabTarget;
    }
    if (!thrower.grabFrames) delete thrower.grabFrames;
  }
  const gripped = new Set(grips.map(grip => grip.target.id));
  grips.sort((a, b) => a.thrower.id.localeCompare(b.thrower.id));
  for (const { thrower, target } of grips) {
    // The first grip on a target wins; the other one closes on thin air.
    if (!gripped.has(thrower.id) && canGrabStanding(thrower, target)) connect(thrower, target);
  }
}
