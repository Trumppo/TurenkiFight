import { ITEM_BLINK_TICKS, ITEM_RULES, isThrowMove, itemDeadline } from '../simulation/items';
import { MOVES } from '../simulation/step';
import { archetypeStats, reachBonus } from '../simulation/archetypes';
import { BODY_PICKUP_TICKS, GRAB_REACH_Y, canLift, isInGrabReach, throwPhase } from '../simulation/bodyThrow';
import { canGrabStanding, isGuardRooted } from '../simulation/closeCombat';
import { matchTick } from '../simulation/matchTick';
import { isDazed, isSpecialReady, specialOf, specialRange } from '../simulation/specials';
import { usesItems } from '../simulation/waveEnemies';
import type { Fighter, GameState, PlayerInput, SimObject } from '../simulation/types';
import { BOT_TUNING, type BotProfile } from './botProfiles';
import {
  avoidDanger, botTactic, clampDepth, crowdEscape, footwork, walkTo, wander, type BotTactic, type Direction, type Steer,
} from './botMovement';
import {
  botDanger, botProfile, chooseTarget, isOpponent, isTargetable, isUnsafe, manhattan, noise, windowAt, type BotDanger,
} from './botSense';

export { BOT_PERSONALITIES, BOT_PROFILES, BOT_TUNING } from './botProfiles';
export type { BotPersonality, BotProfile } from './botProfiles';
export { botPersonality } from './botSense';

/**
 * Deterministic local bot policy. See `docs/BOT_BEHAVIOUR.md`.
 *
 * `botInput` is a pure function of the current state, the bot's player id and a
 * seed: it never reads the wall clock, never calls `Math.random`, never mutates
 * the state and keeps no memory between ticks. Variation is derived by mixing
 * the seed with the player id and the match tick, so a replay or a restored
 * snapshot produces the same inputs.
 *
 * Each bot has a personality (`botProfiles.ts`) that weighs its footwork, how
 * eagerly it strikes, jumps, guards, dodges, throws and goes for items. It uses
 * the same buttons as a human and notices strikes, thrown things and hazards
 * only after a reaction delay.
 */

/** Why the bot wants to jump this tick; part of the API so tests can assert it. */
export type BotJumpReason = 'jump-in' | 'approach' | 'evasive' | 'bounce';

/** The item action a bot would take on this tick, if any. */
export type BotItemIntent =
  | { readonly action: 'fetch'; readonly objectId: string }
  | { readonly action: 'throw'; readonly objectId: string };

/** Input used whenever a bot has nothing to do (not fighting, KO, eliminated). */
export function botNeutralInput(playerId: string): PlayerInput {
  return { playerId, moveX: 0, moveY: 0, jump: false };
}

const steerInput = (playerId: string, steer: Steer): PlayerInput => ({ ...botNeutralInput(playerId), ...steer });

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

/** Rooted by an own throw or guard. */
function isBusy(self: Fighter): boolean {
  return !!self.throwFrames || !!self.grabFrames || isGuardRooted(self) || isDazed(self) || !!specialOf(self.attackMove);
}

/** True while none of the buttons is held, so pressing them is a fresh chord. */
const released = (self: Fighter, ...buttons: string[]): boolean =>
  buttons.every(button => !self.previousButtons.includes(button));

/**
 * The jump conditions shared by `botInput` and the tests. `null` means the bot
 * stays grounded this tick.
 */
function jumpReason(state: GameState, self: Fighter, target: Fighter, seed: number): BotJumpReason | null {
  if (self.z !== 0 || self.attackMove !== null || self.hitstun !== 0 || isBusy(self)) return null;
  const tick = matchTick(state);
  const profile = botProfile(state, self.id, seed);

  const dx = target.x - self.x;
  const distance = Math.abs(dx);
  const inDepth = Math.abs(target.y - self.y) <= BOT_TUNING.attackDepth;
  const inFront = dx * self.facing > 0;
  const reach = archetypeStats(self).reachPx;
  const jumpInRange = BOT_TUNING.maxAttackDistance * BOT_TUNING.jumpInReachFactor + reach;
  const decisionTick = isJumpDecisionTick(seed, self.id, tick);

  // A jump-in must not preempt a point-blank attack, so the band starts just
  // outside punch reach.
  if (distance > MOVES.punch.reach + reach && distance <= jumpInRange && inDepth && inFront) {
    if (noise(seed, self.id, tick, 6) < profile.jumpInChance) return 'jump-in';
  } else if (distance > jumpInRange && decisionTick && noise(seed, self.id, tick, 2) < profile.approachJumpChance) {
    return 'approach';
  }
  if (!decisionTick) return null;
  const hurtOrCornered = self.health <= BOT_TUNING.hurtHealthThreshold || isCornered(self, target);
  if (hurtOrCornered && noise(seed, self.id, tick, 4) < profile.evasiveJumpChance) return 'evasive';
  if (distance <= jumpInRange && noise(seed, self.id, tick, 7) < profile.bounceChance) return 'bounce';
  return null;
}

/** The living self and its chosen target, for the public wrappers. */
function perspective(state: GameState, playerId: string, seed: number): { self: Fighter; target: Fighter } | null {
  if (state.phase !== 'fighting') return null;
  const self = state.fighters.find(fighter => fighter.id === playerId);
  if (!self || self.eliminated || self.koTimer > 0 || self.health <= 0 || self.downTicks) return null;
  const target = chooseTarget(state, self, seed);
  return target ? { self, target } : null;
}

export function botJumpReason(state: GameState, playerId: string, seed: number): BotJumpReason | null {
  const view = perspective(state, playerId, seed);
  return view ? jumpReason(state, view.self, view.target, seed) : null;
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

/** How far this bot's best strike reaches with what it holds. */
function strikeReach(self: Fighter, held: SimObject | undefined): number {
  const rule = held && ITEM_RULES[held.kind];
  const base = rule?.use === 'swing' ? MOVES[rule.move].reach : BOT_TUNING.maxAttackDistance;
  return base + archetypeStats(self).reachPx;
}

/** True while the target stands where a strike started now could hit. */
function isAttackable(self: Fighter, target: Fighter, held: SimObject | undefined, extraReach = 0): boolean {
  const dx = target.x - self.x;
  return Math.abs(target.y - self.y) <= BOT_TUNING.attackDepth && dx * self.facing > 0
    && Math.abs(dx) <= strikeReach(self, held) + extraReach;
}

/** The target is close enough and aligned enough to throw this item at. */
function canThrow(self: Fighter, target: Fighter, held: SimObject): boolean {
  const dx = target.x - self.x;
  const { throwRange, throwDepth } = ITEM_RULES[held.kind].aim;
  return dx * self.facing >= 0 && Math.abs(dx) <= throwRange && Math.abs(target.y - self.y) <= throwDepth;
}

/** A thing made for throwing goes whenever it can hit; a weapon only when it would vanish soon anyway. */
function wantsToThrow(state: GameState, held: SimObject): boolean {
  if (ITEM_RULES[held.kind].use === 'toss') return true;
  const deadline = itemDeadline(held);
  return deadline !== undefined && deadline - state.tick <= ITEM_BLINK_TICKS;
}

/**
 * The item this bot walks to: the nearest one within its reach of interest that
 * is safe to stand on and that no empty-handed fighter is clearly closer to.
 */
function fetchCandidate(
  state: GameState, self: Fighter, profile: BotProfile, seed: number, danger: BotDanger,
): SimObject | undefined {
  const window = windowAt(seed, self.id, matchTick(state), BOT_TUNING.itemDecisionPeriod, 30);
  let best: SimObject | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const object of state.objects ?? []) {
    if (object.state !== 'ground' || (object.blockedFor === self.id && state.tick < object.blockedUntil!)) continue;
    const distance = manhattan(object, self);
    if (distance > profile.itemRadius || distance > bestDistance || isUnsafe(object, danger)) continue;
    if (distance === bestDistance && best && object.id.localeCompare(best.id) > 0) continue;
    if (distance > BOT_TUNING.itemGrabRadius) {
      if (noise(seed, self.id, window, 31 + Number(object.id.slice(1))) >= profile.itemChance) continue;
      const rival = state.fighters.some(other => other.id !== self.id && isTargetable(other)
        && manhattan(object, other) + BOT_TUNING.itemRivalMargin < distance
        && !heldObject(state, other.id));
      if (rival) continue;
    }
    best = object;
    bestDistance = distance;
  }
  return best;
}

/**
 * The item action behind this tick. The simulation still owns the actual pickup
 * and throw; this only decides where to walk and which buttons to press.
 */
function itemIntent(state: GameState, self: Fighter, target: Fighter | undefined, seed: number): BotItemIntent | null {
  if (!canAct(self)) return null;
  const held = heldObject(state, self.id);
  if (held) {
    if (!target || !isThrowDecisionTick(seed, self.id, matchTick(state)) || !released(self, 'punch', 'kick')) return null;
    return wantsToThrow(state, held) && canThrow(self, target, held) ? { action: 'throw', objectId: held.id } : null;
  }
  if (!usesItems(self)) return null;
  const profile = botProfile(state, self.id, seed);
  const item = fetchCandidate(state, self, profile, seed, botDanger(state, profile));
  if (!item) return null;
  // With an opponent within a strike only a close item is worth it. Facing is
  // no part of this: turning to the item and back would flip it on every tick.
  if (target && manhattan(item, self) > profile.itemBeforeFightRadius
    && Math.abs(target.y - self.y) <= BOT_TUNING.attackDepth && Math.abs(target.x - self.x) <= strikeReach(self, held)) return null;
  return { action: 'fetch', objectId: item.id };
}

export function botItemIntent(state: GameState, playerId: string, seed: number): BotItemIntent | null {
  const view = perspective(state, playerId, seed);
  return view ? itemIntent(state, view.self, view.target, seed) : null;
}

/**
 * True when walking from the bot to 	o would end in or cross an arena event's
 * band. The walk to a grab does not steer around danger, so it is not started.
 */
function leadsIntoBand(from: Fighter, to: Fighter, { band }: BotDanger): boolean {
  return !!band && Math.min(from.y, to.y) <= band.maxY + BOT_TUNING.hazardMargin
    && Math.max(from.y, to.y) >= band.minY - BOT_TUNING.hazardMargin;
}

/**
 * The downed opponent this bot wants to pick up, if any. It leaves the body
 * alone while a standing opponent is inside punch reach.
 */
function bodyToLift(state: GameState, self: Fighter, target: Fighter | undefined, seed: number): Fighter | undefined {
  if (!canAct(self) || heldObject(state, self.id)) return undefined;
  if (target && Math.abs(target.x - self.x) <= MOVES.punch.reach + archetypeStats(self).reachPx
    && Math.abs(target.y - self.y) <= BOT_TUNING.attackDepth) {
    return undefined;
  }
  const profile = botProfile(state, self.id, seed);
  const window = Math.floor(matchTick(state) / BOT_TUNING.grabDecisionPeriod);
  if (noise(seed, self.id, window, 9) >= profile.bodyGrabChance) return undefined;
  const danger = botDanger(state, profile);
  return state.fighters
    .filter(body => canLift(self, body) && manhattan(body, self) <= profile.bodyGrabRadius && !isUnsafe(body, danger)
      && !leadsIntoBand(self, body, danger)
      && body.downTicks! > BODY_PICKUP_TICKS + BOT_TUNING.grabTimeMargin)
    .sort((a, b) => manhattan(a, self) - manhattan(b, self) || a.id.localeCompare(b.id))[0];
}

/**
 * Punch and jump together against a strike that is still winding up and would
 * reach the bot. The choice is made once per strike, from the tick it started,
 * and only after the bot's reaction time.
 */
function guardInput(state: GameState, self: Fighter, seed: number): PlayerInput | undefined {
  if (!canAct(self) || self.guardFrames || !released(self, 'punch', 'jump')) return undefined;
  const profile = botProfile(state, self.id, seed);
  for (const attacker of state.fighters) {
    const strike = incomingStrike(self, attacker, profile);
    if (!strike) continue;
    if (noise(seed, self.id, matchTick(state) - strike.elapsed, 10) >= profile.guardChance) continue;
    return { ...botNeutralInput(self.id), punch: true, jump: true };
  }
  return undefined;
}

/** A strike winding up at the bot that it has had time to notice. */
function incomingStrike(self: Fighter, attacker: Fighter, profile: BotProfile): { elapsed: number } | undefined {
  if (!attacker.attackMove || isThrowMove(attacker.attackMove) || !isTargetable(attacker) || !isOpponent(self, attacker)) return undefined;
  const move = MOVES[attacker.attackMove];
  const elapsed = move.startup + move.active + move.recovery - attacker.attackFrames;
  const dx = (self.x - attacker.x) * attacker.facing;
  if (elapsed < profile.reactionTicks || elapsed >= move.startup) return undefined;
  const special = specialOf(attacker.attackMove);
  // A special may reach behind, and a travelling one far ahead of where it starts.
  const reach = move.reach + reachBonus(attacker, attacker.attackMove) + (special ? special.travel * special.active : 0);
  if ((special ? dx < -special.behind : dx <= 0) || dx > reach || Math.abs(self.y - attacker.y) > move.depth) return undefined;
  return { elapsed };
}

/** Step away in depth from `y`, toward the side that has room. */
function sidestep(self: Fighter, y: number, draw: number): Direction {
  const away: -1 | 1 = self.y > y ? 1 : self.y < y ? -1 : draw < 0.5 ? -1 : 1;
  const room = self.y + away * BOT_TUNING.dodgeDepth;
  return clampDepth(room) === room ? away : away === 1 ? -1 : 1;
}

/**
 * Getting out of the way of a strike, a thrown item or a thrown body. Each
 * threat gets one seeded answer, kept for as long as it lasts.
 */
function dodge(state: GameState, self: Fighter, seed: number, profile: BotProfile): (Steer & { jump: boolean }) | undefined {
  if (!canAct(self)) return undefined;
  const tick = matchTick(state);
  for (const attacker of state.fighters) {
    const strike = incomingStrike(self, attacker, profile);
    if (!strike) continue;
    const started = tick - strike.elapsed;
    if (noise(seed, self.id, started, 40) >= profile.dodgeChance) continue;
    return {
      moveX: self.x < attacker.x ? -1 : 1,
      moveY: sidestep(self, attacker.y, noise(seed, self.id, started, 43)),
      jump: noise(seed, self.id, started, 41) < BOT_TUNING.dodgeJumpShare,
    };
  }
  const heading = (x: number, y: number, vx: number): boolean =>
    (self.x - x) * vx > 0 && Math.abs(self.x - x) <= BOT_TUNING.dodgeRange && Math.abs(self.y - y) <= BOT_TUNING.dodgeDepth;
  for (const object of state.objects ?? []) {
    if (object.state !== 'airborne' || object.holder === self.id || !heading(object.x, object.y, object.vx ?? 0)) continue;
    const thrower = state.fighters.find(fighter => fighter.id === object.holder);
    if (thrower && !isOpponent(self, thrower)) continue;
    if (noise(seed, self.id, Number(object.id.slice(1)), 42) >= profile.dodgeChance) continue;
    return { moveX: 0, moveY: sidestep(self, object.y, noise(seed, self.id, Number(object.id.slice(1)), 43)), jump: false };
  }
  for (const body of state.fighters) {
    if (body.thrownBy === undefined || body.thrownBy === self.id || !heading(body.x, body.y, body.thrownVx ?? 0)) continue;
    const window = windowAt(seed, self.id, tick, BOT_TUNING.tacticPeriod, 12);
    if (noise(seed, self.id, window, 44) >= profile.dodgeChance) continue;
    return { moveX: 0, moveY: sidestep(self, body.y, noise(seed, self.id, window, 45)), jump: false };
  }
  return undefined;
}

/** True when the bot wants to get hold of its standing target now. */
function wantsStandingGrab(state: GameState, self: Fighter, target: Fighter, seed: number): boolean {
  if (!canAct(self) || heldObject(state, self.id) || !canGrabStanding(self, target)) return false;
  if (Math.abs(target.x - self.x) > BOT_TUNING.standingGrabApproach || Math.abs(target.y - self.y) > BOT_TUNING.attackDepth) {
    return false;
  }
  if (leadsIntoBand(self, target, botDanger(state, botProfile(state, self.id, seed)))) return false;
  const window = Math.floor(matchTick(state) / BOT_TUNING.standingGrabPeriod);
  const chance = isGuardRooted(target) ? BOT_TUNING.guardedGrabChance : botProfile(state, self.id, seed).standingGrabChance;
  return noise(seed, self.id, window, 11) < chance;
}

/**
 * Kick and jump together when the own special move is ready and an opponent
 * stands where it would reach. The choice holds for one decision window.
 */
function specialInput(state: GameState, self: Fighter, seed: number): PlayerInput | undefined {
  if (!canAct(self) || !isSpecialReady(self) || !released(self, 'punch', 'kick', 'jump')) return undefined;
  const profile = botProfile(state, self.id, seed);
  const window = windowAt(seed, self.id, matchTick(state), BOT_TUNING.specialPeriod, 50);
  if (noise(seed, self.id, window, 51) >= profile.specialChance) return undefined;
  const special = specialOf(self.special!)!;
  const range = specialRange(self.special!);
  // A leap comes down well past its starting point.
  const nearest = special.leap ? special.reach : -special.behind;
  const reachable = state.fighters.some(other => {
    if (!isOpponent(self, other) || !isTargetable(other) || other.protection > 0) return false;
    const dx = (other.x - self.x) * self.facing;
    return dx >= nearest && dx <= range && Math.abs(other.y - self.y) <= special.depth * 0.75 && other.z <= special.height;
  });
  if (!reachable) return undefined;
  // A charge does not steer around danger, so it is not started toward it.
  if (special.travel) {
    const end = { x: self.x + self.facing * special.travel * special.active, y: self.y };
    if (isUnsafe(end, botDanger(state, profile))) return undefined;
  }
  return { ...botNeutralInput(self.id), kick: true, jump: true };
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

/** Nobody is standing: fetch something or keep moving until someone is. */
function idleInput(state: GameState, self: Fighter, seed: number): PlayerInput {
  const profile = botProfile(state, self.id, seed);
  const danger = botDanger(state, profile);
  const intent = itemIntent(state, self, undefined, seed);
  const item = intent?.action === 'fetch' ? state.objects!.find(object => object.id === intent.objectId) : undefined;
  const waiting = !!state.wave?.countdownTicks || state.fighters.some(other => isOpponent(self, other) && !other.eliminated);
  const steer: Steer = item ? walkTo(self, item) : waiting ? wander(self, seed, matchTick(state)) : { moveX: 0, moveY: 0 };
  return steerInput(self.id, avoidDanger(self, steer, danger));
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
  const target = chooseTarget(state, self, seed);
  if (self.throwFrames) return aimInput(self, target);
  if (isBusy(self)) return botNeutralInput(playerId);
  const guarded = guardInput(state, self, seed);
  if (guarded) return guarded;
  const special = specialInput(state, self, seed);
  if (special) return special;
  if (target && wantsStandingGrab(state, self, target, seed)) return grabInput(self, target);
  const body = bodyToLift(state, self, target, seed);
  if (body) return grabInput(self, body);
  if (!target) return idleInput(state, self, seed);

  const profile = botProfile(state, self.id, seed);
  const danger = botDanger(state, profile);
  const tick = matchTick(state);
  const held = heldObject(state, playerId);
  const rule = held ? ITEM_RULES[held.kind] : undefined;
  const use = rule?.use;
  const intent = itemIntent(state, self, target, seed);
  const throwing = intent?.action === 'throw';
  // While a throw would hit, the bot waits for its throw tick instead of tying
  // itself up with a strike or a jump.
  const readyToThrow = held !== undefined && wantsToThrow(state, held) && canThrow(self, target, held);
  const fetched = intent?.action === 'fetch' ? state.objects!.find(object => object.id === intent.objectId) : undefined;

  // Attack decisions hold for a few ticks: a bot hesitates and misjudges.
  const window = windowAt(seed, playerId, tick, BOT_TUNING.attackWindow, 14);
  const eager = noise(seed, playerId, window, 1) < profile.aggression;
  const misjudged = noise(seed, playerId, window, 15) < profile.mistakeChance;
  const attack = { punch: false, kick: false, jumpkick: false };
  if (!throwing && !readyToThrow && self.attackMove === null && self.hitstun === 0) {
    if (self.z > 0) {
      // Press on the way down so the active frames line up with the landing.
      if (self.vz < 0 && Math.abs(target.z - self.z) <= MOVES.jumpkick.height && isAttackable(self, target, held)) {
        attack.jumpkick = true;
      }
    } else if (eager && isAttackable(self, target, held, misjudged ? BOT_TUNING.mistakeReach : 0)) {
      const draw = noise(seed, playerId, tick, 2);
      // A weapon outreaches the kick; a kick now and then keeps it varied, and
      // covers the depth a thin weapon misses.
      if (rule?.use === 'swing') {
        const kickable = Math.abs(target.x - self.x) <= strikeReach(self, undefined);
        if ((!kickable || draw < rule.aim.strikeShare) && Math.abs(target.y - self.y) <= MOVES[rule.move].depth) {
          attack.punch = true;
        } else if (kickable) attack.kick = true;
      } else if (use === 'toss') {
        // Punch would throw it away at once.
        attack.kick = true;
      } else if (Math.abs(target.x - self.x) <= MOVES.punch.reach + archetypeStats(self).reachPx && draw < 0.5) {
        attack.punch = true;
      }
      else attack.kick = true;
    }
  }

  const reason = throwing || readyToThrow ? null : jumpReason(state, self, target, seed);
  // A jump-in, evasive hop or bounce replaces the ground attack that tick.
  const preemptsAttack = reason !== null && reason !== 'approach';
  if (preemptsAttack) { attack.punch = false; attack.kick = false; }
  // A punch still held would turn the jump into a guard.
  let jump = reason !== null && !(attack.punch || attack.kick || attack.jumpkick) && released(self, 'punch');

  // About to reach an item: an attack or a hop now would only delay the pickup.
  if (fetched && manhattan(fetched, self) <= BOT_TUNING.itemGrabRadius) {
    attack.punch = false;
    attack.kick = false;
    jump = false;
  }

  let steer: Steer;
  if (throwing) {
    // Stand still on the action tick, so the facing stays where the throw aims.
    steer = { moveX: 0, moveY: 0 };
  } else {
    if (fetched) {
      steer = walkTo(self, fetched);
    } else {
      const holdingThrowable = use === 'toss';
      let tactic: BotTactic = holdingThrowable ? 'press' : botTactic(seed, playerId, tick, profile);
      if (target.protection > BOT_TUNING.protectedBackOff) tactic = 'space';
      steer = footwork(self, target, seed, tick, tactic,
        holdingThrowable ? rule!.aim.stance : (rule?.aim.stance ?? BOT_TUNING.standoffDistance) + archetypeStats(self).reachPx,
        state.fighters.filter(other => isOpponent(self, other) && isTargetable(other)));
      const crowd = attack.punch || attack.kick || attack.jumpkick ? 0 : crowdEscape(state, self, seed, tick);
      if (crowd) steer = { ...steer, moveY: crowd };
    }
    const escape = dodge(state, self, seed, profile);
    if (escape) {
      steer = { moveX: escape.moveX, moveY: escape.moveY };
      attack.punch = false;
      attack.kick = false;
      // No hop on the way to an item: it cannot be picked up in the air.
      jump = !fetched && escape.jump && released(self, 'punch', 'jump');
    }
  }
  // Turning away while striking would send the strike the wrong way.
  if ((attack.punch || attack.kick || attack.jumpkick || self.attackMove !== null)
    && steer.moveX * (target.x - self.x) < 0) steer = { ...steer, moveX: 0 };
  steer = avoidDanger(self, steer, danger);

  const input: PlayerInput = { playerId, ...steer, jump, ...attack };
  if (throwing) {
    // Punch throws a throwable; a weapon goes with punch and kick together.
    input.punch = true;
    if (use === 'swing') input.kick = true;
  }
  return input;
}

/** Convenience wrapper: one input per requested bot, in the given order. */
export function botInputs(state: GameState, botIds: readonly string[], seed: number): PlayerInput[] {
  return botIds.map(playerId => botInput(state, playerId, seed));
}
