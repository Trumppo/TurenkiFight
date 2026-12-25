/**
 * Picking up and throwing a knocked down fighter (slice 2 of the approved
 * design). Headless and deterministic; every value is data.
 *
 * One press of punch and kick runs the whole action, with the thrower rooted:
 *
 *   pickup (BODY_PICKUP_TICKS) -> carry (BODY_CARRY_TICKS) -> release -> recovery
 *
 * - Any hit on the thrower cancels it; a carried body drops.
 * - The body stays knocked down (`downTicks`) from pickup to landing, so it
 *   takes no damage, cannot act and cannot recover while carried.
 * - In flight it knocks down standing opponents of the thrower, costs no HP and
 *   does not turn them into projectiles.
 */
import type { Fighter, PlayerId } from './types';
import { isArmoured } from './waveEnemies';

/** How long the second of punch/kick may follow the first. */
export const THROW_CHORD_TICKS = 4;
/** Slow and interruptible: 0.4 s before the body leaves the floor. */
export const BODY_PICKUP_TICKS = 24;
/** 0.3 s overhead, during which the thrower may turn to aim. */
export const BODY_CARRY_TICKS = 18;
export const BODY_RECOVERY_TICKS = 16;
export const BODY_THROW_TICKS = BODY_PICKUP_TICKS + BODY_CARRY_TICKS + BODY_RECOVERY_TICKS;
/** The body must lie in front of the thrower, within these distances. */
export const GRAB_REACH_X = 22;
export const GRAB_REACH_Y = 12;
export const CARRY_Z = 40;
export const BODY_RELEASE_Z = 30;
export const BODY_THROW_SPEED_X = 4;
export const BODY_THROW_VZ = 1.5;
export const BODY_GRAVITY = 0.35;
export const BODY_HIT_X = 14;
export const BODY_HIT_DEPTH = 12;
/** Covers the whole arc against a standing fighter. */
export const BODY_HIT_HEIGHT = 40;
/** A thrown fighter cannot be picked up again for 3 s after landing. */
export const GRAB_IMMUNITY_TICKS = 180;

export type ThrowPhase = 'pickup' | 'carry' | 'recovery';

export function throwPhase(fighter: Pick<Fighter, 'throwFrames'>): ThrowPhase | undefined {
  const left = fighter.throwFrames ?? 0;
  if (left <= 0) return undefined;
  if (left > BODY_CARRY_TICKS + BODY_RECOVERY_TICKS) return 'pickup';
  return left > BODY_RECOVERY_TICKS ? 'carry' : 'recovery';
}

/** Carried and flying bodies are moved by this module, not by ordinary physics. */
export const isBodyInHands = (fighter: Fighter): boolean =>
  fighter.carriedBy !== undefined || fighter.thrownBy !== undefined;

/**
 * True only when both fighters carry a side and it is the same side. A
 * teamless fighter keeps the historical free-for-all behaviour with everyone.
 */
export function sameTeam(a: Fighter | undefined, b: Fighter | undefined): boolean {
  return a?.team !== undefined && b?.team !== undefined && a.team === b.team;
}

/** A knocked out body is never liftable; only a knocked down one. */
export function canLift(thrower: Fighter, body: Fighter): boolean {
  return body.id !== thrower.id && !!body.downTicks && body.z === 0 && body.koTimer === 0 && !body.eliminated &&
    !isBodyInHands(body) && !body.grabImmunity && !isArmoured(body) && !sameTeam(thrower, body);
}

export function isInGrabReach(thrower: Fighter, body: Fighter): boolean {
  return (body.x - thrower.x) * thrower.facing >= 0 &&
    Math.abs(body.x - thrower.x) <= GRAB_REACH_X && Math.abs(body.y - thrower.y) <= GRAB_REACH_Y;
}

/** Nearest liftable body in reach; ties break by player id. */
export function liftTarget(thrower: Fighter, fighters: readonly Fighter[]): Fighter | undefined {
  const distance = (body: Fighter) => Math.abs(body.x - thrower.x) + Math.abs(body.y - thrower.y);
  return fighters.filter(body => canLift(thrower, body) && isInGrabReach(thrower, body))
    .sort((a, b) => distance(a) - distance(b) || a.id.localeCompare(b.id))[0];
}

/** Stops a body or standing throw. A body still carried falls where it is. */
export function cancelThrow(thrower: Fighter, fighters: readonly Fighter[]): void {
  const body = fighters.find(f => f.id === thrower.throwTarget);
  if (body && body.carriedBy === thrower.id) {
    delete body.carriedBy;
    body.vz = 0;
  }
  delete thrower.throwTarget;
  delete thrower.throwFrames;
  delete thrower.grabTarget;
  delete thrower.grabFrames;
}

export type BodyHooks = {
  clampX: (x: number) => number;
  /** A collision knockdown: no damage, no score, no new projectile. */
  knockDown: (victim: Fighter, facing: -1 | 1) => void;
  land: (body: Fighter) => void;
};

const byId = (a: { id: PlayerId }, b: { id: PlayerId }): number => a.id.localeCompare(b.id);

function follow(body: Fighter, thrower: Fighter): void {
  body.x = thrower.x;
  body.y = thrower.y;
  body.z = CARRY_Z;
  body.vz = 0;
}

/**
 * One live tick of every throw and flight, in player id order. `started` holds
 * the fighters whose pickup began on this tick; their clock starts on the next.
 */
export function advanceThrows(fighters: readonly Fighter[], started: ReadonlySet<PlayerId>, hooks: BodyHooks): void {
  // Almost every tick has no throw at all; do not sort the roster for nothing.
  if (!fighters.some(f => f.throwFrames || f.thrownBy !== undefined)) return;
  const ordered = [...fighters].sort(byId);
  for (const thrower of ordered) {
    if (!thrower.throwFrames || started.has(thrower.id)) continue;
    const body = fighters.find(f => f.id === thrower.throwTarget);
    if (throwPhase(thrower) === 'pickup' && (!body || !canLift(thrower, body))) {
      cancelThrow(thrower, fighters);
      continue;
    }
    thrower.throwFrames--;
    const phase = throwPhase(thrower);
    if (body && phase === 'carry') {
      body.carriedBy = thrower.id;
      body.hitstun = 0;
      delete body.knockback;
      follow(body, thrower);
    } else if (body && body.carriedBy === thrower.id) {
      delete body.carriedBy;
      body.thrownBy = thrower.id;
      body.thrownVx = thrower.facing * BODY_THROW_SPEED_X;
      body.z = BODY_RELEASE_Z;
      body.vz = BODY_THROW_VZ;
      delete thrower.throwTarget;
    }
    if (!thrower.throwFrames) delete thrower.throwFrames;
  }
  for (const body of ordered) {
    if (body.thrownBy === undefined) continue;
    const thrower = fighters.find(f => f.id === body.thrownBy);
    const facing = (body.thrownVx ?? 0) < 0 ? -1 : 1;
    body.x = hooks.clampX(body.x + (body.thrownVx ?? 0));
    body.z += body.vz;
    body.vz -= BODY_GRAVITY;
    for (const victim of ordered) {
      if (victim.id === body.id || victim.id === body.thrownBy || victim.eliminated || victim.koTimer > 0 ||
          victim.protection > 0 || victim.downTicks || sameTeam(thrower, victim)) continue;
      if (Math.abs(victim.x - body.x) > BODY_HIT_X || Math.abs(victim.y - body.y) > BODY_HIT_DEPTH ||
          Math.abs(victim.z - body.z) > BODY_HIT_HEIGHT) continue;
      hooks.knockDown(victim, facing);
    }
    if (body.z <= 0) {
      body.z = 0;
      body.vz = 0;
      delete body.thrownBy;
      delete body.thrownVx;
      hooks.land(body);
    }
  }
}
