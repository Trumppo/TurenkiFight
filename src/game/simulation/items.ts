/**
 * Item rules (slice 4 of the approved design). Headless and deterministic;
 * every value is data.
 *
 * - A standing, empty-handed fighter picks up an item by walking over it.
 * - Punch uses the held item (`use`), kick stays a kick, punch and kick throws
 *   it. A knockdown drops it.
 * - Items last by time, not hits, and blink before they go (presentation).
 *
 * A new item needs one row here, one row in the item sheet and, to appear, a
 * place in an arena's `items` list.
 */
import type { Fighter, ObjectKind, SimObject } from './types';
import { isGuardRooted } from './closeCombat';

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

export type ItemRule = {
  /** What punch does: throw it, or swing it as a melee weapon. */
  readonly use: 'toss' | 'swing';
  /** The thrown item. */
  readonly throwDamage: number;
  readonly throwPoints: number;
};

export const ITEM_RULES: Readonly<Record<ObjectKind, ItemRule>> = {
  bottle: { use: 'toss', throwDamage: 20, throwPoints: 200 },
  racket: { use: 'swing', throwDamage: 14, throwPoints: 140 },
};
export const ITEM_KINDS = Object.keys(ITEM_RULES) as ObjectKind[];

/** The tick on which the item goes, if it has a running timer. */
export function itemDeadline(object: Pick<SimObject, 'state' | 'expiresAt' | 'spawnTick'>): number | undefined {
  if (object.state === 'airborne') return undefined;
  if (object.expiresAt !== undefined) return object.expiresAt;
  return object.state === 'ground' && object.spawnTick !== undefined ? object.spawnTick + ITEM_GROUND_TICKS : undefined;
}

/** A started swing or throw keeps its item until it ends. */
export const isUsingItem = (fighter: Pick<Fighter, 'attackMove'>): boolean =>
  fighter.attackMove === 'swing' || fighter.attackMove === 'toss';

/** Standing and free enough to bend for an item. */
export function canTakeItem(fighter: Fighter): boolean {
  return !fighter.eliminated && fighter.koTimer === 0 && fighter.health > 0 && !fighter.downTicks &&
    fighter.z === 0 && fighter.vz === 0 && fighter.hitstun === 0 && fighter.attackMove === null &&
    !fighter.throwFrames && !fighter.grabFrames && !isGuardRooted(fighter);
}

export function isItemInReach(fighter: Fighter, object: SimObject, tick: number): boolean {
  return object.state === 'ground' && !(object.blockedFor === fighter.id && tick < object.blockedUntil!) &&
    Math.abs(object.x - fighter.x) <= ITEM_REACH_X && Math.abs(object.y - fighter.y) <= ITEM_REACH_Y;
}
