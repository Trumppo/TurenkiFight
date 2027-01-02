import type { ArenaId, Direction, Fighter, GameState, PlayerInput, Move, GameEvent, ModeId, EndReason, PlayerId, SimObject, SpecialMove, Team, WaveRules, WaveState } from './types';
import { aliveCount, modeRules, modeWinner, matchDurationTicks, type MatchDurationMinutes } from './modes';
import { activeHazard, arenaRules, isHazardDamageTick, isInsideHazardBand } from './arenas';
import { isZoneDamageTick, zoneRangeAt, ZONE_DAMAGE_HP } from './zone';
import { matchTick } from './matchTick';
import { isBotDifficulty, matchOptionsSetup, type BotDifficulty } from './matchOptions';
import { archetypeStats, isArchetypeId, isStrike, reachBonus, type ArchetypeId } from './archetypes';
import {
  BODY_THROW_TICKS, GRAB_IMMUNITY_TICKS, THROW_CHORD_TICKS, advanceThrows, cancelThrow, isBodyInHands,
  liftTarget, sameTeam, throwPhase,
} from './bodyThrow';
import {
  GUARD_CHORD_TICKS, GUARD_PUSHBACK_PX, GUARD_TICKS, STANDING_THROW_DAMAGE, STANDING_THROW_POINTS,
  STANDING_THROW_RELEASE_Z, STANDING_THROW_SPEED_X, STANDING_THROW_TICKS, STANDING_THROW_VZ,
  advanceStandingThrows, breakGuard, isGuardRooted, isGuarding, standingTarget,
} from './closeCombat';
import {
  ITEM_DROP_BLOCK_TICKS, ITEM_LIFETIME_TICKS, ITEM_RULES, SWING_HITSTUN_TICKS, THROW_HIT_RADIUS, THROW_SPEED_X,
  THROW_START_VZ, THROW_START_Z, canTakeItem, isArmouredMove, isItemInReach, isItemMove, isThrowMove, isUsingItem, itemDeadline,
  throwMoveOf,
} from './items';
import { enemyMaxHealth, isArmoured, waveLineup, type WaveEnemy } from './waveEnemies';
import {
  DAZE_IMMUNITY_TICKS, SPECIAL_CHORD_TICKS, SPECIAL_COOLDOWN_TICKS, breakDaze, isDazed, isSpecialMove, isSpecialReady,
  perSpecial, specialOf,
} from './specials';
export { THROW_HIT_RADIUS, THROW_SPEED_X, THROW_START_VZ, THROW_START_Z } from './items';
export { MATCH_TICKS } from './modes';
export type { ArchetypeId } from './archetypes';
export { MODE_RULES, aliveCount, compareTieBreak, modeMetric, modeRules, modeWinner, WAVE_RULES, MATCH_DURATION_MINUTES, matchDurationTicks } from './modes';
export type { ArenaId, EndReason, ModeId, ModeRules, RespawnPolicy, Team, TieBreakCriterion, WaveRules, WaveState } from './types';
export type MatchSetup = {
  ids?: string[];
  phase?: GameState['phase'];
  mode?: ModeId;
  /**
   * Optional arena gameplay id (ADR 0006). Absent means the station, so every
   * historical setup keeps its exact canonical state.
   */
  arena?: ArenaId;
  /** `false` switches the arena's event off (N4). Omitted or `true` keeps it. */
  hazards?: boolean;
  /** Supported room timer in minutes; omitted preserves the two-minute baseline. */
  durationMinutes?: MatchDurationMinutes;
  /** Skill of the bots in this match; omitted is normal. */
  botDifficulty?: BotDifficulty;
  /** False plays without arena items; omitted plays with them. */
  items?: boolean;
  /** Tick the match is created at; omitted or 0 except for a later online match. */
  startTick?: number;
  /**
   * Explicit combat sides. Required in `wave` mode (both sides non-empty) and
   * optional elsewhere: an omitted team keeps the historical free-for-all.
   */
  teams?: Readonly<Record<PlayerId, Team>>;
  /** Fighter types (stage N2); an omitted fighter is balanced. */
  archetypes?: Readonly<Record<PlayerId, ArchetypeId>>;
  /** Costume special moves; an omitted fighter has none, and wave enemies never get one. */
  specials?: Readonly<Record<PlayerId, SpecialMove>>;
};
export const TICK_RATE = 60;
export const COUNTDOWN_TICKS = 180;
/**
 * Axis movement speed in px per fixed tick. Owner decision 2026-11-06 (M11):
 * raise the original 1.3 px/tick baseline by 20 % so fighters feel faster.
 * 1.56 px/tick * 60 Hz = 93.6 px/s per axis; diagonals are normalised with
 * `Math.SQRT1_2` so they are not faster than axis movement.
 */
export const FIGHTER_SPEED = 1.56;
/** Vertical speed a jump starts with, and what gravity takes off it per tick. */
export const JUMP_VZ = 5.2;
export const FIGHTER_GRAVITY = 0.35;
/** Derived for tests and documentation; never tune the literal above separately. */
export const FIGHTER_SPEED_PX_PER_SECOND = FIGHTER_SPEED * TICK_RATE;
export const MOVES: Record<Move, { startup: number; active: number; recovery: number; damage: number; points: number; reach: number; depth: number; height: number }> = {
  punch: { startup: 4, active: 5, recovery: 12, damage: 10, points: 100, reach: 32, depth: 14, height: 18 },
  kick: { startup: 7, active: 6, recovery: 16, damage: 15, points: 150, reach: 42, depth: 17, height: 20 },
  jumpkick: { startup: 6, active: 7, recovery: 18, damage: 20, points: 200, reach: 45, depth: 19, height: 30 },
  // A thrown bottle is a projectile hit, not a fighter attack: the startup,
  // active, recovery and reach fields are unused by the shared hit pipeline.
  throw: { startup: 0, active: 0, recovery: 0, damage: 20, points: 200, reach: 0, depth: 0, height: 0 },
  // The racket: a longer, slower strike than the kick.
  swing: { startup: 8, active: 5, recovery: 20, damage: 16, points: 160, reach: 48, depth: 18, height: 24 },
  // Throwing the held item: it leaves the hand when the startup ends, which is
  // long enough for a guard or throw chord to take the press back.
  toss: { startup: 6, active: 1, recovery: 14, damage: 0, points: 0, reach: 0, depth: 0, height: 0 },
  // The umbrella: a quick thrust that outreaches everything, thin in depth.
  poke: { startup: 6, active: 4, recovery: 18, damage: 9, points: 90, reach: 58, depth: 9, height: 18 },
  // The broom: a long wind-up, then a low, wide sweep along the floor.
  sweep: { startup: 18, active: 8, recovery: 26, damage: 18, points: 180, reach: 52, depth: 30, height: 12 },
  // The chair's wind-up, in place of `toss`.
  heave: { startup: 16, active: 1, recovery: 22, damage: 0, points: 0, reach: 0, depth: 0, height: 0 },
  ...perSpecial(({ startup, active, recovery, damage, points, reach, depth, height }) =>
    ({ startup, active, recovery, damage, points, reach, depth, height })),
};
/**
 * Arcade-feel constants (M11). All of them advance with the fixed tick; none
 * reads wall time or randomness.
 *
 * - `HIT_STOP_TICKS`: movement and attack progress freeze for this many ticks
 *   after a clean hit. A knockout uses the longer `KO_HIT_STOP_TICKS` so the
 *   knockout reads.
 * - `HITSTUN_TICKS`: unchanged helplessness window. It freezes with the fight
 *   rather than expiring during hit stop, so the knockback is always spread
 *   over the full hitstun window and a long freeze cannot strand a pending
 *   slide.
 * - `KNOCKBACK_PX`: deterministic push per move, spread over the hitstun frames
 *   in the attacker's facing direction.
 */
export const HIT_STOP_TICKS = 3;
export const KO_HIT_STOP_TICKS = 5;
export const HITSTUN_TICKS = 8;
export const KNOCKBACK_PX: Readonly<Record<Move, number>> = { punch: 2, kick: 4, jumpkick: 6, throw: 3, swing: 8, toss: 0, poke: 10, sweep: 6, heave: 0,
  ...perSpecial(special => special.push) };
/**
 * Knockdown (slice 1 of the approved design, 2026-12-24). A surviving target of
 * a move marked here falls; there is no roll and no random critical hit.
 *
 * - `KNOCKDOWN_TICKS`: time on the ground (1.2 s). It counts only live ticks
 *   with the fighter on the floor, so hit stop and a fall out of the air do not
 *   shorten it. A knocked down fighter cannot act and takes no damage from any
 *   source, then stands up automatically.
 * - `KNOCKDOWN_PROTECTION_TICKS`: the ordinary respawn-style `protection` given
 *   on standing up (0.5 s, lost by attacking), so knockdowns cannot be chained.
 */
export const KNOCKDOWN_MOVES: Readonly<Record<Move, boolean>> =
  { punch: false, kick: false, jumpkick: true, throw: true, swing: false, toss: false, poke: false, sweep: true, heave: false,
    ...perSpecial(special => special.knockdown) };
export const KNOCKDOWN_TICKS = 72;
export const KNOCKDOWN_PROTECTION_TICKS = 30;
/**
 * M12 object layer. One deterministic spawn table; what spawns is arena data
 * (`arenas.ts`) and how each kind behaves is item data (`items.ts`). Nothing
 * here reads wall time or `Math.random`; the tick and the input edge are the
 * only inputs.
 *
 * - `intervalTicks`: an item spawns on every simulation tick divisible by 600
 *   (10 s at 60 Hz) while the phase is `fighting` and fewer than `maxUnbroken`
 *   objects are unbroken.
 * - Where items appear, and which lie on the stage from the start, is arena
 *   data.
 * - Throw physics are item data (`items.ts`); gravity is shared.
 * - A broken object is removed in the same tick's cleanup pass, so a valid
 *   simulation state never carries `state: 'broken'`; the wire still accepts
 *   and validates it for forward compatibility.
 */
export const OBJECT_SPAWN_TABLE = {
  intervalTicks: 600,
  maxUnbroken: 3,
} as const;
/** Logical height of a held item. */
export const HELD_OBJECT_Z = 12;
export const OBJECT_GRAVITY = 0.35;
/** Covers the whole arc (peak about 30 px) against a standing fighter. */
export const THROW_HIT_HEIGHT = 32;
/**
 * Playable arena bounds. Fighters may not leave them through movement,
 * knockback or a respawn. `y` is the ground-plane depth.
 */
export const ARENA_BOUNDS = { minX: 16, maxX: 368, minY: 124, maxY: 204 } as const;
const clampX = (x: number): number => Math.max(ARENA_BOUNDS.minX, Math.min(ARENA_BOUNDS.maxX, x));
const clampY = (y: number): number => Math.max(ARENA_BOUNDS.minY, Math.min(ARENA_BOUNDS.maxY, y));

/** Numeric suffix of a generated object id (`O12` -> 12). */
function objectNumber(id: string): number {
  return Number(id.slice(1));
}
/**
 * Deterministic id allocation: one past the highest live id. A removed id may
 * be reused only after its object is gone, so two live objects never share an
 * id; no external state or counter field is needed on the wire.
 */
function nextObjectId(objects: readonly SimObject[]): string {
  let highest = 0;
  for (const object of objects) {
    const number = objectNumber(object.id);
    if (Number.isSafeInteger(number) && number > highest) highest = number;
  }
  return `O${highest + 1}`;
}
const unbrokenCount = (objects: readonly SimObject[]): number =>
  objects.reduce((count, object) => count + (object.state === 'broken' ? 0 : 1), 0);
/** A dropped item lands at its holder's current position and loses flight state. */
function dropObject(object: SimObject, tick: number, holder?: Fighter): void {
  object.state = 'ground';
  object.z = 0;
  if (holder) {
    // Use the holder's post-movement position, not the object's previous
    // follow position, so a KO'd holder drops the bottle where it stood.
    object.x = clampX(holder.x);
    object.y = clampY(holder.y);
    // No immediate re-pickup by the one who lost it.
    object.blockedFor = holder.id;
    object.blockedUntil = tick + ITEM_DROP_BLOCK_TICKS;
  }
  delete object.holder;
  delete object.vx;
  delete object.vz;
}

/**
 * Slide a hitstun target toward the last hit by an equal share of the
 * remaining push. The share divides by the hitstun frames that are still
 * going to run after this tick, so the total displacement equals the move's
 * `KNOCKBACK_PX` exactly and the clamp at a wall cannot leak movement later.
 */
function applyKnockback(f: Fighter): void {
  const remaining = f.knockback ?? 0;
  if (f.hitstun <= 0 || remaining === 0) return;
  const share = remaining / f.hitstun;
  f.x = clampX(f.x + share);
  const rest = f.hitstun === 1 ? 0 : remaining - share;
  if (rest === 0) delete f.knockback;
  else f.knockback = rest;
}
function spawn(index: number, count: number): { x: number; y: number } {
  return { x: 70 + (244 * index) / Math.max(1, count - 1), y: 148 + (index % 2) * 35 };
}
/**
 * Gives a fighter the health and type of its place in a wave. Lineups are dealt
 * out in the stable roster order, so the result is deterministic.
 */
function enlist(fighter: Fighter, kind: WaveEnemy, players: number, short?: boolean): void {
  if (kind === 'grunt') delete fighter.enemy;
  else fighter.enemy = kind;
  fighter.health = enemyMaxHealth(kind, players, short);
}
/** The moves the punch button starts, with and without an item. */
const isPunchMove = (move: Move): boolean => move === 'punch' || isItemMove(move);
/** Live ticks since the current attack started. */
function attackElapsed(fighter: Fighter): number {
  const profile = MOVES[fighter.attackMove!];
  return profile.startup + profile.active + profile.recovery - fighter.attackFrames;
}
function startAttack(fighter: Fighter, move: Move): void {
  const profile = MOVES[move];
  fighter.attackMove = move;
  fighter.attackFrames = profile.startup + profile.active + profile.recovery;
  fighter.attackCooldown = fighter.attackFrames;
  fighter.hitTargets = [];
  fighter.protection = 0;
}
/**
 * Punch and kick count as one throw input when both are held and they were
 * pressed together, or the second followed within `THROW_CHORD_TICKS` while the
 * first one's strike was still winding up.
 */
function isThrowChord(fighter: Fighter, pressed: readonly string[]): boolean {
  const held = fighter.previousButtons;
  if (!held.includes('punch') || !held.includes('kick')) return false;
  const move = fighter.attackMove;
  if (move === null) return pressed.includes('punch') && pressed.includes('kick');
  if (move !== 'kick' && !isPunchMove(move)) return false;
  return attackElapsed(fighter) <= THROW_CHORD_TICKS && pressed.includes(move === 'kick' ? 'punch' : 'kick');
}
/**
 * Punch and jump ask for a guard the same way: pressed together, or the second
 * within `GUARD_CHORD_TICKS`. A punch still winding up and a jump just started
 * are taken back.
 */
function isGuardChord(fighter: Fighter, pressed: readonly string[]): boolean {
  const held = fighter.previousButtons;
  if (fighter.guardFrames || !held.includes('punch') || !held.includes('jump')) return false;
  const move = fighter.attackMove;
  if (fighter.z === 0 && fighter.vz === 0) {
    if (move === null) return pressed.includes('punch') && pressed.includes('jump');
    if (!isPunchMove(move)) return false;
    return attackElapsed(fighter) <= GUARD_CHORD_TICKS && pressed.includes('jump');
  }
  const sinceJump = Math.round((JUMP_VZ - fighter.vz) / FIGHTER_GRAVITY);
  return move === null && fighter.vz > 0 && sinceJump <= GUARD_CHORD_TICKS && pressed.includes('punch');
}
/**
 * Kick and jump ask for the special move like punch and jump ask for a guard:
 * together, or the second within `SPECIAL_CHORD_TICKS`. A kick still winding up
 * and a jump just started are taken back.
 */
function isSpecialChord(fighter: Fighter, pressed: readonly string[]): boolean {
  const held = fighter.previousButtons;
  if (!isSpecialReady(fighter) || !held.includes('kick') || !held.includes('jump')) return false;
  const move = fighter.attackMove;
  if (fighter.z === 0 && fighter.vz === 0) {
    if (move === null) return pressed.includes('kick') && pressed.includes('jump');
    return move === 'kick' && attackElapsed(fighter) <= SPECIAL_CHORD_TICKS && pressed.includes('jump');
  }
  const sinceJump = Math.round((JUMP_VZ - fighter.vz) / FIGHTER_GRAVITY);
  return move === null && fighter.vz > 0 && sinceJump <= SPECIAL_CHORD_TICKS && pressed.includes('kick');
}
/**
 * Match creation accepts either the historical positional form
 * (`createState(ids, phase)`) or a setup object (`createState({ mode })`).
 * Score Brawl is the default and omits `mode` so the state keeps its canonical
 * shape. The M11 `hitStopTicks`/`knockback` fields are optional and absent when
 * zero, so an idle state keeps its pre-M11 bytes.
 *
 * Wave mode additionally assigns explicit teams and starts wave 1 immediately:
 * `wave.index` counts cleared waves (0 while wave 1 is being fought), the
 * pre-match countdown is still the normal `countdownTicks`, and enemy slots
 * beyond the first wave's count start eliminated until their wave revives them.
 */
export function createState(setup?: MatchSetup): GameState;
export function createState(ids?: string[], phase?: GameState['phase'], setup?: MatchSetup): GameState;
export function createState(
  idsOrSetup: string[] | MatchSetup = ['P1', 'P2'],
  phaseArg: GameState['phase'] = 'countdown',
  setupArg: MatchSetup = {},
): GameState {
  const arrayForm = Array.isArray(idsOrSetup);
  const setup = arrayForm ? setupArg : idsOrSetup;
  const ids = arrayForm ? idsOrSetup : setup.ids ?? ['P1', 'P2'];
  const phase = arrayForm ? phaseArg : setup.phase ?? 'countdown';
  if (ids.length < 1 || new Set(ids).size !== ids.length) throw new Error('Roster must contain unique players');
  const mode = setup.mode && setup.mode !== 'score-brawl' ? setup.mode : undefined;
  const rules = modeRules(mode);
  // The station is the default and an absent id keeps the state canonical; an
  // unknown runtime id fails fast instead of silently playing the station.
  const arena = setup.arena;
  if (arena !== undefined) arenaRules(arena);
  if (setup.botDifficulty !== undefined && !isBotDifficulty(setup.botDifficulty)) throw new Error('Invalid bot difficulty');
  const { botDifficulty, items, hazards } = matchOptionsSetup(setup);
  const teams = setup.teams;
  if (teams) {
    const roster = new Set(ids);
    for (const [id, team] of Object.entries(teams)) {
      if (!roster.has(id)) throw new Error('Team assignment contains an unknown player');
      if (team !== 'players' && team !== 'enemies') throw new Error('Invalid team');
    }
  }
  const archetypes = setup.archetypes;
  if (archetypes) {
    const roster = new Set(ids);
    for (const [id, archetype] of Object.entries(archetypes)) {
      if (!roster.has(id)) throw new Error('Archetype assignment contains an unknown player');
      if (!isArchetypeId(archetype)) throw new Error('Invalid archetype');
    }
  }
  const specials = setup.specials;
  if (specials) {
    const roster = new Set(ids);
    for (const [id, special] of Object.entries(specials)) {
      if (!roster.has(id)) throw new Error('Special move assignment contains an unknown player');
      if (!isSpecialMove(special)) throw new Error('Invalid special move');
    }
  }
  const wave = rules.wave;
  if (wave) {
    if (!teams) throw new Error('Wave mode requires a team assignment');
    const missing = ids.filter(id => teams[id] === undefined);
    if (missing.length) throw new Error('Wave mode requires a team for every fighter');
    const players = ids.filter(id => teams[id] === 'players').length;
    const enemies = ids.filter(id => teams[id] === 'enemies').length;
    if (players < 1 || enemies < 1) throw new Error('Wave mode needs at least one player and one enemy');
  }
  const extras: Partial<Fighter> = {};
  if (rules.fragScoring) extras.frags = 0;
  if (rules.trackDeaths) extras.deaths = 0;
  if (rules.trackDamage) extras.damageDealt = 0;
  if (rules.respawn === 'eliminate') extras.eliminated = false;
  const fighters = ids.map((id, i) => ({
    id, ...spawn(i, ids.length), z: 0, vz: 0, facing: (i % 2 ? -1 : 1) as -1 | 1,
    health: 100, score: 0, koCount: 0, hitsReceived: 0, attackCooldown: 0, attackFrames: 0, attackMove: null,
    hitTargets: [], hitstun: 0, koTimer: 0, protection: 0, previousButtons: [], ...extras,
    ...(teams?.[id] ? { team: teams[id] } : {}),
    ...(archetypes?.[id] && archetypes[id] !== 'balanced' ? { archetype: archetypes[id] } : {}),
    ...(specials?.[id] && !(wave && teams![id] === wave.enemyTeam) ? { special: specials[id] } : {}),
  }));
  let waveState: WaveState | undefined;
  if (wave) {
    const slots = fighters.filter(f => f.team === wave.enemyTeam);
    const short = setup.durationMinutes !== undefined && setup.durationMinutes <= wave.shortMatch.minutes;
    const lineup = waveLineup(wave, 0, slots.length, short);
    slots.forEach((fighter: Fighter, index) => {
      // Enemy slots that are not part of wave 1 wait eliminated at their spawn
      // point; a later wave revives them with the same transition as a clear.
      const kind = lineup[index];
      if (kind) enlist(fighter, kind, fighters.length - slots.length, short);
      else { fighter.eliminated = true; fighter.health = 0; }
    });
    waveState = { index: 0, countdownTicks: 0, remaining: lineup.length, ...(short ? { short: true as const } : {}) };
  }
  const startTick = setup.startTick ?? 0;
  if (!Number.isSafeInteger(startTick) || startTick < 0) throw new Error('Invalid match start tick');
  const timerTicks = setup.durationMinutes === undefined ? rules.timerTicks : matchDurationTicks(setup.durationMinutes);
  // The stage's own items lie there from the countdown on. Their ground timer
  // starts with the fight, so they carry no `spawnTick` yet.
  const stageItems: SimObject[] = phase === 'countdown' && items !== false
    ? arenaRules(arena).stageItems.map(({ kind, x, y }, i) => ({ id: `O${i + 1}`, kind, x, y, z: 0, state: 'ground' }))
    : [];
  return { tick: startTick, ...(startTick ? { startTick } : {}), phase, countdownTicks: COUNTDOWN_TICKS, remainingTicks: timerTicks, events: [],
    ...(mode ? { mode } : {}),
    ...(waveState ? { wave: waveState } : {}),
    ...(arena === undefined ? {} : { arena }),
    ...(botDifficulty === undefined ? {} : { botDifficulty }),
    ...(items === false ? { itemsOff: true as const } : {}),
    ...(hazards === false ? { hazards } : {}),
    ...(stageItems.length ? { objects: stageItems } : {}),
    fighters };
}
export function standings(state: GameState): { id: string; rank: number; score: number }[] {
  const sorted = [...state.fighters].sort((a,b) => b.score-a.score || b.koCount-a.koCount || a.hitsReceived-b.hitsReceived || a.id.localeCompare(b.id));
  return sorted.map((f,i) => ({ id: f.id, score: f.score, rank: 1 + sorted.slice(0,i).filter(p => p.score > f.score || (p.score === f.score && (p.koCount > f.koCount || (p.koCount === f.koCount && p.hitsReceived < f.hitsReceived)))).length }));
}
export function step(state: GameState, inputs: PlayerInput[]): GameState {
  const rules = modeRules(state.mode);
  // Arena gameplay data is read once per tick; the stage below applies the
  // result, so the tick loop never branches on an arena id (ADR 0006).
  const arena = arenaRules(state.arena);
  const objects = (state.objects ?? []).map(object => ({ ...object }));
  const fighters = state.fighters.map(f => {
    const copy = { ...f, hitTargets: [...f.hitTargets], previousButtons: [...f.previousButtons] };
    // Canonical in-memory form: a zero remainder is absent, so JSON.stringify
    // and the wire encoder agree and idle snapshots keep their old bytes.
    if (copy.knockback === 0) delete copy.knockback;
    if (copy.downTicks === 0) delete copy.downTicks;
    if (copy.throwFrames === 0) delete copy.throwFrames;
    if (copy.grabImmunity === 0) delete copy.grabImmunity;
    if (copy.guardFrames === 0) delete copy.guardFrames;
    if (copy.grabFrames === 0) delete copy.grabFrames;
    if (copy.specialCooldown === 0) delete copy.specialCooldown;
    if (copy.dazeFrames === 0) delete copy.dazeFrames;
    return copy;
  });
  const next: GameState = { ...state, tick: state.tick + 1, fighters, events: [],
    ...(state.wave ? { wave: { ...state.wave } } : {}) };
  // Zone, hazard and item schedules count from the start of this match.
  const now = matchTick(next);
  if (objects.length) next.objects = objects;
  else delete next.objects;
  if (next.hitStopTicks === 0) delete next.hitStopTicks;
  const event = (type: GameEvent['type'], extra: Partial<GameEvent> = {}) => next.events.push({ tick: next.tick, type, ...extra });
  const finish = (reason: EndReason, winner: PlayerId | null) => {
    next.phase = 'results';
    // A freeze cannot run in `results`; do not carry a stale counter into the
    // final snapshot.
    delete next.hitStopTicks;
    switch (rules.id) {
      case 'score-brawl':
        // Historical lifecycle event shape: no reason/winner for Score Brawl.
        event('MatchEnded');
        break;
      case 'last-man-standing':
      case 'deathmatch':
      case 'wave':
        event('MatchEnded', { reason, winner });
        break;
    }
  };
  /**
   * Shared knockout state transition. A combat knockout also credits score,
   * KO count and (in frag modes) a frag before calling this; a zone knockout
   * passes no attacker and therefore only records the death.
   */
  const knockOut = (target: Fighter) => {
    target.health = 0;
    target.attackMove = null;
    target.attackFrames = 0;
    target.hitstun = 0;
    delete target.knockback;
    delete target.downTicks;
    cancelThrow(target, fighters);
    delete target.carriedBy;
    delete target.thrownBy;
    delete target.thrownVx;
    delete target.grabImmunity;
    delete target.guardFrames;
    delete target.dazeFrames;
    // Wave enemies leave the current wave instead of respawning. The wave
    // lifecycle revives the active slots when the next wave starts.
    if (wave && target.team === wave.enemyTeam) {
      target.eliminated = true;
      target.koTimer = 0;
    } else if (rules.respawn === 'eliminate') {
      target.eliminated = true;
    } else {
      target.koTimer = 180;
      if (rules.trackDeaths) target.deaths = (target.deaths ?? 0) + 1;
    }
  };
  /** The stagger and push of a hit that does not knock out. */
  const stagger = (target: Fighter, move: Move, facing: Direction) => {
    target.hitstun = Math.max(target.hitstun, move === 'swing' ? SWING_HITSTUN_TICKS : HITSTUN_TICKS);
    const push = KNOCKBACK_PX[move] * archetypeStats(target).knockbackPct / 100;
    const pending = (target.knockback ?? 0) + push * facing;
    if (pending === 0) delete target.knockback; else target.knockback = pending;
  };
  const knockDown = (target: Fighter) => {
    target.downTicks = KNOCKDOWN_TICKS;
    target.attackMove = null;
    target.attackFrames = 0;
    target.attackCooldown = 0;
    target.vz = Math.min(target.vz, 0);
    breakGuard(target);
    breakDaze(target);
  };
  /**
   * Shared hit resolution for fighter attacks and thrown objects. Scoring,
   * damage, KO counters, hit stop and knockback are identical so a bottle is a
   * real hit rather than a special case. `facing` lets a projectile keep the
   * direction it was thrown even if the thrower has turned since.
   *
   * Teams are filtered here as well as in the hit scans: a teammate is never a
   * valid target, so friendly fire cannot land even if a scan is changed later.
   * In wave mode only the scoring team writes score (hit and KO alike), so
   * enemy hits on players stay scoreless as M13 requires.
   */
  const wave = rules.wave;
  const scores = (attacker: Fighter): boolean => !wave || attacker.team === wave.scoringTeam;
  const knockouts: { attacker: PlayerId; target: PlayerId }[] = [];
  const applyHit = (attacker: Fighter, target: Fighter, move: Move, facing: Direction = attacker.facing,
    profile: { damage: number; points: number } = MOVES[move]): void => {
    if (sameTeam(attacker, target)) return;
    const damage = isStrike(move)
      ? Math.round(profile.damage * archetypeStats(attacker).damagePct / 100) : profile.damage;
    if (rules.hitScoring && scores(attacker)) attacker.score += profile.points;
    if (rules.trackDamage) attacker.damageDealt = (attacker.damageDealt ?? 0) + damage;
    target.hitsReceived++;
    target.health = Math.max(0, target.health - damage);
    event('HitLanded', { attacker: attacker.id, target: target.id, move });
    if (target.health === 0 && !target.koTimer) {
      if (rules.koScoring && scores(attacker)) { attacker.score += 500; target.score -= 200; }
      attacker.koCount++;
      event('Knockout', { attacker: attacker.id, target: target.id });
      knockOut(target);
      // A knockout reads longer than an ordinary hit. `max` keeps an existing
      // KO freeze at 5 and lets a later clean hit refresh but never shrink it.
      next.hitStopTicks = Math.max(next.hitStopTicks ?? 0, KO_HIT_STOP_TICKS);
      if (rules.fragScoring) knockouts.push({ attacker: attacker.id, target: target.id });
    } else if (!target.koTimer) {
      // Ordinary hit: refresh hitstun, queue the deterministic push and start
      // (or refresh) the 3-tick freeze. Hits in the same tick or during an
      // active freeze refresh the counter; they never exceed the KO maximum.
      stagger(target, move, facing);
      // Any hit interrupts a throw, drops a carried body and opens a guard.
      cancelThrow(target, fighters);
      breakGuard(target);
      // A hit during the wind-up keeps the item in the hand. A heavy item's
      // wind-up carries on; only a knockdown or a knockout ends it.
      // A special move is cancelled the same way, its charge spent.
      if (isSpecialMove(target.attackMove) || (isThrowMove(target.attackMove) && !isArmouredMove(target.attackMove))) {
        target.attackMove = null;
        target.attackFrames = 0;
        target.attackCooldown = 0;
      }
      if (KNOCKDOWN_MOVES[move] && !isArmoured(target)) knockDown(target);
      next.hitStopTicks = Math.max(next.hitStopTicks ?? 0, HIT_STOP_TICKS);
    }
  };
  /** Stops a fighter for a moment; whatever they were doing ends. Not the boss, and not twice in a row. */
  const daze = (target: Fighter, ticks: number) => {
    if (target.koTimer || target.eliminated || target.dazeFrames || isArmoured(target)) return;
    target.dazeFrames = ticks + DAZE_IMMUNITY_TICKS;
    target.attackMove = null;
    target.attackFrames = 0;
    target.attackCooldown = 0;
    cancelThrow(target, fighters);
    breakGuard(target);
  };
  /** A guarded strike or bottle: no HP, only a small push and the freeze that sells it. */
  const block = (target: Fighter, facing: Direction) => {
    target.x = clampX(target.x + GUARD_PUSHBACK_PX * facing);
    next.hitStopTicks = Math.max(next.hitStopTicks ?? 0, HIT_STOP_TICKS);
  };
  if (state.phase === 'results' || state.phase === 'lobby') return next;
  if (state.phase === 'countdown') {
    next.countdownTicks = Math.max(0, state.countdownTicks - 1);
    if (!next.countdownTicks) {
      next.phase = 'fighting';
      event('MatchStarted');
      for (const object of objects) if (object.state === 'ground') object.spawnTick ??= next.tick;
    }
    return next;
  }
  const byId = new Map(inputs.map(i => [i.playerId, i]));
  // Hit stop is a simulation counter, not wall time: one decrement per tick in
  // the fighting phase. While it is active the hitbox pass below still runs, so
  // a hit can refresh the counter (never past the KO maximum); movement, attack
  // frames, hitstun, jump physics and input edge detection are frozen. Match
  // timers (match clock, KO respawn, protection, zone) keep counting down.
  const frozen = (next.hitStopTicks ?? 0) > 0;
  if (frozen) {
    const remaining = (next.hitStopTicks ?? 0) - 1;
    if (remaining > 0) next.hitStopTicks = remaining;
    else delete next.hitStopTicks;
  }
  const heldBy = (id: PlayerId): SimObject | undefined =>
    objects.find(object => object.state === 'held' && object.holder === id);
  /** Fighters whose punch and kick formed a throw chord on this tick. */
  const chorded = new Set<PlayerId>();
  for (const f of fighters) {
    // An eliminated fighter is out: no movement, attacks, edge detection or respawn.
    if (f.eliminated) continue;
    // The special recharges through a knockout too; hit stop pauses it.
    if (!frozen && f.specialCooldown && !--f.specialCooldown) delete f.specialCooldown;
    const i = byId.get(f.id);
    let pressed: string[] = [];
    let jumpPressed = false;
    if (!frozen) {
      const buttons: string[] = i ? [...(['punch','kick','jumpkick'] as const).filter(m => i[m] || (m === 'punch' && i.attack)), ...(i.jump ? ['jump'] : [])] : [];
      pressed = buttons.filter(b => !f.previousButtons.includes(b));
      jumpPressed = buttons.includes('jump') && !f.previousButtons.includes('jump');
      f.previousButtons = buttons;
    }
    if (f.koTimer > 0) {
      f.koTimer--;
      if (!f.koTimer) {
        if (rules.respawn === 'respawn') {
          // A fresh fighter must not reappear outside the current safe range.
          // Combat modes without a zone keep their exact historical spawn.
          const safe = rules.shrinkingZone ? zoneRangeAt(now) : null;
          const clampX = (x: number): number => safe ? Math.max(safe.minX, Math.min(safe.maxX, x)) : x;
          const origin = spawn(fighters.indexOf(f), fighters.length);
          const options = [origin, ...Array.from({ length: 8 }, (_, i) => ({
            x: Math.max(16, Math.min(368, origin.x + (i % 2 ? 1 : -1) * (Math.floor(i / 2) + 1) * 32)),
            y: origin.y,
          }))].map(point => ({ x: clampX(point.x), y: point.y }));
          const s = options.find(p => fighters.every(other => other.id === f.id || other.koTimer > 0 || Math.hypot(other.x - p.x, other.y - p.y) >= 24)) ?? options[0];
          f.x = s.x; f.y = s.y; f.z = 0; f.vz = 0; f.health = 100; f.protection = 90; f.hitstun = 0; delete f.knockback;
          event('Respawned', { target: f.id });
        } else {
          f.eliminated = true; f.health = 0; f.attackMove = null; f.attackFrames = 0; f.hitstun = 0; delete f.knockback;
        }
      }
      continue;
    }
    if (f.protection > 0) f.protection--;
    if (frozen) {
      // Attack frames and hitstun are combat state: they freeze with the
      // fight, so the queued knockback is still spread over the full hitstun
      // window after the pause. Match timers (match clock, KO respawn,
      // protection, zone) already advanced above.
      continue;
    }
    const stunned = f.hitstun > 0;
    if (f.hitstun > 0) { applyKnockback(f); f.hitstun--; }
    if (f.attackFrames > 0) { f.attackFrames--; if (!f.attackFrames) f.attackMove=null; }
    f.attackCooldown = f.attackFrames;
    if (f.guardFrames && !--f.guardFrames) delete f.guardFrames;
    const down = (f.downTicks ?? 0) > 0;
    if (f.grabImmunity && !--f.grabImmunity) delete f.grabImmunity;
    const dazed = isDazed(f);
    if (f.dazeFrames && !--f.dazeFrames) delete f.dazeFrames;
    if (i && !stunned && !down && !dazed && f.throwFrames) {
      // Rooted while picking up or throwing; a carried body can be aimed.
      if (throwPhase(f) === 'carry' && i.moveX) f.facing = i.moveX;
    } else if (i && !stunned && !down && !dazed && !f.grabFrames && !isGuardRooted(f) && !isSpecialMove(f.attackMove)) {
      const scale = i.moveX && i.moveY ? Math.SQRT1_2 : 1;
      const carried = heldBy(f.id);
      const speed = FIGHTER_SPEED * (archetypeStats(f).speedPct / 100) *
        (carried ? ITEM_RULES[carried.kind].carrySpeedPct / 100 : 1);
      f.x = clampX(f.x + i.moveX * speed * scale);
      f.y = clampY(f.y + i.moveY * speed * scale);
      if (i.moveX) f.facing = i.moveX;
      if (isGuardChord(f, pressed)) {
        // A guard replaces whatever its first button had started.
        f.guardFrames = GUARD_TICKS;
        f.attackMove = null;
        f.attackFrames = 0;
        f.attackCooldown = 0;
        f.z = 0;
        f.vz = 0;
      } else if (isSpecialChord(f, pressed)) {
        startAttack(f, f.special!);
        f.specialCooldown = SPECIAL_COOLDOWN_TICKS;
        f.z = 0;
        f.vz = 0;
      } else {
        if (jumpPressed && f.z === 0 && !f.attackMove) f.vz = JUMP_VZ;
        if (f.z === 0 && f.vz === 0 && isThrowChord(f, pressed)) chorded.add(f.id);
        if (!f.attackMove) {
          const move = pressed.find((m): m is 'punch' | 'kick' | 'jumpkick' =>
            (m === 'punch' || m === 'kick' || m === 'jumpkick') && (m === 'jumpkick' ? f.z > 0 : f.z === 0));
          // With an item in the hand the punch button uses it.
          const item = move === 'punch' ? heldBy(f.id) : undefined;
          if (move) startAttack(f, item ? ITEM_RULES[item.kind].move : move);
        }
      }
    }
    if (isBodyInHands(f)) continue;
    // A special move carries its fighter by itself.
    const special = specialOf(f.attackMove);
    if (special) {
      const since = attackElapsed(f) - special.startup;
      if (since === 0 && special.leap) f.vz = special.leap;
      if (since >= 0 && since < special.active) {
        if (special.travel) f.x = clampX(f.x + f.facing * special.travel);
        if (special.rehit && since > 0 && since % special.rehit === 0) f.hitTargets = [];
      }
    }
    f.z = Math.max(0, f.z+f.vz);
    f.vz = f.z === 0 ? 0 : f.vz-FIGHTER_GRAVITY;
    if (down && f.z === 0) {
      f.downTicks!--;
      if (!f.downTicks) {
        delete f.downTicks;
        f.protection = KNOCKDOWN_PROTECTION_TICKS;
      }
    }
  }
  // Throws start before the hit scan, so a chord never also lands its first
  // button's strike. An item in hand is what gets thrown and rules out every
  // fighter throw. With free hands a standing opponent comes before a downed
  // body; with neither in reach the attack simply carries on.
  const lifting = new Set<PlayerId>();
  const gripping = new Set<PlayerId>();
  for (const f of fighters.filter(f => chorded.has(f.id)).sort((a, b) => a.id.localeCompare(b.id))) {
    const item = heldBy(f.id);
    if (item) {
      const move = throwMoveOf(item.kind);
      if (f.attackMove !== move) startAttack(f, move);
      continue;
    }
    const foe = standingTarget(f, fighters);
    const body = foe ? undefined : liftTarget(f, fighters);
    if (!foe && !body) continue;
    f.attackMove = null;
    f.attackFrames = 0;
    f.attackCooldown = 0;
    f.protection = 0;
    if (foe) {
      f.grabFrames = STANDING_THROW_TICKS;
      f.grabTarget = foe.id;
      gripping.add(f.id);
    } else if (body) {
      f.throwFrames = BODY_THROW_TICKS;
      f.throwTarget = body.id;
      lifting.add(f.id);
    }
  }
  const hits: { attacker: Fighter; target: Fighter; move: Move }[] = [];
  for (const a of fighters) {
    if (a.eliminated || !a.attackMove || a.koTimer) continue;
    const m=MOVES[a.attackMove], elapsed=m.startup+m.active+m.recovery-a.attackFrames;
    if (elapsed < m.startup || elapsed >= m.startup+m.active) continue;
    const special = specialOf(a.attackMove);
    // A leap kicks downwards: nothing is hit while it still rises.
    if (special?.leap && a.vz > 0) continue;
    for (const t of fighters) {
      if (a.id === t.id || t.koTimer || t.eliminated || t.protection || t.downTicks || a.hitTargets.includes(t.id)) continue;
      // A teammate is never a target, so no auto-target and no friendly fire.
      if (sameTeam(a, t)) continue;
      const dx=(t.x-a.x)*a.facing;
      if ((special ? dx >= -special.behind : dx > 0) && dx <= m.reach + reachBonus(a, a.attackMove) && Math.abs(t.y-a.y) <= m.depth && Math.abs(t.z-a.z) <= m.height) hits.push({attacker:a,target:t,move:a.attackMove});
    }
  }
  hits.sort((a,b)=>a.attacker.id.localeCompare(b.attacker.id)||a.target.id.localeCompare(b.target.id));
  for (const h of hits) {
    const {attacker:a,target:t,move}=h;
    // Eligibility was captured before resolution: a fighter KO'd by an earlier
    // sorted hit can still land a simultaneous attack in this same tick.
    if (a.hitTargets.includes(t.id)) continue;
    // Eliminated fighters are no longer valid targets, even later in the same tick.
    if (t.eliminated) continue;
    a.hitTargets.push(t.id);
    const special = specialOf(move);
    // A move that reaches behind pushes away from its fighter.
    const away: Direction = special?.behind && t.x !== a.x ? (t.x > a.x ? 1 : -1) : a.facing;
    if (isGuarding(t)) block(t, away);
    else {
      applyHit(a, t, move, away);
      if (special?.daze) daze(t, special.daze);
    }
  }
  // Throws and flying bodies pause with hit stop, like the fighters.
  if (!frozen) advanceStandingThrows(fighters, gripping, (thrower, victim) => {
    applyHit(thrower, victim, 'throw', thrower.facing, { damage: STANDING_THROW_DAMAGE, points: STANDING_THROW_POINTS });
    // A lethal grip ends in an ordinary knockout, without a flight.
    if (!victim.downTicks) return;
    victim.hitstun = 0;
    delete victim.knockback;
    victim.thrownBy = thrower.id;
    victim.thrownVx = thrower.facing * STANDING_THROW_SPEED_X;
    victim.z = STANDING_THROW_RELEASE_Z;
    victim.vz = STANDING_THROW_VZ;
  });
  if (!frozen) advanceThrows(fighters, lifting, {
    clampX,
    knockDown: (victim, facing) => {
      stagger(victim, 'throw', facing);
      cancelThrow(victim, fighters);
      if (!isArmoured(victim)) knockDown(victim);
    },
    land: body => {
      knockDown(body);
      body.grabImmunity = GRAB_IMMUNITY_TICKS;
    },
  });
  /*
   * M12 object stage. Fixed per-tick order, after movement and combat and
   * before match timers (see `docs/M12_OBJECTS.md`, `docs/ITEM_RULES.md` and
   * `tests/m12-items.test.ts`):
   *
   *   drop -> expiry -> spawn -> pickup -> release -> flight -> impact/break -> cleanup
   *
   * Drop comes first so a knocked down or KO'd holder releases the item before
   * anyone else can pick it up. It runs even during hit stop, when a hit can still
   * fell the holder. Expiry and spawn are tick schedules and run then too; an
   * item that spawns can be picked up on the same tick.
   * While hit stop is active the rest of the stage is frozen exactly like
   * fighter movement.
   */
  const canHandleObjects = (fighter: Fighter): boolean =>
    !fighter.eliminated && fighter.koTimer === 0 && fighter.health > 0 && !fighter.downTicks;
  const canBeHitAgain = (fighter: Fighter): boolean => canHandleObjects(fighter) && !fighter.koTimer;
  /** Release held objects whose holder can no longer hold them. */
  const dropInvalidHeld = (): void => {
    for (const object of objects) {
      if (object.state !== 'held') continue;
      const holder = fighters.find(fighter => fighter.id === object.holder);
      if (!holder || !canHandleObjects(holder)) dropObject(object, next.tick, holder);
    }
  };
  // Drop first: an object held by a fighter knocked out in the combat stage
  // must not stay attached or keep a spawn slot occupied.
  dropInvalidHeld();
  // A timer that ran out removes the item without a break. A swing or a throw
  // already started keeps it until the move ends; a flight ends on impact.
  for (let index = objects.length - 1; index >= 0; index--) {
    const object = objects[index];
    const deadline = itemDeadline(object);
    if (deadline === undefined || deadline > next.tick) continue;
    const holder = object.state === 'held' ? fighters.find(fighter => fighter.id === object.holder) : undefined;
    if (!holder || !isUsingItem(holder)) objects.splice(index, 1);
  }
  // One item per 600 fighting ticks, at the arena's next point and
  // of the arena's next kind, while the unbroken cap has room. Both conditions
  // are pure functions of the match tick and the state.
  if (!next.itemsOff && now > 0 && now % OBJECT_SPAWN_TABLE.intervalTicks === 0 &&
      unbrokenCount(objects) < OBJECT_SPAWN_TABLE.maxUnbroken) {
    const spawnIndex = Math.floor(now / OBJECT_SPAWN_TABLE.intervalTicks) - 1;
    const point = arena.spawnPoints[spawnIndex % arena.spawnPoints.length];
    objects.push({ id: nextObjectId(objects), kind: arena.items[spawnIndex % arena.items.length], x: point.x, y: point.y, z: 0,
      state: 'ground', spawnTick: next.tick });
  }
  if (!frozen) {
    // Held objects follow their holder.
    for (const object of objects) {
      if (object.state !== 'held') continue;
      const holder = fighters.find(fighter => fighter.id === object.holder);
      if (!holder || !canHandleObjects(holder)) continue;
      object.x = holder.x;
      object.y = holder.y;
      object.z = HELD_OBJECT_Z;
    }
    // Walking over an item picks it up: one per fighter, nearest first, and the
    // lower fighter id wins a tie.
    for (const fighter of [...fighters].sort((a, b) => a.id.localeCompare(b.id))) {
      if (!canTakeItem(fighter) || heldBy(fighter.id)) continue;
      const distance = (object: SimObject) => Math.abs(object.x - fighter.x) + Math.abs(object.y - fighter.y);
      const target = objects.filter(object => isItemInReach(fighter, object, next.tick))
        .sort((a, b) => distance(a) - distance(b) || objectNumber(a.id) - objectNumber(b.id))[0];
      if (!target) continue;
      target.state = 'held';
      target.holder = fighter.id;
      target.x = fighter.x;
      target.y = fighter.y;
      target.z = HELD_OBJECT_Z;
      target.expiresAt ??= next.tick + ITEM_LIFETIME_TICKS;
      delete target.blockedFor;
      delete target.blockedUntil;
      delete target.vx;
      delete target.vz;
    }
    // A wound-up throw lets go of the item.
    for (const object of objects) {
      if (object.state !== 'held') continue;
      const holder = fighters.find(fighter => fighter.id === object.holder);
      const move = throwMoveOf(object.kind);
      if (holder?.attackMove !== move || attackElapsed(holder) < MOVES[move].startup) continue;
      const { flight } = ITEM_RULES[object.kind];
      object.state = 'airborne';
      object.x = holder.x;
      object.y = holder.y;
      object.z = flight.startZ;
      object.vx = holder.facing * flight.speedX;
      object.vz = flight.vz;
    }
    // Flight: advance every airborne object exactly once. Held objects already
    // followed their holder; ground and broken objects do not move.
    for (const object of objects) {
      if (object.state !== 'airborne') continue;
      object.x += object.vx ?? 0;
      object.z += object.vz ?? 0;
      object.vz = (object.vz ?? 0) - OBJECT_GRAVITY;
    }
    // Impact: a thrown item breaks on the first opposing fighter in range, or
    // on the ground/arena edge; a piercing one flies on past those it fells.
    // Impacts are resolved in object-id order so the event stream is
    // replay-stable.
    const airborne = objects.filter(object => object.state === 'airborne')
      .sort((a, b) => objectNumber(a.id) - objectNumber(b.id));
    for (const object of airborne) {
      const thrower = fighters.find(fighter => fighter.id === object.holder);
      const targets = fighters.filter(fighter => fighter.id !== object.holder && canHandleObjects(fighter) &&
        !fighter.protection && !sameTeam(thrower, fighter) &&
        Math.abs(fighter.x - object.x) <= ITEM_RULES[object.kind].flight.hitRadius &&
        Math.abs(fighter.y - object.y) <= ITEM_RULES[object.kind].flight.hitRadius &&
        Math.abs(fighter.z - object.z) <= THROW_HIT_HEIGHT);
      targets.sort((a, b) =>
        (Math.abs(a.x - object.x) + Math.abs(a.y - object.y)) -
        (Math.abs(b.x - object.x) + Math.abs(b.y - object.y)) ||
        a.id.localeCompare(b.id));
      const target = targets[0];
      if (target) {
        const direction = (object.vx ?? THROW_SPEED_X) < 0 ? -1 : 1;
        const rule = ITEM_RULES[object.kind];
        const guarded = isGuarding(target);
        if (guarded) block(target, direction);
        else if (thrower) {
          applyHit(thrower, target, 'throw', direction, { damage: rule.throwDamage, points: rule.throwPoints });
        }
        // A felled or knocked out fighter is no longer a target, so a piercing
        // item cannot hit the same one twice.
        if (guarded || !rule.flight.pierce || canBeHitAgain(target)) {
          object.state = 'broken';
          delete object.holder;
          delete object.vx;
          delete object.vz;
          continue;
        }
      }
      if (object.z <= 0 || object.x < ARENA_BOUNDS.minX || object.x > ARENA_BOUNDS.maxX) {
        object.x = clampX(object.x);
        object.z = 0;
        object.state = 'broken';
        delete object.holder;
        delete object.vx;
        delete object.vz;
      }
    }
    // An impact can knock out a holder after the pickup pass; release in cleanup
    // so no snapshot shows a KO'd fighter holding an item.
    dropInvalidHeld();
    // Cleanup: a broken item is gone before the snapshot is taken, so the
    // unbroken cap and the wire payload are bounded by OBJECT_SPAWN_TABLE.maxUnbroken.
    for (let index = objects.length - 1; index >= 0; index--) {
      if (objects[index].state === 'broken') objects.splice(index, 1);
    }
  }
  if (objects.length) next.objects = objects;
  else delete next.objects;
  if (rules.fragScoring) {
    // A fighter knocked out on the same tick credits no frag: mutual and
    // multi-fighter simultaneous KOs are draws in the frag table.
    const knockedOut = new Set(knockouts.map(k => k.target));
    const byFighterId = new Map(fighters.map(f => [f.id, f]));
    for (const ko of knockouts) {
      if (ko.attacker === ko.target || knockedOut.has(ko.attacker)) continue;
      const attacker = byFighterId.get(ko.attacker);
      if (attacker) attacker.frags = (attacker.frags ?? 0) + 1;
    }
  }
  if (rules.shrinkingZone && isZoneDamageTick(now)) {
    // Ordering is deliberate: all combat damage, knockouts and frag credit above
    // resolve first. A fighter knocked out by combat this tick has a `koTimer`
    // and is skipped here, so a knockout shared by combat and the zone belongs
    // to the attacker. The zone cannot revoke a frag credited on this tick.
    const { minX, maxX } = zoneRangeAt(now);
    for (const f of fighters) {
      if (f.eliminated || f.koTimer > 0 || f.downTicks) continue;
      if (f.x >= minX && f.x <= maxX) continue;
      f.health = Math.max(0, f.health - ZONE_DAMAGE_HP);
      if (f.health > 0) continue;
      // The zone is not a player: no attacker, no KO count and no frag. The
      // wire `Knockout` event requires a roster attacker and the zone must not
      // borrow a player id, so a zone death is carried by `deaths`/`koTimer`.
      knockOut(f);
      // A death still reads: extend an active hit stop to the KO length.
      next.hitStopTicks = Math.max(next.hitStopTicks ?? 0, KO_HIT_STOP_TICKS);
    }
  }
  // Arena hazard stage (ADR 0006). It runs after combat and after the mode's
  // shrinking zone, so:
  // - a fighter knocked out by combat or the zone earlier in this tick has a
  //   `koTimer` and is skipped, and the knockout keeps its existing
  //   attribution/death accounting;
  // - when combat and the hazard are both lethal, combat owns the knockout;
  // - when the zone and the hazard would both kill, the zone owns the death and
  //   the hazard adds no second death;
  // - otherwise both sources subtract their damage in the same tick.
  // Respawn protection blocks the hazard exactly as it blocks a combat hit.
  // Like the zone, a hazard knockout credits no attacker, emits no player
  // `Knockout` event and records only the death (`deaths`/`koTimer`).
  const hazard = activeHazard(state);
  if (hazard && isHazardDamageTick(now, hazard)) {
    for (const f of fighters) {
      if (f.eliminated || f.koTimer > 0 || f.protection > 0 || f.downTicks) continue;
      if (!isInsideHazardBand(f.y, hazard.band)) continue;
      f.health = Math.max(0, f.health - hazard.damagePerTick);
      if (f.health > 0) continue;
      knockOut(f);
      // A death still reads: extend an active hit stop to the KO length.
      next.hitStopTicks = Math.max(next.hitStopTicks ?? 0, KO_HIT_STOP_TICKS);
    }
  }
  // The zone and the arena event knock out after the object stage.
  dropInvalidHeld();
  if (wave) {
    const progress = next.wave;
    if (!progress) throw new Error('Wave mode state is missing wave progress');
    // A between-wave countdown is a match timer: it advances with the tick even
    // during hit stop, like the match clock and KO timers.
    if (progress.countdownTicks > 0) {
      progress.countdownTicks--;
      if (progress.countdownTicks === 0) {
        // Start the next wave: revive the active enemy slots at their original
        // spawn points, in stable roster order, with the normal respawn
        // protection so a wave cannot be spawn-camped.
        const slots = fighters.filter(f => f.team === wave.enemyTeam);
        const lineup = waveLineup(wave, progress.index, slots.length, progress.short);
        for (const [order, f] of slots.entries()) {
          const kind = lineup[order];
          if (!kind) continue;
          const point = spawn(fighters.indexOf(f), fighters.length);
          f.x = point.x; f.y = point.y; f.z = 0; f.vz = 0;
          enlist(f, kind, fighters.length - slots.length, progress.short);
          f.protection = 90; f.hitstun = 0; f.koTimer = 0;
          f.attackMove = null; f.attackFrames = 0;
          delete f.knockback;
          delete f.eliminated;
          event('Respawned', { target: f.id });
        }
      }
    }
    // `remaining` is derived from the fighter list, never incremented by hand,
    // so combat knockouts and inactive slots cannot drift from the counter.
    progress.remaining = fighters.reduce((count, f) =>
      count + (f.team === wave.enemyTeam && !f.eliminated ? 1 : 0), 0);
    if (progress.remaining === 0 && progress.countdownTicks === 0) {
      progress.index++;
      if (progress.index >= wave.count) {
        // A clear on the tick the timer would also expire ends the match as
        // `waves-cleared`: the clear happened in combat before timers advanced.
        finish('waves-cleared', modeWinner(fighters, rules));
        return next;
      }
      progress.countdownTicks = waveLineup(wave, progress.index, fighters.length, progress.short).includes('boss')
        ? wave.bossCountdownTicks : wave.countdownTicks;
    }
  }
  next.remainingTicks--;
  if (rules.respawn === 'eliminate' && aliveCount(fighters) <= 1) {
    finish('elimination', fighters.find(f => !f.eliminated)?.id ?? null);
    return next;
  }
  const fragLimit = rules.fragLimit;
  if (fragLimit !== null && fighters.some(f => (f.frags ?? 0) >= fragLimit)) {
    finish('frag-limit', modeWinner(fighters, rules));
    return next;
  }
  if (next.remainingTicks === 0) {
    finish('time', rules.id === 'score-brawl' ? null : modeWinner(fighters, rules));
  }
  return next;
}
