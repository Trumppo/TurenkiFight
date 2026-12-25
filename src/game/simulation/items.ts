/**
 * Item rules (slice 4 of the approved design). Headless and deterministic;
 * every value is data.
 *
 * - A standing, empty-handed fighter picks up an item by walking over it.
 * - Punch uses the held item (`move`), kick stays a kick, punch and kick throws
 *   it. A knockdown drops it.
 * - Items last by time, not hits, and blink before they go (presentation).
 *
 * A new item needs one row here, one row in the item sheet and, to appear, a
 * place in an arena's `items` list.
 */
import type { Fighter, Move, ObjectKind, SimObject } from './types';
import { isGuardRooted } from './closeCombat';
import { usesItems } from './waveEnemies';

/** From the first pickup; drops and new owners do not reset it. */
export const ITEM_LIFETIME_TICKS = 900;
/** Warning time at the end of either timer. */
export const ITEM_BLINK_TICKS = 180;
/** An item nobody ever picked up is cleared after this. */
export const ITEM_GROUND_TICKS = 1800;
/** How long the dropper cannot take the same item back. */
export const ITEM_DROP_BLOCK_TICKS = 150;
/** Walking this close, on either side, picks the item up. */
export const ITEM_REACH_X = 14;
export const ITEM_REACH_Y = 10;
/** A racket hit staggers far longer than a strike, without knocking down. */
export const SWING_HITSTUN_TICKS = 20;

/** Throw physics of a thrown item; gravity is shared (`step.ts`). */
export type ItemFlight = {
  /** px per tick. */
  readonly speedX: number;
  readonly startZ: number;
  readonly vz: number;
  /** How close on x and depth it must pass to hit. */
  readonly hitRadius: number;
  /** Flies on after felling its target instead of breaking. */
  readonly pierce: boolean;
};

export type ItemRule = {
  /** What punch does: throw it, or strike with it as a melee weapon. */
  readonly use: 'toss' | 'swing';
  /** The move punch starts with it in hand; its timing and reach are in `MOVES`. */
  readonly move: Move;
  /** The thrown item. */
  readonly throwDamage: number;
  readonly throwPoints: number;
  readonly flight: ItemFlight;
  /** Walking speed while it is in the hand, percent. */
  readonly carrySpeedPct: number;
  /** An ordinary hit does not stop its wind-up; a knockdown or a throw still does. */
  readonly armoured?: boolean;
  /** Read by bots only. */
  readonly aim: {
    /** Throw when the opponent is within this far ahead and this far off in depth. */
    readonly throwRange: number;
    readonly throwDepth: number;
    /** Where a bot holding it stops in front of its opponent. */
    readonly stance: number;
    /** Melee only: share of close strikes made with the item rather than a kick. */
    readonly strikeShare: number;
  };
};

export const THROW_SPEED_X = 3;
/**
 * A throw leaves at chest height, about where the held bottle is drawn, and
 * flies a flat arc. Starting at knee height (12) read as rolling. The range is
 * unchanged within a few px.
 */
export const THROW_START_Z = 26;
export const THROW_START_VZ = 1.5;
export const THROW_HIT_RADIUS = 8;
/** The bottle's arc; the racket flies the same way. */
const PLAIN_FLIGHT: ItemFlight = {
  speedX: THROW_SPEED_X, startZ: THROW_START_Z, vz: THROW_START_VZ, hitRadius: THROW_HIT_RADIUS, pierce: false,
};

export const ITEM_RULES: Readonly<Record<ObjectKind, ItemRule>> = {
  bottle: {
    use: 'toss', move: 'toss', throwDamage: 20, throwPoints: 200, flight: PLAIN_FLIGHT, carrySpeedPct: 100,
    aim: { throwRange: 48, throwDepth: 10, stance: 42, strikeShare: 0 },
  },
  racket: {
    use: 'swing', move: 'swing', throwDamage: 14, throwPoints: 140, flight: PLAIN_FLIGHT, carrySpeedPct: 100,
    aim: { throwRange: 48, throwDepth: 10, stance: 26, strikeShare: 0.75 },
  },
  /** Longest reach, little damage, narrow: keeps people off. */
  umbrella: {
    use: 'swing', move: 'poke', throwDamage: 10, throwPoints: 100, carrySpeedPct: 100,
    flight: { speedX: 3.5, startZ: 26, vz: 1.2, hitRadius: 7, pierce: false },
    aim: { throwRange: 52, throwDepth: 9, stance: 44, strikeShare: 0.6 },
  },
  /** Slow to come round, wide and felling; a jump clears it. */
  broom: {
    use: 'swing', move: 'sweep', throwDamage: 14, throwPoints: 140, carrySpeedPct: 92,
    flight: { speedX: 2.6, startZ: 26, vz: 1.5, hitRadius: 10, pierce: false },
    aim: { throwRange: 40, throwDepth: 10, stance: 34, strikeShare: 0.45 },
  },
  /** Heavy: slow to carry and to get off, short flight, big hit, hard to stop. */
  chair: {
    use: 'toss', move: 'heave', throwDamage: 28, throwPoints: 280, carrySpeedPct: 85, armoured: true,
    flight: { speedX: 2.6, startZ: 30, vz: 1.6, hitRadius: 14, pierce: false },
    aim: { throwRange: 46, throwDepth: 14, stance: 36, strikeShare: 0 },
  },
  /** Light plastic: fast and far, weak, and it flies on through whoever it fells. */
  crate: {
    use: 'toss', move: 'toss', throwDamage: 14, throwPoints: 140, carrySpeedPct: 90,
    flight: { speedX: 4, startZ: 26, vz: 1.8, hitRadius: 10, pierce: true },
    aim: { throwRange: 70, throwDepth: 10, stance: 56, strikeShare: 0 },
  },
};
export const ITEM_KINDS = Object.keys(ITEM_RULES) as ObjectKind[];

/** The wind-up that lets go of this item: melee items use the common one. */
export const throwMoveOf = (kind: ObjectKind): Move =>
  ITEM_RULES[kind].use === 'toss' ? ITEM_RULES[kind].move : 'toss';

const THROW_MOVES: ReadonlySet<Move> = new Set(ITEM_KINDS.map(throwMoveOf));
const ITEM_MOVES: ReadonlySet<Move> = new Set([...THROW_MOVES, ...ITEM_KINDS.map(kind => ITEM_RULES[kind].move)]);

const ARMOURED_MOVES: ReadonlySet<Move> =
  new Set(ITEM_KINDS.filter(kind => ITEM_RULES[kind].armoured).map(throwMoveOf));
/** A wind-up that an ordinary hit does not stop. */
export const isArmouredMove = (move: Move | null | undefined): boolean => !!move && ARMOURED_MOVES.has(move);

/** Winding up a throw: a hit cancels it (unless armoured) and the item stays in the hand. */
export const isThrowMove = (move: Move | null | undefined): boolean => !!move && THROW_MOVES.has(move);
/** A strike or wind-up that only an item in the hand starts. */
export const isItemMove = (move: Move | null | undefined): boolean => !!move && ITEM_MOVES.has(move);

/** The tick on which the item goes, if it has a running timer. */
export function itemDeadline(object: Pick<SimObject, 'state' | 'expiresAt' | 'spawnTick'>): number | undefined {
  if (object.state === 'airborne') return undefined;
  if (object.expiresAt !== undefined) return object.expiresAt;
  return object.state === 'ground' && object.spawnTick !== undefined ? object.spawnTick + ITEM_GROUND_TICKS : undefined;
}

/** A started strike or throw keeps its item until it ends. */
export const isUsingItem = (fighter: Pick<Fighter, 'attackMove'>): boolean => isItemMove(fighter.attackMove);

/** Standing and free enough to bend for an item. */
export function canTakeItem(fighter: Fighter): boolean {
  return usesItems(fighter) && !fighter.eliminated && fighter.koTimer === 0 && fighter.health > 0 && !fighter.downTicks &&
    fighter.z === 0 && fighter.vz === 0 && fighter.hitstun === 0 && fighter.attackMove === null &&
    !fighter.throwFrames && !fighter.grabFrames && !isGuardRooted(fighter);
}

export function isItemInReach(fighter: Fighter, object: SimObject, tick: number): boolean {
  return object.state === 'ground' && !(object.blockedFor === fighter.id && tick < object.blockedUntil!) &&
    Math.abs(object.x - fighter.x) <= ITEM_REACH_X && Math.abs(object.y - fighter.y) <= ITEM_REACH_Y;
}
