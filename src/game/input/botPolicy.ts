import { ITEM_BLINK_TICKS, ITEM_RULES, itemDeadline } from '../simulation/items';
import { MOVES } from '../simulation/step';
import { BODY_PICKUP_TICKS, GRAB_REACH_Y, canLift, isInGrabReach, throwPhase } from '../simulation/bodyThrow';
import {
  canGrabStanding, isGuardRooted,
} from '../simulation/closeCombat';
import { matchTick } from '../simulation/matchTick';
import type { Fighter, GameState, PlayerInput, SimObject } from '../simulation/types';

/**
 * Deterministic local bot policy (M8 slice A, mobility and items in M12).
 *
 * `botInput` is a pure function of the current state, the bot's player id and a
 * seed: it never reads the wall clock, never calls `Math.random` and never
 * mutates the state. Per-tick variation is derived by mixing the seed with the
 * player id and tick, so replaying the same match produces the same inputs.
 *
 * Behaviour is intentionally small: walk toward the nearest opponent that is
 * still in the match and on their feet, attack when in reach, jump, and use items
 * with the same buttons as a human. Items are opportunistic, never a chase:
 *
 * - **Fetch:** an item is picked up by walking over it, so the bot makes a short
 *   detour for one within `pickupInterestRadius` while the target is not in an
 *   attackable position. Farther items are ignored.
 * - **Use:** a racket is swung with punch at its longer reach. A bottle is
 *   thrown with punch, so the bot only kicks while holding one.
 * - **Throw** only when the target is roughly in front and inside the flight
 *   range, on a seeded cadence. A racket is thrown only when its time is nearly
 *   up.
 *
 * Jumps serve three purposes:
 *
 * - `jump-in`: the target is outside punch reach but inside the jump-in band
 *   (up to 1.5x kick reach), so the bot can jump and land the existing
 *   `jumpkick` on the way down without skipping a point-blank kill;
 * - `approach`: the target is farther away and a hop breaks up the walk;
 * - `evasive`: the bot is hurt or cornered and hops instead of attacking, so
 *   its movement is not purely linear.
 *
 * Approach and evasive jumps are gated by `isJumpDecisionTick`, a per-bot
 * cadence derived from the seed. A 30-tick jump arc plus a per-tick probability
 * would let a bot hop again as soon as it lands; the cadence is a deterministic
 * cooldown that needs no bot memory in the simulation state. Jump-ins are
 * evaluated every idle tick because the band is transient, and the attack
 * recovery cycle spaces them out.
 *
 * Close combat uses the same chords as a human: now and then the bot guards a
 * strike winding up at it, throws a standing opponent within arm's length
 * (usually when that opponent is guarding) and picks up downed bodies.
 *
 * There is one difficulty and no pathfinding or combos. Tuning constants live
 * here so presentation and simulation stay untouched by bot decisions.
 */
export const BOT_TUNING = {
  /** Stop closing horizontally inside punch reach; this keeps the bot facing the target. */
  standoffDistance: 26,
  /** Stop closing vertically once within this depth difference. */
  depthTolerance: 6,
  /** Attack once the opponent is within this depth band. */
  attackDepth: 12,
  /** Do not attack while farther away on the x axis than this. */
  maxAttackDistance: MOVES.kick.reach,
  /**
   * A jump decision is taken only every this many ticks, per bot. The period is
   * longer than a full jump arc (about 31 ticks), so a landed bot cannot hop
   * again before its next decision tick; this is the deterministic equivalent
   * of a jump cooldown without storing bot memory in the simulation state.
   */
  jumpDecisionPeriod: 40,
  /**
   * Chance per decision tick of an approach jump. The target must be farther
   * than the jump-in band, so this is the long walk back into the fight.
   */
  jumpChance: 0.6,
  /** Jump-in band ends at this multiple of kick reach (about 1.5x kick reach). */
  jumpInReachFactor: 1.5,
  /**
   * Chance per idle tick of a jump-in while the target is inside the band and
   * strictly outside punch reach. A jump-in replaces one ground attack and uses
   * the airborne `jumpkick`. The lower bound matters: at point-blank range the
   * bot must punch/kick rather than spend a 31-tick jump arc on a kill it could
   * already land. This is evaluated every tick rather than on the decision
   * cadence because the band is transient and a 40-tick cadence would usually
   * miss it. The attack cycle itself spaces the jumps out: the bot can only
   * consider a jump-in when it is grounded and idle.
   */
  jumpInChance: 0.12,
  /**
   * Chance per decision tick of an evasive hop while hurt or cornered. The
   * cadence keeps a cornered bot from hopping every time it can act.
   */
  evasiveJumpChance: 0.6,
  /** At or below this health a bot counts as hurt and may hop defensively. */
  hurtHealthThreshold: 40,
  /** Distance from a side wall at which a bot counts as cornered. */
  cornerMargin: 32,
  /**
   * Mirrors the horizontal movement clamp in `step.ts` (16..368). The bot
   * policy is a pure input function, so it cannot ask the simulation for the
   * live arena bounds; the value is pinned by a test in
   * `tests/m12-bot-mobility.test.ts`.
   */
  arenaMinX: 16,
  arenaMaxX: 368,
  /** Horizontal gaps at or below this are treated as exactly overlapping. */
  minHorizontalDistance: 1,
  /**
   * A held item is thrown only on a per-bot seeded tick, once per 0.4 s, so a
   * bot does not let go the moment anything comes into range.
   */
  throwDecisionPeriod: 24,
  /**
   * A ground item is only worth a short detour while the bot's target is not
   * in an attackable position. Items farther than this from the bot are
   * ignored, so a bot never abandons a fight to fetch one across the arena.
   */
  pickupInterestRadius: 56,
  /**
   * The item must also be near the bot's current target. This is what makes a
   * pickup "on the way" rather than a detour to an unrelated corner.
   */
  pickupTargetRadius: 110,
  /**
   * Throw only inside an item's real flight range. The fixed arc from
   * `step.ts` lands after about 17 ticks and 51 px, so a farther throw would
   * always hit the floor first. Keeping a little margin also makes the throw
   * readable rather than a guaranteed miss.
   */
  throwMaxDistance: 48,
  /** Throw only when the target is roughly on the same depth line. */
  throwDepth: 10,
  /** A downed opponent this close (Manhattan px) is worth picking up. */
  grabInterestRadius: 64,
  /** Ticks per decision about picking bodies up, and the share that says yes. */
  grabDecisionPeriod: 60,
  grabChance: 0.6,
  /** Ticks the body must still have on the floor beyond the pickup itself. */
  grabTimeMargin: 6,
  /** Share of incoming strikes the bot tries to guard. */
  guardChance: 0.2,
  /** A standing opponent this close on x may be walked up to and thrown. */
  standingGrabApproach: 40,
  /** Ticks per decision about that, and the shares that say yes. */
  standingGrabPeriod: 24,
  standingGrabChance: 0.1,
  /** A guard only loses to a throw. */
  guardedGrabChance: 0.8,} as const;

/**
 * Why the bot wants to jump this tick. The reason is part of the public API so
 * tests can assert the conditions instead of inferring them from a noisy match.
 */
export type BotJumpReason = 'jump-in' | 'approach' | 'evasive';

/**
 * The item action a bot would take on this tick, if any. Exposed for the same
 * reason as `BotJumpReason`: tests assert the conditions directly instead of
 * reconstructing them from a noisy match.
 */
export type BotItemIntent =
  | { readonly action: 'fetch'; readonly objectId: string }
  | { readonly action: 'throw'; readonly objectId: string };

/** Input used whenever a bot has nothing to do (not fighting, KO, eliminated). */
export function botNeutralInput(playerId: string): PlayerInput {
  return { playerId, moveX: 0, moveY: 0, jump: false };
}

/**
 * Mixes seed, player id, tick and a salt into a stable 32-bit value, then into
 * [0, 1). FNV-1a style mixing is enough here: this is variety, not security.
 */
function noise(seed: number, playerId: string, tick: number, salt: number): number {
  let hash = (0x811c9dc5 ^ (seed >>> 0)) >>> 0;
  for (let index = 0; index < playerId.length; index++) {
    hash = Math.imul(hash ^ playerId.charCodeAt(index), 0x01000193) >>> 0;
  }
  hash = Math.imul(hash ^ (tick >>> 0), 0x01000193) >>> 0;
  hash = Math.imul(hash ^ (salt >>> 0), 0x01000193) >>> 0;
  hash ^= hash >>> 15;
  hash = Math.imul(hash, 0x2c1b3c6d) >>> 0;
  hash ^= hash >>> 12;
  return (hash >>> 0) / 4294967296;
}

/** A fighter is a valid bot target only while still in the match and upright. */
function isTargetable(fighter: Fighter): boolean {
  return !fighter.eliminated && fighter.koTimer === 0 && !fighter.downTicks;
}

/**
 * Nearest targetable opponent; ties are broken by stable player id.
 *
 * In team modes (ADR 0005) a teammate is never a target: an enemy bot walks to
 * the nearest player and a player's bot walks to the nearest enemy. A teamless
 * fighter keeps the historical free-for-all behaviour, so every existing mode
 * and replay is unchanged.
 */
function nearestOpponent(state: GameState, selfId: string): Fighter | undefined {
  const self = state.fighters.find(fighter => fighter.id === selfId);
  if (!self) return undefined;
  let best: Fighter | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const fighter of state.fighters) {
    if (fighter.id === selfId || !isTargetable(fighter)) continue;
    if (self.team !== undefined && fighter.team === self.team) continue;
    const distance = (fighter.x - self.x) ** 2 + (fighter.y - self.y) ** 2;
    if (distance < bestDistance || (distance === bestDistance && best !== undefined && fighter.id.localeCompare(best.id) < 0)) {
      best = fighter;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * True on the ticks where this bot is allowed to decide about a jump. The
 * phase offset spreads bots out so a whole roster does not hop in lockstep.
 */
export function isJumpDecisionTick(seed: number, playerId: string, tick: number): boolean {
  const period = BOT_TUNING.jumpDecisionPeriod;
  const offset = Math.floor(noise(seed, playerId, 0, 5) * period);
  return (tick + offset) % period === 0;
}

/** A bot is cornered when it stands near a side wall and the target is inboard. */
function isCornered(self: Fighter, target: Fighter): boolean {
  const nearWall = self.x <= BOT_TUNING.arenaMinX + BOT_TUNING.cornerMargin
    || self.x >= BOT_TUNING.arenaMaxX - BOT_TUNING.cornerMargin;
  if (!nearWall) return false;
  const arenaCenterX = (BOT_TUNING.arenaMinX + BOT_TUNING.arenaMaxX) / 2;
  return Math.abs(self.x - arenaCenterX) > Math.abs(target.x - arenaCenterX);
}

/** Hurt or cornered: the situations in which a hop should break up a straight line. */
function isEvasiveSituation(self: Fighter, target: Fighter): boolean {
  return self.health <= BOT_TUNING.hurtHealthThreshold || isCornered(self, target);
}

/** Rooted by an own throw or guard. */
function isBusy(self: Fighter): boolean {
  return !!self.throwFrames || !!self.grabFrames || isGuardRooted(self);
}

/**
 * The jump conditions shared by `botInput` and the tests. `null` means the bot
 * stays grounded this tick. Attacks are resolved separately: `botInput` skips a
 * jump when it is attacking, except for jump-ins and evasive hops, which trade
 * one melee tick for the jump.
 */
function jumpReason(state: GameState, self: Fighter, target: Fighter, seed: number): BotJumpReason | null {
  if (self.z !== 0 || self.attackMove !== null || self.hitstun !== 0 || isBusy(self)) return null;
  const tick = matchTick(state);

  const dx = target.x - self.x;
  const distance = Math.abs(dx);
  const inDepth = Math.abs(target.y - self.y) <= BOT_TUNING.attackDepth;
  const inFront = dx * self.facing > 0;
  const jumpInRange = BOT_TUNING.maxAttackDistance * BOT_TUNING.jumpInReachFactor;
  const decisionTick = isJumpDecisionTick(seed, self.id, tick);

  // A jump-in must not preempt a point-blank attack: inside punch reach the
  // bot can land a punch/kick now instead of spending a 31-tick jump arc. The
  // band therefore starts just outside punch reach and ends at 1.5x kick reach.
  if (distance > MOVES.punch.reach && distance <= jumpInRange && inDepth && inFront) {
    if (noise(seed, self.id, tick, 6) < BOT_TUNING.jumpInChance) return 'jump-in';
  } else if (distance > jumpInRange && decisionTick && noise(seed, self.id, tick, 2) < BOT_TUNING.jumpChance) {
    return 'approach';
  }
  if (decisionTick && isEvasiveSituation(self, target) && noise(seed, self.id, tick, 4) < BOT_TUNING.evasiveJumpChance) {
    return 'evasive';
  }
  return null;
}

/**
 * Public wrapper around `jumpReason` for unit tests and future presentation
 * debugging. It resolves the same self/target pair as `botInput`.
 */
export function botJumpReason(state: GameState, playerId: string, seed: number): BotJumpReason | null {
  if (state.phase !== 'fighting') return null;
  const self = state.fighters.find(fighter => fighter.id === playerId);
  if (!self || self.eliminated || self.koTimer > 0 || self.downTicks) return null;
  const target = nearestOpponent(state, playerId);
  if (!target) return null;
  return jumpReason(state, self, target, seed);
}

/**
 * True on the ticks where this bot is allowed to throw what it holds. The phase
 * offset spreads bots out so a whole roster does not throw in lockstep.
 */
export function isThrowDecisionTick(seed: number, playerId: string, tick: number): boolean {
  const period = BOT_TUNING.throwDecisionPeriod;
  return (tick + Math.floor(noise(seed, playerId, 0, 8) * period)) % period === 0;
}

/** The item this bot is holding, if any. */
function heldObject(state: GameState, playerId: string): SimObject | undefined {
  return (state.objects ?? []).find(object => object.state === 'held' && object.holder === playerId);
}

/** The bot is able to start an action this tick. */
function canAct(self: Fighter): boolean {
  return !self.eliminated && self.koTimer === 0 && self.health > 0 && self.z === 0
    && self.attackMove === null && self.hitstun === 0 && !isBusy(self);
}

const manhattan = (a: { x: number; y: number }, b: { x: number; y: number }): number =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

/** Nearest candidate by Manhattan distance; ties break by stable object id. */
function closestObject(objects: readonly SimObject[], from: Fighter): SimObject | undefined {
  let best: SimObject | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const object of objects) {
    const distance = manhattan(object, from);
    if (distance < bestDistance
      || (distance === bestDistance && best !== undefined && object.id.localeCompare(best.id) < 0)) {
      best = object;
      bestDistance = distance;
    }
  }
  return best;
}

/**
 * A nearby item worth a short detour while the target is not attackable. It must
 * be near both the bot and the target; this is deliberately a detour, not a
 * fetch across the arena. An item the bot has just dropped is left alone.
 */
function detourCandidate(state: GameState, self: Fighter, target: Fighter): SimObject | undefined {
  const items = (state.objects ?? []).filter(object =>
    object.state === 'ground'
    && !(object.blockedFor === self.id && state.tick < object.blockedUntil!)
    && manhattan(object, self) <= BOT_TUNING.pickupInterestRadius
    && manhattan(object, target) <= BOT_TUNING.pickupTargetRadius);
  return closestObject(items, self);
}

/** The nearest opponent is close enough and aligned enough for a throw. */
function canThrow(self: Fighter, target: Fighter): boolean {
  const dx = target.x - self.x;
  return dx * self.facing >= 0
    && Math.abs(dx) <= BOT_TUNING.throwMaxDistance
    && Math.abs(target.y - self.y) <= BOT_TUNING.throwDepth;
}

/** How far the bot's best strike reaches with what it holds. */
function strikeReach(held: SimObject | undefined): number {
  return held && ITEM_RULES[held.kind].use === 'swing' ? MOVES.swing.reach : BOT_TUNING.maxAttackDistance;
}

/** True while the target stands where a strike started now could hit. */
function isAttackable(self: Fighter, target: Fighter, held: SimObject | undefined): boolean {
  const dx = target.x - self.x;
  return Math.abs(target.y - self.y) <= BOT_TUNING.attackDepth && dx * self.facing > 0
    && Math.abs(dx) <= strikeReach(held);
}

/** A bottle goes whenever it can hit; a racket only when it would vanish soon anyway. */
function wantsToThrow(state: GameState, held: SimObject): boolean {
  if (ITEM_RULES[held.kind].use === 'toss') return true;
  const deadline = itemDeadline(held);
  return deadline !== undefined && deadline - state.tick <= ITEM_BLINK_TICKS;
}

/**
 * The item action behind this tick. The simulation still owns the actual pickup
 * and throw; this only decides where to walk and which buttons to press.
 */
function itemIntent(state: GameState, self: Fighter, target: Fighter, seed: number): BotItemIntent | null {
  if (!canAct(self)) return null;
  const held = heldObject(state, self.id);
  if (held) {
    if (!isThrowDecisionTick(seed, self.id, matchTick(state)) || !released(self, 'punch', 'kick')) return null;
    return wantsToThrow(state, held) && canThrow(self, target) ? { action: 'throw', objectId: held.id } : null;
  }
  if (isAttackable(self, target, held)) return null;
  const item = detourCandidate(state, self, target);
  return item ? { action: 'fetch', objectId: item.id } : null;
}

/**
 * Public wrapper around `itemIntent` for unit tests and future presentation
 * debugging. Resolves the same self/target pair as `botInput`.
 */
export function botItemIntent(state: GameState, playerId: string, seed: number): BotItemIntent | null {
  if (state.phase !== 'fighting') return null;
  const self = state.fighters.find(fighter => fighter.id === playerId);
  if (!self || self.eliminated || self.koTimer > 0 || self.health <= 0 || self.downTicks) return null;
  const target = nearestOpponent(state, playerId);
  if (!target) return null;
  return itemIntent(state, self, target, seed);
}

/**
 * The downed opponent this bot wants to pick up, if any. It leaves the body
 * alone while a standing opponent is inside punch reach, and only sometimes
 * bothers at all, so bots do not lift every fallen fighter.
 */
function bodyToLift(state: GameState, self: Fighter, target: Fighter | undefined, seed: number): Fighter | undefined {
  if (!canAct(self) || heldObject(state, self.id)) return undefined;
  if (target && Math.abs(target.x - self.x) <= MOVES.punch.reach && Math.abs(target.y - self.y) <= BOT_TUNING.attackDepth) {
    return undefined;
  }
  const window = Math.floor(matchTick(state) / BOT_TUNING.grabDecisionPeriod);
  if (noise(seed, self.id, window, 9) >= BOT_TUNING.grabChance) return undefined;
  return state.fighters
    .filter(body => canLift(self, body) && manhattan(body, self) <= BOT_TUNING.grabInterestRadius
      && body.downTicks! > BODY_PICKUP_TICKS + BOT_TUNING.grabTimeMargin)
    .sort((a, b) => manhattan(a, self) - manhattan(b, self) || a.id.localeCompare(b.id))[0];
}

/** True while none of the buttons is held, so pressing them is a fresh chord. */
const released = (self: Fighter, ...buttons: string[]): boolean =>
  buttons.every(button => !self.previousButtons.includes(button));

/**
 * Punch and jump together against a strike that is still winding up and would
 * reach the bot. The choice is made once per strike, from the tick it started.
 */
function guardInput(state: GameState, self: Fighter, seed: number): PlayerInput | undefined {
  if (!canAct(self) || self.guardFrames || !released(self, 'punch', 'jump')) return undefined;
  for (const attacker of state.fighters) {
    if (attacker.id === self.id || !attacker.attackMove || !isTargetable(attacker)) continue;
    if (self.team !== undefined && attacker.team === self.team) continue;
    const move = MOVES[attacker.attackMove];
    const elapsed = move.startup + move.active + move.recovery - attacker.attackFrames;
    const dx = (self.x - attacker.x) * attacker.facing;
    if (elapsed >= move.startup || dx <= 0 || dx > move.reach || Math.abs(self.y - attacker.y) > move.depth) continue;
    if (noise(seed, self.id, matchTick(state) - elapsed, 10) >= BOT_TUNING.guardChance) continue;
    return { ...botNeutralInput(self.id), punch: true, jump: true };
  }
  return undefined;
}

/** True when the bot wants to get hold of its standing target now. */
function wantsStandingGrab(state: GameState, self: Fighter, target: Fighter, seed: number): boolean {
  if (!canAct(self) || heldObject(state, self.id) || !canGrabStanding(self, target)) return false;
  if (Math.abs(target.x - self.x) > BOT_TUNING.standingGrabApproach || Math.abs(target.y - self.y) > BOT_TUNING.attackDepth) {
    return false;
  }
  const window = Math.floor(matchTick(state) / BOT_TUNING.standingGrabPeriod);
  const chance = isGuardRooted(target) ? BOT_TUNING.guardedGrabChance : BOT_TUNING.standingGrabChance;
  return noise(seed, self.id, window, 11) < chance;
}

/** Walk up to the body or opponent, then press punch and kick together. */
function grabInput(self: Fighter, body: Fighter): PlayerInput {
  const input = botNeutralInput(self.id);
  if (isInGrabReach(self, body)) {
    // The chord needs fresh presses, so let go of a held button first.
    if (released(self, 'punch', 'kick')) {
      input.punch = true;
      input.kick = true;
    }
    return input;
  }
  const dx = body.x - self.x;
  const dy = body.y - self.y;
  if (Math.abs(dx) > BOT_TUNING.minHorizontalDistance) input.moveX = dx > 0 ? 1 : -1;
  if (Math.abs(dy) > GRAB_REACH_Y / 2) input.moveY = dy > 0 ? 1 : -1;
  return input;
}

/** While carrying, turn toward the nearest standing opponent. */
function aimInput(self: Fighter, target: Fighter | undefined): PlayerInput {
  const input = botNeutralInput(self.id);
  if (target && throwPhase(self) === 'carry' && target.x !== self.x) input.moveX = target.x > self.x ? 1 : -1;
  return input;
}

/**
 * Seed for the match with this number in one room, so bots do not replay the
 * same match. A pure function of both; match 1 keeps the given seed.
 */
export function matchBotSeed(seed: number, matchNumber: number): number {
  return (seed ^ Math.imul(matchNumber - 1, 0x9e3779b1)) >>> 0;
}

/**
 * One tick of bot input. The caller passes the same seed for the whole match;
 * using the state tick keeps the result reproducible from a replay.
 */
export function botInput(state: GameState, playerId: string, seed: number): PlayerInput {
  if (state.phase !== 'fighting') return botNeutralInput(playerId);
  const self = state.fighters.find(fighter => fighter.id === playerId);
  if (!self || self.eliminated || self.koTimer > 0 || self.downTicks) return botNeutralInput(playerId);
  const target = nearestOpponent(state, playerId);
  if (self.throwFrames) return aimInput(self, target);
  if (isBusy(self)) return botNeutralInput(playerId);
  const guarded = guardInput(state, self, seed);
  if (guarded) return guarded;
  if (target && wantsStandingGrab(state, self, target, seed)) return grabInput(self, target);
  const body = bodyToLift(state, self, target, seed);
  if (body) return grabInput(self, body);
  if (!target) return botNeutralInput(playerId);

  const dx = target.x - self.x;
  const dy = target.y - self.y;
  const tick = matchTick(state);

  const distance = Math.abs(dx);
  const inFront = dx * self.facing > 0;
  const held = heldObject(state, playerId);
  const attackable = isAttackable(self, target, held);
  const canAttackNow = self.attackMove === null && self.hitstun === 0;
  const item = itemIntent(state, self, target, seed);
  const throwing = item?.action === 'throw';
  // While a throw would hit, the bot waits for its throw tick instead of tying
  // itself up with a strike or a jump.
  const readyToThrow = held !== undefined && wantsToThrow(state, held) && canThrow(self, target);
  const detour = item?.action === 'fetch' ? state.objects!.find(object => object.id === item.objectId) : undefined;

  let moveX: -1 | 0 | 1 = 0;
  if (distance > BOT_TUNING.standoffDistance || (!inFront && distance > BOT_TUNING.minHorizontalDistance)) {
    moveX = dx > 0 ? 1 : -1;
  } else if (distance <= BOT_TUNING.minHorizontalDistance) {
    // Exactly overlapping: step deterministically to one side so facing is
    // re-established instead of standing inside the opponent forever.
    moveX = noise(seed, playerId, tick, 3) < 0.5 ? -1 : 1;
  }
  // Vertical drift is tolerated inside the attack band; otherwise close it.
  let moveY: -1 | 0 | 1 = 0;
  if (Math.abs(dy) > BOT_TUNING.depthTolerance) moveY = dy > 0 ? 1 : -1;

  if (throwing) {
    // Stand still on the action tick, so the facing stays where the throw aims.
    moveX = 0;
    moveY = 0;
  } else if (detour) {
    // Walk to the nearby item, turning toward it if it is behind. The target
    // is outside attack reach, so this is not abandoning an active exchange.
    const bottleDx = detour.x - self.x;
    const bottleDy = detour.y - self.y;
    if (bottleDx * self.facing < 0 || Math.abs(bottleDx) > BOT_TUNING.minHorizontalDistance) {
      moveX = bottleDx > 0 ? 1 : -1;
    } else {
      moveX = 0;
    }
    moveY = Math.abs(bottleDy) > BOT_TUNING.minHorizontalDistance ? (bottleDy > 0 ? 1 : -1) : 0;
  }

  const attack = { punch: false, kick: false, jumpkick: false };
  const use = held ? ITEM_RULES[held.kind].use : undefined;
  if (!throwing && !readyToThrow && canAttackNow && attackable) {
    if (self.z > 0) {
      // Jump variants can only start while airborne. Press on the way down so
      // the jumpkick active frames line up with the landing, not the ascent.
      if (self.vz < 0 && Math.abs(target.z - self.z) <= MOVES.jumpkick.height) attack.jumpkick = true;
    } else if (use === 'swing') {
      // The racket outreaches the kick; a kick now and then keeps it varied.
      if (distance > BOT_TUNING.maxAttackDistance || noise(seed, playerId, tick, 1) < 0.75) attack.punch = true;
      else attack.kick = true;
    } else if (use === 'toss') {
      // Punch would throw the bottle away at once.
      attack.kick = true;
    } else if (distance <= MOVES.punch.reach) {
      // Within both punch and kick reach: the seed picks a move so two bots
      // approaching the same target do not look like clones.
      if (noise(seed, playerId, tick, 1) < 0.5) attack.punch = true;
      else attack.kick = true;
    } else {
      attack.kick = true;
    }
  }

  // A throw owns the tick and must never be preempted by a jump. A detour does
  // not suppress jumps, so a bot walking to an item keeps its normal mobility.
  const reason = throwing || readyToThrow ? null : jumpReason(state, self, target, seed);
  // A jump-in or evasive hop replaces the ground attack that tick: that is what
  // makes the jumpkick part of a jump-in instead of a cosmetic hop. Approach
  // jumps only happen outside attack reach, so they never compete with an attack.
  const preemptsAttack = reason === 'jump-in' || reason === 'evasive';
  if (preemptsAttack) {
    attack.punch = false;
    attack.kick = false;
    attack.jumpkick = false;
  }
  const jump = reason !== null && (preemptsAttack || (!attack.punch && !attack.kick && !attack.jumpkick));

  const input: PlayerInput = { playerId, moveX, moveY, jump, ...attack };
  if (throwing) {
    // Punch throws a bottle; anything else goes with punch and kick together.
    input.punch = true;
    if (use === 'swing') input.kick = true;
  }
  return input;
}

/** Convenience wrapper: one input per requested bot, in the given order. */
export function botInputs(state: GameState, botIds: readonly string[], seed: number): PlayerInput[] {
  return botIds.map(playerId => botInput(state, playerId, seed));
}
