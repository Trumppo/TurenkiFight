/**
 * Statistics of a match per fighter. Headless and deterministic, and outside the
 * simulation: it only compares two consecutive states, so a match plays the same
 * whether or not anyone counts. Every tick has to be seen, so the local scene and
 * the match server count; an online client only shows what the server counted.
 */
import { archetypeStats, isStrike } from './archetypes';
import { STANDING_THROW_DAMAGE, isGuarding, GUARD_PUSHBACK_PX } from './closeCombat';
import { sameTeam } from './bodyThrow';
import { ITEM_RULES, isThrowMove, itemDeadline, throwMoveOf } from './items';
import { SPECIAL_COOLDOWN_TICKS, specialOf } from './specials';
import { MOVES, THROW_HIT_HEIGHT } from './step';
import type { Fighter, GameEvent, GameState, PlayerId, SimObject } from './types';

export const STAT_KEYS = ['hits', 'taken', 'damage', 'throws', 'specials', 'items', 'kos', 'blocks'] as const;
export type StatKey = (typeof STAT_KEYS)[number];
export type FighterStats = Record<StatKey, number>;
export type MatchStats = Record<PlayerId, FighterStats>;

export const emptyStats = (): FighterStats =>
  ({ hits: 0, taken: 0, damage: 0, throws: 0, specials: 0, items: 0, kos: 0, blocks: 0 });

/** A row for everyone who plays; the wave enemies are not counted. */
export function createMatchStats(state: Pick<GameState, 'fighters' | 'mode'>): MatchStats {
  return Object.fromEntries(state.fighters
    .filter(f => !(state.mode === 'wave' && f.team === 'enemies'))
    .map(f => [f.id, emptyStats()]));
}

const byId = (fighters: readonly Fighter[]) => new Map(fighters.map(f => [f.id, f]));

/** What a hit was worth before the target's health ran out. */
function nominalDamage(event: GameEvent, attacker: Fighter, previous: GameState): number {
  const move = event.move!;
  if (move !== 'throw') {
    const { damage } = MOVES[move];
    return isStrike(move) ? Math.round(damage * archetypeStats(attacker).damagePct / 100) : damage;
  }
  if (attacker.grabTarget === event.target) return STANDING_THROW_DAMAGE;
  const thrown = previous.objects?.find(object => object.holder === attacker.id &&
    (object.state === 'airborne' || isThrowMove(attacker.attackMove)));
  return thrown ? ITEM_RULES[thrown.kind].throwDamage : STANDING_THROW_DAMAGE;
}

/** True when the fighter let go of an item that was gone again on the same tick. */
function releasedAndGone(holder: Fighter | undefined, object: SimObject): boolean {
  const move = throwMoveOf(object.kind);
  if (holder?.attackMove !== move) return false;
  const { startup, active, recovery } = MOVES[move];
  return startup + active + recovery - holder.attackFrames >= startup;
}

/** The guarding fighter a flying item broke against, if that is how it ended. */
function blockerOf(object: SimObject, previous: GameState, next: GameState): Fighter | undefined {
  const thrower = byId(next.fighters).get(object.holder!);
  if (!thrower) return undefined;
  const { flight } = ITEM_RULES[object.kind];
  const released = object.state === 'held';
  const vx = released ? thrower.facing * flight.speedX : object.vx ?? 0;
  const x = (released ? thrower.x : object.x) + vx;
  const y = released ? thrower.y : object.y;
  const z = released ? flight.startZ + flight.vz : object.z + (object.vz ?? 0);
  const before = byId(previous.fighters);
  const reach = flight.hitRadius;
  return next.fighters.find(f => f.id !== thrower.id && !sameTeam(thrower, f) && isGuarding(f) &&
    // The block has already pushed the guard back.
    Math.min(Math.abs(f.x - x), Math.abs((before.get(f.id)?.x ?? f.x) - x)) <= reach + GUARD_PUSHBACK_PX &&
    Math.abs(f.y - y) <= reach && Math.abs(f.z - z) <= THROW_HIT_HEIGHT);
}

/** Adds what happened between two consecutive states of one match. */
export function recordTick(stats: MatchStats, previous: GameState, next: GameState): void {
  if (previous.phase !== 'fighting') return;
  const add = (id: PlayerId | undefined, key: StatKey, amount = 1) => {
    if (id !== undefined && stats[id]) stats[id]![key] += amount;
  };
  const before = byId(previous.fighters);
  const now = byId(next.fighters);
  const hits = next.events.filter(event => event.type === 'HitLanded');
  const healthLeft = new Map<PlayerId, number>();
  for (const event of next.events) {
    if (event.type === 'Knockout') add(event.attacker, 'kos');
    if (event.type !== 'HitLanded') continue;
    const attacker = before.get(event.attacker!);
    const target = before.get(event.target!);
    if (!attacker || !target) continue;
    add(event.attacker, 'hits');
    add(event.target, 'taken');
    const left = healthLeft.get(target.id) ?? Math.max(0, target.health - (now.get(target.id)?.health ?? 0));
    const dealt = Math.min(left, nominalDamage(event, attacker, previous));
    healthLeft.set(target.id, left - dealt);
    add(event.attacker, 'damage', dealt);
    // A grip that knocks out sends nobody flying, so it is counted here.
    if (event.move === 'throw' && attacker.grabTarget === event.target && now.get(target.id)?.thrownBy === undefined) {
      add(attacker.id, 'throws');
    }
  }
  for (const fighter of next.fighters) {
    const was = before.get(fighter.id);
    if (!was) continue;
    // A body or an opponent starts to fly.
    if (fighter.thrownBy !== undefined && fighter.thrownBy !== was.thrownBy) add(fighter.thrownBy, 'throws');
    if (fighter.specialCooldown === SPECIAL_COOLDOWN_TICKS && was.specialCooldown !== SPECIAL_COOLDOWN_TICKS) {
      add(fighter.id, 'specials');
    }
    // A strike that reached a fighter without a hit was blocked.
    const move = fighter.attackMove ?? was.attackMove;
    if (!move || !fighter.hitTargets.length) continue;
    const special = specialOf(move);
    const { startup, active, recovery } = MOVES[move];
    const since = startup + active + recovery - fighter.attackFrames - startup;
    const struckAgain = !!special?.rehit && fighter.attackFrames !== was.attackFrames &&
      since > 0 && since % special.rehit === 0;
    for (const target of fighter.hitTargets) {
      if (!struckAgain && was.hitTargets.includes(target)) continue;
      if (!hits.some(event => event.attacker === fighter.id && event.target === target && event.move === move)) {
        add(target, 'blocks');
      }
    }
  }
  const objects = new Map((next.objects ?? []).map(object => [object.id, object]));
  const carried = new Map((previous.objects ?? []).map(object => [object.id, object]));
  for (const object of next.objects ?? []) {
    const was = carried.get(object.id);
    if (object.state === 'held' && !(was?.state === 'held' && was.holder === object.holder)) add(object.holder, 'items');
  }
  for (const object of previous.objects ?? []) {
    if (object.holder === undefined) continue;
    const later = objects.get(object.id);
    if (object.state === 'held') {
      if (later ? later.state !== 'airborne' : !releasedAndGone(now.get(object.holder), object)) continue;
      add(object.holder, 'throws');
    }
    if (later) continue;
    // Gone in flight: broken on a fighter, a guard or the floor, or timed out.
    const deadline = itemDeadline(object);
    if (object.state === 'airborne' && deadline !== undefined && deadline <= next.tick) continue;
    if (hits.some(event => event.move === 'throw' && event.attacker === object.holder)) continue;
    add(blockerOf(object, previous, next)?.id, 'blocks');
  }
}

/** A new table with a finished match added; a series shows the sum. */
export function addMatchStats(total: Readonly<MatchStats>, match: Readonly<MatchStats>): MatchStats {
  const sum: MatchStats = {};
  for (const source of [total, match]) {
    for (const [id, entry] of Object.entries(source)) {
      const row = sum[id] ??= emptyStats();
      for (const key of STAT_KEYS) row[key] += entry[key];
    }
  }
  return sum;
}

export type StatAward = { title: string; stat: StatKey; playerIds: PlayerId[]; value: number };

const AWARDS: ReadonlyArray<readonly [StatKey, string]> = [
  ['kos', 'TYRMÄÄJÄ'], ['throws', 'HEITTOKONE'], ['blocks', 'MUURI'], ['damage', 'JYRÄ'],
  ['specials', 'TEMPPUTAITURI'], ['items', 'HAMSTERI'], ['taken', 'NYRKKEILYSÄKKI'],
];

/**
 * The fun prizes: the most of one thing, shared by at most two. Nothing is
 * given for zero, for a lone player or when more than two are level.
 */
export function statAwards(stats: Readonly<MatchStats>): StatAward[] {
  const rows = Object.entries(stats);
  if (rows.length < 2) return [];
  return AWARDS.flatMap(([stat, title]) => {
    const value = Math.max(...rows.map(([, entry]) => entry[stat]));
    const playerIds = rows.filter(([, entry]) => entry[stat] === value).map(([id]) => id);
    return value > 0 && playerIds.length <= 2 ? [{ title, stat, playerIds, value }] : [];
  });
}
